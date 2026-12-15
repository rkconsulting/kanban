# Kanban — project memory

## Working agreements
- **Plan first:** inspect code, then a concrete plan naming exact files/lines/invariants; stop for explicit approval. A short directive means **implement, don't re-plan**.
- **"Inspect only, no write tools" is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns. Remote inspection is read-only — `git log` / `git cat-file -e` / `gh api` / `gh pr list` only; no `git fetch`, no remote-mutating commands, no network.
- **Landing workflow:** commit on the feature branch → integrate (rebase) → push → fast-forward the local checkout — but **never fast-forward if the local checkout has commits not on origin**; report it as deliberately untouched. Report commit hash + one short line per item (commit, pushed, local checkout, follow-up), not an essay.
- **Report once, then wait.** Silence = awaiting approval, not approval. **Never re-emit a delivered plan/report/completion summary** (see *Recorded deliveries*); trust the record. Verbatim re-sends are no-ops — don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copies. If nudged: one short line — "Still waiting on approval / go-ahead." Never the body.
- **Duplicated reports are the biggest noise source** — dozens of byte-identical copies can arrive in one batch with zero new content/verdict/approval. Assume "same batch, same payload" unless content differs; any repeat is zero-work (plan: one-line status; report: nothing). Verify novelty before assuming a repeat. **Don't count, maintain, or re-derive copy counters.**
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval / docs are part of "done":** follow *Docs & delivery checklist* below.
- **`IMPLEMENT.md` may hold another workstream's live plan** (cross-project handoff, phases 2–3 open). If it isn't yours, do **not** edit, overwrite, or replace it (never with "Empty."/notes); leave it for the owning workstream, say so, and record your work in `TODO.md` Shipped instead.
- Verify changes before reporting done (see *Verification baseline*). **Mutation-check new tests/guards** when practical: each must fail without its fix; restore files and verify (diff + grep). Preferred bug-fix proof: revert the fix, watch the test fail, restore, re-verify.

## Task status protocol
- As the **very last lines** of each final message, write exactly:
  `GIT_STATUS: <uncommitted|committed|pushed>` and `KANBAN_STATUS: <complete|partial|blocked>`.
- `uncommitted` unless *this very turn* committed or pushed; `partial` when work remains and next step known — keep working, don't ask permission. Never echo the placeholder lines.

## Docs & delivery checklist for "done"
- Update `AGENTS.md`, `STRUCTURE.md`, `TODO.md` alongside the code change (part of the deliverable, not optional follow-up).
- Run the relevant suites green before landing; report the counts, not the logs.

## Recorded deliveries (do not re-report)
- **`2cf7380` on `rkc-custom` (pushed, auto-review `ok`)** — two web-ui bugs fixed and landed:
  - Chat transcript vanishing seconds after rendering, and
  - duplicate provisioning-warning toast on restore/backlog kickoff.
  - Full rationale, fix, tests, verification and the "how to see it" note were already delivered — repeatedly, verbatim. If asked again: one short line, not the body.

## Chat panel: restore / clear semantics
- `runtime.startTaskSession` broadcasts `task_chat_cleared` whenever a restore from Done begins (`resumeFromTrash`) — a *reset*, not a refresh.
- Restore **awaits `workspace.ensureWorktree` first** (a Done card has no worktree → full rebuild, seconds). The chat panel mounts as soon as the card is optimistically dragged into Review, so it can render the persisted transcript *before* the clear frame lands. Ordering is intentional-looking but timing-fragile; don't assume "clear then load".
- Convention in `web-ui/src/hooks/use-cline-chat-session.ts`: **an explicit empty message buffer means "the runtime discarded this chat, re-read it."** The hook drops what it shows *and* bumps a `reloadToken` that re-runs the history load. `/clear` still ends up empty because the re-read finds the cleared session.
- The history load effect depends only on `taskId`/loader — anything else needing a re-read must go through `reloadToken` (or the panel remounts, which is why switching cards "fixed" it).
- **Toast ownership:** `useTaskSessions.ensureTaskWorkspace` is the *single* owner of the runtime provisioning `warning` toast. Call sites (`use-board-interactions`, restore **and** backlog kickoff) must not re-toast `ensured.response.warning` — that produces verbatim duplicates.

## Key files
- `web-ui/src/hooks/use-cline-chat-session.ts` — chat transcript state, clear/reload behaviour.
- `web-ui/src/hooks/use-board-interactions.ts` — board drag/restore/kickoff call sites.
- `web-ui/src/hooks/use-task-sessions.ts` (`ensureTaskWorkspace`) — workspace provisioning + its warning toast.
- `chat-message-store` (web-ui) — holds the message buffer; an empty array is meaningful, not merely "nothing yet".
- Runtime: `runtime.startTaskSession` / `resumeFromTrash` — session start, chat clearing, workspace ensure.
- Repo docs: `AGENTS.md`, `STRUCTURE.md`, `TODO.md`.

## Commands
- Web-ui only change: `npm run web:build` then reload the page — **no runtime rebuild or restart needed**.
- Web-ui verification: typecheck, the web-ui test suite, `biome check`.
- Pre-commit hooks run a broader, repo-wide suite than the web-ui subset — expect a larger count at land time than locally.

## Verification baseline
- `npx tsc --noEmit` clean (root + `web-ui`; also `npm --prefix web-ui run typecheck`, same gate).
- `npm run lint` (`biome check`) clean; latest full run 465 files (older runs ~673).
- Runtime suite: **116 files / 1163 tests** green (pre-commit hook runs it; older baseline 114 unit + 8 integration files).
- Web-ui: `vitest run` **108 files / 765 tests** green + typecheck + `biome check` on touched files. (After copy-buttons: 105 files / 739 tests.)
- At `2cf7380`: web-ui ~114 files / ~830 tests; that land's pre-commit hook ran ~126 files / ~1244 tests.
- Counts vary by workstream/commit; report which gates you actually ran. Spot re-runs after a rebase are acceptable (e.g. auto-continue + runtime-api, logger/carry + terminal → 27 files / 296 tests).

## Gotchas
- **`index.lock` race:** the runtime's `git status` polling can collide with a hook's trailing `git add` during a land. Rule: **wait and retry**. Never delete the lock file and never skip hooks with `--no-verify`.
- **Test style:** pin the negative case too (e.g. "no second toast", "`/clear` stays empty") and mutation-check the new assertion — removing the fix should fail that specific test.
- Optimistic UI (card dragged into Review before the runtime confirms) is a recurring source of "component mounted before the authoritative frame" bugs; when debugging a flicker/disappear, check what arrives between mount and the first runtime broadcast.

## Web UI conventions
- **File length cap ≈ 199 lines.** Split rather than grow past it; extract a focused subcomponent + helper module (e.g. markdown block rendering split into `cline-code-block.tsx` and `cline-code-highlight.ts`; `cline-markdown-content.tsx` 199 → 127). Extract a shared helper rather than copy a block a third time.
- **Never use `ui/tooltip` in virtualized rows or single-component tests** — no `TooltipProvider` there. Use native `title` + `aria-label` (same convention as `base-ref-label`).
- **Scroll containers:** never place overlay controls (copy buttons, actions) inside an `overflow-x-auto`/scrolling element — they scroll away. Anchor them to the non-scrolling wrapper `div`.
- **Markdown rendering:** react-markdown emits `pre > code`. Block-vs-inline ownership belongs in the **`pre` override**, which reads the child `<code>`'s language and raw source. A `code` override produces nested scrollers and misclassifies untagged fences as inline.
- Chat transcripts strip the `GIT_STATUS` / `KANBAN_STATUS` trailer before display; copy affordances copy the markdown **as shown** (trailer already removed).
- **Pill geometry:** canonical box is the cost pill's `px-1.5 py-0.5 text-xs` (≈22 px tall, `shared/cost-pill.tsx:18`). The composer auto-continue trigger used `h-7` (28 px) — sizing bug **fixed by the shipped `ui/pill.tsx` work**.
- **Pill primitive:** `web-ui/src/components/ui/pill.tsx` exports `PILL_BASE_CLASS`, `PillTone = neutral|warning|error`, `pillClassName(tone, className?)`, `<Pill>`. Sizes: `default` (`px-1.5 py-0.5 text-xs`, ≈22 px) and `compact` (`h-6 px-1.5 text-[11px]`, composer footer row height). `Pill` also has an `overlay` fill axis (opaque `bg-surface-1` for chips over worktree lines). Consumed by `cost-pill` (neutral, appearance unchanged) and `auto-continue-pill` (warning/error, `TriangleAlert` replacing `ShieldAlert`).
- **Composer footer:** readouts | centred `mx-auto` separator | actions: model chip, context meter, tok/s meter, then task total as `TaskCostPill size="compact"`. The cost pill is never beside Send again.
- **Cards stay O(1):** card affordances are plain hover-only chips — no popovers, no buttons, no per-card state in the browser.
- **Card auto-continue badge is a corner chip, not a metadata row:** corner group reads badge | git mark | task cost; badge renders `variant="short"` (×N, full label in tooltip) with `overlay`, and `cornerReserveClass` is slot-counted `pr-16`/`pr-24`/`pr-36`. `AutoContinueDisplay` gained `shortLabel`; composer keeps the full label. Shipped in `d79a310d`.

## Shared UI primitives
- `web-ui/src/utils/clipboard.ts` — `copyTextToClipboard()` prefers `navigator.clipboard.writeText`, falls back to hidden textarea + `execCommand` (only API outside a secure context, e.g. plain-http LAN/tunnel). Returns `false` instead of throwing.
- `web-ui/src/components/ui/copy-button.tsx` — icon-only `Button`, `Copy` → `Check` for 1.6 s, timer cleared on unmount, disabled when nothing to copy.
- `cline-chat-message-item.tsx` — assistant messages get a hover/focus-revealed "Copy response" button, always visible below `md`, with `pr-8` reserving the corner. User/tool/reasoning/system messages untouched.
- `shared/cost-pill.tsx`, `shared/auto-continue-pill.tsx`, `detail-panels/auto-continue-diagnostics.tsx` — pills/readouts; `auto-continue-diagnostics.tsx` long had **no test** (how `h-7` slipped in) and now owns the composer "Don't nudge this task" popover button.

## Auto-continue architecture (durable)
- Gate: `src/auto-continue/decide-auto-continue.ts` is fail-closed. No `KANBAN_STATUS` marker → `{ action: "stop", reason: "missing_status" }` at :110-113, **before** the stall gate, budget gate, and tier 1 — the judge is never asked about a marker-less turn.
- Tier-0 stop → `toStop(reason, "heuristic")` with `error: null` (`auto-continue-service.ts:93-95`), stamped as a clean stop (`auto-continue-record.ts:54-69`). Silence = *stop with no error*, not a config error/outage.
- Real error states worth red: `evaluate_failed` (`auto-continue-evaluate-handler.ts:94-99`), `judge_failed: …` (`auto-continue-service.ts:121-126` — Jev/transport outage, 403, rate limit), delivery failure (`auto-continue-record.ts:80-98`, `delivery: "failed"` + `deliveryError`).
- Invariant: **an LLM opinion may only downgrade a continue into a stop, never the reverse** (`evaluateAutoContinue` consults the judge only after a tier-0 `continue`). Letting Jev judge a marker-less turn would invert it and risks false positives on PTY/older sessions that merely skipped the trailer.
- Judge (`jev-auto-continue-judge.ts:42-50`) sends `task_title`, `task_prompt`, `final_message` and asks one `noul`; it needs no marker.
- Missing judge key is **not** a per-task error: `createAutoContinueJudge` returns `null`, tier 0 decides alone (`auto-continue-service.ts:97-109`); Settings → Activity says "No judge key configured — tier 0 decides alone." Deferred idea: one-shot "report the two marker lines" re-ask, parked at `TODO.md:854`, default off.
- **Per-task opt-out (shipped `177327ae`):** flag `RuntimeTaskSessionSummary.autoContinueDisabled`, set via new `runtime.setTaskAutoContinueDisabled` mutation onto whichever session owns the task (native Cline or PTY). Summary-backed on purpose — survives reload, second browser, runtime restart, summary rebuild (`session-summary-carry.ts` carries it). **Two enforcement points, on purpose:** `useAutoContinue` skips a switched-off task entirely (no decision call, no Jev call), and tier 0 stops with `disabled_by_user` **ahead of** plan-mode/budget so the recorded reason is the user's instruction and a stale tab can't restart a loop.
- Re-enabling applies from the **next** finished turn: the vetoed turn is recorded as handled, so flipping back doesn't instantly nudge the step just stopped. Re-enable affordance is the same popover button ("Allow nudges again") — one click to undo.
- Display resolver `web-ui/src/utils/auto-continue.ts`: `resolveAutoContinueDisplay(summary, …)`, `describeAutoContinueDecision` / `describeAutoContinueReason` feed the tooltip (judge score, delivery, error). Pills are the only notification surface — no toasts. Precedence: muted **`Nudges off`** beats a stale failure, beats the count. Composer shows the popover with the opt-out button; card shows the plain chip.
- Historical display tones were `nudged|stopped`; the earlier badge plan (A–D) aimed at amber = nudged, red = "should have nudged and couldn't", quiet stops render nothing, dropping `AutoContinueDisplayOptions`/`includeQuietStops`. Its display-precedence intent is realised by the `Nudges off` chip + `shortLabel`; **do not re-plan it**. The `ui/pill.tsx` / `h-7` refactor is shipped (`d79a310d`), so that pending plan is closed.

## Project memory pipeline & divergence (diagnosis done; fix unapproved)
- Background passes commit `.kanban/memory.md` then push; the committer **amends its own unpushed commit** (`src/memory/project-memory-commit.ts:134-142`), so a stuck memory commit stays exactly **one** commit — the `ahead 1 / behind N` fingerprint.
- Three compounding defects make a lost-race memory commit permanent:
  1. `settleMemory` (`src/memory/project-memory-consolidation.ts:116-128`) returns early when `commit.committed === false`; the push is a **one-shot after a commit, never retried** (later ticks see `no_memory_changes` and stop first).
  2. `readAheadChangedPaths` (`src/memory/memory-path-scope.ts:35-39`) uses `git diff --name-only <remoteRef> HEAD` — a **tree** diff, so on a diverged branch it also lists incoming-side changes. `isMemoryOnlyAhead` therefore returns false right after any land, which gates off the push, makes `syncBaseBranch` report `memoryOnly: false`, and stops `use-base-branch-autosync`'s `autoRebaseMemoryOnlyDivergence` from firing (standing `⇅` divergence).
  3. `pushMemoryOnlyCommits` (`src/memory/memory-only-push.ts:81-96`) only handles ahead-only cases (plain fast-forward, or squash-with-lease when origin's tip is memory); behind-and-ahead **cannot** be pushed at all.
- Symptom chain: memory pass commits mid-land → land push wins → memory push rejected → every later land reports "local checkout carries commits not on origin", autosync refuses, nothing retries.
- Planned shape (pending user answers):
  1. Commit-scoped ahead set via `git log --pretty=format: --name-only <remote>..HEAD` (deduped) in `readAheadChangedPaths`.
  2. New `src/memory/memory-push-settle.ts` for the behind-and-ahead case (`memory-only-push.ts` stays a ~110-line ladder; `squashIntoRemoteMemoryCommit` moves to the new module). Settle order: gate → merge → reset → commit → push.
     - Gate: ahead set touches **exactly** `.kanban/memory.md` (not `.kanban/**` — `reset --keep` would drop anything else), memory file clean, index clean (`git diff --cached --quiet`); else skip with a reason.
     - `mergeProjectMemoryContent` (base = merge-base blob, ours = `HEAD:`, theirs = `origin/<base>:`) **before 

[memory truncated]
