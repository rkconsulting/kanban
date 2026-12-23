// The one place a secret-manager CLI is executed.
//
// Injected everywhere so every provider can be tested without the real binary, and so no provider
// grows its own spawn rules. Three properties matter:
//
//   - No shell. `execFile` with an argument array, so a secret reference can never be interpreted as
//     shell syntax.
//   - The access token rides in the child's environment, never in argv, because argv is world-readable
//     through `ps`.
//   - A missing binary is reported as a spawn failure rather than a non-zero exit, because
//     "not installed" and "refused" need different messages in the UI.

import { execFile } from "node:child_process";

export interface SecretCommandResult {
	/** Process exit code, or 1 when the process could not be started. */
	code: number;
	stdout: string;
	stderr: string;
	/** `ENOENT` and friends, when the binary itself was not runnable. */
	spawnError: string | null;
}

export interface SecretCommandOptions {
	/** Merged over `process.env` for the child only. */
	env?: Record<string, string | undefined>;
	timeoutMs?: number;
}

export type SecretCommandRunner = (
	command: string,
	args: readonly string[],
	options?: SecretCommandOptions,
) => Promise<SecretCommandResult>;

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

export const runSecretCommand: SecretCommandRunner = async (command, args, options = {}) => {
	return await new Promise<SecretCommandResult>((resolvePromise) => {
		execFile(
			command,
			[...args],
			{
				timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
				maxBuffer: MAX_OUTPUT_BYTES,
				env: { ...process.env, ...options.env },
				windowsHide: true,
			},
			(error, stdout, stderr) => {
				const rawCode = error !== null ? (error as { code?: unknown }).code : undefined;
				const spawnError = typeof rawCode === "string" ? rawCode : null;
				const exitCode = error === null ? 0 : typeof rawCode === "number" ? rawCode : 1;
				resolvePromise({
					code: exitCode,
					stdout: typeof stdout === "string" ? stdout : String(stdout ?? ""),
					stderr: typeof stderr === "string" ? stderr : String(stderr ?? ""),
					spawnError,
				});
			},
		);
	});
};
