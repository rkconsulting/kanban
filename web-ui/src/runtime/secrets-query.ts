// Browser-side queries for the credential bindings.
//
// Workspace-less on purpose: which store holds a key is a property of this install, not of the open
// project. Nothing here can return a secret value — the runtime answers with bindings, provider
// availability and test verdicts.
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import type {
	RuntimeSecretOptionsResponse,
	RuntimeSecretProviderId,
	RuntimeSecretsSaveRequest,
	RuntimeSecretsSettings,
	RuntimeSecretTestResponse,
} from "@/runtime/types";

export async function fetchSecretsSettings(): Promise<RuntimeSecretsSettings> {
	return await getRuntimeTrpcClient(null).secrets.getSettings.query();
}

export async function saveSecretsSettings(input: RuntimeSecretsSaveRequest): Promise<RuntimeSecretsSettings> {
	return await getRuntimeTrpcClient(null).secrets.saveSettings.mutate(input);
}

export async function testSecretByName(name: string): Promise<RuntimeSecretTestResponse> {
	return await getRuntimeTrpcClient(null).secrets.test.mutate({ name });
}

export async function fetchSecretOptions(provider: RuntimeSecretProviderId): Promise<RuntimeSecretOptionsResponse> {
	return await getRuntimeTrpcClient(null).secrets.listOptions.query({ provider });
}
