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
- **Author filter is the user's rule for merge scope**: commits authored by upstream contributors (e.g. James Arlen) stay off `rkc-custom`; only our-author work is in scope. Sweep *all* our-author commits outside the branch before claiming anything is missing.
- Ask before running validation suites (biome/typecheck/tests) — the user's rules require it.
- Harness appends a task-status protocol to some turns (`GIT_STATUS:` / `KANBAN_STATUS:` as the final lines). Treat it as boilerplate reporting, not as new work — and do not report `committed`/`pushed` for a turn that only planned or investigated.

## Current session state — READ THIS FIRST
- **One revised plan is pending approval; nothing has been written, staged, or committed.** The revised plan text has replayed ~3 times verbatim (pre-approval noise, not new work). **Do not re-inspect or re-derive it — findings are recorded here. On a real user message, go straight to Phase 1.**
- Plan (revised after the author filter): **merge `9cac2165` only, not `main`.** Phase 2 is `git merge --no-ff 9cac2165` (merge commit, not cherry-pick, so a future `git merge main` sees it already merged). Everything else unchanged: Phase 0 notes in `IMPLEMENT.md`/`TODO.md` → 1 preflight (`git fetch origin`, clean tree, `git merge --ff-only rkc-custom`) → 2 the single-commit merge → 3 resolve by strategy → 4 validation (ask first) → 5 commit `Merge [FEAT] task worktree dependency provisioning onto rkc-custom` → 6 `git push origin HEAD:refs/heads/rkc-custom` → 7 verify.
- **Open questions to the user (blocking):** (1) merge commit vs cherry-pick for `9cac2165` — merge recommended; (2) may the agent run `test:fast` / the worktree `test:integration`; (3) security floors — leave `origin/main`'s electron/nanoid/dompurify bumps out entirely (default) or file as a separate follow-up; (4) `worktreeSetupCommand` location (faithful `.cline/kanban/config.json` vs committed `.kanban/config.json` for team sharing) — default faithful merge, raised as follow-up.
- Snapshot at planning time: worktree `HEAD` = `66c91e62`, local `rkc-custom` = `db059aa6`, `origin/rkc-custom` 2 commits behind local (memory commits). Re-check before merging/pushing.
- Prior work is **SHIPPED** and must not be re-planned: restart persistence (`ccb02a59 [FIX] keep task status across kanban restarts`, in `origin/rkc-custom`) and the detail-panel layout fix (`44082eb4`, pushed as `82c69484`; pre-commit gate: Biome + typecheck + 885 root tests passing).
- Older replay patterns: the restart plan and the original bug report ("on restart open cards get auto-moved to done") recur verbatim; both are pre-ship history. Their line refs are stale — check the tree, don't trust them.
- Also dead: the earlier **Option A (merge `main`) vs B** fork. A is rejected — it would drag upstream security commits onto the working branch against the user's author rule. Do not re-propose it.

## Branch topology / git facts (durable)
- **`main` is the fork's PR-staging branch** (upstream base + one-off cherry-picks). **`rkc-custom` is the working branch — task work commits belong on `rkc-custom`.** This mis-filing is the bug class being fixed; a matching AGENTS.md bullet is proposed but not yet written.
- `main` (`b0569b99` == `origin/main`) has 4 commits `rkc-custom` lacks: `9cac2165 [FEAT] provision task worktree dependencies reliably` (ours — the only one in scope), `abd4912c` + `98c73738` (upstream security floors, exclude), `b0569b99` (merge of upstream — our author, exclude by intent). Reflog: clone from `casadomusdev/kanban` at `14e371ff` → cherry-pick of the FEAT → upstream merge.
- `9cac2165^` (`14e371ff`) is **already an ancestor of `rkc-custom`** → a single-commit merge pulls in zero upstream commits and leaves `package.json`/lockfile untouched. **No `npm install` needed.**
- `b0569b99` stays the one permanent "our-author but not on `rkc-custom`" commit (it merges upstream work) — report it, don't chase it.
- Author sweep result (already done, don't redo): 81 distinct our-author subjects outside `rkc-custom`; 22 lack a same-subject counterpart; 21 are `pr/*` upstream re-authorings already present under our bracket-style subjects, the 22nd is the merge commit. **The worktree-dependency feature is the only genuinely absent our-author work.**
- The feature exists in 3 variants — `9cac2165` (fork `[FEAT]`, on `main`), `cf74e50f` (`pr/18-worktree-deps`), `e474a83d` (`fix/worktree-deps`). Byte-identical blobs for all 40 code/test/web-ui files; only `STRUCTURE.md`/`TODO.md` differ (PR bases lack fork docs); all three delete `test/runtime/task-worktree-mirroring.test.ts`. Use `9cac2165`.
- `rkc-custom` is ~91 commits ahead of that merge base and contains none of the feature's files (`worktree-materializer.ts`, `ignored-paths.ts`, `managed-excludes.ts`, `project-worktree-setup-section.tsx` all absent).
- The task worktree runs a **detached HEAD that lags local `rkc-custom`** because Kanban auto-commits memory in the user's checkout mid-session; `origin/rkc-custom` also lags local. Expect this race again at push time — re-fetch and re-merge rather than force.
- Push recovery if rejected: `git fetch origin && git merge rkc-custom` (take the branch side for `.kanban/memory.md`); if it still can't fast-forward, land the commit from a scratch checkout, never by re-pointing this worktree. The user's local checkout is fast-forwarded by Kanban, not by the agent.
- Leave `main` as-is; removing our cherry-pick means force-pushing a shared branch (offered separately, not recommended).

## The pending merge: known traps (durable if approved)
- ~17 conflicting files, all on our side of the fork (identical set for the single-commit merge).
- Docs (`AGENTS.md`, `STRUCTURE.md`, `TODO.md`) arrive as **stale early-fork versions** (add/add; upstream STRUCTURE.md ~140 lines vs our ~997) → keep ours, port only new facts; also review auto-merged `README.md`/`DEVELOPMENT.md` hunks.
- `src/workspace/task-worktree.ts`: incoming is a rewrite (381 lines splitting into materializer / setup-command / mirror / excludes); ours has since gained out-of-band rebuild + `task-worktree-swap.ts` staging + linked checkouts. Needs architecture reconciliation, not marker-clicking. Rebuild-lossless is a hard contract — stop and report rather than drop it.
- **Duplicate patch modules**: incoming `src/workspace/task-worktree-patch.ts` vs our `src/workspace/worktree-patch.ts` → converge on one.
- **Project-config ownership hazard**: incoming `src/config/project-worktree-config.ts` (`writeRuntimeProjectConfigFile`) deletes the config file when nothing is set; our `<repo>/.kanban/config.json` is one multi-owner file (`memory`, `linkedProjects`) via `updateProjectConfig`. A naive merge could delete sibling keys on a settings save. It also reads `<repo>/.cline/kanban/config.json`, the same file `runtime-config.ts` writes — that overlap is fine.
- Non-conflicting renames to apply: `src/server/process-termination.ts` → `src/core/process-termination.ts` (R100, 2 importers); `task-worktree-turbopack.ts` → `worktree-build-detection.ts` (R085, 1 importer + test rename); new `src/core/runtime-logger.ts` (`reportRuntimeWarning` / `setRuntimeWarningSink`, consistent with `grit/no-console.grit`).
- `test/runtime/task-worktree-mirroring.test.ts` is deleted upstream but its invariants ("ignored paths stay ignored", "mirroring is non-blocking") must move into the new materializer tests.
- web-ui side: keep our dialog/config plumbing, add `ProjectWorktreeSetupSection` in the position that keeps `SETTINGS_NAV_ITEMS` and section order in sync; update runtime-config mocks in the ~7 affected test files.
- Open follow-up: `worktreeSetupCommand` currently lives in `<repo>/.cline/kanban/config.json`; moving it to committed `<repo>/.kanban/config.json` would share it with the team like `linkedProjects`.
- Proposed (not yet written) AGENTS.md bullet: "`main` is the fork's PR-staging branch (upstream + one-off cherry-picks); `rkc-custom` is the working branch — task work commits belong on `rkc-custom`."
- Repo rules: new files ≤300 lines, DRY with existing modules; husky re-runs `biome --staged && typecheck && test:precommit` (never `--no-verify`).
- Validation order used here: `npx @biomejs/biome check --write .` → `npm run typecheck` → `npm --prefix web-ui run typecheck` → `npm run test:fast` → `npm run test:integration` → `npm --prefix web-ui run test -- runtime-config`.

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
- Shutdown: `src/core/graceful-shutdown.ts` → `src/server/shutdown-coordinator.ts` (`shutdownRuntimeServer`, `persistSettledSessions`); `src/terminal/session-manager.ts` (`settleSessionsForShutdown`; `markInterruptedAndStopAll` is the deliberate-stop path, keep it).
- Pure settlement helper: `src/terminal/session-summary-settlement.ts` (`settleRestartedSessionSummary` + restart note text).
- Startup hydration: `src/server/workspace-registry.ts` (`hydrateFromRecord`, `collectProjectWorktreeTaskIdsForRemoval`); state writes via `mutateWorkspaceState` in `workspace-state.ts` (takes the lock, no `expectedRevision`, can't raise `WorkspaceStateConflictError`).
- Session start: `src/core/api-contract.ts`, `src/trpc/runtime-api.ts`, `src/terminal/agent-session-adapters.ts`; Cline resume in `cline-task-session-service.ts`.
- UI: `web-ui/src/components/board-card.tsx` (`renderStatusMarker`), `detail-panels/task-action-row.tsx`, hooks `use-task-sessions.ts`, `use-board-interactions.ts`, `use-auto-continue.ts`, `use-review-auto-actions.ts`; settings: `runtime-settings-dialog.tsx`, `use-runtime-config.ts`, `runtime-config-query.ts`, `SETTINGS_NAV_ITEMS` ordering.
- Tests: `test/integration/shutdown-coordinator.integration.test.ts`, `test/integration/runtime-state-stream.integration.test.ts` (`--skip-shutdown-cleanup` asserts cards/worktrees survive), `test/runtime/terminal/session-summary-settlement.test.ts`.
- Docs to keep in sync: `STRUCTURE.md` (Shutdown, Task worktrees, `interrupted` invariants), `AGENTS.md`, `DEVELOPMENT.md`, `TODO.md`.

## Gotchas
- `--skip-shutdown-cleanup` means "do not settle this instance's sessions" — a second instance (dogfood / dev-full scripts) must not settle another instance's shared sessions.
- UI can act on restored card state on mount: auto-review may resume commit/PR immediately; auto-continue can nudge once per app start because the in-memory turn-key ref resets on reload.
- Worktree cleanup belongs to the move-to-Done path (`cleanupTaskWorkspace`), never to process exit.
- This worktree symlinks `dist` and `node_modules` into `/Users/rob/dev/projects/kanban` — editing source needs the shared build/link setup, not a fresh install; dependency changes require the user to run `npm install` (not needed for the current single-commit merge).
- Kanban memory auto-commits land in the user's checkout mid-session, so branch tip facts in this file can be stale by minutes — always re-read `git rev-parse` before acting on them.

## Open follow-ups (do not act without a user message)
- Approve the revised plan and answer the four open questions (merge-vs-cherry-pick, test permission, security floors, `worktreeSetupCommand` location).
- Optional: land `origin/main`'s electron/nanoid/dompurify floors on `rkc-custom` as a deliberate separate commit/card if the user wants them.
- Optional auto-continue tweak: seed the turn key on first observation so a restart never re-nudges an already-finished turn. Proposed once, never confirmed.
- `idle` + warning note was chosen over a dedicated `suspended` state (avoids zod contract, state-machine, decision-gate and ~10 test-file churn). Revisit only if asked.
