# Kanban — project memory

## Working agreements

- **Plan first:** inspect code, then a concrete plan naming exact files/lines/invariants; stop for approval. A short directive means **implement, don't re-plan**.
- **"Inspect only, no write tools" is absolute:** leave worktree clean; state "no files have been modified" even on plan turns.
- **Remote inspection is read-only:** `git log` / `git cat-file -e` / `gh api` / `gh pr list` only; no `git fetch`, no remote/network mutations.
- **Landing workflow:** commit on feature branch → integrate (rebase) → push → fast-forward local checkout. **Never fast-forward if the local checkout has commits not on origin** — report as deliberately untouched. Report commit hash + one short line per item.
- **Report once, then wait.** Silence = awaiting approval, not approval. Never re-emit a delivered plan/report/completion summary; verbatim re-sends are no-ops. Don't re-derive, re-plan, re-report, re-trace, re-paste evidence, re-inspect, touch files, or tally copies. If nudged: one line — "Still waiting on approval / go-ahead."
- **Duplicated reports are the biggest noise source.** Assume "same batch, same payload" unless content differs; any repeat is zero-work (plan: one-line status; report: nothing). Verify novelty before assuming repeat. **Don't count/maintain/re-derive copy counters.**
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval, docs are part of "done"** — see *Docs & delivery*.
- **`IMPLEMENT.md` may hold another workstream's live plan** (cross-project handoff, phases 2–3 open). Don't edit, overwrite, or replace it with "Empty."/notes — leave it for the owning workstream, say so, record your work in `TODO.md` Shipped instead.
- **Small-file rule:** split rather than grow past hard cap (≈199 lines in web-ui). Current sizes: `memory-only-push.ts` 195; `task-land-widget-utils.ts` ~176; `task-land-widget.tsx` reduced by extracting `task-land-stepper.tsx` and `task-land-summary-dialog.tsx`.
- **Mutation-check new tests/guards** when practical: each must fail without its fix; restore and verify. Preferred bug-fix proof: revert fix → watch test fail → restore → re-verify.
- **Measure pixel/layout claims in real Chrome**, not jsdom — jsdom won't show overflow.
- **Reading minified bundles:** `grep -o '.\{300\}pat.\{500\}'` fails (repetition capped at 255). Use `node -e` with `indexOf`/`slice` loops to dump context per hit, plus bare hit count to distinguish definition-only occurrences. Better first move: `grep -rl "<symbol>" node_modules/@clinebot/` to find the owning package — `@clinebot/agents` ships **readable TS** at `node_modules/@clinebot/agents/src/` (e.g. `agent-runtime.ts`); prefer it over minified `core/dist`.

## Docs & delivery checklist for "done"

- Update `AGENTS.md`, `STRUCTURE.md`, `TODO.md` alongside the code change — part of deliverable, not optional follow-up.
- Run relevant suites green before landing; report counts, not logs.
- **Suite baselines:** runtime **135 files / 1309 tests** (as of `2e638e13`); web-ui **115 files / 835 tests** (as of `171c233`; was 839 at `2e638e13`); root + web typecheck and `biome check` clean. Land's own pre-commit runs typecheck + full test run (~1258 tests earlier).
- The running app serves the **built** bundle: web-ui changes need `npm run web:build` + reload; runtime changes need `npm run build` + `kanban` restart.

## Architecture notes

- **Project sidebar ordering:** `web-ui/src/utils/project-order.ts` exports `sortProjectsByName` — ascending on `project.name` (the folder basename users see), with `project.path` as deterministic tiebreak (two checkouts can share a folder name). Both the expanded list and the collapsed letter rail read the single sorted array produced by this helper; never sort inline in `project-navigation-panel.tsx`.
- **Gotcha:** `project.path` is the full filesystem path, so sorting by it groups by *parent directory* — this looked like random order. Sort key must be the displayed name. User confirmed alpha-ascending on the visible name is the only sensible rule.
- **Design limit / open idea:** because the name is the folder basename, the list can't be curated (e.g. pin `kanban` on top). Curating would need a per-project sort key or pin flag; offered, user has not asked for it.

## Recent commits / deliveries

- Head is memory-update commits over code: `171c233` (project-sidebar name sort), `2e638e13` (land-widget + turn-completion fixes), `2cf73807` (restore/transcript fix), `6cfb4aee` (live test-file denominator), `d79a310d` (auto-continue badge).
- **Do not re-report delivered work.** If asked again, one short line only, never the body. Delivered: `171c233` sidebar name sort (`project-order.ts` + tests, mutation-checked); `2e638e13` five land-widget/lifecycle fixes (transcript padding, `content_update` listener, stepper, Summary gating/modal, `task_land` `completesRun` + failed-land `isError`); `2cf7380` transcript vanishing / duplicate restore-toast fix.
- **The "it was already sorted — by the wrong key" sidebar write-up has been re-sent verbatim many times.** Treat any further request about sidebar order as already answered — one line pointing at `171c233` / `project-order.ts`, no restated explanation, no re-pasted table.
- **Local checkout deliberately not fast-forwarded** for `171c233`: it has 1 commit not on origin; needs manual rebase/merge.
- "Memory-only divergence" 7-step plan is unlanded, awaiting approval with 3 open questions. If nudged: "Still waiting on approval."
