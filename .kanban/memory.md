# Kanban — project memory

## Working agreements
- **Plan first:** inspect code; give a concrete plan naming exact files/lines/invariants; stop for explicit approval. A short directive means **implement, don't re-plan**.
- **“Inspect only, no write tools” is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns.
- **Remote inspection is read-only:** `git log` / `gh api` only; no `git fetch`, remote mutation, or network during inspection.
- **Report once, then wait.** Silence = awaiting approval, not approval. **Never re-emit a delivered plan, report, or completion summary.** Delivered payloads are recorded here; trust the record. A turn with no new instruction is awaiting approval. Verbatim re-sends are no-ops: don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copies. If a nudge is needed: one short line only — "Still waiting on approval / go-ahead." Never the body.
- **Duplicated reports are the biggest noise source.** Assume "same batch, same payload" unless content differs; copies are no-ops. Don't keep copy counters — they drift and add no information. A batch repeating a recorded plan/report gets a one-line status at most.
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval:** update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when shipped; move the item to Shipped in `TODO.md`.
- **Docs are part of “done”:** `AGENTS.md` (conventions), `STRUCTURE.md` (modules + invariants), `TODO.md` Shipped entry, `IMPLEMENT.md` cleared. Substantial upstream-limitation findings get a `docs/*.md` note.
- **Small-file rule:** split rather than grow past ~hundreds of lines; extract a shared helper rather than copy a block a third time.
- **Mutation-check new tests:** each must fail without its fix; restore files afterward and verify (diff + grep).
- **UX framing:** never tell the user to do something they cannot do (e.g. "retry the tool call"). The app repairs and resumes; the user only types a message.
- Don't touch the dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in "what's missing from branch" sweeps.
- **Uncommitted-by-default for UI tweaks:** "Implemented and validated. Nothing committed — worktree left for your visual check" is accepted; the user reviews in their checkout.
- Ask before running validation suites unless an approved plan already authorised/named them.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine.
- Delivered: the auto-continue diagnosis + B1–B6 report and the items 1–7 implementation report. Never re-send/re-summarise them.

## Validation, build & runtime
- Standard: `npm run typecheck`, `npm run lint`, `npm run test:fast`; also `npx tsc --noEmit`, `npx biome check`; web-ui `tsc --noEmit` + `vitest`.
- **Latest green baseline (items 1–7 landed):** root typecheck clean; `npm --prefix web-ui run typecheck` clean; `biome lint src test web-ui/src` clean; `test:fast` **111 files / 1091 tests**; web-ui vitest **102 files / 719 tests**; `npm run web:build` and `npm run build` both succeed.
- Earlier baselines for regression spotting: 108/1069, 109/1079, 1062; web-ui 100/710, 100/711; lint 650–651 files.
- **Runtime staleness bites every time:** the always-on `kanban` process runs *old* code, so a fix in `src/**` only takes effect after `npm run build` in the user's checkout + restarting `kanban`. Land itself was once rejected by this staleness.
- **Web-UI changes:** need `npm run web:build` + reload in the user's checkout, or `npm run web:dev` from this worktree against the live runtime on `KANBAN_RUNTIME_PORT`. A task worktree has no `web-ui/dist`. A stale `web-ui/dist` alone needs only `web:build`; server/runtime code needs `npm run build` + a `kanban` restart.

## Repo, worktree, branches & git
- Kanban is a server + web app; runtime changes are server-side unless explicitly UI-only.
- Base is `origin/main` (`b0569b99`, Dec 2). Active development branch is `rkc-custom`, ~**311 ahead / 0 behind**; development happens here.
- Task-scoped work happens in a git worktree (`git worktree add --detach`, so `branch` is `null`); the user's main checkout at `/Users/rob/dev/projects/kanban` is separate and read-only to agents.
- In this worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- **Never commit/push/land without explicit go-ahead.** Landing is the user's call; leave the branch untouched for visual verification if asked.
- Hand-run `fetch`/`rebase`/`cherry-pick`/`push` is forbidden unless the user explicitly authorises that specific operation. No force-push, ever.
- **Never move/run git in the user's checkout** (no pull, fast-forward, reset, or git there). Base sync fast-forwards it, or the user runs `git -C /Users/rob/dev/projects/kanban pull --ff-only` / the top-bar `⇅`. We only report state and the command.
- Never rewrite/rebase user commits in their main checkout. If diverged, report exact state + fix command.
- **Land from this worktree with `kanban task land`** (the supported path). Land handles its own commit + push; it can pause on conflicts in `.kanban/memory.md` / `TODO.md` — resolve by keeping the newer base memory plus the older tail and both Shipped sections (ours on top), stage, then resume.

## Auto-continue (nudge) subsystem
- Flow: finished turn → `auto-continue-evaluate-handler.ts` reads the runtime summary → judge call via `decisions-client.ts` (persona `jev-auto-continue-judge`) → `auto-continue-service.ts` returns continue/stop → `auto-continue-record.ts` writes the summary patch → UI renders via `utils/auto-continue.ts`.
- **Fail-closed is correct and stays.** Judge error (e.g. Decisions HTTP 403 / provider block on TypeSafe) ⇒ `stop: "judge_failed: …"`, no nudge. Don't "fix" this; make it visible.
- Tunables that are *not* bugs: `finishedThreshold = 0.7` = "stop if judge is ≥70 % sure it's finished" — to get **more** nudges **raise** it (0.85–0.9), never lower; nudge budget 3; plan-only/investigation turns suppressed; judge may only downgrade tier 0. "No nudge" when the agent genuinely reports `complete`/`blocked` is correct.
- A card already in Review is **not** re-evaluated — it needs a newly finished turn to be nudged.
- **2026 diagnosis:** the loop was never broken. Every `partial` turn reached tier 1, the judge call was provider-rejected, and fail-closed swallowed it. With the provider admitting TypeSafe, nudging works with **no code change**. The earlier plan (skip tier 1, "nudge without a status", client-side skip diagnostics) was compensating for a dead judge and was cut down.
- **Items 1–7 shipped and landed** (commit `d5275563`, pushed). B1–B6 are fixed; do not re-plan or re-report them:
  - **Judge-failure visibility:** `auto-continue-service.ts` returns a structured `error` on `judge_failed`; `judgeScore` (Jev's `P(finished)`) flows judge → service → record → summary → UI. `runtime.getAutoContinueDiagnostics` feeds an **Activity** block (`auto-continue-health.tsx`) in Settings → Auto-continue: decisions / nudges / stops / judge failures / judged spend + last judge error. Handler stamps tier-0 inputs on the decision: `marker`, `sessionState`, `planOnlyTurn`, `nudgesUsed`, `nudgeBudget`.
  - **Shared settings store:** `web-ui/src/stores/auto-continue-settings-store.ts` — one cached snapshot consumed via `useSyncExternalStore` by both `App.tsx` and `auto-continue-section.tsx` through `use-auto-continue-settings.ts`; saving flips `autoContinueEnabled` in the running board with no reload.
  - **Composer readout:** `auto-continue-diagnostics.tsx` in the Cline composer footer beside `TaskCostPill` — pill + popover (agent claim, reason, judge probability, delivery outcome, error). `resolveAutoContinueDisplay(summary, { includeQuietStops: true })` shows **every** stop in the composer; the board card keeps its narrow `No nudge` signal. `describeAutoContinueReason` explains `judge_failed: …` instead of echoing the raw marker.
  - **Delivery truth:** `runtime.acknowledgeAutoContinueNudge` → `markAutoContinueDelivery` (Cline repository/service + PTY manager) stamps `delivery: sent | failed` + `deliveryError` on the matching decision, guarded by the decision's `at` so a late ack can't overwrite a newer one. `useAutoContinue` reports after `sendPrompt` and enforces a 50 ms ordering check.
  - **Stall gate:** `RuntimeTaskTurnCheckpoint` gains `tree`; `captureTaskTurnCheckpoint` records the tree OID; `didTurnMakeProgress` compares **trees** (checkpoint commits always differ by turn number / committer time).
  - **Summary-first final message:** handler prefers `summary.latestHookActivity.finalMessage`, falls back to `input.request.finalMessage`.
  - **Settings polish:** wording "Stop only when P(finished) is at least" + presets Cautious `0.5` / Balanced `0.7` / Eager `0.9` (higher = more nudges). `judgeConfirmationEnabled` toggle, default `true` ("Ask the judge before nudging"); off = tier 0 alone decides (judge-outage escape hatch) — it never lets a judged turn through.
- **Deferred** (only if still wanted): project-wide statistics endpoint / decision journal; client-side skip-reason recording.

## Current state
- Auto-continue items 1–7 are **landed and pushed**: commit `d527556392318ce281a9b8dd54c4ec20ed383c1f` on `rkc-custom`.
- Land paused once on conflicts in `.kanban/memory.md` and `TODO.md`; resolved as described above, then resumed
