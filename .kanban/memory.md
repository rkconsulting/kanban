# Kanban project memory

## Working with this user
- Plan first on feature work: inspect the codebase, present a concrete plan naming exact files/line refs/invariants, stop for explicit approval before any write tool or file edit. The user says when to implement.
- Expect design input beyond the literal ask: sketch what else belongs, then converge; don't implement extras unasked.
- End plans with the behaviour changes needing an explicit yes/no, plus numbered questions when there are real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then Phase 1. Answers arrive as short directives — once the user has spoken, implement rather than re-plan.
- **Never commit or push without an explicit go-ahead.** Ask; leave the branch untouched if the user wants to verify visually first.
- Never rewrite/rebase the user's own commits in their main checkout; if diverged, report the exact state and the fix command. In this task worktree: forward-only (`git merge --ff-only`), never checkout/switch/reset/stash/clean.
- Before pushing, confirm what the commit actually lands on top of `origin`, not just that it applied — a stale-base commit can silently revert newer changes.
- When a fix appears to do nothing, verify the running process and asset path before theorising; the user expects evidence from real seams.
- Don't touch the dependency tree/lockfile unasked — offer options and a recommendation instead.
- **Author filter**: only our-author commits count in a "what's missing from the branch" sweep; upstream contributors' commits (e.g. James Arlen) are not ours.
- Ask before running validation suites (biome/typecheck/tests).
- Harness appends `GIT_STATUS:` / `KANBAN_STATUS:` to some turns — boilerplate reporting, not new work. Never report `committed`/`pushed` for a turn that only planned or investigated.

## Session state — READ THIS FIRST
- **Nothing is in flight.** Both dependency merges are **shipped and pushed**: `origin/rkc-custom` = **`b2d2019b`** = merge commit `40c8399e` of `upstream/20261106a-vmp-floor-lifts` on top of `8a1d7004` (the earlier worktree-deps merge). Two `chore(memory)` commits that landed mid-flight were folded in, so the push was a clean fast-forward.
- **Replayed noise — do not re-derive or re-litigate.** Replayed verbatim many times: (a) the "Done — merged and pushed / 7 floors / 0 conflicts / js-yaml question / your step: npm install" report, (b) the post-worktree-merge "what landed / 17 conflicts / validation" report, (c) the upstream branch survey. Older replays (restart plan, "restart moves cards to Done" bug, Option A vs B, pre-approval merge plan) are pre-ship history; their line refs are stale.
- **Outstanding, all awaiting a user message:**
  1. `npm install` in `/Users/rob/dev/projects/kanban` — lockfiles changed twice now, and `node_modules` is symlinked from that checkout (outside this task). Use `npm install`, **not `npm ci`**: the merged lockfile came from the upstream branch's tree. Typecheck/fast tests pass on the current install.
  2. Offered, unconfirmed: bump `js-yaml` override floor from `>=4.3.1 <5` to `>=4.3.2 <5` in `package.json` + `packages/desktop/package.json` (clears CVE-2026-84375; no `js-yaml` resolved in our lockfile today, so it only bites on next install).
  3. One-line `AGENTS.md` addition: `main` is the fork's PR-staging branch; task work commits belong on `rkc-custom`. Proposed, not written.
  4. Optional: read `feat-scheduling` and write up how it fits our task/auto-continue seams (offered, unconfirmed).

## Branch topology / git facts (durable)
- **`main` is the fork's PR-staging branch** (upstream base + one-off cherry-picks). **`rkc-custom` is the working branch — task work commits belong there.**
- `main` is an **ancestor** of `rkc-custom` (`git rev-list --left-right --count main...rkc-custom` → `0 101`), so future `git merge main` is a no-op and the drift cannot return. `main` itself untouched (no force-push).
- History on the branch: `9cac2165 [FEAT] provision task worktree dependencies reliably` (ours), `abd4912c` + `98c73738` (upstream security floors: electron `^41.10.7`, nanoid, js-yaml, postcss, dompurify), merge `63313990` + `4403da96` (worktree deps), merge `40c8399e` + `b2d2019b` (VMP floors).
- The worktree-deps feature existed in 3 byte-identical variants (`9cac2165` on `main`, `cf74e50f` `pr/18-worktree-deps`, `e474a83d` `fix/worktree-deps`); `9cac2165` was used — no need to compare again.
- The 17 worktree-merge conflicts all took **our** skeleton (staging swap, lossless rebuild, linked checkouts, session-worktree resolution) with the incoming extraction adopted underneath.
- The task worktree can run a **detached HEAD lagging local `rkc-custom`** because Kanban auto-commits memory in the user's checkout mid-session; `origin/rkc-custom` can lag too. Expect the race again: fold new commits in (`git merge --ff-only`, taking the branch side for `.kanban/memory.md`) rather than re-pointing or force-pushing.
- Push rejected: `git fetch origin && git merge rkc-custom`; if it still can't fast-forward, land from a scratch checkout — never re-point this worktree.
- `git merge` does **not** trigger husky — run `typecheck` + `test:fast` explicitly after a merge.

## Dependency override inventory (ours — must survive every merge)
`nanoid` (both ranges), `js-yaml >=4.3.1 <5`, `postcss`, `dompurify`, `protobufjs`, `simple-git`, `esbuild`, `ws`, plus desktop's `electron ^41.10.7` / `esbuild ^0.28.1`. VMP merge also brought: `undici ^6.29.1`, `zod ^4.6.6`, `fast-uri >=3.1.9 <4`, `ip-address >=10.7.4 <11`, `hono >=4.13.11 <5`, `@hono/node-server >=1.19.18 <2`, `fast-xml-parser >=5.12.0 <6`. Those four files (3 package.jsons + root lockfile, 6-line desktop lock touch) are the only ones a floor merge should change.

## Upstream survey (done — do not re-derive)
- `upstream/main` = `98c73738` and is an **ancestor of our HEAD**: nothing new to take from `main`.
- **`20261106a-vmp-floor-lifts` is merged** (was the newest upstream commit anywhere, 2026-11-13; 0 conflicts). Nothing further to take from the VMP family except the `js-yaml` floor below.
- **`20260921a-kanban-js-yaml-override-floor`**: raises `js-yaml` to `>=4.3.2 <5`, past CVE-2026-84375. We're at `>=4.3.1 <5`. Only known remaining gap vs upstream — offered as a tiny local commit, awaiting the user.
- `pr/desktop-runtime-store` (#440): ~3.7k lines, runtime-store/auto-update + IPC + `KANBAN_CLI_OVERRIDE`, 1.1k lines of tests; 2 mechanical conflicts (based on the older `packages/desktop/package.json` — keep our electron/esbuild + overrides, add `pacote`/`semver`). Only worth it if we ship the desktop app; `KANBAN_CLI_OVERRIDE` alone is the useful piece.
- `feat-scheduling`: 1.8k lines / 21 files, scheduled + recurring task starts, scheduling UI. Stale base, small surface — **mine the idea, don't merge.**
- `max/remote-file-browser-2`: 2.4k / 16 files, remote file browser, git-clone wizard, path autocomplete. Relevant to SSH/tunnel usage; stale.
- `eve_job-queue-and-agents` (15k/69), `feat/cloud-execution-contract` (21.7k/84, John Choi), `hackathon-03-31-2026` (8.3k/70): huge and stale — read for ideas only; hackathon is multi-user/admin, not our direction.
- Remaining `refs/remotes/upstream/*` (`cline/*`, `arafatkatze/*`, older `pr/desktop-*`, older VMP branches) is already in main squashed, merged, or superseded.

## Worktree dependency provisioning (shipped) — architecture
- New modules under `src/workspace/`: `worktree-materializer.ts`, `worktree-setup-command.ts`, `worktree-dependency-mirror.ts`, `managed-excludes.ts`, `ignored-paths.ts`. Our `task-worktree.ts` skeleton kept; ~150 lines of inline mirroring deleted, file 994 → 822 lines.
- **One patch module only:** `src/workspace/worktree-patch.ts`. Incoming `task-worktree-patch.ts` was deleted; the trashed-task patch store moved into `worktree-patch.ts` — don't reintroduce a second home.
- `src/config/project-config-paths.ts` (14 lines) holds `getRuntimeProjectConfigPath`, extracted to break the `runtime-config` ↔ `project-worktree-config` import cycle.
- `src/core/runtime-logger.ts` (`reportRuntimeWarning` / `setRuntimeWarningSink`) is the sanctioned warning path, consistent with `grit/no-console.grit`.
- Renames: `src/server/process-termination.ts` → `src/core/process-termination.ts`; `task-worktree-turbopack.ts` → `worktree-build-detection.ts`.
- **Config ownership:** `<repo>/.cline/kanban/config.json` owners are `shortcuts` and `worktreeSetupCommand` — same writer, so "delete when empty" is safe there. `<repo>/.kanban/config.json` is multi-owner (`memory`, `linkedProjects`) via `updateProjectConfig` — never write without the merge or a settings save deletes sibling keys.
- web-ui: `ProjectWorktreeSetupSection` added in an order matching `SETTINGS_NAV_ITEMS`; shared `RuntimeConfigSaveRequest` type (superset of old inline types + `worktreeSetupCommand`); dialog keeps our `hasPromptTemplateChanges` memo.
- Docs kept in sync: `AGENTS.md` provisioning bullets, `STRUCTURE.md` provisioning subsection, `TODO.md` shipped entry + follow-ups.

## Restart / shutdown invariants (durable, shipped)
- **A runtime restart settles the live-session dimension only — it never rewrites the board.** Cards keep column and worktree; nothing moves to Done; no worktree deleted at exit.
- `interrupted` is reserved for *deliberate* stops (Pause/Stop, project removal via `workspace-registry.ts`, `projects-api.ts`); a restart is not a session death.
- `running` settles to `idle` with a `warningMessage` note (amber composer note, cleared on next dispatch); agentId, cwd, usage/cost, checkpoints, hook activity preserved. `awaiting_review` stays put; `idle`/`failed` untouched.
- Settling clears `pid` and `reviewReason`, uses a `shuttingDown` guard so the async PTY exit handler can't rewrite the summary, and emits the settled summary.
- Restart and crash share one pure settlement helper; a SIGKILL leaving `running` in `sessions.json` is settled on hydrate (single `mutateWorkspaceState` write, only when stale).
- `awaiting_review` / `running` are the "live session" states that disable resume affordances.

## Resume plumbing (durable)
- Start request carries `resume?: boolean` (contract + tRPC runtime API). Cline resumes via `resumeFromPersistence` with an empty prompt ⇒ history hydrated, `initialState: "idle"`, no turn dispatched; PTY agents use `--continue`/`--resume`.
- "Skip kickoff prompt" and `broadcastTaskChatCleared` stay keyed on the trash-resume flag, so in-place resume never wipes the transcript. Turn checkpoints skipped when resuming.
- `renderStatusMarker` shows a spinner only for `running`; resting in-progress cards get a muted "not running" glyph. **Resume Session** lives in `task-action-row.tsx` (documented home for new action buttons), disabled while live.

## Key file locations
- Task worktrees: `src/workspace/task-worktree.ts` (skeleton), `worktree-materializer.ts`, `worktree-setup-command.ts`, `worktree-dependency-mirror.ts`, `managed-excludes.ts`, `ignored-paths.ts`, `worktree-patch.ts`, `task-worktree-swap.ts`, `worktree-build-detection.ts`; `src/config/project-worktree-config.ts` + `project-config-paths.ts`; `src/core/runtime-logger.ts`, `src/core/process-termination.ts`.
- Shutdown: `src/core/graceful-shutdown.ts` → `src/server/shutdown-coordinator.ts` (`shutdownRuntimeServer`, `persistSettledSessions`); `src/terminal/session-manager.ts` (`settleSessionsForShutdown`; `markInterruptedAndStopAll` is the deliberate-stop path, keep it).
- Pure settlement helper: `src/terminal/session-summary-settlement.ts` (`settleRestartedSessionSummary` + restart note text).
- Startup hydration: `src/server/workspace-registry.ts` (`hydrateFromRecord`, `collectProjectWorktreeTaskIdsForRemoval`); state writes via `mutateWorkspaceState` in `workspace-state.ts` (takes the lock, no `expectedRevision`, can't raise `WorkspaceStateConflictError`).
- Session start: `src/core/api-contract.ts`, `src/trpc/runtime-api.ts`, `src/terminal/agent-session-adapters.ts`; Cline resume in `cline-task-session-service.ts`.
- UI: `web-ui/src/components/board-card.tsx` (`renderStatusMarker`), `detail-panels/task-action-row.tsx`, hooks `use-task-sessions.ts`, `use-board-interactions.ts`, `use-auto-continue.ts`, `use-review-auto-actions.ts`; settings `runtime-settings-dialog.tsx`, `project-worktree-setup-section.tsx`, `use-runtime-config.ts`, `runtime-config-query.ts`, `SETTINGS_NAV_ITEMS` ordering.
- Tests: `test/integration/shutdown-coordinator.integration.test.ts`, `test/integration/runtime-state-stream.integration.test.ts` (`--skip-shutdown-cleanup` asserts cards/worktrees survive), `test/runtime/terminal/session-summary-settlement.test.ts`, worktree materializer tests (absorbed the invariants from the deleted `test/runtime/task-worktree-mirroring.test.ts`: ignored paths stay ignored, mirroring is non-blocking).
- Docs to keep in sync: `STRUCTURE.md`, `AGENTS.md`, `DEVELOPMENT.md`, `TODO.md`.

## Gotchas
- `--skip-shutdown-cleanup` means "do not settle this instance's sessions" — a second instance (dogfood / dev-full scripts) must not settle another instance's shared sessions.
- UI can act on restored card state on mount: auto-review may resume commit/PR immediately; auto-continue can nudge once per app start because the in-memory turn-key ref resets on reload.
- Worktree cleanup belongs to the move-to-Done path (`cleanupTaskWorkspace`), never to process exit.
- This worktree symlinks `dist` and `node_modules` into `/Users/rob/dev/projects/kanban`; dependency changes require the user to run `npm install` there.
- Kanban memory auto-commits land in the user's checkout mid-session, so branch-tip facts here can be minutes stale — re-read `git rev-parse` before acting.
- Repo rules: new files ≤300 lines, DRY with existing modules; husky runs `biome --staged && typecheck && test:precommit` (never `--no-verify`).

## Validation recipe used here
`npx @biomejs/biome check --write .` → `npm run typecheck` → `npm --prefix web-ui run typecheck` → `npm run test:fast` → `npm run test:integration` → `npm --prefix web-ui run test`. Post-merge baseline: biome + both tsc clean, **986/986** fast, **51/51** integration, **652/652** web-ui (husky re-ran biome + typecheck + fast tests on the worktree-deps merge commit; the VMP merge commit got an explicit `tsc` + `test:fast` instead). The old ~885/~899 root counts are pre-feature.

## Open follow-ups (do not act without a user message)
- User to run `npm install` in `/Users/rob/dev/projects/kanban` so `node_modules` matches the current lockfile/floors.
- Bump `js-yaml` override to `>=4.3.2 <5` in root + desktop `package.json` (CVE-2026-84375) — proposed, awaiting yes/no.
- Add the `AGENTS.md` line: "`main` is the fork's PR-staging branch (upstream + one-off cherry-picks); `rkc-custom` is the working branch — task work commits belong on `rkc-custom`."
- Optional `feat-scheduling` fit write-up (mine the idea, don't merge).
- `worktreeSetupCommand` lives in `<repo>/.cline/kanban/config.json`; moving it to committed `<repo>/.kanban/config.json` would share it with the team like `linkedProjects` — offered, unconfirmed.
- Optional auto-continue tweak: seed the turn key on first observation so a restart never re-nudges a finished turn. Proposed once, never confirmed.
- `idle` + warning note was chosen over a dedicated `suspended` state (avoids zod contract, state-machine, decision-gate and ~10 test-file churn). Revisit only if asked.
