// Commit the task worktree for a land, retrying a busy `index.lock`.
//
// Kanban's own `git status` polling rewrites the index, so a lock here is a clash with our
// own reader rather than a stale lock: wait and retry. Never delete the lock file and never
// reach for `--no-verify` - the commit prompt tells agents the same thing.
import { runGit } from "./git-utils";

const INDEX_LOCK_RETRY_ATTEMPTS = 5;
const INDEX_LOCK_RETRY_DELAY_MS = 1_000;

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}

function isIndexLockError(text: string): boolean {
	return text.includes("index.lock") && text.includes("File exists");
}

export async function commitTaskWork(
	path: string,
	message: string,
): Promise<{ ok: true; committed: boolean } | { ok: false; error: string }> {
	const status = await runGit(path, ["status", "--porcelain"]);
	if (!status.ok) {
		return { ok: false, error: status.error ?? "Could not read the task worktree status." };
	}
	if (status.stdout.length === 0) {
		return { ok: true, committed: false };
	}
	const staged = await runGit(path, ["add", "--all"]);
	if (!staged.ok) {
		return { ok: false, error: staged.error ?? "Could not stage the task changes." };
	}
	for (let attempt = 1; attempt <= INDEX_LOCK_RETRY_ATTEMPTS; attempt += 1) {
		const commit = await runGit(path, ["commit", "-m", message]);
		if (commit.ok) {
			return { ok: true, committed: true };
		}
		const text = `${commit.stdout}\n${commit.stderr}\n${commit.error ?? ""}`;
		if (isIndexLockError(text) && attempt < INDEX_LOCK_RETRY_ATTEMPTS) {
			await delay(INDEX_LOCK_RETRY_DELAY_MS);
			continue;
		}
		return { ok: false, error: commit.error ?? (commit.stderr || commit.stdout || "The commit failed.") };
	}
	return { ok: false, error: "The commit kept hitting a busy index lock; try again shortly." };
}
