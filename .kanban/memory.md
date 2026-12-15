# Kanban — project memory

## Working agreements

- **Plan first:** inspect code, then a concrete plan naming exact files/lines/invariants; stop for approval. A short directive means **implement, don't re-plan**.
- **"Inspect only, no write tools" is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns.
- **Remote inspection is read-only:** `git log` / `git cat-file -e` / `gh api` / `gh pr list` only; no `git fetch`, no remote/network mutations.
- **Landing workflow:** commit on feature branch → integrate (rebase) → push → fast-forward local checkout. **Never fast-forward if the local checkout has commits not on origin** — report as deliberately untouched. Report commit hash + one short line per item (commit, pushed, local checkout, follow-up), not an essay.
- **Report once, then wait.** Silence = awaiting approval, not approval. **Never re-emit a delivered plan/report/completion summary** (see *Recorded deliveries*); trust the record. Verbatim re-sends are no-ops — don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copies. If nudged: one line — "Still waiting on approval / go-ahead."
- **Duplicated reports are the biggest noise source** — dozens of byte-identical copies can arrive in one batch. Assume "same batch, same payload" unless content differs; any repeat is zero-work (plan: one-line status; report: nothing). Verify novelty before assuming a repeat. **Don't count/maintain/re-derive copy counters.**
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval, docs are part of "done":** follow *Docs & delivery checklist*.
- **`IMPLEMENT.md` may hold another workstream's live plan** (cross-project handoff, phases 2–3 open). Don't edit, overwrite, or replace it with "Empty."/notes — leave it for the owning workstream, say so, record your work in `TODO.md` Shipped instead.
- **Small-file rule:** split rather than grow past a hard cap (≈199 lines in web-ui); extract a shared helper rather than copy a block a third time. Current sizes: `memory-only-push.ts` 195; `task-land-widget.tsx` reduced by extracting `task-land-stepper.tsx` and `task-land-summary-dialog.tsx`; `task-land-widget-utils.ts` ~176.
- **Mutation-check new tests/guards** when practical: each must fail without its fix; restore and verify (diff + grep). Preferred bug-fix proof: revert fix → watch test fail → restore → re-verify. Mutation-check before shipping a new guard.
- **Test style:** pin the negative case too (e.g. "no second toast", "`/clear` stays empty") and mutation-check the assertion.
- **Measure pixel/layout claims in real Chrome**, not jsdom assertions — jsdom won't show overflow.
- **Reading minified bundles:** `grep -o '.\{300\}pat.\{500\}'` fails (repetition capped at 255). Use `node -e` with `indexOf`/`slice` loops to dump context per hit, plus a bare hit count to distinguish definition-only occurrences. Better first move: `grep -rl "<symbol>" node_modules/@clinebot/` to find the owning package — `@clinebot/agents` ships **readable TS** at `node_modules/@clinebot/agents/src/` (e.g. `agent-runtime.ts`); prefer it over minified `core/dist`.

## Docs & delivery checklist for "done"

- Update `AGENTS.md`, `STRUCTURE.md`, `TODO.md` alongside the code change (part of the deliverable, not optional follow-up).
- Run relevant suites green before landing; report the counts, not the logs.

## Recent commits (context, not deliveries)

Head is memory-update commits over code: `2e638e13` (land-widget + turn-completion fixes, below), `2cf73807` (restore/transcript fix), `6cfb4aee` (live test-file denominator), `d79a310d` (auto-continue badge).

## Recorded deliveries (do not re-report)

- **`2e638e13` on `rkc-custom` (pushed, auto-review `ok`)** — five land-widget/lifecycle fixes: (1) transcript row overflow fixed by moving horizontal padding to the `itemContent` wrapper; (2) progress branch listened to a dead event name — now `content_update`/`contentType: "tool"`; (3) new step ladder `task-land-stepper.tsx`; (4) Summary gated on `state === "landed"`, modal moved to `task-land-summary-dialog.tsx`; (5) `task_land` declares `lifecycle: { completesRun: true }` with a failed-land `isError` flip in an `afterTool` hook. Full rationale/verification/"how to see it" already delivered — if asked again: one short line, never the body. Runtime code changed → `npm run build` + `kanban` restart; web-ui → `npm run web:build` + reload.
- **`2cf7380` on `rkc-custom` (pushed, auto-review `ok`)** — chat transcript vanishing seconds after rendering; duplicate provisioning-warning toast on restore/backlog kickoff. Rationale/fix/tests delivered repeatedly and re-sent verbatim in later batches with zero new content. If asked again: one short line, never the body.
- **"Memory-only divergence" diagnosis + 7-step plan (unlanded, awaiting approval)** — delivered; its 3 open questions unanswered. If nudged: "Still waiting on approval." Substance captured under *Project memory pipeline*.
- **Land-widget audit:** the five landing defects it found are now **implemented and landed** as `2e638e13` (see above). The audit itself was read-only over `task-land-tool.ts`, `task-land-commit.ts`, `task-land-test-count.ts`, `cline-event-adapter.ts`, `cline-chat-message-item.tsx`, `task-land-widget.test.tsx`, `@clinebot/shared`/`core`/`agents` typings, `agent-runtime.ts`, `decide-auto-continue.ts`. No plan summary needs re-emitting.

## Task landing: widget & lifecycle (active workstream)

- A land runs **inside Kanban with no shell budget**, so the chat transcript is the only place a waiting human sees it. The widget reads the tool call it is already given — agent sections in the input, facts in the output, live progress on message meta — no fetch of its own.
- **Widget files:** `web-ui/src/components/detail-panels/task-land-widget.tsx`, `task-land-widget-utils.ts` (pure parsing/derivation), `task-land-stepper.tsx` (step ladder), `task-land-summary-dialog.tsx`; tests beside each (`task-land-widget.test.tsx` renders via `createRoot` from a synthesized `"Tool: task_land / Input: / Output:"` message).
- Mounted from `cline-chat-message-item.tsx`: the `task_land` tool message is the only tool rendered as a widget instead of `ToolMessageBlock`. Sibling-row layout convention — assistant row `min-w-0 w-full pr-8 pl-1.5`, tool rows `w-full` with inner `px-1.5`; widget must follow it, not break out.
- **Transcript layout gotcha (root cause of the overflow bug):** `react-virtuoso` lays rows out absolutely and resolves `width: 100%` against the scroller's **padding** box, so horizontal padding must sit on the `itemContent` wrapper (vertical padding can stay on the scroller). Otherwise every row is wider than the padded content area and a bordered widget clips at the panel edge.
- `task-land-widget-utils.ts` surface: `TaskLandSections {headline, subtitle, whatChanged, nextSteps, acceptance}` (parse non-null only if `headline` or `whatChanged`), `TaskLandOutcome {outcome, message, commitId, targetBranch, pushed, committed, stage, error, conflictFiles, outputTail, review}`, `TaskLandReview {verdict, summary, checks[{id,status,message}]}`.
- Derivations: `resolveTaskLandState` → `running` when no outcome, `landed` for `landed` **or** `nothing-to-do`, else `failed`; `resolveTaskLandGitStatus` → `pushed` > `committed` > `null`; `resolveTaskLandPhaseState` → all `done` once landed; `formatElapsed` = `m:ss`.
- **Stepper** shows Commit → Integrate → Push → Checkout: green check + green connector for finished steps, spinner + `aria-current="step"` for the running one, **red mark on the step a failed land stopped at** (from its reported `stage`; `fetch` counts as part of integration). Before the first report, Commit reads as current.
- **Summary is outcome-only:** both the button and the modal are gated on `state === "landed"`.
- `TASK_LAND_PHASES = ["commit","integrate","push","sync"]`; `done` is a terminal *progress emit*, not a phase.
- **Runtime split:** `src/workspace/task-land.ts` (orchestrator) plus `task-land-{commit,integration,push,queue,report,result-store,status,test-count,progress,message,inflight}.ts`; review in `src/review/task-review.ts`; tool wrapper `src/cline-sdk/task-land-tool.ts` (`TASK_LAND_TOOL_NAME = "task_land"`); turn completion in `src/cline-sdk/task-land-completion.ts`.
- **`landTaskWork` ordering:** `withInFlightLand` (skipped for `--abort`) → `withTaskLandQueue(repoPath)` → task-land file lock (own lockfile, deliberately **not** reentrant with the base-branch sync lock) → `runLandTaskWork`. Lock busy (`ELOCKED`) returns an "another task's land is already running…" failure, not a throw. `MAX_PUSH_ATTEMPTS = 2`.
- **Outcomes** on `RuntimeTaskLandResponse`: `landed | nothing-to-do | no-worktree | aborted | conflicted | failed`; `gitStatus` is `pushed | committed | uncommitted | null`. A paused integration (`hasPausedIntegration`) resumes *before* committing.
- **Feature landing** = `targetBranch !== baseRef`: pushes the branch, leaves base ref and user's checkout untouched. A base landing fast-forwards the checkout best-effort (`syncBaseBranchCheckout`, failure via `ffNote`, never forced).

### Run completion & the `isError` surface

- A **returned** tool result always counts as success to the agent loop, so `completesRun` alone would end the turn on a failed land. Fix: `task-land-completion.ts` registers an `afterTool` hook (via `localRuntime.hooks` — hooks are a `localRuntime` start option, **not** part of `config`/`RuntimeSessionConfig`) that marks a failed land (`ok !== true`) as `isError`.
- That keeps the turn alive exactly for the agent that must resolve a conflict or retry a push, while a **successful** land ends the turn with no blocker.
- On success the adapter recognises the tool's own payload as the run's output text, **does not** write that JSON into the transcript as assistant prose, settles the turn as a completion: the land's line becomes the card's final message, `reportedKanbanStatus` is `complete` (auto-continue has nothing to nudge), card waits in Review.
- The widget still renders the structured failure payload (stage, conflicts, output tail) — guarded by a test; don't route failures through a path that flattens the payload to a bare error string.
- `HookErrorMode` defaults to ignore; hooks only affect transports that pass `localRuntime`.

### `task_land` tool internals (`src/cline-sdk/task-land-tool.ts`)

- Deliberately **no `timeoutMs`**: runtime executes the handler directly, so a multi-minute pre-commit hook is fine. Constants: `MAX_MESSAGE_LENGTH` 2000, `MAX_DETAIL_LENGTH` 160, `OUTPUT_TAIL_LINES` 40, `DETAIL_THROTTLE_MS` 750 (non-phase updates throttled; a phase change always emits).
- Declares `lifecycle: { completesRun: true }`.
- Input = five report sections (required) + `message` (required, non-empty) + optional `branch` → `targetBranch`; parsed by `parseTaskLandToolInput` via `parseTaskLandReport`.
- After landing: `options.onResult?.(result, parsed, review)` always; deterministic review only when `ok && (landed|nothing-to-do) && commitId`, failing soft to `null`. `onResult` supplied in `cline-session-runtime.ts` → `recordTaskLandResult` (`task-land-result-store.ts`, read back by `cline-task-session-service.ts`); fires **before** the tool returns, so the record exists even though the model gets the result.
- Return payload echoes outcome/message/commitId/baseRef/targetBranch/committed/pushed/rebased/conflictFiles/gitStatus/stage/error + `report` sections + `outputTail` + optional `review`.

### Session start & history repair (`src/cline-sdk/cline-session-runtime.ts`)

- `startTaskSession` builds `config`: `sessionId: createSessionId(taskId)`, `mode: request.mode ?? "act"` (`act | plan` only), `enableTools: true`, `enableSpawnAgent: false`, `enableAgentTeams: false`, `execution.maxConsecutiveMistakes`, optional `compaction`/`systemPrompt`, and `disableMcpSettingsTools: true` when extra tools exist.
- `extraTools = [...mcpToolBundle.tools, landTool]` passed via `localRuntime.extraTools`; land hooks go through `localRuntime.hooks`. The land tool is created only when **not** `isHomeAgentSessionId(taskId)` and `workspacePath` + `baseRef` are non-empty (home sidebar sessions have no worktree/base ref).
- `repairDanglingToolCalls(request.initialMessages)` runs on **every** start/restore/cold start: a turn cut mid-tool leaves a `tool_use` with no `tool_result`, which the AI SDK refuses to build a request from; the stored session can't be rewritten, so discarded ids are surfaced as a start warning. Don't remove this seam.
- Compaction config is logged once per session (`createKanbanClineLogger` + `describeCompactionConfig`) at a level operators can see — that single line is the only explanation of a compaction decision.

### Commit retry (`src/workspace/task-land-commit.ts`)

- Clean worktree → `committed:false` with HEAD sha (no empty commit). Otherwise `git add --all`, then `git commit -m` via `runGitStreaming` so hook output streams to `onLine`.
- `index.lock`/"File exists" clashes with Kanban's own `git status` polling, so it waits and retries: `INDEX_LOCK_MAX_ATTEMPTS = 2`, 1 s delay, **wall-clock budget** 2 min (time-bounded because each attempt re-runs the hook). Never delete the lock file, never `--no-verify`.

### Test-file denominator & progress plumbing

- The run cannot supply a total (vitest knows it only at collection end), so the project is probed: parse `.husky/pre-commit`, follow `npm|pnpm|yarn run <script>` chains (depth ≤ 3) to a `vitest run …` command, take positional filters via `readVitestFilters`, run `node_modules/.bin/vitest list --filesOnly <filters>` (15 s timeout, `createGitProcessEnv`). Count lines matching `.test|spec.[cm]?[jt]sx?`; `null` on any failure. ~117 files in ~0.5 s on this repo.
- **Event name gotcha:** the tool's `emitUpdate` reaches Kanban as **`content_update` with `contentType: "tool"`** — *not* the runtime's own `tool-updated`/`tool-started`/`tool-finished` names (the SDK translates before Kanban sees them; listening for the runtime names was dead code, now deleted).
- **Progress plumbing:** `task-land-progress.ts` → `createTaskLandProgressReporter(onProgress)` exposing `emit`, `noteLine`, `setFilesTotal` → `updateToolCallProgress` (`cline-session-state.ts`) → `meta.toolProgress` on the in-flight tool message (`RuntimeTaskChatToolProgress`) → normal message broadcast. No separate progress channel.
- **Line/denominator wiring lives in the tool, not the orchestrator:** `task-land-tool.ts` probes `countTestFilesForProject({worktreePath})` → `progress.setFilesTotal`; its `onLine` pushes to the output tail, calls `progress.noteLine(line)` and, when files finish, emits an extra `commit` progress line `tests: N files finished`. `task-land.ts` only creates the reporter and forwards `onLine` to `commitTaskWork`.
- `cline-event-adapter.ts` `readTaskLandProgress` accepts only `tool === "task_land"` and phases `commit|integrate|push|sync|done`, forwarding `label`, `elapsedMs` (default 0) and optional `detail`, `filesDone`, `filesTotal` (numbers only).
- The bar appears as soon as the total is known (`0/125`), not only after the first finished file. **Vitest counting:** `stripAnsi` + `isVitestFileLine` match one line per finished file (`✓|✗|× <path>.test|spec.[cm]?[jt]sx?`

## Task status protocol

- As the **very last lines** of each final message, write exactly:
  - `GIT_STATUS: <uncommitted|committed|pushed>`
  - `KANBAN_STATUS: <complete|partial|blocked>`
- `uncommitted` unless *this very turn* committed/pushed; `partial` when work remains and next step known — keep working, don't ask permission. Never echo placeholder lines.

## Verification baseline

- `npx tsc --noEmit` clean (root + `web-ui`; `npm --prefix web-ui run typecheck` is the same gate).
- `npm run lint` (`biome check`) clean; latest full run 465 files (older ~673).
- Runtime suite: **126 files / 1244 tests** green at land pre-commit; previous 116/1163; older 114 unit + 8 integration.
- Web-u

[memory truncated]
