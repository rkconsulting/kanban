// `kanban task handoff` — file a follow-up task in another project, with a brief that is
// validated before the task exists.
//
// The problem this replaces: an agent that needs a change in a sibling repository used to
// compress everything it had learned into one `--prompt "…"` argument, so the next agent
// re-derived the same analysis and re-asked the same questions. Here the brief must carry the
// decisions, and a brief that does not is refused with the exact sections it is missing.
//
// The follow-up is linked back to this task by default: a board dependency cannot cross boards,
// so the edge is recorded locally (`workspace/task-handoffs.ts`) where Kanban can use it to send
// the user to the blocking task and back again.
import type { Command } from "commander";

import { getKanbanRuntimeOrigin } from "../core/runtime-endpoint";
import { buildHandoffPrompt, formatHandoffBriefError, validateHandoffBrief } from "../core/task-handoff-brief";
import { loadWorkspaceContext } from "../state/workspace-state";
import {
	DEFAULT_HANDOFF_AUTO_START,
	findWorkspaceIdForRepoPath,
	readLinkedProjectHandoffSettings,
	resolveLinkedProjectLinks,
} from "../workspace/linked-project-links";
import { createTask, resolveWorkspaceRepoPath } from "../workspace/task-board-client";
import { writeTaskHandoff } from "../workspace/task-handoffs";
import { startTaskInProject } from "../workspace/task-start";
import { readContentInput } from "./content-input";
import { resolveTaskIdFromPath } from "./workspace";

function printJson(payload: unknown): void {
	process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

function toErrorMessage(error: unknown): string {
	if (error instanceof Error && error.message.trim().length > 0) {
		return error.message;
	}
	return String(error);
}

function reject(error: string): void {
	printJson({ ok: false, error });
	process.exitCode = 1;
}

interface HandoffOptions {
	title?: string;
	projectPath?: string;
	project?: string;
	brief?: string;
	briefFile?: string;
	baseRef?: string;
	linkBack?: string | true;
	autoStart?: unknown;
}

/** `--auto-start` alone means on; `--auto-start false` means off; absent follows the project. */
function parseOptionalAutoStart(value: unknown): boolean | undefined {
	if (value === undefined) {
		return undefined;
	}
	if (value === true || value === false) {
		return value;
	}
	if (typeof value !== "string") {
		return undefined;
	}
	const normalized = value.trim().toLowerCase();
	if (normalized === "true" || normalized === "1" || normalized === "yes" || normalized === "on") {
		return true;
	}
	if (normalized === "false" || normalized === "0" || normalized === "no" || normalized === "off") {
		return false;
	}
	throw new Error(`Invalid --auto-start value "${value}". Use true or false.`);
}

/**
 * The project that files a handoff owns its policy, so the default comes from the origin's
 * machine-local settings. An explicit flag is the only way to override it, and the contract says
 * that is for when the user asked for it.
 */
async function resolveAutoStart(override: boolean | undefined, originRepoPath: string): Promise<boolean> {
	if (override !== undefined) {
		return override;
	}
	const workspaceId = await findWorkspaceIdForRepoPath(originRepoPath);
	if (!workspaceId) {
		return DEFAULT_HANDOFF_AUTO_START;
	}
	return (await readLinkedProjectHandoffSettings(workspaceId)).autoStart;
}

const MISSING_BRIEF_MESSAGE = [
	"No brief given. Pass the full brief on stdin so its length is not the problem:",
	"",
	"  kanban task handoff --project-path <path> --brief-file - <<'BRIEF'",
	"  ## Goal",
	"  …",
	"  BRIEF",
	"",
	"`--brief-file <path>` works too. Required sections: Goal, Decisions already made, Scope here, Out of scope, Contract, Acceptance.",
].join("\n");

/** `--link-back` defaults to the task this command runs in; `none` records no edge. */
function resolveLinkBackTaskId(option: string | true | undefined, originTaskId: string): string | null {
	if (option === "none" || option === "false") {
		return null;
	}
	if (option === undefined || option === true) {
		return originTaskId;
	}
	const explicit = option.trim();
	return !explicit || explicit === "auto" ? originTaskId : explicit;
}

export async function runTaskHandoff(input: { cwd: string; options: HandoffOptions }): Promise<void> {
	const options = input.options;
	const originTaskId = resolveTaskIdFromPath(input.cwd);
	if (!originTaskId) {
		reject(
			"A handoff is filed from inside a task worktree, so Kanban knows which task the follow-up belongs to. Run this from the task worktree, or use `kanban task create --project-path <path>` for a standalone task.",
		);
		return;
	}

	try {
		const briefSource = options.briefFile?.trim() || (options.brief !== undefined ? "--brief" : "");
		if (!briefSource) {
			if (process.stdin.isTTY) {
				reject(MISSING_BRIEF_MESSAGE);
				return;
			}
		}

		const brief = await readContentInput({ text: options.brief, file: options.briefFile });
		const validation = validateHandoffBrief(brief);
		if (!validation.ok) {
			reject(formatHandoffBriefError(validation, briefSource || "stdin"));
			return;
		}

		const targetInput = (options.projectPath ?? options.project ?? "").trim();
		if (!targetInput) {
			reject(
				"A handoff needs the project the follow-up belongs to. Pass `--project-path <path>` (absolute, or relative to this worktree).",
			);
			return;
		}

		const originRepoPath = (await loadWorkspaceContext(input.cwd, { autoCreateIfMissing: false })).repoPath;
		const targetRepoPath = await resolveWorkspaceRepoPath(targetInput, input.cwd);
		if (targetRepoPath === originRepoPath) {
			reject(
				`\`${targetRepoPath}\` is this same project. A handoff is for a different project - use \`kanban task create --prompt …\` for a task here.`,
			);
			return;
		}

		const created = await createTask({
			cwd: input.cwd,
			title: options.title,
			prompt: buildHandoffPrompt({ brief, originTaskId, originProjectPath: originRepoPath }),
			projectPath: targetRepoPath,
			baseRef: options.baseRef,
		});

		const linkBackTaskId = resolveLinkBackTaskId(options.linkBack, originTaskId);
		let linkBack: { ok: boolean; error?: string } | null = null;
		if (linkBackTaskId) {
			try {
				await writeTaskHandoff({
					originTaskId: linkBackTaskId,
					originProjectPath: originRepoPath,
					targetTaskId: created.id,
					targetProjectPath: targetRepoPath,
					createdAt: Date.now(),
				});
				linkBack = { ok: true };
			} catch (error) {
				// The follow-up exists; only the cross-project edge failed. Say so rather than
				// reporting a clean handoff that Kanban cannot follow.
				linkBack = { ok: false, error: toErrorMessage(error) };
			}
		}

		const originWorkspaceId = await findWorkspaceIdForRepoPath(originRepoPath);
		const linkedTarget = originWorkspaceId
			? (await resolveLinkedProjectLinks(originWorkspaceId)).find((link) => link.projectId === created.projectId)
			: undefined;
		const autoStart = await resolveAutoStart(parseOptionalAutoStart(options.autoStart), originRepoPath);
		let start: { started: boolean; error?: string } = { started: false };
		if (autoStart) {
			try {
				await startTaskInProject({ cwd: input.cwd, taskId: created.id, projectPath: targetRepoPath });
				start = { started: true };
			} catch (error) {
				// The task exists and stays in Backlog, so a failed start is a report, not a
				// failed handoff. Its link is still the way in.
				start = { started: false, error: toErrorMessage(error) };
			}
		}

		const startLine = start.started
			? `It was started automatically; watch it from the link.`
			: autoStart
				? `Starting it automatically failed (${start.error ?? "unknown error"}); open the link to start it by hand.`
				: `Auto-start is off for this project, so open the link to start it when you are ready.`;
		const linkedLine = linkedTarget
			? ` Note: \`${linkedTarget.label}\` is linked to this project. A linked project is normally worked in place through a granted checkout; only the fact that the user asked for a separate task makes this handoff right.`
			: "";

		printJson({
			ok: true,
			origin: { taskId: linkBackTaskId ?? originTaskId, projectPath: originRepoPath },
			task: created,
			linkBack,
			targetIsLinked: Boolean(linkedTarget),
			autoStart,
			start,
			next: [
				`Give the user this link: ${created.url}`,
				linkBack?.ok
					? `When it lands, Kanban sends the user back to task ${linkBackTaskId} to continue there.`
					: `It is not linked back to this task, so follow it up from that project's board.`,
				startLine,
				linkedLine,
			]
				.filter((line) => line.length > 0)
				.join(" "),
		});
	} catch (error) {
		reject(`Task handoff failed at ${getKanbanRuntimeOrigin()}: ${toErrorMessage(error)}`);
	}
}

export function registerTaskHandoffCommand(task: Command): void {
	task
		.command("handoff")
		.description(
			"File a validated follow-up task in another project and link it back to this one. The brief must carry the decisions already made; an incomplete brief is refused.",
		)
		.option("--project-path <path>", "Project the follow-up belongs to. Required unless --project is given.")
		.option("--project <path>", "Alias for --project-path.")
		.option("--title <text>", "Follow-up task title. Defaults to one derived from the brief.")
		.option("--brief-file <path>", "Read the brief from a file, or - for stdin.")
		.option("--brief <text>", "Inline brief. Prefer --brief-file - for anything longer than a sentence.")
		.option("--base-ref <branch>", "Base branch for the follow-up. Defaults to the target project's.")
		.option(
			"--auto-start [value]",
			"Start the follow-up task now (true|false). Defaults to this project's Linked projects setting.",
		)
		.option(
			"--link-back [taskId]",
			"Record that this handoff blocks a task. Defaults to the task this command runs in; 'none' records nothing.",
		)
		.addHelpText(
			"after",
			[
				"",
				"Required brief sections: Goal, Decisions already made, Scope here, Out of scope, Contract, Acceptance.",
				"A missing section is refused with the skeleton to fill in, so a thin brief never becomes a task.",
				"",
			].join("\n"),
		)
		.action(async (options: HandoffOptions) => {
			await runTaskHandoff({ cwd: process.cwd(), options });
		});
}
