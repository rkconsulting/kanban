// The `task_land` tool: landing as a Kanban-owned tool call.
//
// The agent's shell kills every command at 30 seconds, and a land runs the repository's
// pre-commit hook for minutes. An `extraTools` handler is executed by the runtime with no such
// budget, so the tool simply does the work: the turn stays parked on the tool call while the chat
// widget shows live progress, and the real result comes back to the model, which can recover from
// a conflict or a failed hook in the same turn instead of guessing from a timeout.
//
// The human-facing sections arrive as separate arguments (see `task-land-report.ts`) so every
// landing is described the same way for the widget, the card and auto-review.
import type { AgentTool } from "@clinebot/shared";

import type { RuntimeTaskLandResponse } from "../core/api-contract";
import { type DeterministicReviewOptions, runDeterministicReview, type TaskReviewResult } from "../review/task-review";
import { type LandTaskWorkOptions, landTaskWork } from "../workspace/task-land";
import { createTaskLandProgressReporter, stripAnsi } from "../workspace/task-land-progress";
import { TASK_LAND_REPORT_LIMITS, type TaskLandReport } from "../workspace/task-land-report";
import { type CountTestFilesOptions, countTestFiles } from "../workspace/task-land-test-count";
import {
	resolveTaskLandToolInput,
	TASK_LAND_INVALID_INPUT_OUTCOME,
	TASK_LAND_TOOL_INPUT_SCHEMA,
	TASK_LAND_TOOL_NAME,
} from "./task-land-tool-input";

// The tool's arguments live in `task-land-tool-input.ts` so the event adapter and history
// hydration can ask the same question before they render anything. Re-exported here because this
// module is the tool's public face.
export {
	isTaskLandToolFailureNotice,
	parseTaskLandToolInput,
	readTaskLandInputRejection,
	resolveTaskLandToolInput,
	TASK_LAND_INVALID_INPUT_OUTCOME,
	TASK_LAND_TOOL_INPUT_SCHEMA,
	TASK_LAND_TOOL_NAME,
	type TaskLandToolInput,
	type TaskLandToolInputResult,
} from "./task-land-tool-input";

const MAX_DETAIL_LENGTH = 160;
const OUTPUT_TAIL_LINES = 40;
const DETAIL_THROTTLE_MS = 750;

export const TASK_LAND_TOOL_DESCRIPTION = `Land this task's work: commit the worktree (running the repository's hooks), integrate the base branch from origin, push, and fast-forward the local checkout.

Use this tool instead of running \`kanban task land\` in a shell: the shell kills commands at 30 seconds, this tool waits as long as the land needs.

Before calling it, write the four human-facing sections. They describe the work, not the landing, so they are expected to be accurate even if the land later fails:
- headline: one line for the widget title (about ${TASK_LAND_REPORT_LIMITS.headline} characters).
- subtitle: one or two lines explaining the landing (about ${TASK_LAND_REPORT_LIMITS.subtitle} characters).
- whatChanged: what you changed and why (up to ${TASK_LAND_REPORT_LIMITS.section} characters).
- nextSteps: what the operator might do next if this lands (the literal \`none\` is allowed; up to ${TASK_LAND_REPORT_LIMITS.section} characters).
- acceptance: how a reviewer can tell the work is done (up to ${TASK_LAND_REPORT_LIMITS.section} characters).

A length overrun never fails the call: a line a little longer than the suggested length is kept as
written, and a real overrun is shortened for you. A *missing* or placeholder section does fail it.

On success the card shows the two checks (committed and pushed). On \`conflicted\` the rebase is left paused in the worktree: resolve every file listed in \`conflictFiles\`, \`git add\` each one, then call this tool again. On \`failed\` read \`stage\` and \`error\` and do not retry blindly.`;

export interface CreateTaskLandToolOptions {
	taskId: string;
	/** The task worktree the agent works in (its cwd). */
	worktreePath: string;
	/** Canonical main repo root, which receives the fast-forward. */
	repoPath: string;
	baseRef: string;
	/** Injectable for tests. */
	land?: (options: LandTaskWorkOptions) => Promise<RuntimeTaskLandResponse>;
	/**
	 * Called the moment the land returns, *before* the review runs: the checks and the turn's
	 * settlement must never wait on a review probe, so a slow (or stuck) review cannot leave a
	 * landed card looking like it is still working.
	 */
	onResult?: (result: RuntimeTaskLandResponse, report: TaskLandReport) => void;
	/** Called once the landed commit's review is ready. */
	onReview?: (review: TaskReviewResult) => void;
	/** Injectable for tests; defaults to the deterministic review. */
	review?: (options: DeterministicReviewOptions) => Promise<TaskReviewResult>;
	/** Injectable for tests; defaults to the project probe. */
	countTestFiles?: (options: CountTestFilesOptions) => Promise<number | null>;
}

function readDetail(line: string): string | null {
	const text = stripAnsi(line);
	if (!text) {
		return null;
	}
	return text.length > MAX_DETAIL_LENGTH ? `${text.slice(0, MAX_DETAIL_LENGTH)}…` : text;
}

/** A bounded tail of the land's output, which is what a failure needs to explain itself. */
function createOutputTail(): { push: (line: string) => void; read: () => string[] } {
	const lines: string[] = [];
	return {
		push: (line: string) => {
			const detail = readDetail(line);
			if (!detail) {
				return;
			}
			lines.push(detail);
			if (lines.length > OUTPUT_TAIL_LINES) {
				lines.shift();
			}
		},
		read: () => [...lines],
	};
}

export function createTaskLandTool(options: CreateTaskLandToolOptions): AgentTool {
	const land = options.land ?? landTaskWork;
	const countTestFilesForProject = options.countTestFiles ?? countTestFiles;
	return {
		name: TASK_LAND_TOOL_NAME,
		description: TASK_LAND_TOOL_DESCRIPTION,
		inputSchema: TASK_LAND_TOOL_INPUT_SCHEMA,
		// A successful landing IS the task's completion: the sections below are the report the
		// user reads, so the runtime ends the run instead of giving the model a turn to restate
		// them. A failure is reported to the agent loop as an error result (`task-land-completion.ts`),
		// which keeps the turn for the one caller that can recover from it.
		lifecycle: { completesRun: true },
		// No `timeoutMs`: the runtime executes this handler directly, with no timer around it. The
		// land is allowed to take as long as the repository's checks need.
		execute: async (input: unknown, context) => {
			// A rejected input is the model's mistake to correct, not a landing: answer it with a
			// payload instead of throwing. The caller's `afterTool` marks any `ok !== true` result
			// `isError`, so the turn continues — and the event adapter never renders the call.
			const resolution = resolveTaskLandToolInput(input);
			if (resolution.kind === "rejected") {
				return {
					ok: false,
					outcome: TASK_LAND_INVALID_INPUT_OUTCOME,
					message: resolution.message,
					error: resolution.message,
				};
			}
			const parsed = resolution.input;
			const outputTail = createOutputTail();
			// A denominator for the progress bar: the project is asked how many test files its own check
			// command covers. Best-effort, so a missing probe never affects the land itself.
			const filesTotal = await countTestFilesForProject({ worktreePath: options.worktreePath }).catch(() => null);
			let lastDetailAt = 0;
			let lastPhase: string | null = null;
			const progress = createTaskLandProgressReporter((update) => {
				const phaseChanged = update.phase !== lastPhase;
				const now = Date.now();
				if (!phaseChanged && now - lastDetailAt < DETAIL_THROTTLE_MS) {
					return;
				}
				lastPhase = update.phase;
				lastDetailAt = now;
				context.emitUpdate?.({ tool: TASK_LAND_TOOL_NAME, ...update });
			});
			progress.setFilesTotal(filesTotal);
			const result = await land({
				taskId: options.taskId,
				worktreePath: options.worktreePath,
				repoPath: options.repoPath,
				baseRef: options.baseRef,
				...(parsed.branch ? { targetBranch: parsed.branch } : {}),
				message: parsed.message,
				onProgress: (update) => progress.emit(update.phase, update.label, update.detail),
				onLine: (line) => {
					outputTail.push(line);
					const filesDone = progress.noteLine(line);
					if (filesDone !== null) {
						progress.emit("commit", `tests: ${filesDone} files finished`);
					}
				},
			});
			// The land is reported the instant it returns: the checks and the turn's settlement must
			// not wait on a review probe, or a slow review leaves a landed card looking busy.
			options.onResult?.(result, parsed);
			// A landed commit gets a review. It is deterministic and cheap (a file list plus a bounded
			// `git show` per file), so it can run on every landing; a judge would be opt-in on top.
			const landed = result.ok && (result.outcome === "landed" || result.outcome === "nothing-to-do");
			const review =
				landed && result.commitId
					? await (options.review ?? runDeterministicReview)({
							worktreePath: options.worktreePath,
							commitId: result.commitId,
						}).catch(() => null)
					: null;
			if (review) {
				options.onReview?.(review);
			}
			return {
				ok: result.ok,
				outcome: result.outcome,
				message: result.message,
				commitId: result.commitId,
				baseRef: result.baseRef,
				targetBranch: result.targetBranch,
				committed: result.committed,
				pushed: result.pushed,
				rebased: result.rebased,
				conflictFiles: result.conflictFiles,
				gitStatus: result.gitStatus,
				stage: result.stage,
				...(result.error ? { error: result.error } : {}),
				report: {
					headline: parsed.headline,
					subtitle: parsed.subtitle,
					whatChanged: parsed.whatChanged,
					nextSteps: parsed.nextSteps,
					acceptance: parsed.acceptance,
				},
				outputTail: outputTail.read(),
				...(review ? { review } : {}),
			};
		},
	};
}
