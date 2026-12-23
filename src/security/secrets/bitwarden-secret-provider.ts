// Bitwarden Secrets Manager, through its CLI (`bws`).
//
// Secrets Manager — not Password Manager — is the right product here: a machine account holds an
// access token that can decrypt only the secrets of the projects it was granted, which is exactly
// the non-human access this needs. Human credentials stay in the human vault.
//
// Three properties of `bws` shape this adapter:
//
//   - It is a one-shot CLI. There is no daemon and no `bws serve`, so every read is a process. The
//     resolver caches values; nothing here retries, because a retry loop on a rate-limited API only
//     makes the problem worse.
//   - The access token is read from `BWS_ACCESS_TOKEN`, so it is passed in the child's environment
//     and never on the command line (argv is visible through `ps`).
//   - `secret get` returns the secret object, `secret list` an array; both are JSON with `--output`.
//
// A missing secret is `null`; anything the user must act on is a typed `SecretResolutionError`.

import { runSecretCommand, type SecretCommandRunner } from "./secret-command";
import {
	normalizeSecretValue,
	type SecretProvider,
	type SecretProviderAvailability,
	type SecretProviderOption,
	SecretResolutionError,
} from "./secret-provider";

const ACCESS_TOKEN_ENV = "BWS_ACCESS_TOKEN";
const AVAILABILITY_TTL_MS = 60_000;
const READ_TIMEOUT_MS = 15_000;
const INSTALL_HINT = 'Install it with "curl https://bws.bitwarden.com/install | sh"';

export interface BitwardenSecretProviderOptions {
	command?: SecretCommandRunner;
	/** Defaults to `KANBAN_BWS_BINARY`, then `bws`. */
	binary?: string;
	/** Defaults to `BWS_ACCESS_TOKEN` from the environment. */
	accessToken?: string | null;
	now?: () => number;
}

interface BitwardenSecretRow {
	id?: unknown;
	key?: unknown;
	value?: unknown;
}

function readAccessToken(options: BitwardenSecretProviderOptions): string | null {
	const explicit = normalizeSecretValue(options.accessToken ?? undefined);
	if (explicit) {
		return explicit;
	}
	return normalizeSecretValue(process.env[ACCESS_TOKEN_ENV]);
}

function parseRows(stdout: string): BitwardenSecretRow[] {
	const parsed: unknown = JSON.parse(stdout);
	if (Array.isArray(parsed)) {
		return parsed as BitwardenSecretRow[];
	}
	if (typeof parsed === "object" && parsed !== null) {
		return [parsed as BitwardenSecretRow];
	}
	return [];
}

/** Map `bws` output onto the reasons the UI acts on. Never echoes a token. */
function classifyFailure(binary: string, ref: string, code: number, stderr: string): SecretResolutionError {
	const text = stderr.toLowerCase();
	if (/\b(401|403)\b|unauthori[sz]ed|forbidden|access denied|invalid access token/u.test(text)) {
		return new SecretResolutionError(
			"denied",
			"bitwarden",
			ref,
			`${binary} was refused; check that the access token can read this project.`,
		);
	}
	if (/\b404\b|not found|no such secret|does not exist/u.test(text)) {
		return new SecretResolutionError("not_found", "bitwarden", ref, `${binary} could not find that secret.`);
	}
	if (/timed? ?out|etimedout/u.test(text)) {
		return new SecretResolutionError(
			"timeout",
			"bitwarden",
			ref,
			`${binary} timed out; the secrets server may be unreachable.`,
		);
	}
	return new SecretResolutionError(
		"invalid_response",
		"bitwarden",
		ref,
		`${binary} exited with code ${code} and no recognisable error.`,
	);
}

/** @internal exported for this provider's tests */
export { ACCESS_TOKEN_ENV, INSTALL_HINT };

export function createBitwardenSecretProvider(options: BitwardenSecretProviderOptions = {}): SecretProvider {
	const command = options.command ?? runSecretCommand;
	const binary = options.binary?.trim() || process.env.KANBAN_BWS_BINARY?.trim() || "bws";
	const now = options.now ?? Date.now;
	let availability: { at: number; value: SecretProviderAvailability } | null = null;

	async function probe(): Promise<SecretProviderAvailability> {
		const token = readAccessToken(options);
		if (!token) {
			return {
				available: false,
				detail: `Set ${ACCESS_TOKEN_ENV} to a machine account access token to read secrets from Bitwarden.`,
			};
		}
		const result = await command(binary, ["--version"], { timeoutMs: 5_000 });
		if (result.spawnError === "ENOENT") {
			return { available: false, detail: `${binary} is not on PATH. ${INSTALL_HINT}.` };
		}
		if (result.code !== 0) {
			return { available: false, detail: `${binary} is installed but not usable (exit ${result.code}).` };
		}
		return { available: true, detail: null };
	}

	function requireToken(ref: string): string {
		const token = readAccessToken(options);
		if (!token) {
			throw new SecretResolutionError(
				"unavailable",
				"bitwarden",
				ref,
				`No Bitwarden access token. Set ${ACCESS_TOKEN_ENV} (machine account) and try again.`,
			);
		}
		return token;
	}

	return {
		id: "bitwarden",
		label: "Bitwarden Secrets Manager",
		async isAvailable() {
			const cached = availability;
			if (cached && now() - cached.at < AVAILABILITY_TTL_MS) {
				return cached.value;
			}
			const value = await probe();
			availability = { at: now(), value };
			return value;
		},
		async read(ref: string) {
			const token = requireToken(ref);
			const result = await command(binary, ["secret", "get", ref, "--output", "json"], {
				timeoutMs: READ_TIMEOUT_MS,
				env: { [ACCESS_TOKEN_ENV]: token },
			});
			if (result.spawnError === "ENOENT") {
				throw new SecretResolutionError(
					"unavailable",
					"bitwarden",
					ref,
					`${binary} is not on PATH. ${INSTALL_HINT}.`,
				);
			}
			if (result.code !== 0) {
				const failure = classifyFailure(binary, ref, result.code, result.stderr);
				if (failure.reason === "not_found") {
					return null;
				}
				throw failure;
			}
			try {
				const rows = parseRows(result.stdout);
				return normalizeSecretValue(typeof rows[0]?.value === "string" ? rows[0].value : null);
			} catch {
				throw new SecretResolutionError(
					"invalid_response",
					"bitwarden",
					ref,
					`${binary} returned output that is not JSON.`,
				);
			}
		},
		async list(): Promise<SecretProviderOption[]> {
			const token = readAccessToken(options);
			if (!token) {
				return [];
			}
			const result = await command(binary, ["secret", "list", "--output", "json"], {
				timeoutMs: READ_TIMEOUT_MS,
				env: { [ACCESS_TOKEN_ENV]: token },
			});
			if (result.code !== 0 || result.spawnError !== null) {
				return [];
			}
			try {
				return parseRows(result.stdout)
					.map((row) => ({
						key: typeof row.key === "string" ? row.key : "",
						ref: typeof row.id === "string" ? row.id : "",
					}))
					.filter((option) => option.key.length > 0 && option.ref.length > 0)
					.sort((left, right) => left.key.localeCompare(right.key));
			} catch {
				return [];
			}
		},
	};
}
