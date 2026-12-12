# Kanban — project memory

## Working agreements
- **Plan first:** inspect code, then a concrete plan naming exact files/lines/invariants; stop for explicit approval. A short directive means **implement, don't re-plan**.
- **"Inspect only, no write tools" is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns.
- **Remote inspection is read-only:** `git log` / `git cat-file -e` / `gh api` / `gh pr list` only; no `git fetch`, no remote-mutating commands, no network.
- **Landing workflow:** commit on the feature branch, integrate (rebase), push, then fast-forward the local checkout — but **never fast-forward if the local checkout has commits not on origin**; report it as deliberately untouched. Report the resulting commit hash, one short line per item (commit, pushed, local checkout, follow-up), not an essay.
- **Report once, then wait.** Silence = awaiting approval, not approval. **Never re-emit a delivered plan/report/completion summary** (see *Recorded deliveries*); trust the record. Verbatim re-sends are no-ops — don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copies. If nudged: one short line only — "Still waiting on approval / go-ahead." Never the body.
- **Duplicated reports are the biggest noise source** — dozens of byte-identical copies can arrive in one batch with zero new content/verdict/approval. Assume "same batch, same payload" unless content differs; any repeat is zero-work, answered at most with a one-line status (plan: one line; report: nothing). Verify novelty before assuming a repeat. **Don't count, maintain, or re-derive copy counters.**
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval / docs are part of "done":** follow *Docs & delivery checklist for "done"*.
- **`IMPLEMENT.md` may hold another workstream's live plan** (cross-project handoff, phases 2–3 open). If not yours, do **not** edit, overwrite, or clobber it — never replace it with "Empty."/notes; record the work in `TODO.md` Shipped instead.
- **Small-file rule:** split rather than grow past a hard line cap (see *Web UI conventions*, ≈199 lines; some files have explicit caps, e.g. `cline-markdown-content.tsx` was 199 lines, now 127); extract a shared helper rather than copy a block a third time.
- **Mutation-check new tests/guards** when practical: each must fail without its fix; restore files and verify (diff + grep). Preferred bug-fix proof: revert the fix, watch the test fail, restore, re-verify. When adding a test guard, mutation-check it before shipping.
- Verify changes before reporting done — see *Verification baseline*.

## Task status protocol
- As the **very last lines** of each final message, write exactly one word per marker:
  `GIT_STATUS: <uncommitted|committed|pushed>` and `KANBAN_STATUS: <complete|partial|blocked>`.
- `uncommitted` unless *this very turn* committed or pushed; `partial` when work remains and next step known — keep working, don't ask permission. Never echo the placeholder lines.

## Verification baseline
- `npx tsc --noEmit` clean (root + `web-ui`; also `npm --prefix web-ui run typecheck`, same gate).
- `npm run lint` (`biome check`) clean; latest full run 465 files (older runs ~673 files).
- Runtime suite: **116 files / 1163 tests** green (pre-commit hook runs it; older baseline was 114 unit + 8 integration files).
- Web-ui: `vitest run` **108 files / 765 tests** green + typecheck + `biome check` on touched files. (After copy-buttons the baseline was 105 files / 739 tests.)
- Spot re-runs after a rebase are acceptable (e.g. auto-continue + runtime-api, logger/carry + terminal → 27 files / 296 tests), but say which gates you actually ran.

## Web UI conventions
- **File length cap ≈ 199 lines.** When a component nears it, extract a focused subcomponent + helper module (e.g. markdown block rendering split into `cline-code-block.tsx` and `cline-code-highlight.ts`; `cline-markdown-content.tsx` 199 → 127).
- **Never use `ui/tooltip` in virtualized rows or single-component tests** — no `TooltipProvider` there. Use native `title` + `aria-label` (same convention as `base-ref-label`).
- **Scroll containers:** never place overlay controls (copy buttons, actions) inside an `overflow-x-auto`/scrolling element — they scroll away. Anchor them to the non-scrolling wrapper `div`.
- **Markdown rendering:** react-markdown emits `pre > code`. Block-vs-inline ownership belongs in the **`pre` override**, which reads the child `<code>`'s language and raw source. A `code` override produces nested scrollers and misclassifies untagged fences as inline.
- Chat transcripts strip the `GIT_STATUS` / `KANBAN_STATUS` trailer before display; copy affordances copy the markdown **as shown** (trailer already removed).
- **Pill geometry:** canonical box is the cost pill's `px-1.5 py-0.5 text-xs` (≈22 px tall, `shared/cost-pill.tsx:18`). The composer auto-continue trigger used `h-7` (28 px) — still the known sizing bug. Proposed fix: one `web-ui/src/components/ui/pill.tsx` exporting `PILL_BASE_CLASS`, `PillTone = neutral|warning|error`, `pillClassName(tone, className?)`, `<Pill>`; consumed by `cost-pill` (neutral, appearance unchanged) and `auto-continue-pill` (warning/error, `TriangleAlert` replacing `ShieldAlert`). Card pill already matches cost-pill geometry; only the composer is oversized.
- **Cards stay O(1):** card affordances are plain hover-only chips — no popovers, no buttons, no per-card state in the browser.

## Shared UI primitives
- `web-ui/src/utils/clipboard.ts` — `copyTextToClipboard()` prefers `navigator.clipboard.writeText`, falls back to hidden textarea + `execCommand` (only API available outside a secure context, e.g. plain-http LAN/tunnel). Returns `false` instead of throwing.
- `web-ui/src/components/ui/copy-button.tsx` — icon-only `Button`, `Copy` → `Check` for 1.6 s, timer cleared on unmount, disabled when nothing to copy.
- `cline-chat-message-item.tsx` — assistant messages get a hover/focus-revealed "Copy response" button, always visible below `md`, with `pr-8` reserving the corner. User/tool/reasoning/system messages untouched.
- `shared/cost-pill.tsx`, `shared/auto-continue-pill.tsx`, `detail-panels/auto-continue-diagnostics.tsx` — pills/readouts; `auto-continue-diagnostics.tsx` long had **no test** (how `h-7` slipped in) and now owns the composer "Don't nudge this task" popover button.

## Auto-continue architecture (durable)
- Gate: `src/auto-continue/decide-auto-continue.ts` is fail-closed. No `KANBAN_STATUS` marker → `{ action: "stop", reason: "missing_status" }` at :110-113, **before** the stall gate, budget gate, and tier 1 — the judge is never asked about a marker-less turn.
- Tier-0 stop → `toStop(reason, "heuristic")` with `error: null` (`auto-continue-service.ts:93-95`), stamped as a clean stop (`auto-continue-record.ts:54-69`). Silence = *stop with no error*, not a config error/outage.
- Real error states worth red: `evaluate_failed` (`auto-continue-evaluate-handler.ts:94-99`), `judge_failed: …` (`auto-continue-service.ts:121-126` — Jev/transport outage, 403, rate limit), delivery failure (`auto-continue-record.ts:80-98`, `delivery: "failed"` + `deliveryError`).
- Invariant to preserve: **an LLM opinion may only downgrade a continue into a stop, never the reverse** (`evaluateAutoContinue` consults the judge only after a tier-0 `continue`). Letting Jev judge a marker-less turn would invert it and risks false positives on PTY/older sessions that merely skipped the trailer.
- Judge (`jev-auto-continue-judge.ts:42-50`) sends `task_title`, `task_prompt`, `final_message` and asks one `noul`; it needs no marker.
- Missing judge key is **not** a per-task error: `createAutoContinueJudge` returns `null`, tier 0 decides alone (`auto-continue-service.ts:97-109`); Settings → Activity says "No judge key configured — tier 0 decides alone." Deferred idea: one-shot "report the two marker lines" re-ask, parked at `TODO.md:854`, default off.
- **Per-task opt-out (shipped `177327ae`):** flag `RuntimeTaskSessionSummary.autoContinueDisabled`, set via new `runtime.setTaskAutoContinueDisabled` mutation onto whichever session owns the task (native Cline or PTY). Summary-backed on purpose — survives reload, second browser, runtime restart, summary rebuild (`session-summary-carry.ts` carries it). **Two enforcement points, on purpose:** `useAutoContinue` skips a switched-off task entirely (no decision call, no Jev call), and tier 0 stops with `disabled_by_user` **ahead of** plan-mode/budget so the recorded reason is the user's instruction and a stale tab can't restart a loop.
- Re-enabling applies from the **next** finished turn: the vetoed turn is recorded as handled, so flipping back doesn't instantly nudge the step just stopped. Re-enable affordance is the same popover button ("Allow nudges again") — one click to undo.
- Display resolver `web-ui/src/utils/auto-continue.ts`: `resolveAutoContinueDisplay(summary, …)`, `describeAutoContinueDecision` / `describeAutoContinueReason` feed the tooltip (judge score, delivery, error). Pills are the only notification surface — no toasts. Precedence: muted **`Nudges off`** beats a stale failure, beats the count. Composer shows the popover with the opt-out button; card shows the plain chip.
- Historical display tones were `nudged|stopped`; the earlier badge plan (A–D) aimed at amber = nudged, red = "should have nudged and couldn't", quiet stops render nothing, dropping `AutoContinueDisplayOptions`/`includeQuietStops`. Its display-precedence intent is now realised by the `Nudges off` chip; do not re-plan it. (The `ui/pill.tsx` / `h-7` refactor remains the unshipped part.)

## Build / run gotchas
- The running runtime serves the **built** bundle: dogfooding a web-ui change needs `npm run web:build` + page reload. A task worktree has no `web-ui/dist` of its own, so the dev loop must build from the main checkout.
- **Runtime changes need a rebuild:** code under `src/workspace`, `src/trpc`, `src/commands`, `src/auto-continue` runs inside the installed CLI, so new flags/endpoints/mutations (e.g. `kanban task land --status`, `runtime.setTaskAutoContinueDisabled`) only exist after `npm run build` + a `kanban` restart. State this in the completion summary.
- Web-ui-only change needs *no* runtime build/restart — `npm run web:build` + reload only.

## Docs & delivery checklist for "done"
- Order on approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when shipped; move the item to Shipped in `TODO.md` (newest on top).
- Never clobber another workstream's `IMPLEMENT.md` plan (see *Working agreements*); if you don't own it, record the work in `TODO.md` Shipped instead.
- `TODO.md` — a "Shipped" entry per landed feature, newest on top.
- `IMPLEMENT.md` — holds the cross-project handoff workstream's open plan (phases 2–3 open); cleared when that workstream ships.
- `STRUCTURE.md` — architecture/feature sections (e.g. "Chat transcript copy buttons"), modules + invariants (auto-continue readout paragraph at ~:817-825; now also both enforcement points + readout states).
- `AGENTS.md` — tribal facts / gotchas / conventions worth repeating (per-task opt-out is summary-backed, never browser-local; the muted chip *is* the affordance; the "a non-nudge must say why" bullet and the `resolveAutoContinueDisplay(..., { includeQuietStops: true })` note were slated for rewrite; UI-primitives list to gain `Pill` when that refactor lands).
- Substantial upstream-limitation findings get a `docs/*.md` note **plus** an entry in the "Upstream limitations" index in `docs/README.md`.
- Satisfy **small-file rule** and **mutation-check** before calling it shipped.

## State
- **Latest landed work:** per-task auto-continue opt-out ("Don't nudge this task" in the composer badge popover) landed as **`177327ae`** on `rkc-custom` — rebased over the two log-fix commits, pushed. **Local `rkc-custom` checkout was deliberately NOT fast-forwarded** because it holds 1 commit not on origin; it is untouched by design. Deploy: `npm run build` + `kanban` restart (runtime code), plus `npm run web:build` + reload (composer UI).
- Baselines after that landing: runtime 116 files / 1163 tests; web-ui 108 files / 765 tests; `biome check` 465 files clean; typecheck clean (root + web-ui).
- New coverage added: decision gate + precedence, service skips the judge when off, suppression patch, carry, display precedence, hook skip + "re-enable waits for the next turn", popover button both ways.
- **Open follow-ups recorded in `TODO.md`:** pre-emptive affordance in the new-task dialog/sidebar; possible project-level default for nudges.
- Previously landed: chat transcript copy buttons (per-message + per-code-block) shipped as `72b0d474` on `rkc-custom` (committed, integrated, pushed, checkout fast-forwarded). Included the `pre`-override rendering fix for untagged fences/nested scrollers, 4 new/extended suites (18 cases in touched files), both new guards mutation-checked; docs/`AGENTS.md`/`STRUCTURE.md`/`TODO.md` updated; `IMPLEMENT.md` untouched. Web-ui baseline then: 105 test files / 739 tests.
- Shell-timeout upstream work: phases 1–4 implemented and validated but **uncommitted**, left in a worktree for review, including docs/`TODO`/`AGENTS.md`/`STRUCTURE.md` edits **and** the #90 comment/doc corrections; landing is the user's call. If nudged: one line — still awaiting go-ahead on review/landing.
- Nothing else awaiting approval; the auto-continue badge plan is no longer open for display precedence (see *Recorded deliveries*); its `ui/pill.tsx` / `h-7` part is unshipped.

## Pending plan — auto-continue pill geometry (partially superseded)
- **A.** New `ui/pill.tsx` primitive; `cost-pill` renders through it (API/appearance unchanged, proves shared geometry); `auto-continue-pill` uses tone `warning|error` with `TriangleAlert`; `auto-continue-diagnostics` trigger keeps its button + Radix popover but takes `pillClassName(tone)` and **loses `h-7`** (28 → ~22 px).
- **B.** (Display part superseded by `177327ae`.) Original intent: delete `AutoContinueDisplayOptions`/`includeQuietStops`; `tone: "nudged"|"error"`; `resolveAutoContinueError(decision)` (`decision.error !== null` or `delivery === "failed"`); order error → `autoContinueCount > 0` (`Auto-continue ×2`) → `null`; red outranks amber; quiet reasons (`missing_status`, `plan_mode`, `status_complete`, `status_blocked`, `stalled`, `budget_exhausted`, `disabled`) render nothing. `describeAutoContinue*` unchanged.
- **C.** Rewrite `utils/auto-continue.test.ts` display block; update `shared/auto-continue-pill.test.tsx`; **new** `detail-panels/auto-continue-diagnostics.test.tsx` (no `h-7`, shares cost-pill padding, silent on quiet stop, red on failure) — mutation-check by re-adding `h-7`; confirm `board-card.test.tsx:906` amber assertion still passes. Gates: web-ui typecheck, `vitest run`, `biome check` on touched files.
- **D.** Docs: `AGENTS.md` (non-nudge-must-say-why + `includeQuietStops` bullets, add `Pill`), `STRUCTURE.md:817-825` readout paragraph, `TODO.md` Shipped entry, `IMPLEMENT.md` untouched.
- **Open questions (from original plan):** (1) marker-less turn — leave silent [rec] / deferred `missing_status` re-ask / let Jev judge; (2) missing judge key — Settings-only [rec] vs per-task red badge; (3) error wording (`Auto-continue error` [rec] / `Nudge failed` / `Error`), no `×N`; (4) keep Settings Activity `stops` counter [rec] or drop.

## Recorded deliveries (do not re-emit)
- **Per-task nudge opt-out completion report** (what you get, wiring/rationale, two enforcement points, re-enable semantics,
- `ui/pill.tsx` now has two sizes: `default` (`px-1.5 py-0.5 text-xs`, about 22 px) and `compact` (`h-6 px-1.5 text-[11px]`, the composer footer row height). The composer footer reads readouts | centred `mx-auto` separator | actions: model chip, context meter, tok/s meter, then the task total as `TaskCostPill size="compact"`. The cost pill is never beside Send again. The old "pending pill geometry / h-7" plan is shipped.
- Card auto-continue badge is a corner chip, not a metadata row: the corner group reads badge | git mark | task cost, the badge renders `variant="short"` (×N, full label in the tooltip) with `overlay` (opaque bg-surface-1, because the group hovers over the worktree line), and `cornerReserveClass` is slot-counted pr-16/pr-24/pr-36. `Pill` gained the `overlay` fill axis; `AutoContinueDisplay` gained `shortLabel`. The composer keeps the full label. Shipped in d79a310d.
