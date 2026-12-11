# Kanban — project memory

## Working agreements
- **Plan first:** inspect code; give a concrete plan naming exact files/lines/invariants; stop for explicit approval. A short directive means **implement, don’t re-plan**.
- **“Inspect only, no write tools” is absolute:** leave the worktree clean; state “no files have been modified” even on plan turns.
- **Remote inspection is read-only:** `git log` / `gh api` only; no `git fetch`, remote mutation, or network during inspection.
- **Report once, then wait.** Silence = awaiting approval, not approval. **Never re-emit a delivered plan, report, or completion summary** (see *Recorded deliveries*); trust the record. Verbatim re-sends are no-ops — don’t re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copies. If a nudge is needed: one short line only — “Still waiting on approval / go-ahead.” Never the body.
- **Duplicated reports are the biggest noise source** — dozens of byte-identical copies can arrive in one batch. Assume “same batch, same payload” unless content differs; any repeat is zero-work. Don’t keep copy counters — they drift and add no information. A batch repeating a recorded plan/report gets a one-line status at most.
- Report landings as **one short line per item** (commit, pushed, local checkout, follow-up), not an essay.
- **Task status protocol:** write the two required status marker lines as the **very last lines** of the final message each turn — see *Task status protocol* below.
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don’t implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval / docs are part of “done”:** follow *Delivery / docs checklist for “done”* below (update `IMPLEMENT.md`/`TODO.md` first, clear on ship, move to Shipped, update `AGENTS.md` + `STRUCTURE.md`, upstream-limitation notes under `docs/*.md`).
- **`IMPLEMENT.md` may hold another workstream’s live plan** (cross-project handoff, phases 2–3 open). If yours doesn’t own it, do **not** overwrite it with “Empty.”/notes — record the work in `TODO.md` Shipped instead; never clobber it.
- **Small-file rule:** split rather than grow past a hard line cap (some files have explicit caps, e.g. `cline-markdown-content.tsx` was 199 lines, now 127); extract a shared helper rather than copy a block a third time.
- **Mutation-check new tests/guards** when practical: each must fail without its fix; restore files afterward and verify (diff + grep). Preferred proof for a bug fix: revert the fix, watch the test fail, restore, re-verify.
- Verification baseline for web-ui work: `tsc --noEmit` clean, `vitest run` green, `biome check` clean on touched files.

## Task status protocol
- As the **very last lines** of the final message each turn, write exactly one word per marker:
  `GIT_STATUS: <uncommitted|committed|pushed>` and `KANBAN_STATUS: <complete|partial|blocked>`.
- `uncommitted` unless *this very turn* committed or pushed; `partial` when work remains and the next step is known — keep working, don’t ask permission. Never echo the placeholder lines.

## Delivery / docs checklist for “done”
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when shipped; move the item to Shipped in `TODO.md` (newest on top).
- Never clobber another workstream’s `IMPLEMENT.md` plan (see *Working agreements*); if you don’t own it, record the work in `TODO.md` Shipped instead.
- Docs are part of done: `AGENTS.md` (conventions/tribal facts), `STRUCTURE.md` (modules + invariants), `TODO.md` Shipped entry, `IMPLEMENT.md` cleared; substantial upstream-limitation findings get a `docs/*.md` note.
- Satisfy the **small-file rule** and **mutation-check** expectations from *Working agreements* before calling it shipped.

## The 30 s shell timeout (important trap)
- The 30 s cut-off on shell commands is the **Cline SDK’s shell-tool budget**, not a Kanban timeout: `@clinebot/core` `bashTimeoutMs ?? 30000`, and on expiry it SIGKILLs the whole process group (`detached: !win32`, `process.kill(-pid, "SIGKILL")`).
  - Source of truth: `node_modules/@clinebot/core/dist/extensions/tools/executors/bash.d.ts` (`timeoutMs?: number /** @default 30000 */`); the race + kill live in the bundled `dist/index.js` (~offset 94 228).
- **Kanban cannot change it:** `CoreSessionConfig` (`dist/types/config.d.ts`) exposes `extraTools`, `compaction`, `checkpoint`, but no `executorOptions`/`bashTimeoutMs`. That seam exists only on `createBuiltinTools`, which the SDK invokes internally. The fix class is upstream — do **not** monkey-patch `node_modules` or hide it with retry loops.
- A `Command timed out after 30000ms` while running `kanban task land` is **not a land failure**: the CLI only *calls* the mutation, the land runs as a server-side runtime job and continues to completion (commit, push, fast-forward of the checkout). Never mark a task `blocked` for it; check where the work actually stands and report from that.
- 30 s is also too short for this repo’s own `npm run web:test` / `npm run lint` / builds — the whole “killed mid-command” class is upstream.

## Land pipeline (where things live)
- CLI: `src/commands/task.ts` (`landTaskCommand`) → `runtimeClient.workspace.landTask.mutate(...)`.
- Route: `src/trpc/app-router.ts` → `src/trpc/workspace-api.ts` → `landTaskWork` in `src/workspace/task-land.ts` (runs inside the runtime process).
- Serialisation: `kanban-task-land.lock`; retry budget ≈ 3 min (`2400 × 50–100 ms`, see `src/workspace/base-branch-sync-git.ts`). A retry after a timeout therefore queues behind the agent’s own still-running land and times out again — looks like a hang. Only an `index.lock` clash justifies a retry; otherwise stop and report the exact error.
- A land legitimately exceeds 30 s: fetch + rebase + pre-commit hooks + push + a second fetch in `syncBaseBranchCheckout`, plus a **model call** when `.kanban/memory.md` conflicts.
- `.kanban/memory.md` conflicts are auto-merged by `src/memory/project-memory-merge.ts` (via `src/workspace/task-land-integration.ts`) and are **never** handed to the agent — that file must not appear in a conflict report or trigger a blocked status.
- On timeout all actionable output dies with the client: `outcome`, `stage`, `commitId`, `conflictFiles`, `gitStatus` are never printed.

## Prompt defaults & migration
- Default prompts live in `src/config/runtime-config.ts` (`DEFAULT_COMMIT_PROMPT_TEMPLATE`, `DEFAULT_FEATURE_PROMPT_TEMPLATE`); the always-injected contract block is `src/prompts/task-worktree-contract.ts` (survives turns where git isn’t mentioned).
- The commit prompt currently says an index.lock clash justifies a retry, otherwise stop/report/mark `blocked` — a literal reading turns a timed-out-but-successful land into `blocked` (the trap above).
- When a default prompt text changes, register the old text in `src/config/legacy-default-prompt-templates.ts` so an existing `~/.cline/kanban/config.json` migrates on load; user-customised prompts are left alone.
- Guards for this prompt family: `test/runtime/config/runtime-config.test.ts`, `test/runtime/prompts/task-worktree-contract.test.ts`.

## Web UI — chat transcript copy buttons (shipped)
- Shared primitive: `web-ui/src/utils/clipboard.ts` (`copyTextToClipboard`, prefers `navigator.clipboard.writeText`, falls back to hidden textarea + `execCommand` because `navigator.clipboard` only exists in a secure context — e.g. plain-http LAN host/tunnel — and returns `false` rather than throwing) and `web-ui/src/components/ui/copy-button.tsx` (icon-only, `Copy`→`Check` for 1.6 s, timer cleared on unmount, disabled when nothing to copy).
- **No `ui/tooltip` in transcript rows:** use native `title`/`aria-label` — there is no `TooltipProvider` in virtualized rows or single-component tests (same rationale as `base-ref-label`).
- Assistant messages (`cline-chat-message-item.tsx`) carry a hover/focus-revealed “Copy response” button (always visible below `md`, `pr-8` reserves the corner). It copies the markdown **as shown**, i.e. with the `GIT_STATUS`/`KANBAN_STATUS` trailer stripped. User/tool/reasoning/system messages untouched.
- Code-block copy lives in extracted `cline-code-block.tsx` + `cline-code-highlight.ts`; `cline-markdown-content.tsx` dropped 199 → 127 lines.
- **Markdown gotcha:** react-markdown emits `pre > code`, so block ownership belongs in the `pre` override (it reads the child `<code>`’s language + raw source). Owning blocks in the `code` override causes nested scrollers and renders **untagged** fences as inline code. The copy button must anchor to the wrapper `div`, not the `<pre>` — a child of an `overflow-x-auto` scroller scrolls away.
- **Dogfood gotcha:** the running runtime serves the **built** bundle, so `npm run web:build` + reload is needed to see UI changes; a task worktree has no `web-ui/dist` of its own.
- Test baseline: web-ui `vitest run` = 105 files / 739 tests; `tsc --noEmit` and `biome check` clean.

## Storage conventions
- Non-git Kanban state lives under `~/.cline/kanban/`: `config.json`, per-task worktree state (`src/workspace/task-worktree-state.ts` is the pattern), and (planned) `task-land-results/<taskId>.json` written on every `landTaskWork` return path.
- Read-only probes must **not** take `kanban-task-land.lock` — check the lockfile’s existence/mtime instead; otherwise the probe queues behind a 3-minute land.
- Read-only status APIs are tRPC **queries**, not mutations (`workspace.getTaskLandStatus`); validation lives in `src/core/api-contract.ts` + `src/core/api-validation.ts`, mirroring `parseTaskLandRequest`.
- Git test harness: `createGitTestEnv` (used by `test/runtime/workspace/*`).

## Recorded deliveries
- **Shell-timeout plan (delivered; still awaiting approval — its repeated re-sends in later batches are duplicate noise, not new work). Do not re-emit.** Phases:
  1. Prompt + worktree-contract wording about the 30 s cut-off (commit prompt, feature prompt, contract) plus legacy-prompt migration and guard tests.
  2. `kanban task land --status` read-only probe: new `src/workspace/task-land-status.ts` (`rev-parse` / `rev-list --left-right --count` / `status --porcelain` / `readInProgressGitOperation` only) + `src/workspace/task-land-result-store.ts` + schemas in `api-contract.ts`/`api-validation.ts` + `workspace.getTaskLandStatus` query + `--status` flag in `landTaskCommand` + test file.
  3. In-flight land join per task in `task-land.ts` (`Map<taskId, Promise<…>>`; cross-task serialisation stays on the file lock) and reword the lock-busy message to point at `--status`.
  4. `docs/shell-tool-timeout-upstream.md` upstream ask (`CoreSessionConfig` should carry `executorOptions`/`bashTimeoutMs`), plus a `TODO.md` future-improvements entry.
  Recommendation: 1 + 2 now, 3 on request, 4 as doc + follow-up. Explicitly **not** doing: monkey-patching `node_modules`, a retry loop that hides the timeout, or skipping the memory merge to fit in 30 s. This is also the `TODO.md` future-improvements item about a land status probe.
- **Open questions on that plan:** (1) include phase 3 (in-flight join) yes/no; (2) `--status` scope — git facts + paused state + last result, or also `linkedCheckouts` publish state; (3) put the 30 s line in both the commit prompt default and the worktree contract, or contract only; (4) upstream note only, or also file an issue/PR against `@clinebot/core`.
- No files have been modified for that plan.
- **Chat transcript copy buttons (shipped, `72b0d474` on `rkc-custom`; committed, integrated, pushed, checkout fast-forwarded; 4 new/extended suites, both new guards mutation-checked; `STRUCTURE.md` + `AGENTS.md` + `TODO.md` updated, `IMPLEMENT.md` deliberately untouched).** Durable facts are under *Web UI — chat transcript copy buttons*. Its completion report has been delivered — do not re-send.
