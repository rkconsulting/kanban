# Kanban project memory

## Working with this user
- Plan first on feature work: inspect the codebase, present a concrete plan, stop for explicit approval before any write tool or file edit. The user says when to implement.
- Expect design input beyond the literal ask: sketch what else belongs in a feature, then converge; don't implement extras unasked.
- Prefers reading real seams (registries, prompt-injection paths, state files) over guessing; plans should name exact files, line refs and invariants.
- End plans by listing behaviour changes needing an explicit yes/no, plus numbered confirm questions when there are real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then Phase 1.
- Answers arrive as short directives ("yes", "do X"). Once the user has spoken, implement rather than re-planning.
- **Never commit or push without an explicit go-ahead.** Ask, then leave the branch untouched if the user wants to verify visually first.
- Never rewrite or rebase the user's own commits in their main checkout. If it has diverged, report the exact state and the fix command; leave it alone. Don't `git reset` in a worktree to drop history either. In this task worktree: forward-only (`git merge --ff-only`), never checkout/switch/reset/stash/clean.
- Investigate before pushing: confirm what the commit would actually land on top of `origin`, not just that it applied. A stale-base commit can silently revert newer changes.
- When diagnosing "the fix did nothing", verify the actual running process and asset path before theorising — the user expects evidence from real seams.
- Don't touch the dependency tree / lockfile unasked; offer options and recommendation instead.
- **Author filter**: commits authored by upstream contributors (e.g. James Arlen) are not our own work; only our-author work counts in a "what's missing from the branch" sweep. Sweep *all* our-author commits outside the branch before claiming anything is missing.
- Ask before running validation suites (biome/typecheck/tests) — the user's rules require it.
- Harness appends a task-status protocol to some turns (`GIT_STATUS:` / `KANBAN_STATUS:` as the final lines). Treat it as boilerplate reporting, not as new work — and do not report `committed`/`pushed` for a turn that only planned or investigated.

## Session state — READ THIS FIRST
- **Nothing is in flight.** The worktree-dependency merge onto `rkc-custom` is **SHIPPED and pushed**: `origin/rkc-custom` = `8a1d7004`, merge commit `63313990`, plus `4403da96` absorbing four `chore(memory)` commits Kanban wrote into the user's checkout mid-merge. Local `rkc-custom` is fast-forwarded by Kanban itself.
- **Superseded/replayed noise — do not re-derive or re-litigate.** The pre-approval plan message (author-filter table, "merge `9cac2165` only, leave the security floors out", 3–4 open questions) replayed verbatim ~8 times before approval. What actually shipped: `main` was merged in full, including the upstream security floors. Older replays (restart plan, the original "on restart open cards get auto-moved to done" bug report, and Option A vs B) are all pre-ship history; line refs in them are stale.
- **One user action outstanding:** `npm install` in `/Users/rob/dev/projects/kanban` — the lockfiles now carry the security floors but `node_modules` is symlinked from that checkout, which is outside this task's perimeter. Tests/typecheck pass on the current install.
- **One pending one-line ask:** add an `AGENTS.md` bullet recording that `main` is the fork's PR-staging branch and task work belongs on `rkc-custom` (the exact mis-filing this task fixed). Proposed, not yet written — write it only on a go-ahead.

## Branch topology / git facts (durable)
- **`main` is the fork's PR-staging branch** (upstream base + one-off cherry-picks). **`rkc-custom` is the working branch — task work commits belong on `rkc-custom`.**
- `main` is now an **ancestor** of `rkc-custom` (`git rev-list --left-right --count main...rkc-custom` → `0 101`), so a future `git merge main` is a no-op and the drift cannot come back. `main` itself was left untouched (no force-push).
- History now on the branch: `9cac2165 [FEAT] provision task worktree dependencies reliably` (ours), `abd4912c` + `98c73738` (upstream security floors: electron `^41.10.7`, nanoid, js-yaml, postcss, dompurify), merge `63313990`, `4403da96`, shipping the floors to the working branch too.
- The feature existed in 3 byte-identical variants (`9cac2165` on `main`, `cf74e50f` `pr/18-worktree-deps`, `e474a83d` `fix/worktree-deps`; identical blobs for all 40 code/test/web-ui files, only fork docs differed). `9cac2165` was used — no need to compare again.
- The task worktree runs a **detached HEAD that lags local `rkc-custom`** because Kanban auto-commits memory in the user's checkout mid-session; `origin/rkc-custom` also lagged. Expect this race again: fold new commits in (`git merge --ff-only` / merge the branch, taking the branch side for `.kanban/memory.md`) rather than re-pointing or force-pushing.
- Push recovery if rejected: `git fetch origin && git merge rkc-custom`; if it still can't fast-forward, land the commit from a scratch checkout, never by re-pointing this worktree.

## Worktree dependency provisioning (shipped) — architecture
- New modules under `src/workspace/`: `worktree-materializer.ts`, `worktree-setup-command.ts`, `worktree-dependency-mirror.ts`, `managed-excludes.ts`, `ignored-paths.ts`. Our skeleton in `task-worktree.ts` was kept (staging swap, lossless rebuild, linked checkouts, session-worktree resolution); the ~150 lines of inline mirroring were deleted, `task-worktree.ts` 994 → 822 lines.
- **One patch module only:** `src/workspace/worktree-patch.ts`. The incoming `task-worktree-patch.ts` was deleted and the trashed-task patch store moved into `worktree-patch.ts` — don't reintroduce a second home.
- `src/config/project-config-paths.ts` (14 lines) holds `getRuntimeProjectConfigPath`, extracted to break the `runtime-config` ↔ `project-worktree-config` import cycle.
- `src/core/runtime-logger.ts` (`reportRuntimeWarning` / `setRuntimeWarningSink`) is the sanctioned warning path, consistent with `grit/no-console.grit`.
- Renames applied: `src/server/process-termination.ts` → `src/core/process-termination.ts`; `task-worktree-turbopack.ts` → `worktree-build-detection.ts` (importers + test renamed).
- **Config ownership:** `<repo>/.cline/kanban/config.json` owners are `shortcuts` and `worktreeSetupCommand` — the same writer, so the "delete when empty" behaviour is safe there. `<repo>/.kanban/config.json` is multi-owner (`memory`, `linkedProjects`) via `updateProjectConfig` — never write it without the merge, or a settings save deletes sibling keys.
- web-ui: `ProjectWorktreeSetupSection` added in an order that keeps `SETTINGS_NAV_ITEMS` in sync with section order; shared `RuntimeConfigSaveRequest` type (superset of the old inline types + `worktreeSetupCommand`); the dialog keeps our `hasPromptTemplateChanges` memo.
- Docs updated: `AGENTS.md` provisioning bullets, `STRUCTURE.md` provisioning subsection, `TODO.md` shipped entry + follow-ups. Keep in sync on future edits.

## Restart / shutdown invariants (durable, shipped)
- **A runtime restart settles the live-session dimension only — it never rewrites the board.** Cards keep their column and worktree; nothing moves to Done and no worktree is deleted at exit.
- `interrupted` is reserved for *deliberate* stops (Pause/Stop, project removal via `workspace-registry.ts`, `projects-api.ts`); a restart is not a session death.
- `running` settles to `idle` with a `warningMessage` note (amber composer note, cleared on next dispatch); agentId, cwd, usage/cost, checkpoints and hook activity are preserved. `awaiting_review` stays put; `idle`/`failed` untouched.
- Settling clears `pid` and `reviewReason`, uses a `shuttingDown` guard so the async PTY exit handler can't rewrite the summary, and emits the settled summary.
- Restart and crash share one pure settlement helper; a SIGKILL leaving `running` in `sessions.json` is settled on hydrate (single `mutateWorkspaceState` write, only when stale).
- `awaiting_review` / `running` are the "live session" states that disable resume affordances.

## Resume plumbing (durable)
- Start request carries `resume?: boolean` (contract + tRPC runtime API). Cline resumes via `resumeFromPersistence` with an empty prompt ⇒ history hydrated, `initialState: "idle"`, no turn dispatched; PTY agents use `--continue`/`--resume`.
- "Skip kickoff prompt" and `broadcastTaskChatCleared` stay keyed on the trash-resume flag, so in-place resume never wipes the transcript. Turn checkpoints skipped when resuming.
- `renderStatusMarker` shows a spinner only for `running`; resting in-progress cards get a muted "not running" glyph. **Resume Session** button lives in `task-action-row.tsx` (documented home for new action buttons), disabled while live.

## Key file locations
- Task worktrees: `src/workspace/task-worktree.ts` (skeleton), `worktree-materializer.ts`, `worktree-setup-command.ts`, `worktree-dependency-mirror.ts`, `managed-excludes.ts`, `ignored-paths.ts`, `worktree-patch.ts`, `task-worktree-swap.ts`, `worktree-build-detection.ts`; `src/config/project-worktree-config.ts` + `project-config-paths.ts`; `src/core/runtime-logger.ts`, `src/core/process-termination.ts`.
- Shutdown: `src/core/graceful-shutdown.ts` → `src/server/shutdown-coordinator.ts` (`shutdownRuntimeServer`, `persistSettledSessions`); `src/terminal/session-manager.ts` (`settleSessionsForShutdown`; `markInterruptedAndStopAll` is the deliberate-stop path, keep it).
- Pure settlement helper: `src/terminal/session-summary-settlement.ts` (`settleRestartedSessionSummary` + restart note text).
- Startup hydration: `src/server/workspace-registry.ts` (`hydrateFromRecord`, `collectProjectWorktreeTaskIdsForRemoval`); state writes via `mutateWorkspaceState` in `workspace-state.ts` (takes the lock, no `expectedRevision`, can't raise `WorkspaceStateConflictError`).
- Session start: `src/core/api-contract.ts`, `src/trpc/runtime-api.ts`, `src/terminal/agent-session-adapters.ts`; Cline resume in `cline-task-session-service.ts`.
- UI: `web-ui/src/components/board-card.tsx` (`renderStatusMarker`), `detail-panels/task-action-row.tsx`, hooks `use-task-sessions.ts`, `use-board-interactions.ts`, `use-auto-continue.ts`, `use-review-auto-actions.ts`; settings: `runtime-settings-dialog.tsx`, `project-worktree-setup-section.tsx`, `use-runtime-config.ts`, `runtime-config-query.ts`, `SETTINGS_NAV_ITEMS` ordering.
- Tests: `test/integration/shutdown-coordinator.integration.test.ts`, `test/integration/runtime-state-stream.integration.test.ts` (`--skip-shutdown-cleanup` asserts cards/worktrees survive), `test/runtime/terminal/session-summary-settlement.test.ts`, worktree materializer tests (they absorbed the invariants from the deleted `test/runtime/task-worktree-mirroring.test.ts`: ignored paths stay ignored, mirroring is non-blocking).
- Docs to keep in sync: `STRUCTURE.md` (Shutdown, Task worktrees, provisioning, `interrupted` invariants), `AGENTS.md`, `DEVELOPMENT.md`, `TODO.md`.

## Gotchas
- `--skip-shutdown-cleanup` means "do not settle this instance's sessions" — a second instance (dogfood / dev-full scripts) must not settle another instance's shared sessions.
- UI can act on restored card state on mount: auto-review may resume commit/PR immediately; auto-continue can nudge once per app start because the in-memory turn-key ref resets on reload.
- Worktree cleanup belongs to the move-to-Done path (`cleanupTaskWorkspace`), never to process exit.
- This worktree symlinks `dist` and `node_modules` into `/Users/rob/dev/projects/kanban` — editing source uses the shared build/link setup. **Dependency changes now require the user to run `npm install` in that checkout** (the security floors landed in the lockfiles).
- Kanban memory auto-commits land in the user's checkout mid-session, so branch tip facts in this file can be stale by minutes — always re-read `git rev-parse` before acting on them.
- Repo rules: new files ≤300 lines, DRY with existing modules; husky re-runs `biome --staged && typecheck && test:precommit` (never `--no-verify`).

## Validation recipe used here
`npx @biomejs/biome check --write .` → `npm run typecheck` → `npm --prefix web-ui run typecheck` → `npm run test:fast` → `npm run test:integration` → `npm --prefix web-ui run test`. Post-merge state: biome + both tsc clean, **986/986** fast, **51/51** integration, **652/652** web-ui (husky re-ran biome + typecheck + fast tests on the merge commit itself). The old ~885/~899 root test count is pre-feature.

## Open follow-ups (do not act without a user message)
- Add the `AGENTS.md` line: "`main` is the fork's PR-staging branch (upstream + one-off cherry-picks); `rkc-custom` is the working branch — task work commits belong on `rkc-custom`." Awaiting the word.
- User to run `npm install` in `/Users/rob/dev/projects/kanban` so `node_modules` matches the new lockfile floors.
- `worktreeSetupCommand` currently lives in `<repo>/.cline/kanban/config.json`; moving it to committed `<repo>/.kanban/config.json` would share it with the team like `linkedProjects` — offered, unconfirmed.
- Optional auto-continue tweak: seed the turn key on first observation so a restart never re-nudges an already-finished turn. Proposed once, never confirmed.
- `idle` + warning note was chosen over a dedicated `suspended` state (avoids zod contract, state-machine, decision-gate and ~10 test-file churn). Revisit only if asked.
