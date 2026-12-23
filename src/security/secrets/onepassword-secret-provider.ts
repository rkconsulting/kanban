// 1Password, through its CLI (`op read`).
//
// Included because it is the same seam with a different ref shape and proves the abstraction is not
// Bitwarden-shaped. A service account token makes it non-interactive; without one `op` prompts, which
// a background resolver must never do, so a missing token means "unavailable" rather than "ask".

import { runSecretCommand, type SecretCommandRunner } from "./secret-command";
import { normalizeSecretValue, type SecretProvider, SecretResolutionError } from "./secret-provider";

const SERVICE_ACCOUNT_TOKEN_ENV = "OP_SERVICE_ACCOUNT_TOKEN";
const READ_TIMEOUT_MS = 10_000;

export interface OnePasswordSecretProviderOptions {
	command?: SecretCommandRunner;
	/** Defaults to `KANBAN_OP_BINARY`, then `op`. */
	binary?: string;
	token?: string | null;
}

export function createOnePasswordSecretProvider(options: OnePasswordSecretProviderOptions = {}): SecretProvider {
	const command = options.command ?? runSecretCommand;
	const binary = options.binary?.trim() || process.env.KANBAN_OP_BINARY?.trim() || "op";

	function token(): string | null {
		return (
			normalizeSecretValue(options.token ?? undefined) ??
			normalizeSecretValue(process.env[SERVICE_ACCOUNT_TOKEN_ENV])
		);
	}

	return {
		id: "onepassword",
		label: "1Password",
		async isAvailable() {
			if (!token()) {
				return {
					available: false,
					detail: `Set ${SERVICE_ACCOUNT_TOKEN_ENV} so 1Password can be read without an interactive unlock.`,
				};
			}
			const result = await command(binary, ["--version"], { timeoutMs: 5_000 });
			if (result.spawnError === "ENOENT") {
				return { available: false, detail: `${binary} is not on PATH.` };
			}
			return { available: true, detail: null };
		},
		async read(ref: string) {
			const serviceAccountToken = token();
			if (!serviceAccountToken) {
				throw new SecretResolutionError(
					"unavailable",
					"onepassword",
					ref,
					`No 1Password service account token. Set ${SERVICE_ACCOUNT_TOKEN_ENV}.`,
				);
			}
			const result = await command(binary, ["read", ref, "--no-newline"], {
				timeoutMs: READ_TIMEOUT_MS,
				env: { [SERVICE_ACCOUNT_TOKEN_ENV]: serviceAccountToken },
			});
			if (result.spawnError === "ENOENT") {
				throw new SecretResolutionError("unavailable", "onepassword", ref, `${binary} is not on PATH.`);
			}
			if (result.code !== 0) {
				if (/not found|no item|isn't an item/iu.test(result.stderr)) {
					return null;
				}
				throw new SecretResolutionError(
					"invalid_response",
					"onepassword",
					ref,
					`${binary} exited with code ${result.code}.`,
				);
			}
			return normalizeSecretValue(result.stdout);
		},
	};
}
