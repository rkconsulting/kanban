// The only entry point call sites use.
//
// Order of resolution for one logical name:
//   1. its binding in `secrets.json`, through the provider named there;
//   2. the environment variable the secret's definition names (so an existing shell setup keeps
//      working, and so a Bitwarden outage never makes the app look broken).
//
// Everything that must be true once is true here: the value is cached with a TTL (because `bws` is a
// process per read), remembered for log redaction, never serialized into a response, and every
// failure leaves as a redacted, typed error rather than a raw CLI line.
//
// The cache is a module singleton for the same reason `passcode-manager` is: sync call sites (the
// auto-continue key resolution) need a cached read, and threading a resolver through twenty
// constructors to serve one `Map` would be worse.

import type {
	RuntimeSecretOptionsResponse,
	RuntimeSecretProviderId,
	RuntimeSecretProviderStatus,
	RuntimeSecretsSettings,
	RuntimeSecretTestResponse,
} from "../../core/api-contract";
import { createBitwardenSecretProvider } from "./bitwarden-secret-provider";
import { createEnvSecretProvider } from "./env-secret-provider";
import { createKeychainSecretProvider } from "./keychain-secret-provider";
import { createOnePasswordSecretProvider } from "./onepassword-secret-provider";
import { deriveEnvVarName, findSecretDefinition, KNOWN_SECRETS } from "./secret-names";
import { normalizeSecretValue, type SecretProvider, SecretResolutionError } from "./secret-provider";
import { redactSecretsIn, rememberSecretValue } from "./secret-redaction";
import { loadSecretSettings } from "./secret-settings";

const VALUE_TTL_MS = 5 * 60_000;
/** A miss is remembered briefly, so one bad binding cannot spawn a CLI call per render. */
const MISS_TTL_MS = 30_000;

interface CacheEntry {
	value: string | null;
	expiresAt: number;
}

const cache = new Map<string, CacheEntry>();
let providers: readonly SecretProvider[] | null = null;

/** The provider set an unconfigured runtime uses. */
export function defaultSecretProviders(): SecretProvider[] {
	return [
		createEnvSecretProvider(),
		createKeychainSecretProvider(),
		createBitwardenSecretProvider(),
		createOnePasswordSecretProvider(),
	];
}

/** Replaces the provider set (tests, and any future user-ordered set). Clears the cache. */
export function configureSecretProviders(next: readonly SecretProvider[] | null): void {
	providers = next;
	cache.clear();
}

function getProviders(): readonly SecretProvider[] {
	providers ??= defaultSecretProviders();
	return providers;
}

export function invalidateSecretCache(name?: string): void {
	if (name) {
		cache.delete(name);
		return;
	}
	cache.clear();
}

/** Sync cache read for call sites that cannot await. Never triggers I/O. */
export function readCachedSecret(name: string): string | null {
	const entry = cache.get(name);
	if (!entry || entry.expiresAt <= Date.now()) {
		return null;
	}
	return entry.value;
}

async function resolveUncached(name: string): Promise<string | null> {
	const settings = loadSecretSettings();
	const definition = findSecretDefinition(name);
	const binding = settings.bindings[name];
	if (binding) {
		const provider = getProviders().find((candidate) => candidate.id === binding.provider);
		if (!provider) {
			throw new SecretResolutionError(
				"unavailable",
				binding.provider,
				binding.ref,
				`No provider "${binding.provider}" is registered for "${name}".`,
			);
		}
		const value = await provider.read(binding.ref);
		if (value) {
			return value;
		}
	}
	const envVar = definition?.envVar ?? deriveEnvVarName(name);
	return normalizeSecretValue(process.env[envVar]);
}

/** Resolve one secret, or `null` when nothing holds it. Throws only a redacted `SecretResolutionError`. */
export async function resolveSecret(name: string): Promise<string | null> {
	const cached = cache.get(name);
	if (cached && cached.expiresAt > Date.now()) {
		return cached.value;
	}
	let value: string | null;
	try {
		value = await resolveUncached(name);
	} catch (error) {
		if (error instanceof SecretResolutionError) {
			throw new SecretResolutionError(
				error.reason,
				error.providerId,
				error.secretRef,
				redactSecretsIn(error.message),
			);
		}
		throw error;
	}
	if (value) {
		rememberSecretValue(value);
	}
	cache.set(name, { value, expiresAt: Date.now() + (value ? VALUE_TTL_MS : MISS_TTL_MS) });
	return value;
}

/**
 * Warm the cache for names that a *sync* call site reads later (`readCachedSecret`). Failures are
 * swallowed here on purpose: the async call sites still get their typed error, and a settings page
 * must open on a machine where the vault is unreachable.
 */
export async function primeSecrets(names: readonly string[]): Promise<void> {
	await Promise.all(
		names.map(async (name) => {
			try {
				await resolveSecret(name);
			} catch {
				// Deliberately ignored; `testSecret` is where a failure is reported to the user.
			}
		}),
	);
}

/** Resolve one secret, or throw. Call sites that cannot proceed without it use this. */
export async function requireSecret(name: string): Promise<string> {
	const value = await resolveSecret(name);
	if (!value) {
		throw new SecretResolutionError("not_found", "env", name, `No value is configured for "${name}".`);
	}
	return value;
}

/**
 * Providers plus one row per known secret. `configured` is decided without redeeming anything — a
 * settings open must not spawn one CLI call per secret — and the Test button is the real check.
 */
export async function describeSecretSettings(): Promise<RuntimeSecretsSettings> {
	const settings = loadSecretSettings();
	const statuses: RuntimeSecretProviderStatus[] = await Promise.all(
		getProviders().map(async (provider) => {
			const availability = await provider.isAvailable();
			return {
				id: provider.id,
				label: provider.label,
				available: availability.available,
				detail: availability.detail === null ? null : redactSecretsIn(availability.detail),
			};
		}),
	);
	return {
		schemaVersion: settings.schemaVersion,
		defaultProvider: settings.defaultProvider,
		providers: statuses,
		secrets: KNOWN_SECRETS.map((definition) => {
			const binding = settings.bindings[definition.name] ?? null;
			const envVar = definition.envVar ?? deriveEnvVarName(definition.name);
			const envPresent = normalizeSecretValue(process.env[envVar]) !== null;
			return {
				name: definition.name,
				label: definition.label,
				description: definition.description,
				envVar: definition.envVar,
				binding,
				configured: binding !== null || envPresent,
				source: binding !== null ? ("binding" as const) : envPresent ? ("env" as const) : ("none" as const),
			};
		}),
	};
}

/** Redeem one secret now and report whether it worked. The value never leaves this function. */
export async function testSecret(name: string): Promise<RuntimeSecretTestResponse> {
	invalidateSecretCache(name);
	const startedAt = Date.now();
	try {
		const value = await resolveSecret(name);
		const latencyMs = Date.now() - startedAt;
		if (!value) {
			const definition = findSecretDefinition(name);
			const envVar = definition?.envVar ?? deriveEnvVarName(name);
			return {
				ok: false,
				reason: "not_found",
				detail: `Nothing resolved for "${name}" — no binding, and ${envVar} is empty.`,
				latencyMs,
			};
		}
		return { ok: true, reason: null, detail: null, latencyMs };
	} catch (error) {
		const latencyMs = Date.now() - startedAt;
		if (error instanceof SecretResolutionError) {
			return { ok: false, reason: error.reason, detail: redactSecretsIn(error.message), latencyMs };
		}
		const message = error instanceof Error ? error.message : String(error);
		return { ok: false, reason: "invalid_response", detail: redactSecretsIn(message), latencyMs };
	}
}

/** What a provider can offer for the binding picker. Names and references only. */
export async function listSecretOptions(providerId: RuntimeSecretProviderId): Promise<RuntimeSecretOptionsResponse> {
	const provider = getProviders().find((candidate) => candidate.id === providerId);
	if (!provider) {
		return { provider: providerId, options: [], error: `No provider "${providerId}" is registered.` };
	}
	if (!provider.list) {
		return {
			provider: providerId,
			options: [],
			error: `${provider.label} cannot be enumerated; type the reference.`,
		};
	}
	try {
		return { provider: providerId, options: await provider.list(), error: null };
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { provider: providerId, options: [], error: redactSecretsIn(message) };
	}
}
