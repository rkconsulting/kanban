// Pure helpers for the land widget.
//
// Parsing and display derivation live here so the component stays a layout and the behaviour can be
// asserted without mounting a transcript.
export interface TaskLandSections {
	headline: string;
	subtitle: string;
	whatChanged: string;
	nextSteps: string;
	acceptance: string;
}

export interface TaskLandOutcome {
	outcome: string | null;
	message: string | null;
	commitId: string | null;
	targetBranch: string | null;
	pushed: boolean;
	committed: boolean;
	stage: string | null;
	error: string | null;
	conflictFiles: string[];
	outputTail: string[];
}

export type TaskLandWidgetState = "running" | "landed" | "failed";

export const TASK_LAND_PHASES = ["commit", "integrate", "push", "sync"] as const;
export type TaskLandPhase = (typeof TASK_LAND_PHASES)[number];

function readString(record: Record<string, unknown>, key: string): string | null {
	const value = record[key];
	return typeof value === "string" && value.trim().length > 0 ? value : null;
}

export function readJsonRecord(text: string | null | undefined): Record<string, unknown> | null {
	if (!text) {
		return null;
	}
	try {
		const parsed: unknown = JSON.parse(text);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

export function readTaskLandSections(text: string | null | undefined): TaskLandSections | null {
	const record = readJsonRecord(text);
	if (!record) {
		return null;
	}
	const sections: TaskLandSections = {
		headline: readString(record, "headline") ?? "",
		subtitle: readString(record, "subtitle") ?? "",
		whatChanged: readString(record, "whatChanged") ?? "",
		nextSteps: readString(record, "nextSteps") ?? "",
		acceptance: readString(record, "acceptance") ?? "",
	};
	return sections.headline || sections.whatChanged ? sections : null;
}

export function readTaskLandOutcome(
	text: string | null | undefined,
	error: string | null | undefined,
): TaskLandOutcome | null {
	const record = readJsonRecord(text);
	if (!record) {
		return error ? { ...EMPTY_OUTCOME, error } : null;
	}
	const conflictFiles = Array.isArray(record.conflictFiles)
		? record.conflictFiles.filter((file): file is string => typeof file === "string")
		: [];
	const outputTail = Array.isArray(record.outputTail)
		? record.outputTail.filter((line): line is string => typeof line === "string")
		: [];
	return {
		outcome: readString(record, "outcome"),
		message: readString(record, "message") ?? error ?? null,
		commitId: readString(record, "commitId"),
		targetBranch: readString(record, "targetBranch"),
		pushed: record.pushed === true,
		committed: record.committed === true,
		stage: readString(record, "stage"),
		error: readString(record, "error") ?? error ?? null,
		conflictFiles,
		outputTail,
	};
}

const EMPTY_OUTCOME: TaskLandOutcome = {
	outcome: null,
	message: null,
	commitId: null,
	targetBranch: null,
	pushed: false,
	committed: false,
	stage: null,
	error: null,
	conflictFiles: [],
	outputTail: [],
};

export function resolveTaskLandState(outcome: TaskLandOutcome | null): TaskLandWidgetState {
	if (!outcome) {
		return "running";
	}
	if (outcome.outcome === "landed" || outcome.outcome === "nothing-to-do") {
		return "landed";
	}
	return "failed";
}

export function resolveTaskLandGitStatus(outcome: TaskLandOutcome | null): "pushed" | "committed" | null {
	if (!outcome) {
		return null;
	}
	if (outcome.pushed) {
		return "pushed";
	}
	return outcome.committed ? "committed" : null;
}

export function formatElapsed(elapsedMs: number): string {
	const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = totalSeconds % 60;
	return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function resolveTaskLandPhaseState(
	index: number,
	currentPhase: string | null,
	state: TaskLandWidgetState,
): "done" | "current" | "pending" {
	if (state === "landed") {
		return "done";
	}
	const currentIndex = currentPhase ? TASK_LAND_PHASES.indexOf(currentPhase as TaskLandPhase) : -1;
	if (currentIndex < 0) {
		return "pending";
	}
	if (index < currentIndex) {
		return "done";
	}
	return index === currentIndex ? "current" : "pending";
}
