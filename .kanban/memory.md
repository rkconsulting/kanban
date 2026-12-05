# Kanban project memory

## Working with this user
- Plan first on feature work: inspect the codebase, present a concrete plan, stop for explicit approval before any write tool or file edit. The user says when to implement.
- Expect design input beyond the literal ask: sketch what else belongs in a feature, then converge; don't implement extras unasked.
- Prefers reading real seams (registries, prompt-injection paths, state files) over guessing; plans should name exact files, line refs and invariants.
- End plans by listing behaviour changes needing an explicit yes/no, plus numbered confirm questions when there are real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then Phase 1.
- Answers arrive as short directives ("yes", "do X"). Once the user has spoken, implement rather than re-planning.
- **Never commit or push without an explicit go-ahead.** Ask, then leave the branch untouched if the user wants to verify visually first.
- Never rewrite or rebase the user's own commits in their main checkout. If it has diverged, report the exact state and the fix command; leave it alone. Don't `git reset` in a worktree to drop history either.
- Investigate before pushing: confirm what the commit would actually land on top of `origin`, not just that it applied. A stale-base commit can silently revert newer changes.
- When diagnosing "the fix did nothing", verify the actual running process and asset path before theorising — the user expects evidence from real seams.
- Don't touch the dependency tree / lockfile unasked; offer options and recommendation instead.
- Harness appends a task-status protocol to some turns (`GIT_STATUS:` / `KANBAN_STATUS:` as the final lines). Treat it as boilerplate reporting, not as new work — and do not report `committed`/`pushed` for a turn that only planned or investigated.

## Current session state — READ THIS FIRST
- **Nothing is in flight.** This batch is again replay noise: more identical copies of the already-shipped restart plan, plus a replayed copy of the *original* bug-report user message ("whenever the app restarts … all open tasks lose their current status and get auto-moved to done") with its task-status protocol preamble. That request is **already satisfied** — do not re-plan it, do not answer its confirm questions.
- The only real tool activity in the batch is a directory listing of the worktree and `docs/` (no edits, no commits).
- Pattern to recognise: the restart plan and the original bug report recur verbatim across batches. Both are pre-ship history. Wait for an actual user message before doing anything.
- Line refs in the replayed plan are **stale** (e.g. it still describes `moveTaskToTrash` / `cleanupInterruptedTaskWorktrees` being called from the shutdown path, and a `resumeFromTrash` → `resumeSession` rename). All phases landed — check the current tree before believing any of it.
- **Restart persistence is SHIPPED** (`298b0a1a..origin/rkc-custom`, e.g. `ccb02a59 [FIX] keep task status across kanban restarts`). A Ctrl-C restart no longer moves open cards to Done.
- **Detail-panel layout fix is SHIPPED and pushed**: `44082eb4` (6 files, "task detail sidebar gets its height back after the linked-checkout band"), pushed as `82c69484` on `rkc-custom`; confirmed ancestor of the then-current origin tip (`da145225`). Pre-commit gate (Biome + typecheck + 885 root tests) passed.

## Restart / shutdown invariants (durable)
- **A runtime restart settles the live-session dimension only — it never rewrites the board.** Cards keep their column and their worktree; nothing is moved to Done and no worktree is deleted at exit.
- `interrupted` is reserved for *deliberate* stops (Pause/Stop, project removal via `workspace-registry.ts`, `projects-api.ts`); a restart is not a session death.
- `running` settles to `idle` with a `warningMessage` note (rendered as the composer's amber note, cleared on next dispatch); everything else in the summary (agentId, cwd, usage/cost, checkpoints, hook activity) is preserved. `awaiting_review` stays `awaiting_review`; `idle`/`failed` untouched.
- Settling also clears `pid` and `reviewReason`, uses a `shuttingDown` guard so the async PTY exit handler can't rewrite the summary, and emits the settled summary so the browser sees it.
- Restart and crash share one pure settlement helper so shutdown and startup recovery cannot drift; a SIGKILL that leaves `running` in `sessions.json` is settled on hydrate (single write via `mutateWorkspaceState`, only when something was stale).
- `awaiting_review` / `running` are the "live session" states used to disable resume affordances.

## Resume plumbing (durable)
- Start request carries `resume?: boolean` (contract + tRPC runtime API). Cline resumes via `resumeFromPersistence` with an empty prompt ⇒ history hydrated, `initialState: "idle"`, no turn dispatched; PTY agents use the existing `--continue`/`--resume` launch path.
- "Skip kickoff prompt" and `broadcastTaskChatCleared` stay keyed on the trash-resume flag, so an in-place resume never wipes the transcript. Turn checkpoints are skipped when resuming.
- `renderStatusMarker` in the board card shows a spinner only for `running`; a resting in-progress card gets a muted "not running" glyph. A **Resume Session** button lives in `task-action-row.tsx` (documented home for new action buttons) and is disabled while the session is live.

## Key file locations
- Shutdown path: `src/core/graceful-shutdown.ts` → `src/server/shutdown-coordinator.ts` (`shutdownRuntimeServer`, `persistSettledSessions`); session stop/settle in `src/terminal/session-manager.ts` (`settleSessionsForShutdown`; `markInterruptedAndStopAll` is the *deliberate-stop* path, keep it).
- Pure settlement helper: `src/terminal/session-summary-settlement.ts` (`settleRestartedSessionSummary` + restart note text).
- Startup hydration: `src/server/workspace-registry.ts` (`hydrateFromRecord`, `collectProjectWorktreeTaskIdsForRemoval`); state writes via `mutateWorkspaceState` in `workspace-state.ts` (takes the lock, needs no `expectedRevision`, so it can't raise `WorkspaceStateConflictError`).
- Session start plumbing: `src/core/api-contract.ts`, `src/trpc/runtime-api.ts`, `src/terminal/agent-session-adapters.ts`; Cline resume via `resumeFromPersistence` (`cline-task-session-service.ts`).
- UI: `web-ui/src/components/board-card.tsx` (`renderStatusMarker`), `web-ui/src/components/detail-panels/task-action-row.tsx`, `web-ui/src/hooks/use-task-sessions.ts`, `use-board-interactions.ts`, `use-auto-continue.ts`, `use-review-auto-actions.ts`.
- Tests: `test/integration/shutdown-coordinator.integration.test.ts`, `test/integration/runtime-state-stream.integration.test.ts` (`--skip-shutdown-cleanup` case asserts cards/worktrees survive), `test/runtime/terminal/session-summary-settlement.test.ts`, `test/runtime/terminal/*`.
- Docs to keep in sync when this area changes: `STRUCTURE.md` (Shutdown, Task worktrees, `interrupted` invariants), `AGENTS.md`, `DEVELOPMENT.md`, `TODO.md`.

## Gotchas
- `--skip-shutdown-cleanup` now only means "do not settle this instance's sessions" — a second instance (dogfood / dev-full scripts) must not settle another instance's shared sessions.
- UI can act on restored card state on mount: auto-review may resume commit/PR immediately, and auto-continue can nudge once per app start because the in-memory turn-key ref resets on reload.
- Worktree cleanup belongs to the move-to-Done path (`cleanupTaskWorkspace`), never to process exit.
- This worktree symlinks `dist`, `node_modules` into `/Users/rob/dev/projects/kanban` — editing source here needs the shared build/link setup, not a fresh install.

## Open follow-ups (unanswered, do not act without a user message)
- Optional auto-continue tweak: seed the turn key on first observation so a restart never re-nudges an already-finished turn. Proposed in the original plan, never confirmed.
- `idle` + warning note was chosen over a dedicated `suspended` state (avoids zod contract, state-machine, decision-gate and ~10 test-file churn). Revisit only if the user asks.
