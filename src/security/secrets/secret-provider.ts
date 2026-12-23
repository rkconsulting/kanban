// The seam between "Kanban needs a value" and "some store holds it".
//
// A provider is deliberately tiny: report whether it can be used, read one reference, and (where
// the store can enumerate) list what it offers for the binding picker. Everything else — caching,
// redaction, fallback order, what never reaches the browser — lives in the resolver so it only has
// to be correct once.

import type { RuntimeSecretProviderId } from "../../core/api-contract";

export interface SecretProviderAvailability {
	available: boolean;
	/** Why not, in words a user can act on ("bws is not on PATH"). Never a credential. */
	detail: string | null;
}

export interface SecretProviderOption {
	/** Human-facing name of the secret in that store. */
	key: string;
	/** The reference to store in a binding. */
	ref: string;
}

export type SecretFailureReason = "unavailable" | "not_found" | "denied" | "timeout" | "invalid_response";

/**
 * A provider could not answer. `reason` is what the UI acts on; `message` is already safe to show
 * (it is redacted by the resolver before it leaves the runtime).
 */
export class SecretResolutionError extends Error {
	readonly reason: SecretFailureReason;
	readonly providerId: RuntimeSecretProviderId;
	readonly secretRef: string;

	constructor(reason: SecretFailureReason, providerId: RuntimeSecretProviderId, secretRef: string, message: string) {
		super(message);
		this.name = "SecretResolutionError";
		this.reason = reason;
		this.providerId = providerId;
		this.secretRef = secretRef;
	}
}

export interface SecretProvider {
	readonly id: RuntimeSecretProviderId;
	readonly label: string;
	isAvailable(): Promise<SecretProviderAvailability>;
	/**
	 * Resolve one reference. `null` means "this store has no such secret" — an expected answer that
	 * falls through to the next source. Anything that needs to be reported is thrown.
	 */
	read(ref: string): Promise<string | null>;
	/** Omitted by providers that cannot enumerate (env, keychain). */
	list?(): Promise<SecretProviderOption[]>;
}

/** Shared guard: an empty or blank value is never a usable secret. */
export function normalizeSecretValue(value: string | null | undefined): string | null {
	const trimmed = value?.trim() ?? "";
	return trimmed.length > 0 ? trimmed : null;
}
