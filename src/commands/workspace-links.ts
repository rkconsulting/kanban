// `kanban workspace links …` — the project-level half of granted checkouts.
//
// A link says "these two projects belong together". Creating one is a permission decision, so
// this command refuses to run without `--user-approved`: the flag is the agent's own checkpoint
// that the user asked for the link in this conversation, which is as much as a CLI can enforce.
// Removing a link is deliberately not offered here — only the user removes one, from Kanban's
// Linked projects dialog.
import { resolve } from "node:path";
import type { Command } from "commander";

import type {
	RuntimeLinkedProjectsResponse,
	RuntimeProjectSummary,
	RuntimeProjectsResponse,
} from "../core/api-contract";
import { loadWorkspaceContext } from "../state/workspace-state";

/** Only the calls this file makes, so the CLI stays independent of the tRPC client type. */
export interface WorkspaceLinkClient {
	projects: { list: { query: () => Promise<RuntimeProjectsResponse> } };
	workspace: {
		getLinkedProjects: { query: () => Promise<RuntimeLinkedProjectsResponse> };
		saveLinkedProjects: {
			mutate: (input: {
				links: Array<{ projectId: string; label?: string }>;
			}) => Promise<RuntimeLinkedProjectsResponse>;
		};
	};
}

export interface WorkspaceLinkCommandDeps {
	runCommand: (handler: () => Promise<Record<string, unknown>>) => Promise<void>;
	createRuntimeTrpcClient: (workspaceId: string) => WorkspaceLinkClient;
}

interface ProjectCommandOptions {
	projectPath?: string;
	label?: string;
	userApproved?: boolean;
}

async function resolveProjectScope(options: ProjectCommandOptions, cwd: string) {
	const basePath = options.projectPath?.trim() || cwd;
	const context = await loadWorkspaceContext(basePath, { autoCreateIfMissing: false });
	return { workspaceId: context.workspaceId, repoPath: context.repoPath };
}

/**
 * Resolve a project from a name, path or id.
 *
 * Agents are told the folder name, users tend to paste a path, and the UI speaks ids — all
 * three land here, so a follow-up command works whichever one the conversation used.
 */
export function resolveRegisteredProject(
	projects: RuntimeProjectSummary[],
	query: string,
	selfWorkspaceId: string,
): RuntimeProjectSummary {
	const wanted = query.trim();
	const wantedPath = resolve(wanted);
	const match =
		projects.find((project) => project.id === wanted) ??
		projects.find((project) => resolve(project.path) === wantedPath) ??
		projects.find((project) => project.name === wanted) ??
		projects.find((project) => project.name === wanted.replace(/\.git$/u, ""));
	if (!match) {
		throw new Error(
			`Unknown project "${query}". Only registered projects can be linked — run \`kanban projects list\` for the names, or add it from Kanban first.`,
		);
	}
	if (match.id === selfWorkspaceId) {
		throw new Error("A project cannot be linked to itself.");
	}
	return match;
}

function requireUserApproval(options: ProjectCommandOptions): void {
	if (options.userApproved) {
		return;
	}
	throw new Error(
		"Refusing to change links without --user-approved. Ask the user first, and pass the flag only when they explicitly asked for the two projects to be connected.",
	);
}

export function registerWorkspaceLinksCommands(workspace: Command, deps: WorkspaceLinkCommandDeps): void {
	workspace
		.command("links")
		.description("Projects linked to this one (machine-local, shared by every task).")
		.option("--project-path <path>", "Project path. Defaults to the current directory.")
		.action(async (options: ProjectCommandOptions) => {
			await deps.runCommand(async () => {
				const scope = await resolveProjectScope(options, process.cwd());
				const client = deps.createRuntimeTrpcClient(scope.workspaceId);
				const response = await client.workspace.getLinkedProjects.query();
				return { ok: true, ...response };
			});
		});

	workspace
		.command("link")
		.description("Link this project to another registered project (needs --user-approved).")
		.argument("<project>", "Registered project: folder name, path, or id.")
		.option("--project-path <path>", "Project path. Defaults to the current directory.")
		.option("--label <label>", "Label for the checkout path. Defaults to the target folder name.")
		.option("--user-approved", "Required: pass only when the user explicitly asked for this link.")
		.action(async (project: string, options: ProjectCommandOptions) => {
			await deps.runCommand(async () => {
				requireUserApproval(options);
				const scope = await resolveProjectScope(options, process.cwd());
				const client = deps.createRuntimeTrpcClient(scope.workspaceId);
				const [registered, existing] = await Promise.all([
					client.projects.list.query(),
					client.workspace.getLinkedProjects.query(),
				]);
				const target = resolveRegisteredProject(registered.projects, project, scope.workspaceId);
				const links = [
					...existing.linkedProjects
						.filter((link) => !link.missing)
						.map((link) => ({ projectId: link.projectId, label: link.label })),
					{ projectId: target.id, ...(options.label?.trim() ? { label: options.label.trim() } : {}) },
				];
				const response = await client.workspace.saveLinkedProjects.mutate({ links });
				return { ok: true, linked: target.name, ...response };
			});
		});
}
