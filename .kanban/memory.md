# Kanban — project memory

## Working agreements
- **Plan first:** inspect code, then a concrete plan naming exact files/lines/invariants; stop for explicit approval. A short directive means **implement, don't re-plan**.
- **"Inspect only, no write tools" is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns.
- **Remote inspection is read-only:** `git log` / `git cat-file -e` / `gh api` / `gh pr list` only; no `git fetch`, no remote-mutating commands, no network.
- **Landing workflow:** commit on the feature branch, integrate, push, then fast-forward the local checkout. Report the resulting commit hash. Report landings as **one short line per item**.
- **Report once, then wait.** Silence = awaiting approval, not approval. **Never re-emit a delivered plan/report/completion summary** (see *Recorded deliveries*). Verbatim re-sends are no-ops — don't re-derive, re-plan, re-report, re-trace, reformat, re-paste, re-inspect, or touch files. If nudged: one short line only ("Still waiting on approval / go-ahead"). Never the body.
- **Duplicated reports are the biggest noise source.** Historically every batch between `72b0d474` and the later stretch was *entirely* verbatim repeats of the **chat-transcript copy-buttons completion report** ("Done — landed and pushed" re `clipboard.ts` / `copy-button.tsx` / the `pre`-override); nothing newer than `72b0d474` landed in that stretch. The newest repeat payload is the **auto-continue badge plan (A–D)** — verify novelty before assuming a repeat. Recorded counts (historical, they drift): copy-buttons latest ~16 verbatim copies (one concurrent reading ~6+; earlier ~12–14); badge plan — 4+ identical copies in one batch; earlier payloads — fork-only-citation correction (~15/batch), `432da28` assessment (~3×), shell-timeout completion report (~8–10×). Any repeat is zero-work, answered at most with one-line status (plan: one line; report: nothing). **Don't count, maintain, or re-derive copy counters.**
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval / docs are part of "done":** follow *Docs & delivery checklist*.
- **`IMPLEMENT.md` may hold another workstream's live plan** (cross-project handoff, phases 2–3 open). If not yours, do **not** edit, overwrite, or clobber it — record in `TODO.md` Shipped instead.
- **Small-file rule:** split rather than grow past a hard line cap (see *Web UI conventions*, ≈199 lines; e.g. `cline-markdown-content.tsx` 199 → 127); extract a shared helper rather than copy a block a third time.
- **Mutation-check new tests/guards** when practical: each must fail without its fix; restore files and verify (diff + grep). Preferred bug-fix proof: revert fix, watch test fail, restore, re-verify. When adding a test guard, mutation-check it before shipping.
- Verify changes before reporting done — see *Verification baseline*.

## Task status protocol
- As the **very last lines** of each final message, write exactly one word per marker:
  `GIT_STATUS: <uncommitted|committed|pushed>` and `KANBAN_STATUS: <complete|partial|blocked>`.
- `uncommitted` unless *this very turn* committed or pushed; `partial` when work remains and next step known — keep working, don't ask permission. Never echo the placeholder lines.

## Verification baseline
- `npx tsc --noEmit` clean.
- `npm run lint` (`biome check`, ~673 files) / `biome check src test web-ui/src` clean on touched files.
- Runtime suite green: 114 unit + 8 integration files.
- Web-ui work: `vitest run` green + `tsc --noEmit` + `biome check` on touched files. Baseline after copy-buttons: **105 test files / 739 tests** green.
- Web-ui package also exposes `npm --prefix web-ui run typecheck` (same gate as `tsc --noEmit`).

## Web UI conventions
- **File length cap ≈ 199 lines.** When a component nears it, extract a focused subcomponent + helper module (e.g. markdown block rendering split into `cline-code-block.tsx` and `cline-code-highlight.ts`; `cline-markdown-content.tsx` 199 → 127).
- **Never use `ui/tooltip` in virtualized rows or single-component tests** — no `TooltipProvider` there. Use native `title` + `aria-label` (same convention as `base-ref-label`).
- **Scroll containers:** never place overlay controls (copy buttons, actions) inside an `overflow-x-auto`/scrolling element — they scroll away. Anchor them to the non-scrolling wrapper `div`.
- **Markdown rendering:** react-markdown emits `pre > code`. Block-vs-inline ownership belongs in the **`pre` override**, which reads the child `<code>`'s language and raw source. A `code` override produces nested scrollers and misclassifies untagged fences as inline.
- Chat transcripts strip the `GIT_STATUS` / `KANBAN_STATUS` trailer before display; copy affordances copy the markdown **as shown** (trailer already removed).
- **Pill geometry:** canonical box is the cost pill's `px-1.5 py-0.5 text-xs` (≈22 px tall, `shared/cost-pill.tsx:18`). The composer auto-continue trigger used `h-7` (28 px) — that `h-7` is the known sizing bug. Plan: one `web-ui/src/components/ui/pill.tsx` exporting `PILL_BASE_CLASS`, `PillTone = neutral|warning|error`, `pillClassName(tone, className?)`, `<Pill>`; consumed by `cost-pill` (neutral, appearance unchanged) and `auto-continue-pill` (warning/error, `TriangleAlert` replacing `ShieldAlert`).

## Shared UI primitives
- `web-ui/src/utils/clipboard.ts` — `copyTextToClipboard()` prefers `navigator.clipboard.writeText`, falls back to hidden textarea + `execCommand` (only API available outside a secure context, e.g. plain-http LAN/tunnel). Returns `false` instead of throwing.
- `web-ui/src/components/ui/copy-button.tsx` — icon-only `Button`, `Copy` → `Check` for 1.6 s, timer cleared on unmount, disabled when nothing to copy.
- `cline-chat-message-item.tsx` — assistant messages get a hover/focus-revealed "Copy response" button, always visible below `md`, with `pr-8` reserving the corner. User/tool/reasoning/system messages untouched.
- `shared/cost-pill.tsx`, `shared/auto-continue-pill.tsx`, `detail-panels/auto-continue-diagnostics.tsx` — pills/readouts; `auto-continue-diagnostics.tsx` has **no test** today (how `h-7` slipped in). Card pill already matches cost-pill geometry; only the composer is oversized.

## Auto-continue architecture (durable)
- Gate: `src/auto-continue/decide-auto-continue.ts` is fail-closed. No `KANBAN_STATUS` marker → `{ action: "stop", reason: "missing_status" }` at :110-113, **before** the stall gate, budget gate, and tier 1 — the judge is never asked about a marker-less turn.
- Tier-0 stop → `toStop(reason, "heuristic")` with `error: null` (`auto-continue-service.ts:93-95`), stamped as a clean stop (`auto-continue-record.ts:54-69`). Silence = *stop with no error*, not a config error/outage.
- Real error states worth red: `evaluate_failed` (`auto-continue-evaluate-handler.ts:94-99`), `judge_failed: …` (`auto-continue-service.ts:121-126` — Jev/transport outage, 403, rate limit), delivery failure (`auto-continue-record.ts:80-98`, `delivery: "failed"` + `deliveryError`).
- Invariant to preserve: **an LLM opinion may only downgrade a continue into a stop, never the reverse** (`evaluateAutoContinue` consults the judge only after a tier-0 `continue`). Letting Jev judge a marker-less turn would invert it and risks false positives on PTY/older sessions that merely skipped the trailer.
- Judge (`jev-auto-continue-judge.ts:42-50`) sends `task_title`, `task_prompt`, `final_message` and asks one `noul`; it needs no marker.
- Missing judge key is **not** a per-task error: `createAutoContinueJudge` returns `null`, tier 0 decides alone (`auto-continue-service.ts:97-109`); Settings → Activity says "No judge key configured — tier 0 decides alone." Deferred idea: one-shot "report the two marker lines" re-ask, parked at `TODO.md:854`, default off.
- Display resolver `web-ui/src/utils/auto-continue.ts`: `resolveAutoContinueDisplay(summary, { includeQuietStops })`, tones `nudged|stopped`; `describeAutoContinueDecision` / `describeAutoContinueReason` feed the tooltip (judge score, delivery, error). Card pill shows muted `No nudge` when `reportedKanbanStatus === "partial"`; composer shows `Not nudged` for every stop. Pills are the only notification surface — no toasts.
- Pending plan simplifies this to: amber = nudged, red = "should have nudged and couldn't", quiet stops render **nothing**; drop `AutoContinueDisplayOptions`/`includeQuietStops` and the `stopped` tone.

## Build / run gotchas
- The running runtime serves the **built** bundle: dogfooding a web-ui change needs `npm run web:build` + page reload. A task worktree has no `web-ui/dist` of its own, so the dev loop must build from the main checkout.
- **Runtime changes need a rebuild:** code under `src/workspace`, `src/trpc`, `src/commands` runs inside the installed CLI, so new flags/endpoints (e.g. `kanban task land --status`) only exist after `npm run build` + `kanban` restart. Say so in the completion summary.
- Web-ui-only change (like the auto-continue pill plan) needs *no* runtime build/restart — `npm run web:build` + reload only.

## Docs & delivery checklist for "done"
- Order on approval: update `IMPLEMENT.md`/`TODO.md` first, then implement.
- `TODO.md` — a "Shipped" entry per landed feature, newest on top.
- `IMPLEMENT.md` — holds the cross-project handoff workstream's open plan (phases 2–3 open); cleared when that workstream ships; never clobber another workstream's plan (record in `TODO.md` Shipped instead).
- `STRUCTURE.md` — architecture/feature sections (e.g. "Chat transcript copy buttons"), modules + invariants (auto-continue readout paragraph at ~:817-825).
- `AGENTS.md` — tribal facts / gotchas / conventions worth repeating (incl. the "a non-nudge must say why" bullet and the `resolveAutoContinueDisplay(..., { includeQuietStops: true })` note, both slated for rewrite; UI-primitives list to gain `Pill`).
- Substantial upstream-limitation findings get a `docs/*.md` note **plus** an entry in the "Upstream limitations" index in `docs/README.md`.
- Satisfy **small-file rule** and **mutation-check** before calling shipped.

## State
- **Latest landed work:** chat transcript copy buttons (per-message + per-code-block) shipped as `72b0d474` on `rkc-custom` (committed, integrated, pushed, checkout fast-forwarded). Includes the `pre`-override rendering fix for untagged fences/nested scrollers, 4 new/extended suites (18 cases in touched files), both new guards mutation-checked; docs/`AGENTS.md`/`STRUCTURE.md`/`TODO.md` updated; `IMPLEMENT.md` untouched. Web-ui baseline at that point: 105 test files / 739 tests green. **Nothing newer has landed.**
- **Open (awaiting approval):** auto-continue badge plan (A–D below) — delivered (and re-sent many times); needs picks on open questions 1–4. No files written yet.
- Shell-timeout upstream work: phases 1–4 implemented and validated but **uncommitted**, left in a worktree for review, including docs/`TODO`/`AGENTS.md`/`STRUCTURE.md` edits **and** the #90 comment/doc corrections; landing is the user's call. If nudged: one line — still awaiting go-ahead on review/landing.

## Pending plan — auto-continue badge (not yet implemented)
- **A.** New `ui/pill.tsx` primitive; `cost-pill` renders through it (API/appearance unchanged, proves shared geometry); `auto-continue-pill` uses tone `warning|error` with `TriangleAlert`; `auto-continue-diagnostics` trigger keeps its button + Radix popover but takes `pillClassName(tone)` and **loses `h-7`** (28 → ~22 px).
- **B.** Delete `AutoContinueDisplayOptions`/`includeQuietStops`; `tone: "nudged"|"error"`; new `resolveAutoContinueError(decision)` (`decision.error !== null` or `delivery === "failed"`); resolution order: error → `autoContinueCount > 0` (`Auto-continue ×2`) → `null`. Red outranks amber. Quiet reasons (`missing_status`, `plan_mode`, `status_complete`, `status_blocked`, `stalled`, `budget_exhausted`, `disabled`) render nothing — no error invented for silence. `describeAutoContinue*` unchanged (tooltip keeps count/score/delivery/error).
- **C.** Rewrite `utils/auto-continue.test.ts` display block; update `shared/auto-continue-pill.test.tsx`; **new** `detail-panels/auto-continue-diagnostics.test.tsx` (no `h-7`, shares cost-pill padding, silent on quiet stop, red on failure) — mutation-check by re-adding `h-7`; confirm `board-card.test.tsx:906` amber assertion still passes. Gates: web-ui typecheck, `vitest run`, `biome check` on touched files.
- **D.** Docs: `AGENTS.md` (rewrite non-nudge-must-say-why + `includeQuietStops` bullets, add `Pill`), `STRUCTURE.md:817-825` readout paragraph, `TODO.md` Shipped entry, `IMPLEMENT.md` untouched.
- **Behaviour changes — yes:** composer badge shrinks to cost-pill box (28 → ~22 px); card/composer stop rendering "No nudge"/"Not nudged"; failed last decision renders a red badge on both surfaces and outranks the amber count. **No:** no change to when Kanban nudges (no judge on a marker-less turn), no change to `autoContinueCount`/`autoContinueCostUsd`/summary schema, no change to Settings Activity, no change to `TaskCostPill`/`GitStatusPill`/card corner.
- **Open questions:** (1) marker-less turn — leave silent [rec, ships now] / deferred `missing_status` re-ask / let Jev judge; (2) missing judge key — Settings-only [rec] vs per-task red badge; (3) error wording (`Auto-continue error` [rec] / `Nudge failed` / `Error`), no `×N` in label; (4) keep Settings Activity `stops` counter [rec] or drop.

## Recorded deliveries (do not re-emit)
- **Auto-continue badge plan** (inspection findings: missing-marker ≠ error, Jev-can't-judge rationale, error-state table, `h-7` sizing bug, plan A–D, yes/no behaviour changes, open questions 1–4) — **delivered and re-sent verbatim many times** (4+ identical copies in one batch). Awaiting approval + picks 1–4; one-line status only if nudged.
- **Chat-transcript copy-buttons completion report** — landed as `72b0d474` on `rkc-custom`; historically the most-repeated payload (many all-verbatim batches: latest ~16, one reading ~6+, earlier ~12–14). Zero-work on repeat; respond with nothing (or one line if a status was asked).
- **Shell-timeout initial plan** (upstream diagnosis + phased plan: prompt wording, `--status` probe, in-flight join, docs) — delivered.
- **Shell-timeout completion report** (phases 1–4 shipped + validation table + "nothing committed, landing is your call", the "Question 4: upstream, nothing worth pinning" answer, issue-comment link) — delivered; earlier batches repeated ~8–10×.
- **Fork-only-citation correction report** ("You caught a real error" + edited #90 comment + upstream/fork ref table + 329-commits-ahead) — delivered; repeated ~15/batch previously.
- **`432da28` assessment report** ("it doesn't fix #90", layer/comparison table, three reasons, "nothing posted this time") — delivered (~3 repeats); ends with a **pending choice**: post a one-paragraph factual note on #90 vs. on their PR once opened (recommendation: post it; await user's pick).

## Upstream vs fork — topology & citation rules
- **`kanban task land` is fork-only.** Verified both ways: `git cat-file -e origin/main:src/workspace/task-land.ts` and `…upstream/main:…` → MISSING; no `command("land")` in upstream `src/commands/task.ts`. Never cite fork behaviour on an upstream issue/proposal as product behaviour.
- Guardrail (in `AGENTS.md` **and** `docs/shell-tool-timeout-upstream.md`): **an upstream issue may only cite stock behaviour**, with a repro a stock user can run. If an earlier comment violated this, edit in place and add a one-line correction rather than filing anew (`TODO.md`
