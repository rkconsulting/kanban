# Kanban project memory

## Working with the user
- **Plan first:** inspect code, present a concrete plan with exact files/lines/invariants, then stop for explicit approval before any write/edit. The user says when to implement. Short directives mean implement, not re-plan.
- **Send a report once, then wait.** Silence is not approval. Batches that verbatim-repeat an already-delivered plan/report/completion summary are **no-ops**: do not re-derive, re-plan, re-report, or touch files — just keep memory current. Only a genuine new answer/decision moves work forward.
- Expect design input beyond the literal ask: sketch what else belongs, converge, but do not implement extras unasked.
- End plans with behaviour changes needing explicit yes/no, plus numbered questions for real design forks.
## Working agreements
- **Plan first:** inspect code; give a concrete plan with exact files/lines/invariants; stop for explicit approval before writes. Short directives mean *implement*, not re-plan.
- **Report once, then wait.** Silence ≠ approval. Verbatim re-sends are no-ops: don’t re-derive, re-plan, re-report, or touch files.
- Expect design input beyond the literal ask: sketch what else belongs, converge; don’t implement unasked extras. End plans with behaviour changes needing explicit yes/no + numbered questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement.
- **Never commit/push without explicit go-ahead.** Landing is the user’s call; leave the branch untouched for visual verification if asked. Land from this worktree with `kanban task land`.
- Never rewrite/rebase user commits in their main checkout. If diverged, report exact state + fix command. In this worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- **Never run git in `/Users/rob/dev/projects/kanban`** (the user’s checkout). Base-branch sync fast-forwards it, or the user runs `git -C … pull --ff-only` / top-bar `⇅`. We only report state and the command.
- Before pushing, confirm the commit lands on top of `origin`, not merely that it applied — stale-base commits can silently revert newer changes.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams.
- Don’t touch dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in “what’s missing from branch” sweeps.
- Ask before validation suites, except where an approved plan already authorised them. Pre-commit hook runs typecheck + `test:fast`; a landed commit is validated by definition.
- Small-file rule: split rather than grow a file past ~hundreds of lines.

## Dedupe state — read first
- **The entire latest batch is byte-identical re-sends. Zero new information.** Do not re-derive, re-report, or re-verify any of it.
- **Proposal A report** (diagnosis + P0–P10 + B1–B10 + Q1–Q7, “still no edits”): re-sent verbatim extremely many times (multiple times per batch). **No-op.** Durable content distilled below. The user has never answered B1–B10 / Q1–Q7; nothing written to `IMPLEMENT.md` for A.
- **Proposal B “Implementation complete” report** (detached-worktree base-ref UI, 689/97 green, “Nothing is committed… say the word”): re-sent verbatim repeatedly. **No-op.** Durable content below.
- **Never commit or push without explicit go-ahead.** Ask; leave the branch untouched if the user wants visual verification first.
- Never rewrite/rebase the user's own commits in their main checkout; if diverged, report exact state and the fix command. In this task worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- **Never run git in `/Users/rob/dev/projects/kanban`** — that checkout is the user's. Kanban's base-branch sync fast-forwards it, or the user runs `git -C … pull --ff-only` / top-bar `⇅` (`workspace.reconcileBaseBranch`). We only report state and the command.
- Before pushing, confirm what the commit lands on top of `origin`, not just that it applied — a stale-base commit can silently revert newer changes. If the push is rejected non-fast-forward, land via a scratch checkout cherry-pick on top of current `origin/rkc-custom`, then remove the scratch worktree.
- When a fix appears to do nothing, verify the running process and asset path before theorising; the user expects evidence from real seams.
- Do not touch the dependency tree/lockfile unasked — offer options and a recommendation.
- **Author filter:** only our-author commits count in "what's missing from the branch" sweeps.
- Ask before validation suites (biome/typecheck/tests), except where the user's plan answers already authorised them.
- Pre-commit hook runs typecheck + `test:fast` on every commit (~1003 tests at last count), so a landed commit is validated by definition.

## Session state — read first
- **`origin/rkc-custom` tip is `e21186e59c4f34843b545ad36553fd74f8ef0b01`** (landed by direct fast-forward `fed246c0..e21186e5`). This worktree has **no uncommitted work**. Nothing force-pushed.
- **No-op history:** the first lock/safety-net/`landTask` landing was a cherry-pick (worktree `ec68f815`, pushed as `4a97678a` on top of `9ca24aff` after a non-fast-forward rejection); that report predates later commits and has been repeated verbatim many times. Likewise the Resume-removal/Add-Feature plan has now been re-sent verbatim ~5×. All such batches are **no-ops** — do not re-report or re-land.
- **History note:** the first landing of the lock/safety-net/`landTask` work was a cherry-pick — worktree commit `ec68f815`, pushed as `4a97678a` on top of `9ca24aff` after a non-fast-forward rejection. That report predates later commits and has been repeated verbatim many times; those batches are **no-ops** — do not re-report or re-land.
- **Last shipped, newest first on `origin/rkc-custom`:** `e21186e5` lock-compromise crash fix + `kanban task land` + memory `[UPD]` squash → `fed246c0` reopen a task's Cline session instead of failing a restored send → `3d531b3f` Cline transcript-loading state → `6ab968aa` chat draft durability/transcript resilience/connection grace → `a182b079` "Preparing worktree…" card indicator.
- **Local `rkc-custom` checkout in `/Users/rob/dev/projects/kanban` still needs user reconcile.** Clean but diverged from `origin/rkc-custom` (re-check counts, don't quote stale ones). `git merge --ff-only` correctly refused and changed nothing. Fix is theirs: `git pull --rebase` (or `⇅`), then root `npm run build`, then restart `kanban` — server/runtime code, so only live after that.
- **Other outstanding:** `npm install` in that checkout (lockfiles changed; use `npm install`, **not** `npm ci`). Offered, unconfirmed: bump `js-yaml` override floor (was `>=4.3.1 <5`).
- Open ask to the user, not yet taken up: resolve the committed conflict markers (below) — user said "separately when you want". Don't touch unasked.

## Pending proposal — Resume removal + Add Feature (awaiting D1–D6)
- No files modified. Delivered once; **wait for D1–D6 answers/go-ahead; do not re-derive or re-report.**
- **Finding:** `Resume Session` (`web-ui/src/components/detail-panels/task-action-row.tsx:126-136`) → `handleResumeTaskSession` (`web-ui/src/hooks/use-board-interactions.ts:916-946`) → `ensureTaskWorkspace` + `startTaskSession(task, { resume: true })`.
- **Cline native chat already cold-starts on send:** `runtime.sendTaskChatMessage` (`src/trpc/runtime-api.ts:722-760`) prepares the worktree and calls `startTaskSession` when `sendTaskSessionInput` returns `null`; the button is redundant there.
- **PTY/CLI agents are not automatic across a Kanban restart:** `terminalManager.writeInput` returns `null` → *"Task session is not running."* (`src/trpc/runtime-api.ts:467-475`). `src/terminal/session-manager.ts:1054-1100` only auto-restarts a **live** process exiting with listeners attached; after a runtime restart the entry is gone. Removal is lossless only if Phase 2 ships.
- **Keep:** `resumeTaskFromTrash` (restore from Done) and `pendingTaskSessionById` ("Preparing worktree…" card) still legitimately use `startTaskSession({ resume: true })` / `resumeSession`. Only the *button* is redundant.
- **Feature landing gap:** `kanban task land` always pushes `HEAD:refs/heads/<base>` and fast-forwards the base checkout (`src/workspace/task-land.ts:117-159`); request schema has only `taskId` (`src/core/api-contract.ts:325-348`); the worktree contract forbids agents running raw `git push` (`src/prompts/task-worktree-contract.ts:86-88`). A feature-branch action needs a real landing target.
- **Phases:** 0 bookkeeping (`IMPLEMENT.md`/`TODO.md`); 1 remove button/props/handler/tests across `task-action-row.tsx`, `cline-agent-chat-panel.tsx`, `agent-terminal-panel.tsx`, `card-detail-view.tsx`, `App.tsx`, `use-board-interactions.ts`; 2 PTY cold-start in `sendTaskSessionInput` mirroring chat; 3 `kanban task land --branch <name>` (commit → push to target branch → **skip** base-checkout sync; validation rejects bad/`-`-leading/`..`/`.lock`/base-equal names); 4 `Add Feature` action (label, prompt builder, third loading slot in `use-git-actions`, settings-editable 6th Action Prompt, config plumbing + fixtures, one contract line); 5 tests; 6 docs + land.
- **Feature prompt requirements:** land on a new feature branch, never touch `{{base_ref}}`, use `kanban task land --branch <branch>`, follow repo branch prefix convention, wait/retry on `index.lock`, never force-push, document the feature (customisation record / `docs/<slug>.md` with upstream files + re-apply notes), version it per repo convention, commit docs/version on the same branch, report Branch/Commit/Pushed/base untouched/Docs/Version/Follow-up.
- **Recommended decisions:** D1(b) ship PTY cold-start so removal is lossless; D2(a) deterministic `kanban task land --branch`; D3(a) settings-editable action prompt; D4(a) one-shot `Add Feature`, later `Commit + Push` still targets base; D5 label `Add Feature` with meaning in tooltip; D6 first action-row item, `variant="default"`, order Add Feature → Commit + Push → Open PR → Create Project Memory → Add to .clinerules → cancel → Move Card To Done.

## Known repo gotcha — committed conflict markers
- `AGENTS.md` (~112-117), `STRUCTURE.md` (~867-893), `TODO.md` (~52-102) contain **literal unresolved merge-conflict markers** (`<<<<<<< HEAD` / `=======` / `>>>>>>> 95e7f542`) present **at HEAD**, left by an earlier cherry-pick. Not introduced by recent edits (different regions); committing neither adds nor removes them.
- Especially worth fixing in `AGENTS.md` since agents read it. Fix separately or folded in — do not touch unasked.
## Architecture notes (repo)
- Task worktrees are created `git worktree add --detach`, so `branch` is `null` in workspace snapshots; `card.baseRef` (and its copy in the workspace metadata stream) is already delivered to the browser.
- Key paths: `src/workspace/` (task-land, base-branch sync/reconcile, worktree lifecycle), `src/memory/` (project-memory commit/consolidation), `web-ui/src/components/` (board-card, top-bar, card-detail-view, git-status-pill), `web-ui/src/components/shared/`.
- Managed-file helpers follow a pattern: `managed-excludes.ts` writes a Kanban-owned block into `.git/info/*`.

## Git/memory integration hazards (Proposal A findings)
1. **`land` cannot succeed twice:** `src/workspace/task-land.ts:117` pushes `HEAD:refs/heads/<base>` with no fetch/integration. A worktree detached from base at time *T* becomes a non-ancestor as soon as anything pushes to `origin/<base>` (another task, an auto-memory commit) → deterministic rejection. `runtime-config.ts:123` tells the agent to “run it once more”, which cannot change anything; the contract forbids manual git push/merge/fetch, so the agent has zero legal moves. `task-land.ts:122` reports `gitStatus: "uncommitted"` even when the work was already committed.
2. **Memory commits cause the `⇅` failure:** `project-memory-commit.ts` amends the previous memory commit while it is unpushed (`isHeadCommitPushed` → `isHeadProjectMemoryCommit`), so the checkout permanently carries **exactly one unpushed `.kanban/memory.md` commit**. Any other branch push ⇒ `ahead=1, behind=1` ⇒ diverged ⇒ `⇅` appears (`base-branch-divergence-control.tsx:30-33`). `reconcileBaseBranchDivergence` rebases; both sides rewrote the same memory file ⇒ conflict in `.kanban/memory.md` ⇒ `reconcile-conflicted`, “left untouched”, diverged forever.
3. **Circular dirty-memory block:** `project-memory-consolidation.ts:180` writes, `:193` commits, but `commitProjectMemory` skips on `git_operation_in_progress` or `memory_ignored_by_git`, leaving the file dirty/untracked; that blocks the fast-forward (“untracked working tree files would be overwritten”). `git stash push --include-untracked` does **not** cover ignored files, so the stash ladder can’t help.
- Root cause framing: project memory is a conflicting writer on a shared branch by construction; neither `⇅` nor `land` has memory-specific handling.
## Architecture notes (durable)
- Base-branch sync lives in `src/workspace/base-branch-sync-git.ts` (`syncBaseBranchCheckout`, `reconcileBaseBranchDivergence`, `getSyncLock`); locking primitives in `src/fs/locked-file-system.ts` (`withLocks`, `proper-lockfile`).
- The `.../.git/kanban-base-branch-sync.lock` path is a **directory created by `proper-lockfile`** for Kanban's own base-branch sync — plain git never touches it. Its default `onCompromised` throws from a `setTimeout`; that was the crash cause.
- Warning plumbing: `reportRuntimeWarning`, sink set in `src/cli.ts` (~line 453, right after `setRuntimeWarningSink`); convention is **no `console.*` outside `cli.ts`**. Retired default prompt text goes to `src/config/legacy-default-prompt-templates.ts`.
- **"Commit + Push" used to be 100% prompt-driven:** `use-git-actions.ts` → `runTaskGitAction` only built `buildTaskGitActionPrompt`; the agent then ran raw `git fetch`/`git push` (per `task-worktree-contract.ts` ~86-90). No server-side deterministic landing existed. Now agents are told to use `kanban task land`.
- **No `SKILL.md` in this repo**; the worktree contract + `DEFAULT_COMMIT_PROMPT_TEMPLATE` in `runtime-config.ts` are the only injected guidance.
- `src/commands/task.ts` + `workspaceApi` mutations exist; precedent for a publish-style command is `kanban workspace checkouts publish`. `resolveTaskScope` is exported from `src/workspace/workspace.ts` and reused by `kanban task land`.
- Cherry-pick landings resolve `TODO.md`/`IMPLEMENT.md` to the **remote's** canonical versions; durable records of a change belong in `AGENTS.md`, `STRUCTURE.md`, `docs/architecture.md`.

## Proposal A — planned fixes (approved? no; no edits made)
- **P1** new `src/workspace/managed-attributes.ts` writing `.git/info/attributes` block `.kanban/memory.md merge=union` (shared git dir, covers all worktrees); call it wherever `syncManagedIgnoredPathExcludes` is called.
- **P2** `project-memory-commit.ts`: force-add when path is ignored but already tracked on HEAD; `project-memory-consolidation.ts`: cheap commit-only tick when nothing to consolidate (no model call) to close the dirty-file window.
- **P3** new `src/workspace/memory-safe-checkout.ts`: stash *excluding* `.kanban/memory.md`, carry local memory aside, move the branch, re-apply local memory (union), commit. Wire into `syncBaseBranchCheckout`, `reconcileBaseBranchDivergence`, `landTaskWork`.
- **P4** memory-only divergence detection (`src/memory/memory-path-scope.ts` + `git-sync.ts` probe) + `use-base-branch-autosync` auto-reconcile for that case.
- **P5** `land` integration: `task-land.ts` (orchestration) + new `task-land-integration.ts` (fetch/ancestor check/rebase/continue/abort, conflict classification, marker guard); `api-contract.ts` (`conflicted`, `aborted`, `conflictFiles`, `rebased`, request `abort`), `api-validation.ts`, `workspace-api.ts`, `commands/task.ts` (`--abort`, help).
- **P6** settings `landAutoRebase` (default **true**), `landAgentResolve` (default **false**) via `runtime-config.ts`, `api-contract.ts`, `branch-sync-settings-section.tsx`, `runtime-settings-dialog.tsx`, web-ui fixtures.
- **P7** instructions: new `DEFAULT_COMMIT_PROMPT_TEMPLATE` (drop “run it once more”, add conflict loop), old default → `legacy-default-prompt-templates.ts`, update `task-worktree-contract.ts` (landing is not a perimeter violation; conflicts resolved in worktree and re-landed), “task branch” → “task worktree” in `task-status-marker.ts`, `git-status-pill.tsx`.
- **P8** `deleteTaskWorktree` aborts an in-progress rebase before `preserveTaskWorktreeState`.
- **P9** docs (`AGENTS.md`, `STRUCTURE.md`, `docs/architecture.md`, memory) — current state only.
- **P10** `npm run typecheck`, `npm run lint`, focused suites, then (with OK) `npm run test:fast`, then `kanban task land`.
- Mechanics if later built: land = commit → fetch → ancestor? push : rebase onto `origin/<base>` → push; memory-only conflicts auto-resolved by union; other conflicts left paused with `outcome: "conflicted"` + file list handed back to the task agent (no button). `land --abort` restores pre-rebase HEAD. `landAgentResolve` reuses `src/config/divergence-prompt.ts` and `base-branch-reconcile-land.ts` verification rules.

## Proposal A — open decisions (never answered)
Behaviour flags pending yes/no: **B1** union attribute; **B2** force-add ignored-but-tracked; **B3** commit leftover dirty memory in a no-op tick; **B4** carry memory through branch moves; **B5** auto-rebase memory-only divergence; **B6** land auto-rebase + `landAutoRebase` default on; **B7** auto-resolve memory-only conflicts, hand back the rest; **B8** `land --abort`; **B9** land targets card `baseRef`, honest `gitStatus`; **B10** opt-in `landAgentResolve`.
Questions pending: (Q1) union merge vs local-wins for memory; (Q2) may Kanban push memory-only commits (recommended yes, gated); (Q3) B5 default vs gated on `autoRebaseDivergedBranch`; (Q4) `landAutoRebase` default; (Q5) ship `landAgentResolve` now or later; (Q6) keep `consolidationEnabled` on while fixing (recommended) vs off; (Q7) keep `⇅` “Resolve with agent…” button after B5/B7.

## Proposal B — detached-worktree base ref UI (implemented, uncommitted)
- Diagnosis: the base ref was never *rendered*, not missing. Board card fell back to `branch ?? headCommit.slice(0,8) ?? "HEAD"`; top bar to `branch ?? snapshot.headCommit.slice(0,8) ?? "initializing"`.
- New `web-ui/src/components/shared/base-ref-label.tsx` — `BaseRefLabel`: plain selectable ref text, optional branch glyph / `on` prefix, nothing for empty ref; one shared explanation string.
- `board-card.tsx` (serves both home board and detail sidebar): worktree line gains `⑂ <baseRef> @<head>`; cards with no worktree line (backlog, Done with unknown project path) get a compact muted `⑂ <baseRef>` row. Static strings only — cards stay O(1), no fetch.
- `top-bar.tsx`: `on <baseRef>` beside selected task ref; label now also falls back to `taskWorkspaceInfo.headCommit` so open tasks no longer show “initializing”.
- `card-detail-view.tsx`: `shrink-0` “Worktree base ref” band above the card list; `ColumnContextPanel` keeps owning scroll/height.
- Tests: new `base-ref-label.test.tsx` (6) plus base-ref cases in `board-card`, `top-bar` (store-mocked metadata), `card-detail-view` (band present/absent, `shrink-0`).
- Docs touched: `STRUCTURE.md` (new “Worktree base ref” section + invariants), `AGENTS.md` (detached-worktree note), `TODO.md` (shipped entry), `IMPLEMENT.md` (plan).
- Status: **nothing committed**; 10 modified + 2 new files. Landing is `kanban task land` from this worktree (pushes `rkc-custom`, fast-forwards the user’s checkout) — awaiting explicit go-ahead. Preview via `npm run web:dev` in this worktree against the live runtime.
- No runtime/server code changed ⇒ no restart needed; UI appears in the dogfood app only after `npm run web:build` in the user’s checkout.

## Gotchas
- Radix `ui/tooltip` **throws without a `TooltipProvider`** (broke 26 existing card tests). Prefer a native `title` for standalone labels, matching `git-status-pill.tsx` — also keeps text copy-friendly.
- `branch` is `null` for detached task worktrees: any UI fallback chain on `branch` will silently degrade to a commit hash.
- Panel/layout: keep new bands `shrink-0` and leave scroll/height ownership with the existing container component.

## Validation commands
- `npm run typecheck`, `npm run lint`, `npm run test:fast` (repo root).
- `npm --prefix web-ui run typecheck`; web-ui vitest (last run: 689 tests / 97 files green); `biome check` on touched files.
