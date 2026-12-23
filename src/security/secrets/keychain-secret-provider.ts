// The OS secret store, with no third-party dependency.
//
//   macOS  `security find-generic-password -s <service> -a <account> -w`
//   Linux  `secret-tool lookup service <service> account <account>`
//
// A reference is `service:account`. This is the zero-infrastructure option: the value never leaves
// the machine, there is no token to bootstrap, and it is the natural home for a secret manager's own
// access token when the user would rather not export it in a shell profile.

import { runSecretCommand, type SecretCommandRunner } from "./secret-command";
import { normalizeSecretValue, type SecretProvider } from "./secret-provider";

export interface KeychainSecretProviderOptions {
	platform?: NodeJS.Platform;
	command?: SecretCommandRunner;
}

function splitRef(ref: string): { service: string; account: string } | null {
	const separator = ref.indexOf(":");
	if (separator <= 0 || separator === ref.length - 1) {
		return null;
	}
	return { service: ref.slice(0, separator).trim(), account: ref.slice(separator + 1).trim() };
}

export function createKeychainSecretProvider(options: KeychainSecretProviderOptions = {}): SecretProvider {
	const platform = options.platform ?? process.platform;
	const command = options.command ?? runSecretCommand;

	const binary = platform === "darwin" ? "security" : "secret-tool";

	return {
		id: "keychain",
		label: platform === "darwin" ? "macOS Keychain" : "OS keyring",
		async isAvailable() {
			if (platform !== "darwin" && platform !== "linux") {
				return { available: false, detail: `Unsupported platform: ${platform}.` };
			}
			const result = await command(binary, ["--help"], { timeoutMs: 5_000 });
			if (result.spawnError === "ENOENT") {
				return { available: false, detail: `${binary} is not on PATH.` };
			}
			return { available: true, detail: null };
		},
		async read(ref: string) {
			const parts = splitRef(ref);
			if (!parts) {
				return null;
			}
			const args =
				platform === "darwin"
					? ["find-generic-password", "-s", parts.service, "-a", parts.account, "-w"]
					: ["lookup", "service", parts.service, "account", parts.account];
			const result = await command(binary, args, { timeoutMs: 5_000 });
			// A missing item is the normal "not here" answer, not a failure worth reporting.
			if (result.code !== 0) {
				return null;
			}
			return normalizeSecretValue(result.stdout);
		},
	};
}
