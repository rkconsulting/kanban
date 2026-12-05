# IMPLEMENT

No active implementation task.

Opening a card's session is slow — a restore from Done rebuilds the whole worktree — so the wait is
now visible: `use-board-interactions.ts` owns one `pendingTaskSessionById` map for restore, start and
resume, and `BoardCard` renders it as a spinner plus "Preparing worktree…" while disabling that
card's own actions. `AGENTS.md` carries the invariant and `TODO.md` the shipped entry.
