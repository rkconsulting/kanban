# Kanban — project memory

## Working agreements

- **Plan first:** inspect code, then a concrete plan naming exact files/lines/invariants; stop for approval. A short directive means **implement, don't re-plan**.
- **"Inspect only, no write tools" is absolute:** leave worktree clean; state "no files have been modified" even on plan turns.
- **Remote inspection is read-only:** `git log`, `git cat-file -e`, `gh api`, `gh pr list` only; no `git fetch`, no network/remote mutations.
- **Landing:** commit on feature branch → integrate (rebase) → push → fast-forward local checkout. **Never fast-forward if the local checkout has commits not on origin**; report it as deliberately untouched. Report commit hash + one short line per item (commit, pushed, local checkout, follow-up), not an essay.
- **Report once, then wait.** Silence = awaiting approval. **Never re-emit a delivered plan/report/completion summary**; trust *Recorded deliveries*. Verbatim re-sends are no-ops: don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copies. If nudged: one line, e.g. "Still waiting on approval / go-ahead."
- **Duplicated reports are the biggest noise source.** Assume "same batch, same payload" unless content differs; any repeat is zero-work (plan: one-line status; report: nothing). Verify novelty before assuming a repeat. **Don't maintain/rederive copy counters** — verbatim re-sends of the same plan add no new facts and need no memory edit. Recent batches are again nothing but identical full-body copies of a single plan, several per batch (jump-to-bottom plan: three copies in the latest batch per the local record, six per the origin record, and six in an earlier batch; activity-line plan: earlier up to five) — zero-work, no memory change.
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval, docs are part of "done"** — follow *Docs & delivery checklist*.
- **`IMPLEMENT.md` may hold another workstream's live plan** (cross-project handoff, phases 2–3 open). Don't edit, overwrite, or replace it with "Empty."/notes — leave it for the owning workstream, say so, record your work in `TODO.md` Shipped instead.
- **Small-file rule:** split rather than grow past a hard cap (≈199 lines in web-ui); extract a shared helper rather than copy a block a third time. Current sizes: `memory-only-push.ts` 195; `cline-chat-message-list.tsx` 182 (both render branches — any change must be mirrored in the virtuoso and plain branches); `task-land-widget.tsx` reduced by extracting `task-land-stepper.tsx` and `task-land-summary-dialog.tsx`; `task-land-widget-utils.ts` ~176.
- **Mutation-check new tests/guards** when practical: each must fail without its fix; restore and verify (diff + grep). Preferred bug-fix proof: revert fix → watch test fail → restore → re-verify. Mutation-check before shipping a new guard.
- **Test style:** pin the negative case too (e.g. "no second toast", "`/clear` stays empty", "no controls while loading") and mutation-check the assertion.
- **Measure pixel/layout claims in real Chrome**, not jsdom assertions — jsdom won't show overflow, offsets or padding. `npm run web:dev` serves 4173 against runtime 3484; `chromium.launch({ channel: "chrome" })`.
- **Reading minified bundles:** `grep -o '.\{300\}pat.\{500\}'` fails (repetition capped at 255). Use `node -e` with `indexOf`/`slice` loops to dump context per hit, plus a bare hit count to distinguish definition-only occurrences. Better first move: `grep -rl "<symbol>" node_modules/@clinebot/` to find the owning package — `@clinebot/agents` ships **readable TS** at `node_modules/@clinebot/agents/src/` (e.g. `agent-runtime.ts`); prefer it over minified `core/dist`.

## Docs, verification, delivery checklist

- Update `AGENTS.md`, `STRUCTURE.md`, `TODO.md` alongside the code change — part of the deliverable, not optional follow-up.
- Every code change also updates `CHANGELOG-RKC.md` (this fork's own changelog; upstream `CHANGELOG.md` stays release-prep material) with an entry under `## Unreleased` in the same landing.
- Run relevant suites green before landing; report the counts, not the logs.
- **Suite baselines:** runtime **135 files / 1309 tests** (as of `2e638e13`); web-ui **115 files / 835 tests** (as of `171c233`; was 839 at `2e638e13`); root + web typecheck and `biome check` clean. The land's own pre-commit runs typecheck + full test run (~1258 tests earlier).
- Older/partial runtime baselines: **126 files / 1244 tests** at land pre-commit; previously 116/1163; older 114 unit + 8 integration.
- `npx tsc --noEmit` clean at root + `web-ui`; `npm --prefix web-ui run typecheck` is the same gate. `npm run lint` (`biome check`) clean; latest full run 465 files (older ~673).
- The running app serves the **built** bundle: web-ui-only changes need `npm run web:build` + reload (no runtime build, no `kanban` restart); runtime changes need `npm run build` + `kanban` restart.

## Chat transcript layout (measured geometry)

- `cline-chat-message-list.tsx` renders, per branch (virtuoso ~`:133-177`, plain ~`:86-115`): **outer column** (`flex flex-col flex-1`, **not** `relative`) → **inner scroller wrapper** (`relative`, holds `Virtuoso`/overflow div + `<TranscriptScrollButtons/>` at `right-2 top-11 / bottom-2`) → **footer band** (`shrink-0 px-2`, `data-testid="cline-chat-footer"`, holds `ClineAgentActivityIndicator`, `text-sm` ⇒ 20 px line box).
- The composer block is supplied by `cline-agent-chat-panel.tsx:~445` as `px-2 pb-3 pt-2`.
- Consequence: because the bottom control is `absolute bottom-2` inside the **inner** wrapper, its inset is measured from the *top of the footer band*, so the button sits 8 px above the band (≈16 px above the composer box) when idle but 28 px / 36 px when the band is mounted — i.e. it jumps a band-height and floats too high exactly while a turn is live.
- Fix shape: `relative` on the **outer** column, `relative` off the inner wrapper, render the controls once as the outer column's last child (gated `!loading`), and give the footer `pr-10` clearance so the truncated activity label clears the arrow. No magic constants; stays correct if the credit-limit notice makes the band taller.
- Earlier related fix (landed in `2e638e13`): transcript row overflow fixed by moving horizontal padding to the `itemContent` wrapper.

## Chat send / transcript behavior

- A sent chat message reaches the transcript in the same tick as the click: `use-cline-chat-session.ts` inserts an optimistic user bubble and `use-cline-chat-panel-controller.ts` empties the composer draft before awaiting `sendTaskChatMessage`.
- Pending bubbles are retired by a **content match** against the runtime's copy, never by a timer; a send that reaches nothing drops the bubble and restores the draft and its attachments.
- `/clear` gets no bubble at all because it is a command, not a recorded turn (`isClineClearSlashCommand` via the `@runtime-cline-slash-commands` value alias).

## Activity signals available to the panel (no runtime change needed)

- **One control, one resolution:** the controller exposes a single value deciding both visibility and content of the progress line — `showAgentProgressIndicator = summary?.state === "running" || isDispatching` (`use-cline-chat-panel-controller.ts:133-135`); `isDispatching` (send in flight, unlike `isLoadingHistory`) also drives the thinking indicator because a cold start leaves the summary idle.
- The session summary already carries `latestHookActivity.hookEventName` + `activityText`, written live by `src/cline-sdk/cline-event-adapter.ts`; the board card renders that same text, so anything derived client-side must read the summary, never re-parse the transcript.
- Event → adapter output: turn dispatch `turn_start` / `"Agent active"` (`cline-task-session-service.ts:850-858`); streaming `assistant_delta` (`cline-event-adapter.ts:483-491, 1015-1023`); tool running `tool_call` / `` `Using ${formatClineToolCallLabel(...)}` `` (`:917-925`); tool done `tool_result` / `"Completed …"` (`:968-976`); auto-compaction `auto_compaction` (`:708-717`); recoverable failure `agent_error` / `"Retrying after error: …"` (`:595-599`).
- A user-attention tool (`ask_followup_question`, plan approval) flips the summary to `awaiting_review` (`:927-933`) — the busy line must disappear there instead of pretending work continues.

## Planned: jump-to-bottom control anchoring (delivered plan, awaiting go-ahead)

- Status: **plan only — no files modified.** Delivered once in full, then re-sent verbatim in batches of three to six identical copies (latest batch: three per the local record, six per the origin record; six in an earlier batch). Every re-send is a zero-work no-op.
- **Never re-emit this plan body** (DOM table, file list, behaviour list, open questions) unless explicitly asked for a copy — reply with one line, e.g. "Still waiting on the go-ahead on the jump-to-bottom anchoring plan."
- Scope: web-ui only; no runtime/protocol/`useBottomStick`/per-card changes, no new state.
- Touch points: `cline-chat-message-list.tsx` (both branches), `cline-transcript-scroll-buttons.tsx` (**header comment only** — `bottom-2 right-2` / `top-11` unchanged), `cline-chat-message-list.test.tsx` (new structural guard: button outside the scroller **and** `button.parentElement.contains(footer)`; plus `footer.className` contains `pr-10`; keep "no controls while loading" at `:142` and "controls outside scroller" at `:158`).
- Docs named: `AGENTS.md:124` (jump-controls bullet), `STRUCTURE.md:1353-1355` + `1369-1382` (control table + anchoring invariant), new `TODO.md` Shipped section, `CHANGELOG-RKC.md` → Fixed.
- Behaviour changes (as proposed): **yes** — control renders one band-height lower and the band reserves 40 px on the right (credit-limit notice narrows); **no** — idle layout, scroll-to-top, visibility/pin/jump rules, tooltips, copy buttons.
- Open questions still unanswered: (1) confirm "status bar" = the live `cline-chat-footer` band, not the composer chip row; (2) flush with the composer border (`bottom-2`) vs. a small extra gap (`bottom-3`); (3) OK to reserve `pr-10` vs. overlap the label tail.

## Planned: honest activity line + compact footer (older plan; possibly superseded)

- Was **plan only** when delivered. Note: the jump-to-bottom inspection now shows `data-testid="cline-chat-footer"` and `ClineAgentActivityIndicator` **already present** in `cline-chat-message-list.tsx`, which suggests this work (or part of it) has since landed — verify in-tree before treating it as pending, and don't re-emit its body on that assumption.
- Original problems: triple padding around the line/composer (24 px gap + phantom band) and a hardcoded `"Thinking..."` label in `cline-thinking-indicator.tsx` (controller passed only a boolean).
- Core design was a pure `web-ui/src/utils/agent-activity-status.ts` → `resolveAgentActivityStatus(summary, { isDispatching }) → { phase, label } | null` (exhaustive `switch` on `hookEventName`, fails closed to `Thinking…`, `null` when nothing runs; presence *is* visibility so label and visibility can't disagree).
- Phases/labels: `starting` "Starting session…", `thinking` "Thinking…", `writing` "Writing reply…", `tool` = adapter `activityText` truncated to one line, `compacting` "Compacting context…", `retrying` "Retrying after an error…"; hidden on `idle`/`awaiting_review`/`failed`/`interrupted` unless dispatching.
- Defaults if revived: no elapsed-time counter (numbers stay in the transcript status row), short compaction label, fixed retry wording; suppress the line while `isLoadingTranscript`.

## Project creation

- A new project is created with `kanban project create <name|path>` (folder + git init + registration). The location is `~/.cline/kanban/new-projects.json` (Settings → General → New projects): bare names resolve under it and outside paths are refused.
- Creation refuses nesting inside an existing project, Kanban worktrees, and `~/.cline/kanban`; `projects.add` gained `createIfMissing` for this mode only.

## Recorded deliveries (do not re-report)

- Head is memory-update commits over code: `171c233` (project-sidebar name sort), `2e638e13` (land-widget + turn-completion fixes), `2cf73807`/`2cf7380` (restore/transcript fix), `6cfb4aee` (live test-file denominator), `d79a310d` (auto-continue badge).
- **`171c233` on `rkc-custom` (pushed, auto-review `ok`)** — project sidebar was sorted by full filesystem **path**, so it grouped by parent directory and looked random (`~/dev/bts-mcp`, `~/dev/scripts` sit outside `~/dev/projects/`). Now sorted by contiguous **display name**. **Local checkout deliberately not fast-forwarded** — it has 1 commit not on origin; needs manual rebase/merge.
- **`2e638e13` on `rkc-custom` (pushed, auto-review `ok`)** — five land-widget/lifecycle fixes: (1) transcript row overflow fixed by moving horizontal padding to the `itemContent` wrapper; (2) progress branch listened to a dead event name — now `content_update`/`contentType: "tool"`; (3) new step ladder `task-land-stepper.tsx`; (4) Summary gated on `state === "landed"`, modal moved to `task-land-summary-dialog.tsx`; (5) `task_land` declares `lifecycle: { completesRun: true }` with a failed-land `isError` flip in an `afterTool` hook.
- Any re-send of a delivered plan/report: one short line at most, never the body.
