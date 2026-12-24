# IMPLEMENT

## GOAL

Fade the chat transcript's top and bottom edge while content is hidden past them, so a scrolled
transcript says "there is more this way" without a control or a glance at the scrollbar.

Shipped — `STRUCTURE.md` ("Chat transcript controls") carries the invariants. The previous plan in
this file (the cross-project handoff work) is archived at `.plan/IMPLEMENT-handoffs.md`.

## ANALYSIS

- The transcript has two branches (react-virtuoso and a plain scroller), and both render their
  overlays as siblings of the scroller inside a `relative` wrapper — so one component serves both.
- `useBottomStick` already reads the edges from a single scroll listener, but its 48 px stick
  threshold is too coarse for "is anything hidden": a fade keyed on it vanishes while a line is
  still hidden.
- The transcript renders in two hosts with different backgrounds — the detail view is `surface-0`,
  the sidebar agent panel is `surface-1` — so a hard-coded gradient colour would read as a band.

## IMPLEMENTATION

- `hooks/use-bottom-stick.ts`: `hasMoreAbove` / `hasMoreBelow` on a 2 px epsilon, plus
  `refreshEdges()`, which re-reads the edges **without** touching the pin (it runs right after an
  asynchronous `scrollTo`, where re-deriving the pin would read the old position and stop following).
- `detail-panels/cline-transcript-edge-fades.tsx`: 28 px `pointer-events-none` gradient strips in the
  wrapper, colour from `--transcript-edge-fade` (default `surface-0`).
- `detail-panels/cline-chat-message-list.tsx`: renders the fades in both branches and re-measures them
  on every content change.
- `project-navigation-panel.tsx`: the sidebar host sets `--transcript-edge-fade` to `surface-1`.
- Tests cover the epsilon split, a transcript shorter than its viewport, `refreshEdges` leaving the
  pin alone, and each fade appearing only on the edge that hides content. Verified in Chrome: 28 px
  strips, both surface colours match, and the changes-pane toggle still wins the hit test over a fade.
