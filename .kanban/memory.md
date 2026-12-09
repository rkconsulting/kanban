# Kanban project memory

## Working agreements & protocols
- **Plan first:** inspect code; give a concrete plan naming exact files/lines/invariants; stop for explicit approval. Short directives mean **implement, don't re-plan**.
- **"Inspect only, no write tools" is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns.
- **Report once, then wait.** Silence ≠ approval — treat it as waiting, not a new task. Verbatim re-sends are no-ops: don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, touch files, or tally copy counts.
- **Never re-emit a delivered plan or report.** A turn with no new instruction = awaiting approval. Plans live in project memory. If a nudge is needed: one short line — "Still waiting on approval / go-ahead." Never the body.
- **Duplicated reports are the biggest noise source.** Any copy is a pure no-op — no re-validation, re-edit, re-report, or tally. Assume "another batch of the same" unless content actually differs. Never repost these fully distilled payloads:
  - **(a) Phantom "Thinking…" completion report:** "Done and validated / Root cause (two layers, both fixed)" — empty-prompt resume, status-event promotion, `session-summary-carry.ts`, resurrect gating, 1060/108 + 700/98 validation. See *Phantom "Thinking…"* below.
  - **(b) Land/⇅ memory-divergence diagnosis:** the `land`/`⇅` diagnosis + P1–P10 / B1–B10 / 7-questions plan.
  - **(c) Base-ref display completion report:** "base ref was never rendered" + files, Radix tooltip gotcha, 689/97 validation, land offer.
  - **(d) "Locked in — what your seven answers change" plan:** 3-way LLM memory merge, memory-only push + `--force-with-lease` squash, four settings, revised P0–P10, two closing asks.
  - **(e) Land/memory completion report:** "three separate faults, one root cause" + per-area changes + validation + "landing state — needs one action from you" + TODO.md-overwrite and uncommitted-memory flags.
  - **(f) Land rewrite landed (`6fd0ab37`, 59 files), push rejected;** plus the "Actual reason" non-fast-forward report (base `a9edb5af`; ours `7c2af7fb` memory + `660ca7be`; theirs `b8533467` + `2e4e5453` = 2 ahead / 2 behind), the three `non-fast-forward` rejections as origin moved `2e4e5453`→`0b062f0a`, and the cherry-pick ask.
  - **(g) Blocked-landing for task commit `660ca7be` on `rkc-custom` and its resolution:** diagnosed, approved, executed — do not re-diagnose, re-draw the graph, or re-offer.
  - **(h) Landed report:** "cherry-pick onto the live tip worked" — `660ca7be` → `25ec2d26`, fast-forward `0b062f0a..25ec2d26`, checkout skipped at `51ed6794`, plan-file conflicts, rebuild+restart follow-up.
  - **(i) Dangling-`tool_use` diagnosis + repair plan** ("## Diagnosis (verified in the code, no files modified)" … "No files have been modified. Please approve the plan"). **Re-sent verbatim many times — a hard no-op.** Two variants exist and neither is re-emitted: the original 4-part plan, and a 5-part update that only adds Part 5 (warning composition). Full details live in *Cline session history & dangling tool calls* below. **Awaiting user approval + answers 1–5 (recommendations offered).**
  - **(j) The "missing half of the picture" follow-up** explaining `WORKTREE_REBUILD_RETRY_HINT`, the Done→restore causal chain, Part 5, revised tests, the rejected Done-time-cleanup alternative, and open questions 1–5. Delivered once; do not restate.
  - Blocked-landing reports generally follow the same rule: commit hash, push status, next-step list delivered once, never re-pasted.
- **Do not tally exact copy counts** — the number drifts and adds no information.
- Expect design input beyond the literal ask: sketch what else belongs and converge; don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when work ships; move items to Shipped in `TODO.md`.
- Ask before validation suites, except where an approved plan already authorised them.
- **Small-file rule:** split rather than grow a file past ~hundreds of lines; extract a shared helper rather than copying a block a third time.
- Mutation-check new tests: confirm each fails without its fix.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine.
- Don't touch dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in "what's missing from branch" sweeps.
- **Never commit/push/land without explicit go-ahead.** Landing is the user's call; leave the branch untouched for visual verification if asked. When approved, agents commit in the worktree and stop.
- Hand-run `fetch` / `rebase` / `cherry-pick` / `push` is forbidden unless the user explicitly authorises that specific operation (e.g. "go ahead with the cherry-pick"). No force-push, ever.
- **Land from this worktree with `kanban task land`** (`--branch <name>` for a feature branch): commits/squashes, integrates, pushes to base, and fast-forwards the user checkout.
- **Never move/run git in the user's checkout** at `/Users/rob/dev/projects/kanban` (no pull, fast-forward, reset, or git there). Base sync fast-forwards it, or the user runs `git -C … pull --ff-only` / the top-bar `⇅`. We only report state and the command.
- Before pushing, confirm the commit lands on top of `origin`, not merely that it applied — stale-base commits silently revert newer changes. Since the land rewrite, `land` itself fetches/rebases; don't hand-roll it.
- Active branch here is **`rkc-custom`** (not `main`); `--branch` reflects that.

## Runtime / build gotchas
- **Runtime staleness (bites every time):** the always-on `kanban` process runs *old* code, so a fix in `src/**` only takes effect after `npm run build` in the user’s checkout + restarting `kanban`. A `web-ui`-only change needs `npm run web:build` + reload, or `npm run web:dev` from this worktree against the live runtime on `KANBAN_RUNTIME_PORT`. Land itself was once rejected by this exact staleness.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine.

## Architecture & conventions
- Kanban is a server + web app; runtime changes are server-side unless explicitly UI-only.
- Task-scoped work happens in a git worktree (`git worktree add --detach`, so `branch` is `null`); the user's main checkout is separate and read-only to agents.
- In this worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean. Never rewrite/rebase user commits in their main checkout; if diverged, report exact state + fix command.
- `IMPLEMENT.md` = in-flight plan state (cleared on ship, often landed as an intentionally emptied file); `TODO.md` = backlog with a Shipped section.
- **Known deferred item:** `TODO.md` on `rkc-custom` contains a committed region of conflict markers from an earlier merge. Treat it as pre-existing; when resolving a `TODO.md` conflict, preserve that region **byte-for-byte** (marker count unchanged) — do not "helpfully" clean it up. Fixing it is a separate task.
- **Build/restart:** runtime code needs `npm run build` + a `kanban` restart before it is live; a stale `web-ui/dist` alone only needs `npm run web:build`.

## Cline session history & dangling tool calls
- **`AI_MissingToolResultsError` is a Vercel `ai` package error, not a provider/transport error.** `convertToLanguageModelPrompt` collects every `tool-call` part from assistant messages and throws (`Tool result … missing for tool call …`) when it reaches the next `user`/`system` message — or the end of the list — with an id still unresolved.
- Cause: a turn interrupted while a tool is running — Pause, image-reply interrupt (`interruptInFlightTurn`), runtime restart, provider failure mid-turn, or **dragging the card to Done** (`use-linked-backlog-task-actions.ts:169-170` runs `stopTaskSession` then `cleanupTaskWorkspace`). The assistant `tool_use` message is persisted; the result never is.
- **Causal chain on restored cards:** Done → mid-tool-call stop → unpaired `tool_use` persisted → restore rebuilds the worktree (emits the rebuild notice) → session rehydrated from the same history → first turn throws the missing-tool-results error. So the two card messages always appear together, and the "retry the tool" advice in the rebuild notice misleads — the **conversation** is broken before any tool runs.
- Entry points (persisted snapshot handed to the SDK untouched):
  - `src/cline-sdk/cline-session-runtime.ts:250` — `initialMessages: request.initialMessages` (single hand-off seam).
  - `src/cline-sdk/cline-task-session-service.ts:609` (cold start on send), `:640` (context-overflow retry), `:810` (`startTaskSession` resume/restore).
- **Upstream limitation:** `@clinebot/core` converts `tool_use → tool-call` / `tool_result → tool-result` for `streamText`, exposes `readMessages`, but has **no write/repair API** (`ClineCore.d.ts`) — Kanban cannot rewrite stored SDK history, only sanitize at the hand-off. Repair-at-read is therefore the right seam for every interruption source.
- Surfaces: `agent_error` in `src/cline-sdk/cline-event-adapter.ts:461-549` (`error` / `run-failed`), or `emitTaskFailure` (`cline-task-session-service.ts:295-338`) when the send rejects; both show the raw AI-SDK string.
- **Poisoned live session:** `dispatchResolvedTaskInput:587` sends the next reply into the same bound session, which fails identically — the card is a dead end until the runtime restarts.
- Secondary symptom: `src/cline-sdk/cline-message-repository.ts:373-390` hydrates an unmatched `tool_use` as `tool_call_start`, and `web-ui/src/components/detail-panels/cline-chat-message-item.tsx:20` renders that as **running** — a restored transcript shows a tool spinning forever.
- **Related, expected warning:** the worktree-rebuild notice `WORKTREE_REBUILD_RETRY_HINT` (`src/workspace/task-worktree.ts:356`; used at `:601`/`:604`) is Kanban's own text, not an error. Restore paths in `src/trpc/runtime-api.ts:355-358` (restore) and `:777-780` (cold start on send) push it onto `summary.warningMessage` via `noteTaskSessionWarning`. It typically precedes the dangling-tool-call error on restored cards. Documented in `AGENTS.md:198`, `STRUCTURE.md:151-155`.
- **Invariant (from the pending plan):** retire a poisoned session with the **runtime-level** `sessionRuntime.stopTaskSession(taskId)` (`cline-session-runtime.ts:372-391`, clears binding, no summary write) — **never** the service's `stopTaskSession` (`:859-889`), which writes `interrupted` and moves the card to Done.
- Pending plan (awaiting approval), parts 1–5:
  1. Pure `src/cline-sdk/cline-tool-history-repair.ts` (`repairDanglingToolCalls`, `isMissingToolResultsErrorMessage`, notice formatters) applied once at the `cline-session-runtime.ts:250` hand-off before `sessionHost.start(...)`; dropped-call count pushed through `startWarnings`/`formatStartWarnings` → `summary.warningMessage`.
  2. Per-task in-flight retirement guard so a racing send awaits it and cold-starts; `recoverDroppedSteerInputs` drops receipts instead of re-dispatching.
  3. Hydration closes dangling tool calls via `finishToolCallMessage` with an interrupted error.
  4. Docs in `AGENTS.md`/`STRUCTURE.md`/`docs/dangling-tool-call-upstream.md`/`TODO.md`.
  5. **Warning composition:** `noteTaskSessionWarning` (`cline-task-session-service.ts:1239-1248`) *sets* `warningMessage`, and `startTaskSession` returns at `:856` while its background start (`:761-846`) emits start warnings afterwards — so the worktree warning and repair notice overwrite each other (order depends on timing), and the "why was the conversation repaired" explanation can vanish. Fix: `joinSessionWarningMessages(existing, next)` (dedupe identical, join with a space) in `src/cline-sdk/cline-session-state.ts`, used at `startTaskSession:823-829`, `sendTaskSessionInput:1035-1041`, and both `runtime-api` call sites. Only exact-string assertion affected: `cline-task-session-service.test.ts:536`.
- Plan tests: the original four, plus `runtime-api.test.ts` (restore carrying both a repair warning and a worktree warning keeps both, either arrival order) and `cline-task-session-service.test.ts` (warnings arriving after `noteTaskSessionWarning` compose). Existing exact-string assertions stay green.
- **Rejected alternative (do not re-propose):** cleaning persisted history at Done time by cold-starting a repaired session and immediately stopping it. Rejected — extra session per Done move, races the worktree delete, and repair-at-read is idempotent and side-effect free.
- Plan's recommendations if the user defers/answers: user-triggered retry (no auto re-dispatch), warning only (no extra logging), show a synthetic interrupted tool result, scope repair to native Cline sessions only (not PTY agents), and keep `WORKTREE_REBUILD_RETRY_HINT` text as-is (`runtime-api.test.ts` pins it).
- **Open questions 1–5 (awaiting answers):** (1) auto re-dispatch vs user retry; (2) warning vs `reportRuntimeWarning` only; (3) synthetic interrupted result vs hide; (4) scope to native Cline sessions; (5) keep or reword `WORKTREE_REBUILD_RETRY_HINT`.

## Phantom "Thinking…" / resurrect fix — implemented, uncommitted
Selecting an `in_progress`/`review` card after a runtime restart ran resurrect → `startTaskSession({ resume: true })`. For the native Cline agent that resume was broken at two layers:
1. **Empty prompt** (`resolveTaskSessionPrompt` leaves empty prompts untouched) → `shouldSendInitialTurn` false → no turn, no model call

## Working agreements
- **Plan first:** inspect code, give a concrete plan with exact files/lines/invariants, then stop for explicit approval. Short directives mean *implement, not re-plan*.
- **“Inspect only, no write tools” is absolute:** leave the worktree clean; state “no files have been modified” even on plan turns.
- **Report once, then wait.** Silence ≠ approval; silence = waiting, not a new task. Verbatim re-sends are no-ops: don’t re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, touch files, or tally copy counts.
- **Never re-emit a delivered plan/report.** A turn with no new instruction = awaiting approval. If a nudge is needed: one short line — “Still waiting on approval / go-ahead.” Never the body. Plans live in project memory.
- **Duplicated reports are the biggest noise source.** Any copy is a pure no-op: no re-validation, re-edit, re-report, or tally. Assume “another batch of the same” unless content actually differs. Copy counters drift and add no information — don’t keep or update them.
- Expect design input beyond the literal ask: sketch what else belongs, converge; don’t implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **Docs are part of “done”:** `AGENTS.md` (conventions), `STRUCTURE.md` (modules + invariants), `TODO.md` Shipped entry, `IMPLEMENT.md` cleared.
- Don’t touch dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in “what’s missing from branch” sweeps.
- **UX framing rule:** never tell the user to do something they cannot do (e.g. “retry the tool call”). The app repairs and resumes; the user only types a message.

- Task-scoped work happens in a git worktree (`git worktree add --detach`, so `branch` is `null`); the user’s main checkout is separate and read-only to agents.
- **Never move/run git in the user’s checkout** at `/Users/rob/dev/projects/kanban` (no pull, fast-forward, reset, or git there). Base sync fast-forwards it, or the user runs `git -C … pull --ff-only` / the top-bar `⇅`. We only report state and the command.
- Before pushing, confirm the commit lands on top of `origin`, not merely that it applied — stale-base commits silently revert newer changes. Since the land rewrite, `land` itself fetches/rebases; don’t hand-roll it.
- **Known deferred item:** a committed conflict-marker region inside `TODO.md` on `rkc-custom` is unresolved. Until it is its own task, preserve it byte-for-byte (marker count unchanged) when 

[memory truncated]
