// `kanban project create` — create a project Kanban owns: the folder, its git repository, and its
// registration, in one command.
//
// The CLI had no project command, so an agent asked to "create a project" could only run `mkdir`
// and `git init` by hand and then discover that registration requires an existing git repository —
// or, worse, that a folder inside another repository resolves to the outer checkout. Creation is
// Kanban's job for the same reason landing is: Kanban owns the guards (the configured new-projects
// location, no nesting inside an existing project, no Kanban worktree).
import type { Command } from "commander";

import { getKanbanRuntimeOrigin } from "../core/runtime-endpoint";
import { loadNewProjectSettings } from "../projects/new-project-settings";
import { resolveProjectCreateTarget } from "../projects/project-creation";
import { createRuntimeTrpcClient } from "../workspace/task-board-client";
import { fail, printJson, toErrorMessage } from "./command-output";

export async function runProjectCreate(input: { cwd: string; target: string }): Promise<void> {
	try {
		// Read the setting here so a bare name resolves to an absolute path before it is sent: the
		// runtime resolves a relative `path` against its active project, which is not where the
		// caller is standing.
		const settings = loadNewProjectSettings();
		const resolution = resolveProjectCreateTarget({
			argument: input.target,
			cwd: input.cwd,
			root: settings.root,
		});
		if (!resolution.ok) {
			fail(resolution.error);
			return;
		}

		const runtimeClient = createRuntimeTrpcClient(null);
		const response = await runtimeClient.projects.add.mutate({
			path: resolution.path,
			createIfMissing: true,
			initializeGit: true,
		});
		if (!response.ok || !response.project) {
			fail(response.error ?? `Could not create project ${resolution.path}.`);
			return;
		}

		printJson({
			ok: true,
			project: response.project,
			next: `File the work into it with: kanban task handoff --project-path ${response.project.path} --brief-file -`,
		});
	} catch (error) {
		fail(`Project create failed at ${getKanbanRuntimeOrigin()}: ${toErrorMessage(error)}`);
	}
}

export function registerProjectCommand(program: Command): void {
	const project = program.command("project").alias("projects").description("Create projects Kanban owns.");
	project
		.command("create")
		.description(
			"Create a project folder, initialize git with an initial commit, and register it in Kanban. A bare name is created under the configured new-projects location (Settings -> General).",
		)
		.argument("<name|path>", "Project name, or an absolute path (or ~/...) for the project folder.")
		.action(async (target: string) => {
			await runProjectCreate({ cwd: process.cwd(), target });
		});
}
