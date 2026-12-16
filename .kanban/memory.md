# Kanban — project memory

## Working agreements

- **Plan first:** inspect code, then a concrete plan naming exact files/lines/invariants; stop for approval. A short directive means **implement, don't re-plan**.
- **"Inspect only, no write tools" is absolute:** leave worktree clean; state "no files have been modified" even on plan turns.
- **Remote inspection is read-only:** `git log`, `git cat-file -e`, `gh api`, `gh pr list` only; no `git fetch`, no network/remote mutations.
- **Landing:** commit on feature branch → integrate (rebase) → push → fast-forward local checkout. **Never fast-forward if the local checkout has commits not on origin**; report it as deliberately untouched. Report commit hash + one short line per item (commit, pushed, local checkout, follow-up), not an essay.
- **Report once, then wait.** Silence = awaiting approval. **Never re-emit a delivered plan/report/completion summary**; trust *Recorded deliveries*. Verbatim re-sends are no-ops: don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copies. If nudged: one line, e.g. "Still waiting on approval / go-ahead."
- **Duplicated reports are the biggest noise source.** Assume "same batch, same payload" unless content differs; any repeat is zero-work (plan: one-line status; report: nothing). Verify novelty before assuming a repeat. **Don't maintain/rederive copy counters.**
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval, docs are part of "done"** — follow *Docs & delivery checklist*.
- **`IMPLEMENT.md` may hold another workstream's live plan** (cross-project handoff, phases 2–3 open). Don't edit, overwrite, or replace it with "Empty."/notes — leave it for the owning workstream, say so, record your work in `TODO.md` Shipped instead.
- **Small-file rule:** split rather than grow past a hard cap (≈199 lines in web-ui); extract a shared helper rather than copy a block a third time. Current sizes: `memory-only-push.ts` 195; `task-land-widget.tsx` reduced by extracting `task-land-stepper.tsx` and `task-land-summary-dialog.tsx`; `task-land-widget-utils.ts` ~176.
- **Mutation-check new tests/guards** when practical: each must fail without its fix; restore and verify (diff + grep). Preferred bug-fix proof: revert fix → watch test fail → restore → re-verify. Mutation-check before shipping a new guard.
- **Test style:** pin the negative case too (e.g. "no second toast", "`/clear` stays empty") and mutation-check the assertion.
- **Measure pixel/layout claims in real Chrome**, not jsdom assertions — jsdom won't show overflow.
- **Reading minified bundles:** `grep -o '.\{300\}pat.\{500\}'` fails (repetition capped at 255). Use `node -e` with `indexOf`/`slice` loops to dump context per hit, plus a bare hit count to distinguish definition-only occurrences. Better first move: `grep -rl "<symbol>" node_modules/@clinebot/` to find the owning package — `@clinebot/agents` ships **readable TS** at `node_modules/@clinebot/agents/src/` (e.g. `agent-runtime.ts`); prefer it over minified `core/dist`.

## Docs, verification, delivery checklist

- Update `AGENTS.md`, `STRUCTURE.md`, `TODO.md` alongside the code change — part of the deliverable, not optional follow-up.
- Run relevant suites green before landing; report the counts, not the logs.
- **Suite baselines:** runtime **135 files / 1309 tests** (as of `2e638e13`); web-ui **115 files / 835 tests** (as of `171c233`; was 839 at `2e638e13`); root + web typecheck and `biome check` clean. The land's own pre-commit runs typecheck + full test run (~1258 tests earlier).
- Older/partial runtime baselines: **126 files / 1244 tests** at land pre-commit; previously 116/1163; older 114 unit + 8 integration.
- `npx tsc --noEmit` clean at root + `web-ui`; `npm --prefix web-ui run typecheck` is the same gate. `npm run lint` (`biome check`) clean; latest full run 465 files (older ~673).
- The running app serves the **built** bundle: web-ui changes need `npm run web:build` + reload; runtime changes need `npm run build` + `kanban` restart.

## Chat send / transcript behavior

- A sent chat message reaches the transcript in the same tick as the click: `use-cline-chat-session.ts` inserts an optimistic user bubble (its own pending list, composed after the confirmed history) and `use-cline-chat-panel-controller.ts` empties the composer draft before awaiting `sendTaskChatMessage`, which on a cold thread waits on `workspace.ensureWorktree` + SDK host start.
- Pending bubbles are retired by a **content match** against the runtime's copy (the stream delta or the mutation's `chatMessage`), never by a timer; a send that reaches nothing drops the bubble and restores the draft and its attachments.
- `/clear` gets no bubble at all because it is a command, not a recorded turn (`isClineClearSlashCommand` via the `@runtime-cline-slash-commands` value alias).
- `isDispatching` (a send in flight, unlike `isLoadingHistory`) also drives the thinking indicator, because a cold start leaves the session summary idle.

## Recorded deliveries (do not re-report)

- Head is memory-update commits over code: `171c233` (project-sidebar name sort), `2e638e13` (land-widget + turn-completion fixes), `2cf73807`/`2cf7380` (restore/transcript fix), `6cfb4aee` (live test-file denominator), `d79a310d` (auto-continue badge).
- **`171c233` on `rkc-custom` (pushed, auto-review `ok`)** — project sidebar was sorted by full filesystem **path**, so it grouped by parent directory and looked random (`~/dev/bts-mcp` and `~/dev/scripts` sit outside `~/dev/projects/`). Now sorted by contiguous **display name**. Re-sent verbatim in repeated batches; answer with one line only, never the body. **Local checkout deliberately not fast-forwarded** — it has 1 commit not on origin; needs manual rebase/merge.
- **`2e638e13` on `rkc-custom` (pushed, auto-review `ok`)** — five land-widget/lifecycle fixes: (1) transcript row overflow fixed by moving horizontal padding to the `itemContent` wrapper; (2) progress branch listened to a dead event name — now `content_update`/`contentType: "tool"`; (3) new step ladder `task-land-stepper.tsx`; (4) Summary gated on `state === "landed"`, modal moved to `task-land-summary-dialog.tsx`; (5) `task_land` declares `lifecycle: { completesRun: true }` with a failed-land `isError` flip in an `afterTool` hook. Full rationale/verification/"how to see it" already delivered. If asked again: one short line only, never the body.
