// Auto-continue settings live in their own file rather than in runtime-config.
//
// They are a single feature's knobs (including an API key), so keeping them out of
// `runtime-config.ts` avoids threading five more fields through every load/save/restore helper
// there. Same shape as the other self-contained settings services: read on demand, write atomically
// under a lock, and never throw on a missing file.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";

import {
	RUNTIME_AUTO_CONTINUE_PROVIDER_DEFAULT_MODEL,
	runtimeAutoContinueDecisionsProviderSchema,
} from "../core/api-contract";
import { lockedFileSystem } from "../fs/locked-file-system";
import { OPENROUTER_API_KEY_SECRET, TYPESAFE_API_KEY_SECRET } from "../security/secrets/secret-names";
import { readCachedSecret } from "../security/secrets/secret-resolver";
import { DEFAULT_AUTO_CONTINUE_NUDGE_BUDGET } from "./decide-auto-continue";
import { normalizeDecisionsModel } from "./decisions-provider";
import { DEFAULT_FINISHED_PROBABILITY_THRESHOLD } from "./jev-auto-continue-judge";

/** Auto-continue ships off: a wrongly-nudged agent burns tokens on finished work. */
export const DEFAULT_AUTO_CONTINUE_ENABLED = false;

export const autoContinueSettingsSchema = z.object({
	enabled: z.boolean(),
	/**
	 * Ask the judge before nudging. On by default because a wrongly-nudged agent burns tokens on
	 * finished work; off is the escape hatch while the judge is unreachable, and tier 0 (the
	 * agent's own `KANBAN_STATUS:` report) remains the only gate.
	 */
	judgeConfirmationEnabled: z.boolean(),
	/** Which API the tier-1 judge calls. */
	provider: runtimeAutoContinueDecisionsProviderSchema,
	/** OpenRouter key for the Decisions API. `OPENROUTER_API_KEY` and the main provider share follow. */
	openRouterApiKey: z.string().nullable(),
	/** TypeSafe key for the direct System One API. `TYPESAFE_API_KEY` is the fallback. */
	typeSafeApiKey: z.string().nullable(),
	model: z.string(),
	/** P(finished) at or above this stops the loop. */
	finishedThreshold: z.number().min(0).max(1),
	nudgeBudget: z.number().int().min(1),
});

export type AutoContinueSettings = z.infer<typeof autoContinueSettingsSchema>;

export type AutoContinueSettingsPatch = Partial<AutoContinueSettings>;

export const DEFAULT_AUTO_CONTINUE_SETTINGS: AutoContinueSettings = {
	enabled: DEFAULT_AUTO_CONTINUE_ENABLED,
	judgeConfirmationEnabled: true,
	provider: "openrouter",
	openRouterApiKey: null,
	typeSafeApiKey: null,
	model: RUNTIME_AUTO_CONTINUE_PROVIDER_DEFAULT_MODEL.openrouter,
	finishedThreshold: DEFAULT_FINISHED_PROBABILITY_THRESHOLD,
	nudgeBudget: DEFAULT_AUTO_CONTINUE_NUDGE_BUDGET,
};

const persistedSettingsSchema = autoContinueSettingsSchema.partial();

export function resolveAutoContinueSettingsPath(): string {
	const configuredPath = process.env.KANBAN_AUTO_CONTINUE_SETTINGS_PATH?.trim();
	if (configuredPath) {
		return resolve(configuredPath);
	}
	return join(homedir(), ".cline", "kanban", "auto-continue.json");
}

function normalizeApiKey(value: string | null | undefined): string | null {
	const trimmed = value?.trim() ?? "";
	return trimmed.length > 0 ? trimmed : null;
}

function normalizeSettings(patch: AutoContinueSettingsPatch | undefined): AutoContinueSettings {
	const merged = { ...DEFAULT_AUTO_CONTINUE_SETTINGS, ...patch };
	return {
		enabled: merged.enabled === true,
		judgeConfirmationEnabled: merged.judgeConfirmationEnabled !== false,
		provider: merged.provider,
		openRouterApiKey: normalizeApiKey(merged.openRouterApiKey),
		typeSafeApiKey: normalizeApiKey(merged.typeSafeApiKey),
		// Rewrites the model into the selected provider's addressing scheme, so switching providers
		// cannot leave an `~typesafe/` alias pointing at the direct API (or the reverse).
		model: normalizeDecisionsModel(merged.provider, merged.model ?? ""),
		finishedThreshold: merged.finishedThreshold,
		nudgeBudget: Math.max(1, Math.floor(merged.nudgeBudget)),
	};
}

/** Reads settings from disk. A missing or unreadable file yields the defaults. */
export function loadAutoContinueSettings(path = resolveAutoContinueSettingsPath()): AutoContinueSettings {
	if (!existsSync(path)) {
		return { ...DEFAULT_AUTO_CONTINUE_SETTINGS };
	}
	let payload: unknown;
	try {
		payload = JSON.parse(readFileSync(path, "utf8"));
	} catch {
		// A corrupt settings file must not break task startup; fall back to defaults.
		return { ...DEFAULT_AUTO_CONTINUE_SETTINGS };
	}
	const parsed = persistedSettingsSchema.safeParse(payload);
	if (!parsed.success) {
		return { ...DEFAULT_AUTO_CONTINUE_SETTINGS };
	}
	return normalizeSettings(parsed.data);
}

export async function saveAutoContinueSettings(
	patch: AutoContinueSettingsPatch,
	path = resolveAutoContinueSettingsPath(),
): Promise<AutoContinueSettings> {
	const next = normalizeSettings({ ...loadAutoContinueSettings(path), ...patch });
	await lockedFileSystem.writeJsonFileAtomic(path, next);
	return next;
}

export interface AutoContinueKeyResolutionOptions {
	/**
	 * The main Cline provider's key when that provider is OpenRouter. Auxiliary calls can reuse it
	 * instead of asking for a second OpenRouter key just for auto-continue.
	 */
	sharedOpenRouterApiKey?: string | null;
}

function readEnvKey(name: string): string | null {
	return normalizeApiKey(process.env[name]);
}

/**
 * A dedicated OpenRouter key, in priority order: a secret binding (`openrouter.apiKey`, resolved by
 * the secret layer and read from its cache), then this settings file's own field, then the
 * environment. The order preserves every existing install: a file field configured today keeps
 * winning until the user creates a binding.
 */
export function resolveAutoContinueOpenRouterKey(settings: AutoContinueSettings): string | null {
	return (
		readCachedSecret(OPENROUTER_API_KEY_SECRET) ??
		normalizeApiKey(settings.openRouterApiKey) ??
		readEnvKey("OPENROUTER_API_KEY")
	);
}

/** A TypeSafe key, with the same binding → settings → environment order. */
export function resolveAutoContinueTypeSafeKey(settings: AutoContinueSettings): string | null {
	return (
		readCachedSecret(TYPESAFE_API_KEY_SECRET) ??
		normalizeApiKey(settings.typeSafeApiKey) ??
		readEnvKey("TYPESAFE_API_KEY")
	);
}

/**
 * Effective key for the configured provider. OpenRouter falls back to the main provider
 * connection's key; TypeSafe only ever uses its own.
 */
export function resolveAutoContinueApiKey(
	settings: AutoContinueSettings,
	options: AutoContinueKeyResolutionOptions = {},
): string | null {
	if (settings.provider === "typesafe") {
		return resolveAutoContinueTypeSafeKey(settings);
	}
	return resolveAutoContinueOpenRouterKey(settings) ?? normalizeApiKey(options.sharedOpenRouterApiKey);
}
