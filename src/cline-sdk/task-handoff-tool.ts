// The `task_handoff` tool: filing work in another project as one call that reports links.
//
// It exists because the alternative is a shell command whose only output is JSON that the model
// has to re-type into prose, and because a handoff is the one cross-project move that keeps the
// other project's history intact. The tool runs inside Kanban, creates the task through the same
// guards as `kanban task handoff`, starts it when the project's policy says so, and returns one
// link per task for the widget and for the user.
import { resolve } from "node:path";
import type { AgentTool } from "@clinebot/shared";

import { buildHandoffPrompt, formatHandoffBriefError, validateHandoffBrief } from "../core/task-handoff-brief";
import {
	DEFAULT_HANDOFF_AUTO_START,
	DEFAULT_HANDOFF_MAX_TASKS_PER_CALL,
	findWorkspaceIdForRepoPath,
	readLinkedProjectHandoffSettings,
} from "../workspace/linked-project-links";
import { type CreatedTask, createTask, resolveWorkspaceRepoPath } from "../workspace/task-board-client";
import { writeTaskHandoff } from "../workspace/task-handoffs";
import { startTaskInProject } from "../workspace/task-start";

export const TASK_HANDOFF_TOOL_NAME = "task_handoff";

/** Without auto-start nothing is spawned, so the only bound is abuse of one call. */
const MAX_TASKS_WITHOUT_AUTO_START = 10;

export const TASK_HANDOFF_TOOL_DESCRIPTION = `File a follow-up task in another project that this one cannot finish without.

Use it instead of "kanban task handoff" in a shell when you have this tool. It creates the task, links it back to this one, starts it when this project's policy says so, and returns a link for every task - give those links to the user.

Before calling it:
- A handoff is not a summary. Every task needs the six brief sections (Goal, Decisions already made, Scope here, Out of scope, Contract, Acceptance). An incomplete brief creates nothing and comes back with a skeleton to fill in.
- Hand off only when the work genuinely belongs in a separate task in another project. A project that is linked to this one is normally worked in place through a granted checkout; a hand-made clone or checkout inside this worktree is never the alternative.
- A handoff to a project that is **not** linked needs the user's explicit go-ahead. Name the project and ask once; do not file it on your own initiative.
- Leave autoStart unset: it follows this project's Linked projects setting (on by default). Set it only when the user asked for the opposite for this handoff - false when they said not to start it, true when their setting is off but they asked you to start it anyway.

Returns, per task: id, project, title, an opening link, whether it was auto-started and why not when it was not.`;

export const TASK_HANDOFF_TOOL_INPUT_SCHEMA: Record<string, unknown> = {
	type: "object",
	properties: {
		tasks: {
			type: "array",
			minItems: 1,
			items: {
				type: "object",
				properties: {
					projectPath: {
						type: "string",
						description:
							"Target project: absolute, or relative to this worktree. It must already be registered in Kanban.",
					},
					title: { type: "string", description: "Follow-up task title. Defaults to one derived from the brief." },
					brief: {
						type: "string",
						description:
							"The brief, with the sections Goal, Decisions already made, Scope here, Out of scope, Contract and Acceptance.",
					},
					baseRef: {
						type: "string",
						description: "Base branch for the follow-up. Defaults to the target project's.",
					},
				},
				required: ["projectPath", "brief"],
				additionalProperties: false,
			},
		},
		autoStart: {
			type: "boolean",
			description:
				"Omit to follow this project's Linked projects setting. Only set it when the user explicitly asked for the opposite.",
		},
	},
	required: ["tasks"],
	additionalProperties: false,
};

export interface TaskHandoffToolTaskInput {
	projectPath: string;
	title?: string;
	brief: string;
	baseRef?: string;
}

export interface TaskHandoffToolInput {
	tasks: TaskHandoffToolTaskInput[];
	autoStart?: boolean;
}

function readString(record: Record<string, unknown>, key: string): string {
	return typeof record[key] === "string" ? (record[key] as string).trim() : "";
}

/** Validates the shape and every brief before anything is created. */
export function parseTaskHandoffToolInput(raw: unknown): TaskHandoffToolInput {
	const record = (raw ?? {}) as Record<string, unknown>;
	const rawTasks = Array.isArray(record.tasks) ? record.tasks : [];
	if (rawTasks.length === 0) {
		throw new Error('task_handoff needs at least one task in "tasks".');
	}
	const tasks = rawTasks.map((entry, index) => {
		const task = (entry ?? {}) as Record<string, unknown>;
		const projectPath = readString(task, "projectPath");
		const brief = typeof task.brief === "string" ? task.brief : "";
		if (!projectPath) {
			throw new Error(`task_handoff: task ${index + 1} needs a "projectPath".`);
		}
		const validation = validateHandoffBrief(brief);
		if (!validation.ok) {
			throw new Error(formatHandoffBriefError(validation, `task_handoff task ${index + 1}`));
		}
		const title = readString(task, "title");
		const baseRef = readString(task, "baseRef");
		return {
			projectPath,
			brief,
			...(title ? { title } : {}),
			...(baseRef ? { baseRef } : {}),
		};
	});
	return {
		tasks,
		...(record.autoStart === true || record.autoStart === false ? { autoStart: record.autoStart } : {}),
	};
}

export interface CreatedHandoffTask {
	taskId: string;
	projectId: string;
	projectName: string;
	projectPath: string;
	title: string;
	url: string;
	autoStart: boolean;
	started: boolean;
	startError?: string;
	/** Present when the cross-project edge could not be recorded; the task still exists. */
	linkBackError?: string;
}

export interface TaskHandoffToolResult {
	ok: boolean;
	/** The task that filed these handoffs; the widget registers its targets with it. */
	originTaskId: string;
	/** The policy that applied to this call, and whether it came from the project or the call. */
	autoStart: boolean;
	autoStartSource: "project" | "override";
	tasks: CreatedHandoffTask[];
	error?: string;
}

export interface CreateTaskHandoffToolOptions {
	/** The task filing the handoff. */
	taskId: string;
	/** Its worktree (the agent's cwd); target paths resolve against it. */
	worktreePath: string;
	/** Main checkout of the origin project, which owns the handoff policy. */
	repoPath: string;
	/** Injectable for tests. */
	create?: typeof createTask;
	resolveTargetRepoPath?: (projectPath: string, cwd: string) => Promise<string>;
	start?: typeof startTaskInProject;
	loadPolicy?: (workspaceId: string) => Promise<{ autoStart: boolean; maxTasksPerCall: number }>;
	findOriginWorkspaceId?: (repoPath: string) => Promise<string | null>;
	writeHandoff?: typeof writeTaskHandoff;
}

export function createTaskHandoffTool(options: CreateTaskHandoffToolOptions): AgentTool {
	const create = options.create ?? createTask;
	const resolveTarget =
		options.resolveTargetRepoPath ?? ((path: string, cwd: string) => resolveWorkspaceRepoPath(path, cwd));
	const start = options.start ?? startTaskInProject;
	const loadPolicy = options.loadPolicy ?? readLinkedProjectHandoffSettings;
	const findOriginWorkspaceId = options.findOriginWorkspaceId ?? findWorkspaceIdForRepoPath;
	const writeHandoff = options.writeHandoff ?? writeTaskHandoff;

	return {
		name: TASK_HANDOFF_TOOL_NAME,
		description: TASK_HANDOFF_TOOL_DESCRIPTION,
		inputSchema: TASK_HANDOFF_TOOL_INPUT_SCHEMA,
		// Filing a follow-up does not finish this task: the agent keeps its turn to report the
		// links, which is the one thing the user needs from it.
		execute: async (input: unknown): Promise<TaskHandoffToolResult> => {
			const parsed = parseTaskHandoffToolInput(input);
			const originWorkspaceId = await findOriginWorkspaceId(options.repoPath);
			const policy = originWorkspaceId
				? await loadPolicy(originWorkspaceId)
				: { autoStart: DEFAULT_HANDOFF_AUTO_START, maxTasksPerCall: DEFAULT_HANDOFF_MAX_TASKS_PER_CALL };
			const autoStart = parsed.autoStart ?? policy.autoStart;
			const autoStartSource: TaskHandoffToolResult["autoStartSource"] =
				parsed.autoStart === undefined ? "project" : "override";
			const cap = autoStart ? policy.maxTasksPerCall : MAX_TASKS_WITHOUT_AUTO_START;
			if (parsed.tasks.length > cap) {
				throw new Error(
					autoStart
						? `task_handoff: this project starts at most ${cap} handed-off tasks per call, and ${parsed.tasks.length} were given. Split the call, or file them with autoStart false if the user wants them all now.`
						: `task_handoff: at most ${cap} tasks per call. Split the call.`,
				);
			}

			const created: CreatedHandoffTask[] = [];
			for (const task of parsed.tasks) {
				const targetRepoPath = await resolveTarget(task.projectPath, options.worktreePath);
				if (resolve(targetRepoPath) === resolve(options.repoPath)) {
					throw new Error(
						`task_handoff: "${targetRepoPath}" is this same project. A handoff is for a different project - a task here is "kanban task create".`,
					);
				}
				let followUp: CreatedTask;
				try {
					followUp = await create({
						cwd: options.worktreePath,
						title: task.title,
						prompt: buildHandoffPrompt({
							brief: task.brief,
							originTaskId: options.taskId,
							originProjectPath: options.repoPath,
						}),
						projectPath: targetRepoPath,
						baseRef: task.baseRef,
						requireRegistered: true,
					});
				} catch (error) {
					// Report what exists instead of throwing the batch away: the user has to know
					// which tasks were filed.
					return {
						ok: false,
						originTaskId: options.taskId,
						autoStart,
						autoStartSource,
						tasks: created,
						error: error instanceof Error ? error.message : String(error),
					};
				}
				let linkBackError: string | null = null;
				try {
					await writeHandoff({
						originTaskId: options.taskId,
						originProjectPath: options.repoPath,
						targetTaskId: followUp.id,
						targetProjectPath: targetRepoPath,
						createdAt: Date.now(),
					});
				} catch (error) {
					linkBackError = error instanceof Error ? error.message : String(error);
				}
				let started = false;
				let startError: string | undefined;
				if (autoStart) {
					try {
						await start({ cwd: options.worktreePath, taskId: followUp.id, projectPath: targetRepoPath });
						started = true;
					} catch (error) {
						startError = error instanceof Error ? error.message : String(error);
					}
				}
				created.push({
					taskId: followUp.id,
					projectId: followUp.projectId,
					projectName: followUp.projectName,
					projectPath: targetRepoPath,
					title: followUp.title,
					url: followUp.url,
					autoStart,
					started,
					...(startError ? { startError } : {}),
					...(linkBackError ? { linkBackError } : {}),
				});
			}

			return { ok: true, originTaskId: options.taskId, autoStart, autoStartSource, tasks: created };
		},
	};
}
