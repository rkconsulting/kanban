// Commit the task worktree for a land, retrying a busy `index.lock`.
//
// Kanban's own `git status` polling rewrites the index, so a lock here is a clash with our own
// reader rather than a stale lock: wait and retry. The retry is bounded by *time*, not only by
// attempts: every attempt runs the repository's pre-commit hook, which can legitimately take
// minutes, so five attempts would turn a one-second race into a quarter of an hour. Never delete
// the lock file and never reach for `--no-verify` - the commit prompt says the same.
import { runGitStreaming } from "./git-stream";
import { runGit } from "./git-utils";

const INDEX_LOCK_MAX_ATTEMPTS = 2;
const INDEX_LOCK_RETRY_DELAY_MS = 1_000;
/** Total wall-clock budget for retrying the commit itself, hooks included. */
const INDEX_LOCK_RETRY_BUDGET_MS = 2 * 60 * 1000;

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}

function isIndexLockError(text: string): boolean {
	return text.includes("index.lock") && text.includes("File exists");
}

export interface CommitTaskWorkOptions {
	/** Streamed hook output, so a long pre-commit run is visible while it happens. */
	onLine?: (line: string) => void;
	/** Injectable clock, so the retry budget is testable. */
	now?: () => number;
}

export async function commitTaskWork(
	path: string,
	message: string,
	options: CommitTaskWorkOptions = {},
): Promise<{ ok: true; committed: boolean; commitId: string | null } | { ok: false; error: string }> {
	const status = await runGit(path, ["status", "--porcelain"]);
	if (!status.ok) {
		return { ok: false, error: status.error ?? "Could not read the task worktree status." };
	}
	if (status.stdout.length === 0) {
		const head = await runGit(path, ["rev-parse", "HEAD"]);
		return { ok: true, committed: false, commitId: head.ok ? head.stdout : null };
	}
	const staged = await runGit(path, ["add", "--all"]);
	if (!staged.ok) {
		return { ok: false, error: staged.error ?? "Could not stage the task changes." };
	}
	const now = options.now ?? Date.now;
	const startedAt = now();
	for (let attempt = 1; attempt <= INDEX_LOCK_MAX_ATTEMPTS; attempt += 1) {
		const commit = await runGitStreaming(path, ["commit", "-m", message], {
			...(options.onLine ? { onLine: options.onLine } : {}),
		});
		if (commit.ok) {
			const head = await runGit(path, ["rev-parse", "HEAD"]);
			return { ok: true, committed: true, commitId: head.ok ? head.stdout : null };
		}
		const text = `${commit.stdout}\n${commit.stderr}\n${commit.error ?? ""}`;
		const withinBudget = now() - startedAt + INDEX_LOCK_RETRY_DELAY_MS <= INDEX_LOCK_RETRY_BUDGET_MS;
		if (!isIndexLockError(text) || attempt >= INDEX_LOCK_MAX_ATTEMPTS || !withinBudget) {
			return { ok: false, error: commit.error ?? (commit.stderr || commit.stdout || "The commit failed.") };
		}
		await delay(INDEX_LOCK_RETRY_DELAY_MS);
	}
	return { ok: false, error: "The commit kept hitting a busy index lock; try again shortly." };
}
