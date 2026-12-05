# IMPLEMENT

No active implementation task.

Restart persistence is shipped: a runtime restart settles only the live sessions and never touches
the board or a worktree (`src/terminal/session-summary-settlement.ts` is the one place that decides
what a restarted session looks like). `STRUCTURE.md` (*Shutdown & restart settlement*), `AGENTS.md`
and `TODO.md` carry the design and the invariants; the next track is in `TODO.md`.
