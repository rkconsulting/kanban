// The land's step ladder and its live readouts.
//
// A land is a sequence of git operations a waiting human cannot see, so the widget derives its
// state from this module: which step runs, which ones it already passed, where a failed one
// stopped, and how far the test files got. Kept apart from the payload parsing in
// `task-land-widget-utils.ts` so neither has to grow into the other.

/** Land steps, in the order the land performs them. */
export const TASK_LAND_PHASES = ["commit", "integrate", "push", "sync"] as const;
export type TaskLandPhase = (typeof TASK_LAND_PHASES)[number];

export const TASK_LAND_PHASE_LABELS: Record<TaskLandPhase, string> = {
	commit: "Commit",
	integrate: "Integrate",
	push: "Push",
	sync: "Checkout",
};

/**
 * Land stages that can stop a land, mapped onto the step they belong to. `fetch` is part of the
 * integration (it is what discovers the branch moved), and a feature landing has no `sync` at all.
 */
const STAGE_PHASE: Record<string, TaskLandPhase> = {
	commit: "commit",
	fetch: "integrate",
	integrate: "integrate",
	push: "push",
};

export type TaskLandWidgetState = "running" | "landed" | "failed";

export type TaskLandPhaseState = "done" | "current" | "failed" | "pending";

export function isTaskLandPhase(value: string | null | undefined): value is TaskLandPhase {
	return typeof value === "string" && (TASK_LAND_PHASES as readonly string[]).includes(value);
}

/**
 * The step a land is on: the live progress phase while it runs, and the stage it stopped at once
 * it failed. `null` when nothing is known yet.
 */
export function resolveTaskLandActivePhase(
	progressPhase: string | null | undefined,
	stage: string | null | undefined,
): TaskLandPhase | null {
	if (isTaskLandPhase(progressPhase)) {
		return progressPhase;
	}
	return stage ? (STAGE_PHASE[stage] ?? null) : null;
}

/**
 * Which of the four steps sits where.
 *
 * Landed work is done at every step. A failed land keeps the steps it already passed and marks the
 * one it stopped at, which is the whole point of showing the ladder for a failure. While it runs,
 * the reported phase is the current step — and before the first report the commit step is current,
 * because that is what a land starts with.
 */
export function resolveTaskLandPhaseState(
	index: number,
	activePhase: TaskLandPhase | null,
	state: TaskLandWidgetState,
): TaskLandPhaseState {
	if (state === "landed") {
		return "done";
	}
	if (!activePhase) {
		return state === "running" && index === 0 ? "current" : "pending";
	}
	const activeIndex = TASK_LAND_PHASES.indexOf(activePhase);
	if (index < activeIndex) {
		return "done";
	}
	if (index > activeIndex) {
		return "pending";
	}
	return state === "failed" ? "failed" : "current";
}

/** Test-file progress as a bar percentage, clamped to the known denominator. */
export function resolveTestFileProgressPercent(filesDone: number | null, filesTotal: number | null): number | null {
	if (filesTotal === null || filesTotal <= 0) {
		return null;
	}
	const done = Math.min(Math.max(filesDone ?? 0, 0), filesTotal);
	return Math.round((done / filesTotal) * 100);
}

export function formatElapsed(elapsedMs: number): string {
	const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = totalSeconds % 60;
	return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
