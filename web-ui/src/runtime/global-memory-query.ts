// Browser-side query helpers for machine-wide global memory.
//
// Global memory describes this machine, so nothing here is workspace-scoped
// except the two operations that touch a repository: distilling into
// `.clinerules`, and appending to it.
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import type {
	RuntimeArchiveCompactResponse,
	RuntimeArchivePolicy,
	RuntimeArchivePolicySaveRequest,
	RuntimeArchivePruneResponse,
	RuntimeArchiveWorkspaceStats,
	RuntimeClineRulesAppendResponse,
	RuntimeGlobalDistillResponse,
	RuntimeGlobalMemoryJobResponse,
	RuntimeGlobalMemoryResponse,
	RuntimeGlobalMemorySettingsSaveRequest,
	RuntimeGlobalShorthandSaveResult,
} from "@/runtime/types";

export async function fetchGlobalMemory(): Promise<RuntimeGlobalMemoryResponse> {
	return await getRuntimeTrpcClient(null).memory.global.get.query();
}

export async function saveGlobalMemoryContent(content: string): Promise<RuntimeGlobalMemoryResponse> {
	return await getRuntimeTrpcClient(null).memory.global.save.mutate({ content });
}

export async function saveGlobalMemorySettings(
	input: RuntimeGlobalMemorySettingsSaveRequest,
): Promise<RuntimeGlobalMemoryResponse> {
	return await getRuntimeTrpcClient(null).memory.global.saveSettings.mutate(input);
}

export async function setGlobalShorthand(
	project: string,
	shorthand: string,
	force = false,
): Promise<RuntimeGlobalShorthandSaveResult> {
	return await getRuntimeTrpcClient(null).memory.global.setShorthand.mutate({
		project,
		shorthand,
		force,
	});
}

export async function removeGlobalShorthand(shorthand: string): Promise<RuntimeGlobalMemoryResponse> {
	return await getRuntimeTrpcClient(null).memory.global.removeShorthand.mutate({ shorthand });
}

export async function consolidateGlobalMemory(): Promise<RuntimeGlobalMemoryJobResponse> {
	return await getRuntimeTrpcClient(null).memory.global.consolidate.mutate();
}

export async function compactGlobalMemory(): Promise<RuntimeGlobalMemoryJobResponse> {
	return await getRuntimeTrpcClient(null).memory.global.compact.mutate();
}

/** A proposal only: nothing is written until the user appends it. */
export async function distillGlobalMemory(workspaceId: string | null): Promise<RuntimeGlobalDistillResponse> {
	return await getRuntimeTrpcClient(workspaceId).memory.global.distill.mutate();
}

export async function appendRulesToClineRules(
	workspaceId: string | null,
	rules: string,
): Promise<RuntimeClineRulesAppendResponse> {
	return await getRuntimeTrpcClient(workspaceId).memory.global.appendRules.mutate({ rules });
}

export async function fetchArchiveStats(workspaceId: string | null): Promise<RuntimeArchiveWorkspaceStats> {
	return await getRuntimeTrpcClient(workspaceId).memory.archive.stats.query();
}

export async function fetchArchivePolicy(): Promise<RuntimeArchivePolicy> {
	return await getRuntimeTrpcClient(null).memory.archive.getPolicy.query();
}

export async function saveArchivePolicy(input: RuntimeArchivePolicySaveRequest): Promise<RuntimeArchivePolicy> {
	return await getRuntimeTrpcClient(null).memory.archive.savePolicy.mutate(input);
}

export interface ArchiveActionInput {
	olderThanDays: number;
	apply: boolean;
}

export async function pruneArchive(
	workspaceId: string | null,
	input: ArchiveActionInput,
): Promise<RuntimeArchivePruneResponse> {
	return await getRuntimeTrpcClient(workspaceId).memory.archive.prune.mutate(input);
}

export async function compactArchive(
	workspaceId: string | null,
	input: ArchiveActionInput,
): Promise<RuntimeArchiveCompactResponse> {
	return await getRuntimeTrpcClient(workspaceId).memory.archive.compact.mutate(input);
}
