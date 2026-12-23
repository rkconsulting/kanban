// The baseline provider: `process.env`.
//
// Always available, which is what makes the whole layer safe to introduce — an install that
// configures nothing keeps working exactly as before, and every other provider is an upgrade
// rather than a requirement.

import { normalizeSecretValue, type SecretProvider } from "./secret-provider";

export function createEnvSecretProvider(): SecretProvider {
	return {
		id: "env",
		label: "Environment variable",
		async isAvailable() {
			return { available: true, detail: null };
		},
		async read(ref: string) {
			return normalizeSecretValue(process.env[ref]);
		},
	};
}
