// Where each logical secret is redeemed.
//
// This file holds bindings only — never a value. That is the property that makes it safe to back
// up, diff, copy between machines and send to the browser: the worst it reveals is which store a
// key lives in. Same shape as the other machine-local settings services (own file, env override,
// corrupt file falls back to defaults, locked atomic write), with one addition: the file is written
// `0600`, because a reference to a credential is still worth not advertising.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";

import {
	type RuntimeSecretBinding,
	type RuntimeSecretProviderId,
	runtimeSecretBindingSchema,
	runtimeSecretProviderIdSchema,
} from "../../core/api-contract";
import { lockedFileSystem } from "../../fs/locked-file-system";

export const SECRETS_SCHEMA_VERSION = 1;

/** A secret name is dot-separated; no spaces or shell metacharacters. */
const SECRET_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

export const secretSettingsSchema = z.object({
	schemaVersion: z.number().int(),
	defaultProvider: runtimeSecretProviderIdSchema,
	/** logical name → where the value lives. */
	bindings: z.record(z.string(), runtimeSecretBindingSchema),
});

export type SecretSettings = z.infer<typeof secretSettingsSchema>;

export const DEFAULT_SECRET_SETTINGS: SecretSettings = {
	schemaVersion: SECRETS_SCHEMA_VERSION,
	// Bitwarden Secrets Manager is the intended home for machine credentials; `env` is always
	// available, so nothing breaks when the CLI is missing.
	defaultProvider: "bitwarden",
	bindings: {},
};

export interface SecretSettingsPatch {
	defaultProvider?: RuntimeSecretProviderId;
	/** `null` removes the binding, so the environment fallback applies again. */
	bindings?: Record<string, RuntimeSecretBinding | null>;
}

export function resolveSecretsSettingsPath(): string {
	const configuredPath = process.env.KANBAN_SECRETS_SETTINGS_PATH?.trim();
	if (configuredPath) {
		return resolve(configuredPath);
	}
	return join(homedir(), ".cline", "kanban", "secrets.json");
}

export function isValidSecretName(name: string): boolean {
	return SECRET_NAME_PATTERN.test(name);
}

/** Reads bindings from disk. A missing or unreadable file yields the defaults. */
export function loadSecretSettings(path = resolveSecretsSettingsPath()): SecretSettings {
	if (!existsSync(path)) {
		return { ...DEFAULT_SECRET_SETTINGS, bindings: {} };
	}
	let payload: unknown;
	try {
		payload = JSON.parse(readFileSync(path, "utf8"));
	} catch {
		// A corrupt bindings file must not break task startup; the env fallback still works.
		return { ...DEFAULT_SECRET_SETTINGS, bindings: {} };
	}
	const parsed = secretSettingsSchema.safeParse(payload);
	if (!parsed.success) {
		return { ...DEFAULT_SECRET_SETTINGS, bindings: {} };
	}
	return {
		schemaVersion: SECRETS_SCHEMA_VERSION,
		defaultProvider: parsed.data.defaultProvider,
		bindings: { ...parsed.data.bindings },
	};
}

/**
 * Merge a patch into the stored bindings. A name this file has never seen is added; `null` removes
 * it. Names are validated here rather than only on read, because a binding that can never be read
 * back looks exactly like a save that did nothing.
 */
export async function saveSecretSettings(
	patch: SecretSettingsPatch,
	path = resolveSecretsSettingsPath(),
): Promise<SecretSettings> {
	const current = loadSecretSettings(path);
	const bindings: Record<string, RuntimeSecretBinding> = { ...current.bindings };
	for (const [name, binding] of Object.entries(patch.bindings ?? {})) {
		if (!isValidSecretName(name)) {
			throw new Error(`"${name}" is not a valid secret name (letters, digits, dot, dash, underscore).`);
		}
		if (binding === null) {
			delete bindings[name];
			continue;
		}
		const ref = binding.ref.trim();
		if (ref.length === 0) {
			throw new Error(`A binding for "${name}" needs a reference.`);
		}
		bindings[name] = { provider: binding.provider, ref };
	}
	const next: SecretSettings = {
		schemaVersion: SECRETS_SCHEMA_VERSION,
		defaultProvider: patch.defaultProvider ?? current.defaultProvider,
		bindings,
	};
	await lockedFileSystem.writeJsonFileAtomic(path, next, { mode: 0o600 });
	return next;
}
