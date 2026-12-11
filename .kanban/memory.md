# Kanban — project memory

## Working agreements
- **Plan first:** inspect code; give a concrete plan naming exact files/lines/invariants; stop for explicit approval. A short directive means **implement, don’t re-plan**.
- **“Inspect only, no write tools” is absolute:** leave the worktree clean; state “no files have been modified” even on plan turns.
- **Remote inspection is read-only:** `git log` / `gh api` only; no `git fetch`, remote mutation, or network during inspection.
- **Report once, then wait.** Silence = awaiting approval, not approval. **Never re-emit a delivered plan, report, or completion summary** (see *Recorded deliveries*); trust the record. Verbatim re-sends are no-ops — don’t re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copies. If a nudge is needed: one short line only — “Still waiting on approval / go-ahead.” Never the body.
- **Duplicated reports are the biggest noise source** — dozens of byte-identical copies can arrive in one batch; recent batches have been *nothing but* repeats of the two recorded deliveries (typical/earlier: 5× shell-timeout plan + 1× copy-buttons report; also seen: 4× plan + 1× report, 5× plan with no report; recent batches: 5× of the validated shell-timeout completion report, and one batch of ~10× that same report — byte-identical, zero new content/verdict/approval; earlier batches up to dozens). Assume “same batch, same payload” unless content differs; any repeat is zero-work, answered at most with a one-line status (plan: one line, report: nothing). Don’t keep copy counters — they drift and add no information.
- Report landings as **one short line per item** (commit, pushed, local checkout, follow-up), not an essay.
- **Task status protocol:** write the two required status marker lines as the **very last lines** of the final message each turn — see *Task status protocol* below.
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don’t implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval / docs are part of “done”:** follow *Delivery / docs checklist for “done”* below (update `IMPLEMENT.md`/`TODO.md` first, clear on ship, move to Shipped, update `AGENTS.md` + `STRUCTURE.md`, upstream-limitation notes under `docs/*.md`).
- **`IMPLEMENT.md` may hold another workstream’s live plan** (cross-project handoff, phases 2–3 open). If yours doesn’t own it, do **not** overwrite it with “Empty.”/notes — record the work in `TODO.md` Shipped instead; never clobber it.
- **Small-file rule:** split rather than grow past a hard line cap (some files have explicit caps, e.g. `cline-markdown-content.tsx` was 199 lines, now 127); extract a shared helper rather than copy a block a third time.
- **Mutation-check new tests/guards** when practical: each must fail without its fix; restore files afterward and verify (diff + grep). Preferred proof for a bug fix: revert the fix, watch the test fail, restore, re-verify.
- **Verification baseline:** `npx tsc --noEmit` clean; `npm run lint` (`biome check`, ~673 files) / `biome check` clean on touched files; runtime suite green (114 unit files + 8 integration files); for web-ui work `vitest run` green (105 files / 739 tests). Also `tsc --noEmit` and `biome check` clean on touched web-ui files.
- **Runtime changes need a rebuild:** code under `src/workspace`, `src/trpc`, `src/commands` runs inside the installed CLI, so new flags/endpoints (e.g. `kanban task land --status`) only exist after `npm run build` + a `kanban` restart. Say so in the completion summary.

## Task status protocol
- As the **very last lines** of the final message each turn, write exactly one word per marker:
  `GIT_STATUS: <uncommitted|committed|pushed>` and `KANBAN_STATUS: <complete|partial|blocked>`.
- `uncommitted` unless *this very turn* committed or pushed; `partial` when work remains and the next step is known — keep working, don’t ask permission. Never echo the placeholder lines.

## Delivery / docs checklist for “done”
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when shipped; move the item to Shipped in `TODO.md` (newest on top).
- Never clobber another workstream’s `IMPLEMENT.md` plan (see *Working agreements*); if you don’t own it, record the work in `TODO.md` Shipped instead.
- Docs are part of done: `AGENTS.md` (conventions/tribal facts), `STRUCTURE.md` (modules + invariants), `TODO.md` Shipped entry, `IMPLEMENT.md` cleared; substantial upstream-limitation findings get a `docs/*.md` note **plus an entry in the “Upstream limitations” index in `docs/README.md`**.
- Satisfy the **small-file rule** and **mutation-check** expectations from *Working agreements* before calling it shipped.

## The 30 s shell timeout — upstream, not Kanban
- The 30 s cut-off on shell commands is the **Cline SDK’s shell-tool budget**, not a Kanban timeout: `@clinebot/core` `bashTimeoutMs ?? 30000`, and on expiry it SIGKILLs the whole process group (`detached: !win32`, `process.kill(-pid, "SIGKILL")`).
  - Source of truth: `node_modules/@clinebot/core/dist/extensions/tools/executors/bash.d.ts:13-17` (`timeoutMs?: number /** @default 30000 */`); the race + kill live in the bundled `dist/index.js` (~offset 94 228: `T9(f,$={}){let W=$.bashTimeoutMs??30000,…}`).
- **Two upstream defects** (diagnosis posted to [cline/kanban#90](https://github.com/cline/kanban/issues/90), comment 7617540060 — a new issue would have been a duplicate; the issue is tagged `bug` + `sdk`, the maintainer is already engaged, “will look into this”):
  1. `RunCommandsInputSchema` is `{ commands: string[] }` with `$strip`, so a per-call `timeout` argument is **discarded** before the runner sees it.
  2. `CoreSessionConfig` (`dist/types/config.d.ts:118-190`) exposes `extraTools`, `compaction`, `checkpoint` — **no** `executorOptions`/`bashTimeoutMs`. That seam exists only on `createBuiltinTools`, which the SDK invokes internally.
- **How to fix it upstream:** bounded per-call `timeoutMs` + `CoreSessionConfig.executorOptions`, 30 s default kept. Written up in `docs/shell-tool-timeout-upstream.md`.
- **Rejected local pinning** (don’t revisit): `patch-package` on the minified `dist/index.js` (new dep + lockfile + postinstall, breaks on every SDK bump, machine-wide); replacing the tool via `extraTools` (core *appends*, giving two `run_commands`; suppressing the builtin needs the SDK’s global `disabledTools`); vendoring a fork. The fix class is upstream — do **not** monkey-patch `node_modules` or hide it with retry loops.
- A `Command timed out after 30000ms` while running `kanban task land` is **not a land failure**: the CLI only *calls* the mutation (`src/commands/task.ts:961-988`), the land runs as a server-side runtime job (`src/trpc/workspace-api.ts:397-430` → `landTaskWork`, `src/workspace/task-land.ts:97-289`) and continues to completion (commit, push, fast-forward of the checkout). Never mark a task `blocked` for it; check where the work actually stands (e.g. `kanban task land --status`) and report from that.
- 30 s is also too short for this repo’s own `npm run web:test` / `npm run lint` / builds — the whole “killed mid-command” class is upstream.

## Land pipeline (where things live)
- CLI: `src/commands/task.ts` (`landTaskCommand`, ~961-988) → `runtimeClient.workspace.landTask.mutate(...)`.
- Route: `src/trpc/app-router.ts` → `src/trpc/workspace-api.ts` (~397-430) → `landTaskWork` in `src/workspace/task-land.ts` (~97-289, inside the runtime process). `task-land.ts` is back to ~303 lines after the `--status` work (new code lives in its own modules); response shaping is the natural next extraction.
- Serialisation: `kanban-task-land.lock` (`task-land.ts:97-117`); lock retry budget ≈ 3 min (`2400 × 50–100 ms`, see `src/workspace/base-branch-sync-git.ts:94-112`). A retry after a timeout queues behind the agent’s own still-running land and times out again — looks like a hang. Only an `index.lock` clash justifies a retry; otherwise stop and report the exact error.
- A land legitimately exceeds 30 s: fetch + rebase + pre-commit hooks + push + a second fetch in `syncBaseBranchCheckout`, plus a **model call** when `.kanban/memory.md` conflicts (`runSdkOneShotCompletion`).
- `.kanban/memory.md` conflicts are auto-merged by `src/memory/project-memory-merge.ts` (via `src/workspace/task-land-integration.ts:114-122`) and are **never** handed to the agent — that file must not appear in a conflict report or trigger a blocked status.
- On client timeout all actionable output dies with the client: `outcome`, `stage`, `commitId`, `conflictFiles`, `gitStatus` are never printed — hence the probe below.

## `kanban task land --status` probe (implemented, uncommitted)
- **Read-only query:** `workspace.getTaskLandStatus` (`app-router.ts`, `workspace-api.ts`), schemas `runtimeTaskLandStatusRequest/ResponseSchema` in `src/core/api-contract.ts`, `parseTaskLandStatusRequest` in `src/core/api-validation.ts` (taskId trim, mirrors `parseTaskLandRequest`).
- `src/workspace/task-land-status.ts`: reports worktree, `headCommit`, ahead/behind, dirty, paused integration + conflict files, lands in flight, derived `GIT_STATUS`, last land result. Only `rev-parse` / `rev-list --left-right --count` / `status --porcelain` / `readInProgressGitOperation`. **Must not take the land lock** — read lockfile existence/mtime instead (otherwise the probe queues behind a 3-minute land).
- `src/workspace/task-land-result-store.ts`: `~/.cline/kanban/task-land-results/<taskId>.json`, written on **every** `landTaskWork` return path before returning (mirrors `task-worktree-state.ts`). Turns “timed out, unknown” into “landed, <sha>”.
- `src/workspace/task-land-inflight.ts`: in-process `Map<taskId, Promise<…>>` — a second land for the **same task** joins the running one and returns its real result instead of queueing ~3 min on the file lock; `--abort` never joins. Cross-task serialisation stays on the file lock, and the lock-busy message now says the other land belongs to a *different* task (and points at `--status`).
- `--status` flag branches in `landTaskCommand` (`src/commands/task.ts` ~1245-1281) before the mutation.
- Tests: `test/runtime/workspace/task-land-status.test.ts` (7 cases, real git via `createGitTestEnv`: clean/dirty/ahead/missing/feature-branch/paused-conflict/recorded-result); the join-in-flight test is mutation-checked (without the join, the second call waits ~15 s on the lock).

## Prompt defaults & migration
- Default prompts live in `src/config/runtime-config.ts` (`DEFAULT_COMMIT_PROMPT_TEMPLATE` ~139-161, `DEFAULT_FEATURE_PROMPT_TEMPLATE` ~181-213); the always-injected contract block is `src/prompts/task-worktree-contract.ts` (~95-101; survives turns where git isn’t mentioned).
- All three now state: the 30 s cut-off is the harness, a timed-out land is still landing, never mark `blocked` for it, use `--status`. (Previously the commit prompt (~line 154) said an index.lock clash justifies a retry, otherwise stop/report/mark `blocked` — a literal reading turned a timed-out-but-successful land into `blocked`; that is the trap the wording fixes.)
- **Invariant:** when a default prompt text changes, register the old text in `src/config/legacy-default-prompt-templates.ts` so an existing `~/.cline/kanban/config.json` migrates on load; user-customised prompts are left alone. There are now both commit and feature lists (`LEGACY_DEFAULT_FEATURE_PROMPT_TEMPLATES`).
- Guards: `test/runtime/config/runtime-config.test.ts`, `test/runtime/prompts/task-worktree-contract.test.ts`.

## Web UI — chat transcript copy buttons (shipped, `72b0d474` on `rkc-custom`)
- Shared primitives: `web-ui/src/utils/clipboard.ts` (`copyTextToClipboard`, prefers `navigator.clipboard.writeText`, falls back to hidden textarea + `execCommand` because `navigator.clipboard` only exists in a secure context — e.g. plain-http LAN host/tunnel — and returns `false` rather than throwing) and `web-ui/src/components/ui/copy-button.tsx` (icon-only, `Copy`→`Check` for 1.6 s, timer cleared on unmount, disabled when nothing to copy).
- **No `ui/tooltip` in transcript rows:** use native `title`/`aria-label` — there is no `TooltipProvider` in virtualized rows or single-component tests (same rationale as `base-ref-label`).
- Assistant messages (`cline-chat-message-item.tsx`) carry a hover/focus-revealed “Copy response” button (always visible below `md`, `pr-8` reserves the corner). It copies the markdown **as shown**, i.e. with the `GIT_STATUS`/`KANBAN_STATUS` trailer stripped. User/tool/reasoning/system messages untouched.
- Code-block copy lives in extracted `cline-code-block.tsx` + `cline-code-highlight.tsx` (props threaded through the markdown renderer rather than a second copy of the block markup); `cline-markdown-content.tsx` dropped 199 → 127 lines.
- **Markdown gotcha:** react-markdown emits `pre > code`, so block ownership belongs in the `pre` override (it reads the child `<code>`’s language + raw source). Owning blocks in the `code` override causes nested scrollers and renders **untagged** fences as inline code. The copy button must anchor to the wrapper `div`, not the `<pre>` — a child of an `overflow-x-auto` scroller scrolls away.
- **Dogfood gotcha:** the running runtime serves the **built** bundle, so `npm run web:build` + reload is needed to see UI changes; a task worktree has no `web-ui/dist` of its own.
- Test baseline: web-ui `vitest run` = 105 files / 739 tests; `tsc --noEmit` and `biome check` clean.

## Storage conventions
- Non-git Kanban state lives under `~/.cline/kanban/`: `config.json`, per-task worktree state (`src/workspace/task-worktree-state.ts` is the pattern), and `task-land-results/<taskId>.json` written on every `landTaskWork` return path.
- Read-only probes must **not** take `kanban-task-land.lock` — check the lockfile’s existence/mtime instead; otherwise the probe queues behind a 3-minute land.
- Read-only status APIs are tRPC **queries**, not mutations (`workspace.getTaskLandStatus`); validation lives in
