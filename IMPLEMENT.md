# IMPLEMENT

## GOAL
Keep a task's worktree base ref visible after the task starts. The base ref is chosen
from a dropdown when the task is created, but a running task shows nothing about that
selection anywhere in the UI, so the only ref on screen is a bare commit hash.

## ANALYSIS
- `baseRef` is a persisted card field and already reaches the browser twice: on the card
  (`runtimeBoardCardSchema` -> `types/board.ts`) and per active task in the workspace
  metadata stream (`workspace-metadata-monitor.ts` -> `runtimeTaskWorkspaceMetadataSchema`
  -> `stores/workspace-metadata-store.ts`). Nothing new is needed from the runtime.
- Task worktrees are `git worktree add --detach`, so a running task's worktree has
  `branch: null`. Both places that show a task's ref therefore fall back to a short HEAD
  commit: the card (`reviewRefLabel`) and the top bar's selected-task branch label.
  That fallback is exactly why the selection looks lost.
- Surfaces to cover: board card (backlog / in progress / review / done, and the detail
  sidebar mounts the same card), the top bar for the open task, and the detail sidebar.
- Card cost must stay O(1): `card.baseRef` is a static string on the card object, so the
  badge needs no fetch and no per-card subscription.

## IMPLEMENTATION
- `web-ui/src/components/shared/base-ref-label.tsx` — `BaseRefLabel` renders the ref as
  plain selectable text (optional branch glyph, optional prefix, `null` for an empty
  ref) with the one tooltip wording that explains it. Three call sites.
- `web-ui/src/components/board-card.tsx` — the worktree line reads
  `path  <glyph> <baseRef>  @<head>  (n files +a -d)`; the base ref replaces nothing, the
  head hash and change counts stay. Cards without a worktree line (backlog, or a Done
  card with no known workspace path) get a compact muted base-ref row.
- `web-ui/src/components/top-bar.tsx` — `on <baseRef>` beside the selected task's branch
  chip (desktop only; mobile is covered by the card).
- `web-ui/src/components/card-detail-view.tsx` — a `shrink-0` band above the card list in
  the detail sidebar naming the worktree base ref.
- Tests: `base-ref-label.test.tsx`, plus assertions in `board-card.test.tsx`,
  `top-bar.test.tsx`, `card-detail-view.test.tsx`.
- Docs: `STRUCTURE.md` (new file), `AGENTS.md` (detached worktrees have no branch name).
- Not in scope: verifying `baseRef` against `origin/<baseRef>`, showing the commit the
  worktree was created from, or changing worktree creation / landing.

## ANALYSIS
- The only production trigger is `startMemoryConsolidationScheduler` in
  `src/server/runtime-server.ts:150`, with no `intervalMs` override, so it runs every
  `DEFAULT_INTERVAL_MS = 5 * 60 * 1000` (`src/memory/project-memory-scheduler.ts:27`).
- Each tick calls `consolidateProjectMemory` per workspace; a commit only happens when
  new archive history exists, the LLM returns non-empty content, and `memory.md`
  actually changed (`project-memory-commit.ts` returns `no_memory_changes` otherwise).
  So at most one commit per project per 5 minutes, only when there was real new history.
- The commit lives in `commitProjectMemory`/`commitMemoryFile` (`project-memory-commit.ts`).
  Message constant is `PROJECT_MEMORY_COMMIT_MESSAGE`, referenced only there.
- Consolidation tests inject a `commitMemory` mock, so changing the real commit helper
  only needs new real-git tests in `project-memory-commit.test.ts`.
- Verified against real git: `git commit --amend --no-verify -m MSG -- <path>` is a
  partial amend — commit count unchanged, only the path's content folds in, and other
  staged work stays staged. Safe to use.

## IMPLEMENTATION
- `src/memory/project-memory-commit.ts`
  - `PROJECT_MEMORY_COMMIT_MESSAGE = "[UPD] update project memory"`.
  - Helpers: `hasCommitParent`, `isHeadProjectMemoryCommit` (HEAD's changed-file set is
    exactly the memory path — message-agnostic), `isHeadCommitPushed`
    (`merge-base --is-ancestor HEAD @{upstream}`; no upstream ⇒ not pushed).
  - Amend only when HEAD is a memory commit, it has a parent, and it is not pushed;
    otherwise create a normal path-limited commit. Shared `index.lock` one-shot retry.
  - Result shape unchanged (`committed`, `commit`, `skipReason`, `error`).
- `test/runtime/memory/project-memory-commit.test.ts` — real-git tests for the `[UPD]`
  message, amend-in-place, work-commit boundary forcing a new commit, pushed commit not
  amended, and unrelated staged work surviving an amend.
- Docs (current state only): `AGENTS.md` (~105), `STRUCTURE.md` (~395-398),
  `docs/architecture.md` (~421), `TODO.md` shipped entry.
- Validation: `npm run typecheck`, memory suites, `npm run test:fast`.
