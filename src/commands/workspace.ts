// `kanban workspace checkouts ...` manages the granted checkouts of a task.
//
// This is the command the worktree contract points an agent at: it reports which extra
// repositories the task owns and publishes them without the agent running git in a
// repository it only half understands.
import { createTRPCProxyClient, httpBatchLink } from "@trpc/client";
import type { Command } from "commander";

import { buildKanbanRuntimeUrl, getKanbanRuntimeOrigin, getRuntimeFetch } from "../core/runtime-endpoint";
import { loadWorkspaceContext } from "../state/workspace-state";
import type { RuntimeAppRouter } from "../trpc/app-router";
import { getTaskWorktreesRootPath, isTaskWorktreePath } from "../workspace/kanban-worktree-roots";
import { resolveLinkedCheckoutWorktreePath } from "../workspace/linked-checkout-paths";
import { registerWorkspaceLinksCommands } from "./workspace-links";

type JsonRecord = Record<string, unknown>;

function printJson(payload: unknown): void {
	process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

async function runCommand(handler: () => Promise<JsonRecord>): Promise<void> {
	try {
		printJson(await handler());
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		printJson({ ok: false, error: `Workspace command failed at ${getKanbanRuntimeOrigin()}: ${message}` });
		process.exitCode = 1;
	}
}

/**
 * Task id from the shape of a Kanban-owned path.
 *
 * A task worktree is `~/.cline/worktrees/<taskId>/<repo>`, and a granted checkout lives
 * three levels inside it, so the running task can be identified from the cwd alone. That is
 * what lets the contract tell an agent to just run the command.
 */
export function resolveTaskIdFromPath(candidatePath: string): string | null {
	const worktreePath = resolveLinkedCheckoutWorktreePath(candidatePath) ?? candidatePath;
	if (!isTaskWorktreePath(worktreePath)) {
		return null;
	}
	const root = getTaskWorktreesRootPath();
	if (!worktreePath.startsWith(root)) {
		return null;
	}
	const segments = worktreePath.slice(root.length).split(/[\\/]/u).filter(Boolean);
	return segments[0] ?? null;
}

export async function resolveTaskScope(
	options: { task?: string; projectPath?: string },
	cwd: string,
): Promise<{ taskId: string; workspaceId: string }> {
	const explicitTaskId = options.task?.trim();
	const projectPath = options.projectPath?.trim();
	const basePath = projectPath ? projectPath : cwd;
	const taskId = explicitTaskId || resolveTaskIdFromPath(cwd);
	if (!taskId) {
		throw new Error("Cannot tell which task this is. Run this from the task worktree, or pass --task <taskId>.");
	}
	const worktreePath = resolveLinkedCheckoutWorktreePath(basePath) ?? basePath;
	const context = await loadWorkspaceContext(worktreePath, { autoCreateIfMissing: false });
	return { taskId, workspaceId: context.workspaceId };
}

function createRuntimeTrpcClient(workspaceId: string) {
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

interface CheckoutCommandOptions {
	task?: string;
	projectPath?: string;
	userApproved?: boolean;
}

/**
 * Granting is a permission decision, so it needs the user's explicit request.
 *
 * See `workspace-links.ts` — the flag cannot prove the caller asked, so the contract also
 * forbids granting on the agent's own initiative. This is the checkpoint we can enforce.
 */
function requireUserApproval(options: CheckoutCommandOptions): void {
	if (options.userApproved) {
		return;
	}
	throw new Error(
		"Refusing to grant a checkout without --user-approved. Ask the user first, and pass the flag only when they explicitly said yes.",
	);
}

export function registerWorkspaceCommand(program: Command): void {
	const workspace = program
		.command("workspace")
		.description("Inspect and publish the extra repositories a task was granted.");
	const checkouts = workspace
		.command("checkouts")
		.description("Granted checkouts of the current task (Kanban-owned).");
	const shared = (command: Command) =>
		command
			.option("--task <id>", "Task id. Defaults to the task worktree this runs in.")
			.option("--project-path <path>", "Workspace path. Defaults to the current directory.");

	shared(checkouts.command("list")).action(async (options: CheckoutCommandOptions) => {
		await runCommand(async () => {
			const { taskId, workspaceId } = await resolveTaskScope(options, process.cwd());
			const response = await createRuntimeTrpcClient(workspaceId).workspace.getLinkedCheckouts.query({ taskId });
			return { ok: true, ...response };
		});
	});

	shared(checkouts.command("grant"))
		.alias("enable")
		.argument("<label>", "Label of a project linked to this one (see `kanban workspace links`).")
		.option("--user-approved", "Required: pass only when the user explicitly asked for this grant.")
		.action(async (label: string, options: CheckoutCommandOptions) => {
			await runCommand(async () => {
				requireUserApproval(options);
				const { taskId, workspaceId } = await resolveTaskScope(options, process.cwd());
				const response = await createRuntimeTrpcClient(workspaceId).workspace.setLinkedCheckoutEnabled.mutate({
					taskId,
					label,
					enabled: true,
				});
				return { ok: true, ...response };
			});
		});

	// Revoking is deliberately not a CLI verb: only the user removes access, from the UI.

	shared(checkouts.command("publish"))
		.option("--label <label>", "Publish one checkout instead of all of them.")
		.action(async (options: CheckoutCommandOptions & { label?: string }) => {
			await runCommand(async () => {
				const { taskId, workspaceId } = await resolveTaskScope(options, process.cwd());
				const label = options.label?.trim();
				const response = await createRuntimeTrpcClient(workspaceId).workspace.publishLinkedCheckouts.mutate({
					taskId,
					...(label ? { label } : {}),
				});
				return { ...response };
			});
		});

	registerWorkspaceLinksCommands(workspace, { runCommand, createRuntimeTrpcClient });
}
