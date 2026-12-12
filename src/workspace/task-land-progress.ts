// Live progress for a land, for the chat widget.
//
// A land can take minutes because its commit runs the repository's pre-commit hook. The land
// already knows its own stages (commit, integrate, push, sync), so the phases are reported rather
// than guessed; the hook's own output supplies the detail line and, when the project's test runner
// prints one line per finished file, a real count against the total the project reports separately.

export type TaskLandPhase = "commit" | "integrate" | "push" | "sync" | "done";

export interface TaskLandProgress {
	phase: TaskLandPhase;
	/** Short, human-facing phase label. */
	label: string;
	/** Milliseconds since the land started. */
	elapsedMs: number;
	/** Latest meaningful output line while a phase runs. */
	detail?: string;
	/** Test files the hook has finished, when its output carries per-file lines. */
	filesDone?: number;
	/** How many test files the run will cover, probed from the project before it starts. */
	filesTotal?: number;
}

export interface TaskLandProgressReporter {
	emit: (phase: TaskLandPhase, label: string, detail?: string) => void;
	/** Records an output line; returns the running test-file count when the line is one. */
	noteLine: (line: string) => number | null;
	filesDone: () => number;
	/** Set once, before the run starts, so every later update carries the denominator. */
	setFilesTotal: (total: number | null) => void;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI colour codes arrive from test runners.
const ANSI_PATTERN = /\u001B\[[0-9;?]*[ -/]*[@-~]/gu;
const VITEST_FILE_LINE = /^\s*[\u2713\u2717\u00d7]\s+(\S+\.(?:test|spec)\.[cm]?[jt]sx?)/u;

export function stripAnsi(text: string): string {
	return text.replace(ANSI_PATTERN, "").trim();
}

/** A finished test file, as vitest's reporter prints it (`✓ test/x.test.ts (6 tests)`). */
export function isVitestFileLine(line: string): boolean {
	return VITEST_FILE_LINE.test(stripAnsi(line));
}

export function createTaskLandProgressReporter(
	onProgress?: (progress: TaskLandProgress) => void,
	now: () => number = Date.now,
): TaskLandProgressReporter {
	const startedAt = now();
	let filesDone = 0;
	let filesTotal: number | null = null;
	const emit = (phase: TaskLandPhase, label: string, detail?: string) => {
		onProgress?.({
			phase,
			label,
			elapsedMs: now() - startedAt,
			...(detail ? { detail } : {}),
			...(filesDone > 0 ? { filesDone } : {}),
			...(filesTotal !== null ? { filesTotal } : {}),
		});
	};
	return {
		emit,
		noteLine: (line: string) => {
			if (!isVitestFileLine(line)) {
				return null;
			}
			filesDone += 1;
			return filesDone;
		},
		filesDone: () => filesDone,
		setFilesTotal: (total: number | null) => {
			filesTotal = typeof total === "number" && total > 0 ? total : null;
		},
	};
}
