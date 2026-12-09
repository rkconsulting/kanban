// Shared plumbing for `kanban memory …`.
//
// File-level commands run without a runtime so they work in a plain shell; the
// LLM-backed jobs go through the tRPC proxy because only the runtime has the
// provider settings.
import { createTRPCProxyClient, httpBatchLink } from "@trpc/client";
import { buildKanbanRuntimeUrl, getKanbanRuntimeOrigin, getRuntimeFetch } from "../core/runtime-endpoint";
import { resolveProjectInputPath } from "../projects/project-path";
import { loadWorkspaceContext } from "../state/workspace-state";
import type { RuntimeAppRouter } from "../trpc/app-router";

export type JsonRecord = Record<string, unknown>;

export function printJson(payload: unknown): void {
	process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

/** One error shape for every memory command, so a caller can always parse it. */
export async function runMemoryCommand(handler: () => Promise<JsonRecord>): Promise<void> {
	try {
		printJson(await handler());
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		printJson({ ok: false, error: `Memory command failed at ${getKanbanRuntimeOrigin()}: ${message}` });
		process.exitCode = 1;
	}
}

export function createRuntimeTrpcClient(workspaceId: string) {
	return createTRPCProxyClient<RuntimeAppRouter>({
		links: [
			httpBatchLink({
				url: buildKanbanRuntimeUrl("/api/trpc"),
				headers: () => ({ "x-kanban-workspace-id": workspaceId }),
				fetch: async (url, options) => {
					const runtimeFetch = await getRuntimeFetch();
					return runtimeFetch(url, options);
				},
			}),
		],
	});
}

/** Resolves `--project-path` (or the cwd) to a workspace, creating the entry if needed. */
export async function resolveRepo(
	projectPath: string | undefined,
	cwd: string,
): Promise<{ repoPath: string; workspaceId: string }> {
	const resolvedPath = projectPath?.trim() ? resolveProjectInputPath(projectPath, cwd) : cwd;
	const context = await loadWorkspaceContext(resolvedPath, { autoCreateIfMissing: true });
	return { repoPath: context.repoPath, workspaceId: context.workspaceId };
}
