# Kanban — project memory

## Working agreements
- **Plan first:** inspect code, then a concrete plan naming exact files/lines/invariants; stop for explicit approval. A short directive means **implement, don't re-plan**.
- **"Inspect only, no write tools" is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns.
- **Remote inspection is read-only:** `git log` / `git cat-file -e` / `gh api` / `gh pr list` only; no `git fetch`, no remote-mutating commands, no network during inspection.
- **Landing workflow:** commit on the feature branch, integrate, push, then fast-forward the local checkout. Report the resulting commit hash. Report landings as **one short line per item** (commit, pushed, local checkout, follow-up), not an essay.
- **Report once, then wait.** Silence = awaiting approval, not approval. **Never re-emit a delivered plan, report, or completion summary** (see *Recorded deliveries*); trust the record. Verbatim re-sends are no-ops — don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copies. If a nudge is needed: one short line only — "Still waiting on approval / go-ahead." Never the body.
- **Duplicated reports are the biggest noise source** — dozens of byte-identical copies can arrive in one batch. Historically every batch between `72b0d474` and a later stretch was *entirely* verbatim repeats of the **chat-transcript copy-buttons completion report**; nothing newer than `72b0d474` landed in that stretch. The **newest repeat payload is the auto-continue badge plan (A–D)** — verify novelty before assuming a repeat. Recorded counts (historical only, they drift): copy-buttons latest ~16 verbatim copies (one concurrent reading ~6+; earlier ~12–14); badge plan 4+ identical copies in one batch; earlier payloads — fork-only-citation correction (~15/batch), `432da28` assessment (~3×), shell-timeout completion report (~8–10×). Assume "same batch, same payload"; any repeat is zero-work, answered at most with one-line status (plan: one line; report: nothing). **Don't count, maintain, or re-derive copy counters** — they drift and add nothing.
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval / docs are part of "done":** follow *Delivery / docs checklist for "done"* below.
- **`IMPLEMENT.md` may hold another workstream's live plan** (cross-project handoff, phases 2–3 open). If yours doesn't own it, do **not** edit, overwrite, or clobber it — record the work in `TODO.md` Shipped instead; never clobber it with "Empty."/notes.
- **Small-file rule:** split rather than grow past a hard line cap (see *Web UI conventions*, ≈199 lines; some files have explicit caps, e.g. `cline-markdown-content.tsx` was 199 lines, now 127); extract a shared helper rather than copy a block a third time.
- **Mutation-check new tests/guards** when practical: each must fail without its fix; restore files afterward and verify (diff + grep). Preferred proof for a bug fix: revert the fix, watch the test fail, restore, re-verify. Mutation-check a new guard before shipping.
- Keep changes verified before reporting done — see *Verification baseline*.

## Task status protocol
- As the **very last lines** of the final message each turn, write exactly one word per marker:
  `GIT_STATUS: <uncommitted|committed|pushed>` and `KANBAN_STATUS: <complete|partial|blocked>`.
- `uncommitted` unless *this very turn* committed or pushed; `partial` when work remains and the next step is known — keep working, don't ask permission. Never echo the placeholder lines.

## Verification baseline
- `npx tsc --noEmit` clean.
- `npm run lint` (`biome check`, ~673 files) / `biome check src test web-ui/src` clean on touched files.
- Runtime suite green: 114 unit files + 8 integration files.
- Web-ui work: `vitest run` green + `tsc --noEmit` + `biome check` on touched web-ui files. Baseline after copy-buttons: **105 test files / 739 tests** green.
- Web-ui package also exposes `npm --prefix web-ui run typecheck` (same gate as `tsc --noEmit`).

## Delivery / docs checklist for "done"
- Order on approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when shipped; move the item to Shipped in `TODO.md` (newest on top).
- `TODO.md` — a "Shipped" entry per landed feature, newest on top.
- `IMPLEMENT.md` — holds the cross-project handoff workstream's open plan (phases 2–3 open); cleared when that workstream ships; never clobber another workstream's plan (record in `TODO.md` Shipped instead).
- `STRUCTURE.md` — architecture/feature sections (e.g. "Chat transcript copy buttons"), modules + invariants (auto-continue readout paragraph at ~:817-825).
- `AGENTS.md` — tribal facts / gotchas / conventions worth repeating (incl. the "a non-nudge must say why" bullet and the `resolveAutoContinueDisplay(..., { includeQuietStops: true })` note, both slated for rewrite; UI-primitives list to gain `Pill`).
- Substantial upstream-limitation findings get a `docs/*.md` note **plus** an entry in the "Upstream limitations" index in `docs/README.md`.
- Satisfy the **small-file rule** and **mutation-check** expectations before calling it shipped.

## The 30 s shell timeout — upstream, not Kanban
- The 30 s cut-off is the **Cline SDK's shell-tool budget**, not a Kanban timeout: `@clinebot/core` `bashTimeoutMs ?? 30000`; on expiry it SIGKILLs the whole process group (`detached: !win32`, `process.kill(-pid, "SIGKILL")`).
  - Source of truth: `node_modules/@clinebot/core/dist/extensions/tools/executors/bash.d.ts:13-17` (`timeoutMs?: number /** @default 30000 */`); the race + kill live in the bundled `dist/index.js` (~offset 94 228: `T9(f,$={}){let W=$.bashTimeoutMs??30000,…}`).
- **Two upstream defects** (diagnosis posted to [cline/kanban#90](https://github.com/cline/kanban/issues/90), comment 7617540060 — a new issue would have been a duplicate; the issue is tagged `bug` + `sdk`, the maintainer is already engaged, "will look into this". The comment was later **edited in place** to stand on stock behaviour + a `run_commands` `sleep 36` / `timeout: 600000` repro, ending with a one-line note that the earlier `task land` framing was our fork's):
  1. `RunCommandsInputSchema` is `{ commands: string[] }` with `$strip`, so a per-call `timeout` argument is **discarded** before the runner sees it.
  2. `CoreSessionConfig` (`dist/types/config.d.ts:118-190`) exposes `extraTools`, `compaction`, `checkpoint` — **no** `executorOptions`/`bashTimeoutMs`. That seam exists only on `createBuiltinTools`, which the SDK invokes internally.
- **Upstream fix class:** bounded per-call `timeoutMs` + `CoreSessionConfig.executorOptions`, 30 s default kept. Written up in `docs/shell-tool-timeout-upstream.md`.
- **Rejected local pinning** (don't revisit): `patch-package` on the minified `dist/index.js` (new dep + lockfile + postinstall, breaks on every SDK bump, machine-wide); replacing the tool via `extraTools` (core *appends*, giving two `run_commands`; suppressing the builtin needs the SDK's global `disabledTools`); vendoring a fork. The fix class is upstream — do **not** monkey-patch `node_modules` or hide it with retry loops.
- SDK in play: `@clinebot/core@0.0.38` — the two defects are a **dependency** problem Cline can fix without the kanban app, hence `cline/kanban#90` (`bug` + `sdk`) is the right venue.
- A `Command timed out after 30000ms` while running `kanban task land` is **not a land failure**: the CLI only *calls* the mutation (`src/commands/task.ts:961-988`), the land runs as a server-side runtime job (`src/trpc/workspace-api.ts:397-430` → `landTaskWork`, `src/workspace/task-land.ts:97-289`) and continues to completion (commit, push, fast-forward of the checkout). Never mark a task `blocked` for it; check where the work actually stands (e.g. `kanban task land --status`) and report from that.
- 30 s is also too short for this repo's own `npm run web:test` / `npm run lint` / builds — the whole "killed mid-command" class is upstream.

## Land pipeline (where things live)
- CLI: `src/commands/task.ts` (`landTaskCommand`, ~961-988) → `runtimeClient.workspace.landTask.mutate(...)`.
- Route: `src/trpc/app-router.ts` → `src/trpc/workspace-api.ts` (~397-430) → `landTaskWork` in `src/workspace/task-land.ts` (~97-289, inside the runtime process). `task-land.ts` is back to ~303 lines after the `--status` work (new code lives in its own modules); response shaping is the natural next extraction.
- Serialisation: `kanban-task-land.lock` (`task-land.ts:97-117`); lock retry budget ≈ 3 min (`2400 × 50–100 ms`, see `src/workspace/base-branch-sync-git.ts:94-112`). A retry after a timeout queues behind the agent's own still-running land and times out again — looks like a hang. Only an `index.lock` clash justifies a retry; otherwise stop and report the exact error.
- A land legitimately exceeds 30 s: fetch + rebase + pre-commit hooks + push + a second fetch in `syncBaseBranchCheckout`, plus a **model call** when `.kanban/memory.md` conflicts (`runSdkOneShotCompletion`).
- `.kanban/memory.md` conflicts are auto-merged by `src/memory/project-memory-merge.ts` (via `src/workspace/task-land-integration.ts:114-122`) and are **never** handed to the agent — that file must not appear in a conflict report or trigger a blocked status.
- On client timeout all actionable output dies with the client: `outcome`, `stage`, `commitId`, `conflictFiles`, `gitStatus` are never printed — hence the probe below.

## `kanban task land --status` probe (implemented, uncommitted)
- **Read-only query:** `workspace.getTaskLandStatus` (`app-router.ts`, `workspace-api.ts`), schemas `runtimeTaskLandStatusRequest/ResponseSchema` in `src/core/api-contract.ts`, `parseTaskLandStatusRequest` in `src/core/api-validation.ts` (taskId trim, mirrors `parseTaskLandRequest`).
- `src/workspace/task-land-status.ts`: reports worktree, `headCommit`, ahead/behind, dirty, paused integration + conflict files, lands in flight, derived `GIT_STATUS`, last land result. Only `rev-parse` / `rev-list --left-right --count` / `status --porcelain` / `readInProgressGitOperation`. **Must not take the land lock** — read lockfile existence/mtime instead (otherwise the probe queues behind a 3-minute land).
- `src/workspace/task-land-result-store.ts`: `~/.cline/kanban/task-land-results/<taskId>.json`, written on **every** `landTaskWork` return path before returning (mirrors `task-worktree-state.ts`). Turns "timed out, unknown" into "landed, <sha>".
- `src/workspace/task-land-inflight.ts`: in-process `Map<taskId, Promise<…>>` — a second land for the **same task** joins the running one and returns its real result instead of queueing ~3 min on the file lock; `--abort` never joins. Cross-task serialisation stays on the file lock, and the lock-busy message now says the other land belongs to a *different* task (and points at `--status`).
- `--status` flag branches in `landTaskCommand` (`src/commands/task.ts` ~1245-1281) before the mutation.
- Tests: `test/runtime/workspace/task-land-status.test.ts` (7 cases, real git via `createGitTestEnv`: clean/dirty/ahead/missing/feature-branch/paused-conflict/recorded-result); the join-in-flight test is mutation-checked (without the join, the second call waits ~15 s on the lock).

## Prompt defaults & migration
- Default prompts live in `src/config/runtime-config.ts` (`DEFAULT_COMMIT_PROMPT_TEMPLATE` ~139-161, `DEFAULT_FEATURE_PROMPT_TEMPLATE` ~181-213); the always-injected contract block is `src/prompts/task-worktree-contract.ts` (~95-101; survives turns where git isn't mentioned).
- All three now state: the 30 s cut-off is the harness, a timed-out land is still landing, never mark `blocked` for it, use `--status`. (Previously the commit prompt (~line 154) said an index.lock clash justifies a retry, otherwise stop/report/mark `blocked` — a literal reading turned a timed-out-but-successful land into `blocked`; that is the trap the wording fixes.)
- **Invariant:** when a default prompt text changes, register the old text in `src/config/legacy-default-prompt-templates.ts` so an existing `~/.cline/kanban/config.json` migrates on load; user-customised prompts are left alone. There are now both commit and feature lists (`LEGACY_DEFAULT_FEATURE_PROMPT_TEMPLATES`).
- Guards: `test/runtime/config/runtime-config.test.ts`, `test/runtime/prompts/task-worktree-contract.test.ts`.

## Auto-continue architecture (durable)
- Gate: `src/auto-continue/decide-auto-continue.ts` is fail-closed. No `KANBAN_STATUS` marker → `{ action: "stop", reason: "missing_status" }` at :110-113, **before** the stall gate, budget gate, and tier 1 — the judge is never asked about a marker-less turn.
- Tier-0 stop → `toStop(reason, "heuristic")` with `error: null` (`auto-continue-service.ts:93-95`), stamped as a clean stop (`auto-continue-record.ts:54-69`). Silence = *stop with no error*, not a config error/outage.
- Real error states worth red: `evaluate_failed` (`auto-continue-evaluate-handler.ts:94-99`), `judge_failed: …` (`auto-continue-service.ts:121-126` — Jev/transport outage, 403, rate limit), delivery failure (`auto-continue-record.ts:80-98`, `delivery: "failed"` + `deliveryError`).
- Invariant to preserve: **an LLM opinion may only downgrade a continue into a stop, never the reverse** (`evaluateAutoContinue` consults the judge only after a tier-0 `continue`). Letting Jev judge a marker-less turn would invert it and risks false positives on PTY/older sessions that merely skipped the trailer.
- Judge (`jev-auto-continue-judge.ts:42-50`) sends `task_title`, `task_prompt`, `final_message` and asks one `noul`; it needs no marker.
- Missing judge key is **not** a per-task error: `createAutoContinueJudge` returns `null`, tier 0 decides alone (`auto-continue-service.ts:97-109`); Settings → Activity says "No judge key configured — tier 0 decides alone." Deferred idea: one-shot "report the two marker lines" re-ask, parked at `TODO.md:854`, default off.
- Display resolver `web-ui/src/utils/auto-continue.ts`: `resolveAutoContinueDisplay(summary, { includeQuietStops })`, tones `nudged|stopped`; `describeAutoContinueDecision` / `describeAutoContinueReason` feed the tooltip (judge score, delivery, error). Card pill shows muted `No nudge` when `reportedKanbanStatus === "partial"`; composer shows `Not nudged` for every stop. Pills are the only notification surface — no toasts.
- Pending plan simplifies this to: amber = nudged, red = "should have nudged and couldn't", quiet stops render **nothing**; drop `AutoContinueDisplayOptions`/`includeQuietStops` and the `stopped` tone.

## Pending plan — auto-continue badge (not yet implemented)
- **A.** New `ui/pill.tsx` primitive; `cost-pill` renders through it (API/appearance unchanged, proves shared geometry); `auto-continue-pill` uses tone `warning|error` with `TriangleAlert`; `auto-continue-diagnostics` trigger keeps its button + Radix popover but takes `pillClassName(tone)` and **loses `h-7`** (28 → ~22 px).
- **B.** Delete `AutoContinueDisplayOptions`/`includeQuietStops`; `tone: "nudged"|"error"`; new `resolveAutoContinueError(decision)` (`decision.error !== null` or `delivery === "failed"`); resolution order: error → `autoContinueCount > 0` (`Auto-continue ×2`) → `null`. Red outranks amber. Quiet reasons (`missing_status`,
