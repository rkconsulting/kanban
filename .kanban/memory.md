# Kanban — project memory

## Status / hard protocol

- **Last known: no source file has been modified.** Current work item is the **task-spend guard**; then **A** (per-project spinners), then **B** (scroll-to-bottom). B may go first if the user names it. Nothing is blocked.
- Orientation: one cheap check only — does `src/core/task-spend.ts` exist? does `runtimeProjectSummarySchema` have `runningTaskCount`? Whatever is missing is the work; continue top-down in the same session; never restart at the top.
- Stall mode is the dominant failure: sessions re-emit plans, inspection summaries, code sketches, rejected alternatives, validation lists, “open questions”, and “May I proceed?” verbatim, sometimes several copies, with **zero edits and zero new facts**. The plan is fully superseded; re-reading or “confirming the shape” is the stall.
- A repeated plan is **not approval**. Do not answer “May I proceed?” or ask the user anything. Never end a turn with a question or approval request. Pick the recommended default and implement; record choices in code/docs.
- **First action must be an edit tool call.** A tool error is fixed by another tool call; a no-edit session has stalled. Do not tally emissions, narrate prior sessions, or re-ask settled decisions.
- A’s Q1–Q3 are already answered by the frozen answers below. `IMPLEMENT.md` is another workstream’s live plan — never touch it.

## Workstreams

- **Spend guard** — machine-wide confirm-every-$X guard on total task spend.
- **A — per-project “agent working” spinners** in sidebar project rows; 12 px spinner at far left of the count-pill line; header total becomes cross-project.
- **B — transcript “scroll to bottom” control sits one status-band too high**; re-anchor to the column ending at the composer.

## Working agreement / conventions

- Keep changes **O(1) in card count**; no per-card fetches, no board reads on the hot path.
- Repo test rule: mutation-check new guards (revert each once, watch it fail, restore).
- Docs are part of “done”: `AGENTS.md`, `STRUCTURE.md`, `TODO.md` → Shipped, `CHANGELOG-RKC.md` → Unreleased.
- Real-browser verification uses Chrome: `chromium.launch({ channel: "chrome" })`. Worktree UI check: `npm run web:dev` (UI on 4173, runtime on 3484).
- Web-UI value imports from `src/` need aliases in **all three**: `web-ui/tsconfig.json`, `web-ui/vite.config.ts`, `web-ui/vitest.config.ts`.
- `exactOptionalPropertyTypes` is on — optional fields need conditional spread.
- Cross-workspace data must be aggregated runtime-side; the web stream filters by active workspace.
- Settings files: load/save under `lockedFileSystem`, corrupt file → defaults, env-var path override, mirror `src/auto-continue/auto-continue-settings.ts`.
- Existing patterns to copy, not invent: `auto-continue-query.ts`, `use-auto-continue-settings.ts`, `runtime-settings-dialog.tsx` nav+header pairing, `formatCostUsd`.

## Current work item: task spend guard (confirm-every-$X)

Goal: machine-wide guard on a task’s **total spend** (carried + agent + auto-continue — exactly the cost pill). Allowance = `step × everyUsd`; step starts at
