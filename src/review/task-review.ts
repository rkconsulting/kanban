// Deterministic auto-review of a landed task.
//
// The land's own facts (the hook passed, the commit is pushed) are the first review tier; these
// checks read the commit and answer "is there anything a human should look at?" without a model.
// They run on every landed commit, so they stay cheap: one file list and a bounded `git show` per
// changed file. A judge can be layered on top later; it is opt-in and may only add findings, never
// turn a `needs_fix` into an `ok`.
import { runGit } from "../workspace/git-utils";

export type TaskReviewCheckStatus = "pass" | "warn" | "fail";

export interface TaskReviewCheck {
	id: string;
	status: TaskReviewCheckStatus;
	message: string;
}

export type TaskReviewVerdict = "ok" | "needs_human" | "needs_fix";

export interface TaskReviewResult {
	verdict: TaskReviewVerdict;
	checks: TaskReviewCheck[];
	summary: string;
	source: "deterministic";
	at: number;
}

const TEST_FILE_PATTERN = /\.(test|spec)\.[cm]?[jt]sx?$/u;
const SOURCE_FILE_PATTERN = /\.(ts|tsx|js|jsx|mjs|cjs)$/u;
const FOCUSED_TEST_PATTERN = /\b(?:describe|it|test)\.only\s*\(/u;
const SKIPPED_TEST_PATTERN = /\b(?:describe|it|test)\.skip\s*\(/u;
const DEBUG_LEFTOVER_PATTERN = /^\+.*(?:console\.log\(|debugger\b)/u;

function check(id: string, status: TaskReviewCheckStatus, message: string): TaskReviewCheck {
	return { id, status, message };
}

/** Any failure wins; a warning is enough to ask for a human; nothing else is a clean review. */
export function buildTaskReview(checks: TaskReviewCheck[], now: number = Date.now()): TaskReviewResult {
	const verdict: TaskReviewVerdict = checks.some((entry) => entry.status === "fail")
		? "needs_fix"
		: checks.some((entry) => entry.status === "warn")
			? "needs_human"
			: "ok";
	const flagged = checks.filter((entry) => entry.status !== "pass");
	const summary =
		verdict === "ok"
			? "The deterministic review found nothing to flag."
			: flagged.map((entry) => entry.message).join(" ");
	return { verdict, checks, summary, source: "deterministic", at: now };
}

async function listChangedFiles(worktreePath: string, commitId: string): Promise<string[] | null> {
	const result = await runGit(worktreePath, ["show", "--name-only", "--format=", commitId]);
	if (!result.ok) {
		return null;
	}
	return result.stdout
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);
}

async function readFileAtCommit(worktreePath: string, commitId: string, path: string): Promise<string | null> {
	const result = await runGit(worktreePath, ["show", `${commitId}:${path}`]);
	return result.ok ? result.stdout : null;
}

async function readVersion(worktreePath: string, ref: string): Promise<string | null> {
	const result = await runGit(worktreePath, ["show", `${ref}:package.json`]);
	if (!result.ok) {
		return null;
	}
	try {
		const parsed = JSON.parse(result.stdout) as { version?: unknown };
		return typeof parsed.version === "string" ? parsed.version : null;
	} catch {
		return null;
	}
}

export interface DeterministicReviewOptions {
	worktreePath: string;
	commitId: string;
	now?: () => number;
}

export async function runDeterministicReview(options: DeterministicReviewOptions): Promise<TaskReviewResult> {
	const now = options.now ?? Date.now;
	const files = await listChangedFiles(options.worktreePath, options.commitId);
	if (!files) {
		return buildTaskReview(
			[check("changed-files", "warn", "The landed commit's files could not be read, so nothing was reviewed.")],
			now(),
		);
	}
	const checks: TaskReviewCheck[] = [];
	const testFiles = files.filter((file) => TEST_FILE_PATTERN.test(file));
	const sourceFiles = files.filter((file) => SOURCE_FILE_PATTERN.test(file) && !TEST_FILE_PATTERN.test(file));

	checks.push(
		files.length === 0
			? check("changed-files", "warn", "The landed commit changed no files.")
			: check("changed-files", "pass", `${files.length} file(s) landed.`),
	);

	if (files.length > 0 && files.every((file) => file.startsWith(".kanban/"))) {
		checks.push(check("scope", "warn", "The commit only touched Kanban's own .kanban/ bookkeeping."));
	}

	if (testFiles.length > 0) {
		const focused: string[] = [];
		const skipped: string[] = [];
		for (const file of testFiles) {
			const content = await readFileAtCommit(options.worktreePath, options.commitId, file);
			if (!content) {
				continue;
			}
			if (FOCUSED_TEST_PATTERN.test(content)) {
				focused.push(file);
			}
			if (SKIPPED_TEST_PATTERN.test(content)) {
				skipped.push(file);
			}
		}
		if (focused.length > 0) {
			checks.push(
				check("focused-tests", "fail", `A focused test would silently disable the suite: ${focused.join(", ")}.`),
			);
		}
		if (skipped.length > 0) {
			checks.push(check("skipped-tests", "warn", `Skipped tests were left in: ${skipped.join(", ")}.`));
		}
	}

	if (sourceFiles.length > 0 && testFiles.length === 0) {
		checks.push(
			check("tests-touched", "warn", "Source files changed but no test file did; check the change has coverage."),
		);
	}

	if (files.includes("package.json")) {
		const currentVersion = await readVersion(options.worktreePath, options.commitId);
		const parentVersion = await readVersion(options.worktreePath, `${options.commitId}^`);
		if (currentVersion && parentVersion && currentVersion === parentVersion) {
			checks.push(
				check("version-bump", "warn", `package.json changed without a version bump (still ${currentVersion}).`),
			);
		}
	}

	const leftovers: string[] = [];
	for (const file of sourceFiles) {
		const diff = await runGit(options.worktreePath, [
			"show",
			"--unified=0",
			"--format=",
			options.commitId,
			"--",
			file,
		]);
		if (diff.ok && diff.stdout.split("\n").some((line) => DEBUG_LEFTOVER_PATTERN.test(line))) {
			leftovers.push(file);
		}
	}
	if (leftovers.length > 0) {
		checks.push(check("debug-leftovers", "warn", `Debug output was left in: ${leftovers.join(", ")}.`));
	}

	return buildTaskReview(checks, now());
}
