# IMPLEMENT

## GOAL
Tame the auto-memory commit churn: (1) document how often it runs, (2) give every
project-memory commit an `[UPD]` prefix per repo commit conventions, and (3) stop a
run of consecutive memory commits piling up by squashing them into a single commit
while the last commit is also a project-memory update.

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
