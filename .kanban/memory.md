# Kanban — project memory

## Working agreements
- **Plan first:** inspect code, then a concrete plan naming files/lines/invariants; stop for explicit approval. A short directive means **implement, don't re-plan**.
- **"Inspect only, no write tools" is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns. Remote inspection is read-only: `git log` / `git cat-file -e` / `gh api` / `gh pr list` only; no `git fetch`, remote mutations, or network.
- **Landing:** commit on feature branch → rebase/integrate → push → fast-forward local checkout. **Never fast-forward if local checkout has commits not on origin**; report it as deliberately untouched. Report commit hash + one short line per item (commit, pushed, local checkout, follow-up), not an essay.
- **Report once, then wait.** Silence = awaiting approval, not approval. **Never re-emit a delivered plan/report/completion summary**; verbatim re-sends are no-ops—don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copies. If nudged: one short line — "Still waiting on approval / go-ahead." Never the body.
- **Duplicated reports are the biggest noise source.** Assume "same batch, same payload" unless content differs; repeats are zero-work, answered at most with a one-line status (plan: one line; report: nothing). Verify novelty; **don't count/maintain/re-derive copy counters**.
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End new plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **Docs are part of "done":** follow *Docs & delivery checklist*.
- **`IMPLEMENT.md` may hold another workstream's live plan** (cross-project handoff, phases 2–3 open). If not yours, do **not** edit/overwrite/clobber it—never replace with "Empty."/notes; leave it for the owning workstream, say so, and record work in `TODO.md` Shipped.
- **Small-file rule:** split rather than grow past a hard cap (≈199 lines); extract a shared helper rather than copy a block a third time.
- **Mutation-check new tests/guards:** each must fail without its fix; restore files and verify (diff + grep). Preferred bug-fix proof: revert fix, watch test fail, restore, re-verify. Mutation-check before shipping a new guard.
- **Test style:** pin the negative case too (e.g. "no second toast", "`/clear` stays empty") and mutation-check the assertion.
- Verify changes before reporting done—see *Verification baseline*.

## Task status protocol
- As the **very last lines** of each final message, write exactly:
  - `GIT_STATUS: <uncommitted|committed|pushed>`
  - `KANBAN_STATUS: <complete|partial|blocked>`
- `uncommitted` unless *this very turn* committed/pushed; `partial` when work remains and next step known—keep working, don't ask permission. Never echo placeholder lines.

## Verification baseline
- `npx tsc --noEmit` clean (root + `web-ui`; `npm --prefix web-ui run typecheck` is the same gate).
- `npm run lint` (`biome check`) clean; latest full run 465 files (older ~673).
- Runtime suite: **126 files / 1244 tests** green at land pre-commit; previous 116/1163; older 114 unit + 8 integration.
- Web-ui: `vitest run` **114 files / 830 tests** green + typecheck + `biome check` on touched files. Earlier: 108/765, 105/739.
- Pre-commit hooks run a broader repo-wide suite than the web-ui subset—expect larger counts at land time; counts vary by workstream/commit.
- Spot re-runs after rebase are acceptable (e.g. auto-continue + runtime-api, logger/carry + terminal → 27 files / 296 tests), but say which gates you ran.

## Web UI conventions
- **File length cap ≈199 lines.** Near it, extract a focused subcomponent + helper module (e.g. markdown block rendering split into `cline-code-block.tsx` and `cline-code-highlight.ts`; `cline-markdown-content.tsx` 199 → 127).
- **Never use `ui/tooltip` in virtualized rows or single-component tests**—no `TooltipProvider` there. Use native `title` + `aria-label` (same convention as `base-ref-label`).
- **Scroll containers:** never place overlay controls (copy buttons, actions) inside an `overflow-x-auto`/scrolling element—they scroll away. Anchor to the non-scrolling wrapper `div`.
- **Markdown rendering:** react-markdown emits `pre > code`. Block-vs-inline ownership belongs in the **`pre` override**, which reads the child `<code>`'s language and raw source. A `code` override produces nested scrollers and misclassifies untagged fences as inline.
- Chat transcripts strip the `GIT_STATUS` / `KANBAN_STATUS` trailer before display; copy affordances copy markdown **as shown** (trailer already removed).
- **Cards stay O(1):** card affordances are plain hover-only chips—no popovers, buttons, or per-card state in the browser.

### Pill primitive (`web-ui/src/components/ui/pill.tsx`)
- Exports `PILL_BASE_CLASS`, `PillTone = neutral|warning|error`, `pillClassName(tone, className?)`, `<Pill>`.
- Sizes: `default` (`px-1.5 py-0.5 text-xs`, ≈22 px) and `compact` (`h-6 px-1.5 text-[11px]`, composer footer row height). Fill axis includes `overlay` (opaque `bg-surface-1`) for chips over content.
- `cost-pill` renders through `Pill`; `auto-continue-pill` uses tone `warning|error` with `TriangleAlert`; `auto-continue-diagnostics` trigger takes `pillClassName(tone)` and has **no `h-7`**. Old oversized-composer-pill bug is fixed/shipped—do not re-plan it.

### Composer footer & card chip
- Composer footer row: readouts | centred `mx-auto` separator | actions: model chip, context meter, tok/s meter, then task total as `TaskCostPill size="compact"`. Cost pill is never beside Send.
- Card auto-continue badge is a **corner chip**, not a metadata row: corner group reads badge | git mark | task cost. Badge renders `variant="short"` (×N, full label in tooltip) with `overlay` (group hovers over worktree line); `cornerReserveClass` is slot-counted `pr-16`/`pr-24`/`pr-36`. `AutoContinueDisplay` gained `shortLabel`; composer keeps full label.

## Shared UI primitives
- `web-ui/src/utils/clipboard.ts` — `copyTextToClipboard()` prefers `navigator.clipboard.writeText`, falls back to hidden textarea + `execCommand` (only API outside a secure context, e.g. plain-http LAN/tunnel). Returns `false` instead of throwing.
- `web-ui/src/components/ui/copy-button.tsx` — icon-only `Button`, `Copy` → `Check` for 1.6 s, timer cleared on unmount, disabled when nothing to copy.
- `cline-chat-message-item.tsx` — assistant messages get a hover/focus-revealed "Copy response" button, always visible below `md`, with `pr-8` reserving the corner. User/tool/reasoning/system messages untouched.
- `shared/cost-pill.tsx`, `shared/auto-continue-pill.tsx`, `detail-panels/auto-continue-diagnostics.tsx` — pills/readouts. `auto-continue-diagnostics.tsx` long had **no test** (how `h-7` slipped in) and now owns the composer "Don't nudge this task" popover button.

## Chat session & toasts (web-ui data flow)
- `runtime.startTaskSession` broadcasts **`task_chat_cleared`** whenever a restore from Done begins (`resumeFromTrash`). Restore **awaits `workspace.ensureWorktree` first** (Done card has no worktree → full rebuild, seconds), while the chat panel mounts as soon as the card is optimistically dragged into Review, so it can display the persisted transcript *before* the clear frame lands. Don't assume "clear then load".
- `hooks/use-cline-chat-session.ts`: an explicit **empty message buffer means "the runtime discarded this chat, re-read it"**—drop what's shown *and* bump a `reloadToken` that re-runs the history load (load effect only depends on `taskId`/loader). Restore shows the transcript and keeps it; `/clear` still ends up empty (re-read finds cleared session). Never revert to bare `setMessages([])`. Anything else needing a re-read must use `reloadToken` (or remount).
- **Single toast owner:** `useTaskSessions.ensureTaskWorkspace` toasts the runtime provisioning `warning`. Call sites in `hooks/use-board-interactions.ts` (restore **and** backlog kickoff) must **not** re-toast `ensured.response.warning`—doing so produces two identical toasts.
- Optimistic UI (card dragged into Review before runtime confirms) is a recurring "component mounted before authoritative frame" bug source; for flicker/disappear, check what arrives between mount and first runtime broadcast.

## Auto-continue architecture (durable)
- Gate: `src/auto-continue/decide-auto-continue.ts` is fail-closed. No `KANBAN_STATUS` marker → `{ action: "stop", reason: "missing_status" }` at :110-113, **before** stall gate, budget gate, and tier 1—judge never asked about marker-less turn.
- Tier-0 stop → `toStop(reason, "heuristic")` with `error: null` (`auto-continue-service.ts:93-95`), stamped as clean stop (`auto-continue-record.ts:54-69`). Silence = *stop with no error*, not config error/outage.
- Real error states worth red: `evaluate_failed` (`auto-continue-evaluate-handler.ts:94-99`), `judge_failed: …` (`auto-continue-service.ts:121-126`—Jev/transport outage, 403, rate limit), delivery failure (`auto-continue-record.ts:80-98`, `delivery: "failed"` + `deliveryError`).
- Invariant: **an LLM opinion may only downgrade a continue into a stop, never the reverse** (`evaluateAutoContinue` consults judge only after tier-0 `continue`). Letting Jev judge a marker-less turn would invert it and risk false positives on PTY/older sessions that skipped the trailer.
- Judge (`jev-auto-continue-judge.ts:42-50`) sends `task_title`, `task_prompt`, `final_message` and asks one `noul`; needs no marker.
- Missing judge key is **not** a per-task error: `createAutoContinueJudge` returns `null`, tier 0 decides alone (`auto-continue-service.ts:97-109`); Settings → Activity says "No judge key configured — tier 0 decides alone." Deferred idea: one-shot "report the two marker lines" re-ask, parked at `TODO.md:854`, default off.
- **Per-task opt-out (shipped `177327ae`):** flag `RuntimeTaskSessionSummary.autoContinueDisabled`, set via `runtime.setTaskAutoContinueDisabled` onto whichever session owns the task (native Cline or PTY). Summary-backed on purpose—survives reload, second browser, runtime restart, summary rebuild (`session-summary-carry.ts` carries it). **Two enforcement points, on purpose:** `useAutoContinue` skips a switched-off task entirely (no decision/Jev call
