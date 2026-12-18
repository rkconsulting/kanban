// Runtime plumbing shared by the `kanban task …` subcommands and the `task_handoff` tool.
//
// It lives in `workspace/` rather than `commands/` because the native Cline agent's tool runs
// inside the same runtime process and must create tasks through the same guards as the CLI
// (`projects.add` refuses Kanban worktrees, nesting and project-owned paths). Extracting it here
// keeps one creation path instead of a second, laxer one behind the tool.
import { basename } from "node:path";

import { createTRPCProxyClient, httpBatchLink } from "@trpc/client";

import type {
	RuntimeAgentId,
	RuntimeBoardCard,
	RuntimeTaskClineSettings,
	RuntimeWorkspaceStateResponse,
} from "../core/api-contract";
import { buildKanbanRuntimeUrl, getKanbanRuntimeOrigin, getRuntimeFetch } from "../core/runtime-endpoint";
import { addTaskToColumn } from "../core/task-board-mutations";
import { buildTaskDeepLink } from "../core/task-deep-link";
import { resolveProjectInputPath } from "../projects/project-path";
import { loadWorkspaceContext, mutateWorkspaceState } from "../state/workspace-state";
import type { RuntimeAppRouter } from "../trpc/app-router";

export interface RuntimeWorkspaceMutationResult<T> {
	board: RuntimeWorkspaceStateResponse["board"];
	value: T;
}

export function createRuntimeTrpcClient(workspaceId: string | null) {
	return createTRPCProxyClient<RuntimeAppRouter>({
		links: [
			httpBatchLink({
				url: buildKanbanRuntimeUrl("/api/trpc"),
				headers: () => (workspaceId ? { "x-kanban-workspace-id": workspaceId } : {}),
				fetch: async (url, options) => {
					const runtimeFetch = await getRuntimeFetch();
					return runtimeFetch(url, options);
				},
			}),
		],
	});
}

export async function resolveRuntimeWorkspace(
	projectPath: string | undefined,
	cwd: string,
	options: { autoCreateIfMissing?: boolean } = {},
) {
	const normalizedProjectPath = (projectPath ?? "").trim();
	const resolvedPath = normalizedProjectPath ? resolveProjectInputPath(normalizedProjectPath, cwd) : cwd;
	try {
		return await loadWorkspaceContext(resolvedPath, {
			autoCreateIfMissing: options.autoCreateIfMissing ?? true,
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		// A target that is not a repository yet is the "I meant to create a project" case, and the
		// bare git error does not tell the caller what to run instead.
		if (message.includes("No git repository detected")) {
			throw new Error(`${message}. Create and register a new project with: kanban project create ${resolvedPath}`);
		}
		throw error;
	}
}

export async function resolveWorkspaceRepoPath(
	projectPath: string | undefined,
	cwd: string,
	options: { autoCreateIfMissing?: boolean } = {},
): Promise<string> {
	const workspace = await resolveRuntimeWorkspace(projectPath, cwd, options);
	return workspace.repoPath;
}

export async function ensureRuntimeWorkspace(workspaceRepoPath: string): Promise<string> {
	return (await ensureRuntimeWorkspaceProject(workspaceRepoPath)).projectId;
}

/**
 * Register the project if needed and report its identity.
 *
 * `projects.add` is the only writer that applies the project guards (no Kanban worktrees, no
 * nesting, no path owned by another project), so a caller that needs a project id goes through it
 * rather than minting an index entry by hand.
 */
export async function ensureRuntimeWorkspaceProject(
	workspaceRepoPath: string,
): Promise<{ projectId: string; projectName: string }> {
	const runtimeClient = createRuntimeTrpcClient(null);
	const added = await runtimeClient.projects.add.mutate({
		path: workspaceRepoPath,
	});
	if (!added.ok || !added.project) {
		throw new Error(added.error ?? `Could not register project ${workspaceRepoPath} in Kanban runtime.`);
	}
	return { projectId: added.project.id, projectName: added.project.name };
}

export async function notifyRuntimeWorkspaceStateUpdated(
	runtimeClient: ReturnType<typeof createRuntimeTrpcClient>,
): Promise<void> {
	await runtimeClient.workspace.notifyStateUpdated.mutate().catch(() => null);
}

export async function updateRuntimeWorkspaceState<T>(
	runtimeClient: ReturnType<typeof createRuntimeTrpcClient>,
	workspaceRepoPath: string,
	mutate: (state: RuntimeWorkspaceStateResponse) => RuntimeWorkspaceMutationResult<T>,
): Promise<T> {
	const mutationResponse = await mutateWorkspaceState(workspaceRepoPath, (state) => {
		const mutation = mutate(state);
		return {
			board: mutation.board,
			value: mutation.value,
		};
	});

	if (mutationResponse.saved) {
		await notifyRuntimeWorkspaceStateUpdated(runtimeClient);
	}

	return mutationResponse.value;
}

/**
 * Branch a new task starts from: the project's stored default when it still exists, otherwise the
 * checkout's current branch. A stored default that names a deleted branch is ignored rather than
 * handed to `git worktree add`.
 */
function resolveTaskBaseRef(state: RuntimeWorkspaceStateResponse, defaultBaseRef: string | null): string {
	if (defaultBaseRef && state.git.branches.includes(defaultBaseRef)) {
		return defaultBaseRef;
	}
	return state.git.currentBranch ?? state.git.defaultBranch ?? state.git.branches[0] ?? "";
}

/** The project's stored default base ref, or null when the runtime cannot tell us. */
async function fetchProjectDefaultBaseRef(
	runtimeClient: ReturnType<typeof createRuntimeTrpcClient>,
): Promise<string | null> {
	try {
		const config = await runtimeClient.runtime.getConfig.query();
		return config.defaultBaseRef;
	} catch {
		return null;
	}
}

export interface CreatedTask {
	id: string;
	column: "backlog";
	workspacePath: string;
	/** Project (runtime workspace) the task belongs to, and its display name. */
	projectId: string;
	projectName: string;
	/** Opens the task in the web UI; navigation only, never a side effect. */
	url: string;
	title: string;
	prompt: string;
	baseRef: string;
	startInPlanMode: boolean;
	autoReviewEnabled: boolean;
	autoReviewMode: "commit" | "pr";
	agentId?: RuntimeAgentId;
	clineSettings?: RuntimeTaskClineSettings;
}

/** The project must already be registered; used by the agent's handoff tool. */
async function requireRegisteredProject(
	workspaceRepoPath: string,
): Promise<{ projectId: string; projectName: string }> {
	const context = await loadWorkspaceContext(workspaceRepoPath, { autoCreateIfMissing: false });
	return { projectId: context.workspaceId, projectName: basename(workspaceRepoPath) };
}

export interface CreateTaskInput {
	cwd: string;
	title?: string;
	prompt: string;
	projectPath?: string;
	baseRef?: string;
	startInPlanMode?: boolean;
	autoReviewEnabled?: boolean;
	autoReviewMode?: "commit" | "pr";
	agentId?: RuntimeAgentId;
	clineSettings?: RuntimeTaskClineSettings;
	/**
	 * Refuse a project Kanban does not know instead of registering it. The agent's handoff tool
	 * sets this: a handoff files work into an existing project, and minting one as a side effect
	 * is how a stray folder becomes a board.
	 */
	requireRegistered?: boolean;
}

/** Create a backlog task and return it in the shape the CLI reports. */
export async function createTask(input: CreateTaskInput): Promise<CreatedTask> {
	const workspaceRepoPath = await resolveWorkspaceRepoPath(input.projectPath, input.cwd, {
		autoCreateIfMissing: input.requireRegistered !== true,
	});
	const project =
		input.requireRegistered === true
			? await requireRegisteredProject(workspaceRepoPath)
			: await ensureRuntimeWorkspaceProject(workspaceRepoPath);
	const workspaceId = project.projectId;
	const runtimeClient = createRuntimeTrpcClient(workspaceId);
	const projectDefaultBaseRef = await fetchProjectDefaultBaseRef(runtimeClient);
	const created: RuntimeBoardCard = await updateRuntimeWorkspaceState(runtimeClient, workspaceRepoPath, (state) => {
		const resolvedBaseRef = (input.baseRef ?? "").trim() || resolveTaskBaseRef(state, projectDefaultBaseRef);
		if (!resolvedBaseRef) {
			throw new Error("Could not determine task base branch for this workspace.");
		}
		const result = addTaskToColumn(
			state.board,
			"backlog",
			{
				title: input.title,
				prompt: input.prompt,
				startInPlanMode: input.startInPlanMode,
				autoReviewEnabled: input.autoReviewEnabled,
				autoReviewMode: input.autoReviewMode,
				agentId: input.agentId,
				clineSettings: input.clineSettings,
				baseRef: resolvedBaseRef,
			},
			() => globalThis.crypto.randomUUID(),
		);
		return {
			board: result.board,
			value: result.task,
		};
	});

	return {
		id: created.id,
		column: "backlog",
		workspacePath: workspaceRepoPath,
		projectId: project.projectId,
		projectName: project.projectName,
		url: buildTaskDeepLink({
			origin: getKanbanRuntimeOrigin(),
			projectId: project.projectId,
			taskId: created.id,
		}),
		title: created.title ?? created.id,
		prompt: created.prompt,
		baseRef: created.baseRef,
		startInPlanMode: created.startInPlanMode,
		autoReviewEnabled: created.autoReviewEnabled === true,
		autoReviewMode: created.autoReviewMode ?? "commit",
		...(created.agentId ? { agentId: created.agentId } : {}),
		...(created.clineSettings !== undefined ? { clineSettings: created.clineSettings } : {}),
	};
}
