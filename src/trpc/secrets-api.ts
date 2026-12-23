// The runtime-facing surface for the secret layer.
//
// Machine-wide by design (one bindings file per install), and deliberately value-free: every method
// here answers about *where* a secret lives or *whether* it resolves today. The one method that
// touches a value is `test`, and it returns a verdict rather than the value.
//
// Saving bindings is also the moment a *sync* consumer can start seeing them, so a save invalidates
// the resolver cache and re-primes it before answering.
import type {
	RuntimeSecretOptionsResponse,
	RuntimeSecretProviderId,
	RuntimeSecretsSaveRequest,
	RuntimeSecretsSettings,
	RuntimeSecretTestRequest,
	RuntimeSecretTestResponse,
	RuntimeTaskSecretGrants,
	RuntimeTaskSecretGrantsSaveRequest,
} from "../core/api-contract";
import { KNOWN_SECRETS } from "../security/secrets/secret-names";
import {
	describeSecretSettings,
	invalidateSecretCache,
	listSecretOptions,
	primeSecrets,
	testSecret as runSecretTest,
} from "../security/secrets/secret-resolver";
import { saveSecretSettings } from "../security/secrets/secret-settings";
import { loadTaskSecretGrants, saveTaskSecretGrants } from "../security/secrets/task-secret-grants";

export interface SecretsApi {
	getSettings: () => Promise<RuntimeSecretsSettings>;
	saveSettings: (input: RuntimeSecretsSaveRequest) => Promise<RuntimeSecretsSettings>;
	test: (input: RuntimeSecretTestRequest) => Promise<RuntimeSecretTestResponse>;
	listOptions: (provider: RuntimeSecretProviderId) => Promise<RuntimeSecretOptionsResponse>;
	getTaskGrants: (taskId: string) => Promise<RuntimeTaskSecretGrants>;
	saveTaskGrants: (input: RuntimeTaskSecretGrantsSaveRequest) => Promise<RuntimeTaskSecretGrants>;
}

const KNOWN_SECRET_NAMES: readonly string[] = KNOWN_SECRETS.map((definition) => definition.name);

export function createSecretsApi(): SecretsApi {
	return {
		async getSettings() {
			return await describeSecretSettings();
		},
		async saveSettings(input) {
			await saveSecretSettings({
				...(input.defaultProvider ? { defaultProvider: input.defaultProvider } : {}),
				...(input.bindings ? { bindings: input.bindings } : {}),
			});
			invalidateSecretCache();
			await primeSecrets(KNOWN_SECRET_NAMES);
			return await describeSecretSettings();
		},
		async test(input) {
			return await runSecretTest(input.name);
		},
		async listOptions(provider) {
			return await listSecretOptions(provider);
		},
		async getTaskGrants(taskId) {
			return { taskId, grants: loadTaskSecretGrants(taskId) };
		},
		async saveTaskGrants(input) {
			return await saveTaskSecretGrants(input.taskId, input.grants);
		},
	};
}
