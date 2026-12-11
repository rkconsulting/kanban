# Kanban — project memory

## Working agreements
- **Plan first:** inspect code, then a concrete plan naming exact files/lines/invariants; stop for explicit approval. A short directive means **implement, don't re-plan**.
- **"Inspect only, no write tools" is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns.
- **Remote inspection is read-only:** `git log` / `git cat-file -e` / `gh api` / `gh pr list` only; no `git fetch`, remote-mutating commands, or network.
- **Landing workflow:** commit on feature branch, integrate, push, then fast-forward local checkout. Report resulting commit hash. Report landings as **one short line per item**. Never fast-forward the local checkout when it has local commits not on origin — leave it untouched and say so.
- **Report once, then wait.** Silence = awaiting approval, not approval. **Never re-emit a delivered plan/report/completion summary** (see *Recorded deliveries*). Verbatim re-sends are no-ops — don't re-derive, re-plan, re-report, re-trace, reformat, re-paste, re-inspect, or touch files. If nudged: one short line only. Never the body.
- **Duplicated reports are the biggest noise source (still recurring).** Past repeat payloads: the per-task nudge-disable completion report (multiple byte-identical batches, most recent batch of 3), the auto-continue badge completion report (A–D plan and landed report both recurred; landed report arrived as a dozen-plus byte-identical copies), chat-copy completion report, fork-only-citation correction, `432da28` assessment, shell-timeout completion report. Verify novelty before assuming a repeat; any repeat is zero-work, at most one-line status. **Don't count, maintain, or re-derive copy counters.**
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End **new** plans with explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval / docs are part of "done":** follow *Docs & delivery checklist*.
- **`IMPLEMENT.md` may hold another workstream's live plan** (cross-project handoff, phases 2–3 open). If not yours, do **not** edit/overwrite/clobber it — record in `TODO.md` Shipped instead.
- **Small-file rule:** split rather than grow past hard line cap (≈199 lines; e.g. `cline-markdown-content.tsx` 199 → 127); extract shared helper rather than copy a block a third time.
- **Mutation-check new tests/guards** when practical: each must fail without its fix; restore files and verify (diff + grep). Preferred bug-fix proof: revert fix, watch test fail, restore, re-verify.

## Task status protocol
- As the **very last lines** of each final message, write exactly one word per marker:
  `GIT_STATUS: <uncommitted|committed|pushed>` and `KANBAN_STATUS: <complete|partial|blocked>`.
- `uncommitted` unless *this very turn* committed or pushed; `partial` when work remains and next step known — keep working, don't ask permission. Never echo placeholder lines.

## Verification baseline
- `npx tsc --noEmit` (root **and** web-ui) / `npm run typecheck` clean.
- `biome check` (repo ~689 files; ~465 on touched-file runs) clean on touched files.
- Runtime suite green: **116 files / 1163 tests**.
- Web-ui work: `vitest run` green (**108 files / 765 tests**) + `npm --prefix web-ui run typecheck` + `biome check` on touched files.

## Web UI conventions
- **File length cap ≈ 199 lines.** Near cap, extract focused subcomponent + helper module (e.g. markdown block rendering split into `cline-code-block.tsx` and `cline-code-highlight.ts`).
- **Never use `ui/tooltip` in virtualized rows or single-component tests** — no `TooltipProvider` there. Use native `title` + `aria-label` (same as `base-ref-label`).
- **Scroll containers:** never place overlay controls (copy buttons, actions) inside an `overflow-x-auto`/scrolling element — they scroll away. Anchor to non-scrolling wrapper `div`.
- **Markdown rendering:** react-markdown emits `pre > code`. Block-vs-inline ownership belongs in the **`pre` override**, which reads child `<code>`'s language and raw source. A `code` override produces nested scrollers and misclassifies untagged fences as inline.
- Chat transcripts strip `GIT_STATUS` / `KANBAN_STATUS` trailer before display; copy affordances copy markdown **as shown** (trailer already removed).
- **Pill geometry invariant:** one geometry lives in `web-ui/src/components/ui/pill.tsx` (`PILL_BASE_CLASS` = `inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-xs`, ≈22 px tall). Cost pill, auto-continue badges and the `Nudges off` chip render through it; never reintroduce per-component height overrides (`h-7` on the composer badge was the bug — 28 px).
- **Card rows stay O(1):** card badges are plain hover-only chips (no popover, no buttons). Interactive badge affordances live only in the composer.

## Shared UI primitives
- `web-ui/src/components/ui/pill.tsx` — `PILL_BASE_CLASS`, `PillTone = neutral|warning|error`, `pillClassName(tone, className?)`, `Pill` span with `title`. Colour only; layout comes from the base class.
- `web-ui/src/utils/clipboard.ts` — `copyTextToClipboard()` prefers `navigator.clipboard.writeText`, falls back to hidden textarea + `execCommand` (only API outside secure context, e.g. plain-http LAN/tunnel). Returns `false` instead of throwing.
- `web-ui/src/components/ui/copy-button.tsx` — icon-only `Button`, `Copy` → `Check` for 1.6 s, timer cleared on unmount, disabled when nothing to copy.
- `cline-chat-message-item.tsx` — assistant messages get hover/focus-revealed "Copy response" button, always visible below `md`, with `pr-8` reserving corner. User/tool/reasoning/system messages untouched.
- `shared/cost-pill.tsx`, `shared/auto-continue-pill.tsx`, `detail-panels/auto-continue-diagnostics.tsx` — render through `Pill`; `auto-continue-diagnostics` has a test (3 cases incl. geometry guard against `h-7`).

## Auto-continue architecture (durable)
- Gate: `src/auto-continue/decide-auto-continue.ts` is fail-closed. No `KANBAN_STATUS` marker → `{ action: "stop", reason: "missing_status" }` at :110-113, **before** stall gate, budget gate, and tier 1 — judge never asked about marker-less turn.
- Tier-0 stop → `toStop(reason, "heuristic")` with `error: null` (`auto-continue-service.ts:93-95`), stamped as clean stop in `auto-continue-record.ts:54-69`. Silence = *stop with no error*, not config error/outage.
- Real error states worth red: `evaluate_failed` (`auto-continue-evaluate-handler.ts:94-99`), `judge_failed: …` (`auto-continue-service.ts:121-126`), delivery failure (`auto-continue-record.ts:80-98`, `delivery: "failed"` + `deliveryError`).
- Invariant: **an LLM opinion may only downgrade a continue into a stop, never the reverse** (`evaluateAutoContinue` consults judge only after tier-0 `continue`). Letting Jev judge a marker-less turn would invert this and risks false positives (PTY agents, older sessions that skip the trailer).
- Judge payload (`jev-auto-continue-judge.ts:42-50`) sends `task_title`, `task_prompt`, `final_message`, one `noul` — technically runs without the marker, but the gate blocks it first.
- Missing judge key is **not** per-task error: `createAutoContinueJudge` returns `null` (`auto-continue-service.ts:97-109`), tier 0 decides alone and nudges still happen; Settings → Activity says so. Deferred idea: one-shot "report the two marker lines" re-ask, parked at `TODO.md:854`, default off.
- **Display resolver** `web-ui/src/utils/auto-continue.ts`: `resolveAutoContinueDisplay(summary)` has three states — muted `Nudges off` (per-task `disabled_by_user`), red `Nudge failed` (`decision.error !== null` or `delivery === "failed"`), amber `Auto-continue ×N` (`autoContinueCount > 0`). Precedence **disabled > error > count**; count stays in tooltip. `AutoContinueDisplayOptions`/`includeQuietStops` and the `stopped` tone are gone.
- Quiet outcomes (`missing_status`, `plan_mode`, `status_complete`, `status_blocked`, `stalled`, `budget_exhausted`, global `disabled`, judge verdicts) render **nothing** on card and composer. A non-nudge stays silent by design; no error invented for silence. Per-task `disabled_by_user` is *not* quiet — it shows `Nudges off`.
- Icons: `TriangleAlert` for errors (`ShieldAlert` read as "blocked").
- `describeAutoContinueDecision` / `describeAutoContinueReason` feed tooltips (judge score, delivery, error). Pills are the only notification surface — no toasts. Settings → Activity aggregate panel unchanged (deliberate: aggregate, not notification).

## Per-task nudge disable (durable)
- Flag `RuntimeTaskSessionSummary.autoContinueDisabled`, set through `runtime.setTaskAutoContinueDisabled` on whichever session owns the task (native Cline or PTY).
- Summary-backed by design, **never browser- or card-local**: survives reload, a second browser, runtime restart, and summary rebuild — `session-summary-carry.ts` carries it so restoring a card can't silently re-enable nudges.
- **Two enforcement points on purpose:** `useAutoContinue` skips a switched-off task entirely (no decision call, no Jev call); tier 0 also stops with `disabled_by_user` *ahead of* plan-mode/budget, so a stale tab can't restart a stopped loop and the recorded reason is the user's instruction.
- Re-enabling applies from the **next** finished turn: the vetoed turn is recorded as handled, so flipping back doesn't instantly nudge the step just stopped.
- Composer: clicking the auto-continue badge opens a popover with **"Don't nudge this task"** (+ explanatory one-liner: *"Stops Kanban from nudging this task; other tasks keep their own setting."*); after the click the composer badge becomes the muted `Nudges off` chip and the button reads **"Allow nudges again"**. Card badge remains a plain hover-only chip.

## Build / run gotchas
- Running runtime serves **built** bundle: dogfooding web-ui change needs `npm run web:build` + page reload. A task worktree has no `web-ui/dist` of its own, so dev loop must build from main checkout.
- **Runtime changes need rebuild:** code under `src/workspace`, `src/trpc`, `src/commands` runs inside installed CLI, so new flags/endpoints (e.g. `kanban task land --status`, `setTaskAutoContinueDisabled`) only exist after `npm run build` + `kanban` restart. Say so in completion summary.
- Web-ui-only change needs *no* runtime build/restart — `npm run web:build` + reload only.
- Feature touching both (e.g. per-task nudge disable) needs **both** builds + restart.

## Docs & delivery checklist for "done"
- Order on approval: update `IMPLEMENT.md`/`TODO.md` first, then implement.
- `TODO.md` — "Shipped" entry per landed feature, newest on top; record forward-looking follow-ups there too.
- `IMPLEMENT.md` — cross-project handoff workstream's open plan (phases 2–3 open); cleared when that workstream ships; never clobber another workstream's plan (record in `TODO.md` Shipped instead).
- `STRUCTURE.md` — architecture/feature sections (auto-continue readout states + both enforcement points, pill-geometry invariant), modules + invariants.
- `AGENTS.md` — tribal facts/gotchas/conventions (badge bullets: quiet stops deliberately silent; per-task disable is summary-backed, never browser-local; the muted chip *is* the affordance; why a marker-less turn never reaches Jev; `Pill` in UI-primitives list).
- Substantial upstream-limitation findings get `docs/*.md` note **plus** "Upstream limitations" index entry in `docs/README.md`.
- Satisfy **small-file rule** and **mutation-check** before calling shipped.

## State
- **Latest landed work:** `177327ae` `[REF] per-task "Don't nudge this task" toggle` on `rkc-custom` — composer popover toggle, `autoContinueDisabled` on the session summary (`session-summary-carry.ts`), tier-0 `disabled_by_user` ahead of plan-mode/budget, muted `Nudges off` display state outranking error/count. Rebased over two intervening log-fix commits, pushed. New coverage: decision gate + precedence, judge skipped when off, suppression patch, carry, display precedence, hook skip + "re-enable waits for next turn", popover button both ways. Deploy: `npm run build` + `kanban` restart **and** `npm run web:build` + reload. Local `rkc-custom` checkout was **not** fast-forwarded (it has 1 local commit not on origin) — left untouched deliberately.
- **Previous landed:** `ee4aad04` auto-continue badge two-state display (`Nudge failed`, quiet stops silent, shared `ui/pill.tsx`, `h-7` removal, geometry mutation check); before that `72b0d474` chat-transcript copy buttons. Both on `rkc-custom`.
- **Shell-timeout upstream work:** phases 1–4 implemented and validated but **uncommitted**, left in a worktree for review, including docs/`TODO`/`AGENTS.md`/`STRUCTURE.md` edits **and** #90 comment/doc corrections; landing is user's call. If nudged: one line — still awaiting go-ahead on review/landing.

## Upstream vs fork — topology & citation rules
- **`kanban task land` is fork-only.** Verified both ways: `git cat-file -e origin/main:src/workspace/task-land.ts` and `…upstream/main:…` → MISSING; no `command("land")` in upstream `src/commands/task.ts`. Never cite fork behaviour on an upstream issue/proposal as product behaviour.
- Guardrail (in `AGENTS.md` **and** `docs/shell-tool-timeout-upstream.md`): **an upstream issue may only cite stock behaviour**, with a repro a stock user can run. If an earlier comment violated this, edit in place and add one-line correction rather than filing anew (`TODO.md` records edit).
- Fork cadence (last inspection): `upstream/main` = `98c73738` "security(desktop): electron ^41.10.7 (#679)" (2026-11-06); `origin/main` = `b0569b99` "Merge upstream main (dependency security bumps)" (2026-12-02); fork ahead by ~329 commits. Re-inspect with `git rev-list --left-right --count upstream/main...origin/main` before making freshness claims; never fetch during read-only inspection.

## Recorded deliveries (do not re-emit)
- **Per-task nudge-disable completion report** (composer popover behaviour, why the flag is summary-backed, two enforcement points, re-enable-next-turn semantics, validation table, deploy note, `177327ae`, not-fast-forwarded note) — landed; zero-work on repeat. Repeats keep arriving (latest: 3 byte-identical copies); treat any further copy as zero-work.
- **Auto-continue badge completion report** (sizing fix, `Nudge failed`, picks 1a/2 Settings-only/3 label/4 unchanged) — landed as `ee4aad04`; zero-work on repeat. Historically most-repeated payload.
- **Auto-continue badge plan** (A–D + open questions 1–4) — approved and implemented; do not re-emit.
- **Chat-transcript copy-buttons completion report** — landed as `72b0d474`; zero-work on repeat.
- **Shell-timeout initial plan** (upstream diagnosis + phased plan: prompt wording, `--status` probe, in-flight join, docs) — delivered.
- **Shell-timeout completion report** (phases 1–4 shipped + validation table + "nothing committed, landing is your call", "Question 4: upstream, nothing worth pinning", issue-comment link) — delivered.
- **Fork-only-citation correction report** + **`432da28` assessment report** ("it doesn't fix #90") — delivered.

## Open items
- **#90 note:** pending user's pick — post a one-paragraph factual note on #90 now vs. on their PR once opened (recommendation: post it).
- Shell-timeout worktree: awaiting user go-ahead on review/landing (uncommitted).
- Deferred auto-continue idea (default off): one-shot "report the two marker lines" re-ask on `missing_status`, parked at `TODO.md:854`.
- Per-task disable follow-ups (recorded in `TODO.md`, not built): pre-emptive affordance in the new-task dialog/sidebar; possible project-level default.
