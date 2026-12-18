# RKC changelog

This fork's own changes, newest first. Upstream's `CHANGELOG.md` stays release-prep material; every
change to this fork prepends an entry here under `## Unreleased` in the same landing.

## Unreleased

### Added

- Task **time tracking**: each task now records the agent's working time per turn (`agentTimeMs`
  on the session summary, settled at real turn boundaries and clamped against a machine sleep) and
  the time a card sits focused in the detail view (a 15 s tick that credits nothing while the tab is
  hidden, the window is defocused or the machine was asleep). Creating a card in the new-task dialog
  counts as the start of its work, and that is said in the dialog.
- **Finalizing a task's time** is one explicit agent turn: the user adds deployment/support
  positions in 30-minute steps, and the agent answers with the `time_tracking_report` tool, which
  Kanban executes. Kanban renders the invoice-style entry itself (German or English, comma or dot
  decimals, Swiss "ss", half-hour totals), so the format cannot drift with the model.
- Records are machine-local (`~/.cline/kanban/time-tracking/<project>-<hash>.json`) and keep
  focused time, before-task time, manual positions and the last five reports; `finalizedAt` rides
  the summary as `timeReportFinalizedAt` so a card knows it is finalized.
- Settings → **Time tracking** (machine-wide, `~/.cline/kanban/time-tracking.json`): the three
  tracking toggles, report language (English default, German selectable), style, number format and
  both editable prompt templates.

- `kanban project create <name|path>`: creates the project folder, initializes git with an initial
  commit, and registers it in Kanban, so an agent that has planned a new project can bring it into
  existence without hand-running `mkdir`/`git init` and then failing at registration.
- A machine-wide **New projects** location (`~/.cline/kanban/new-projects.json`, editable in
  Settings → General): a bare name is created under it, and project creation refuses any path
  outside it.
- Project creation refuses nesting inside an existing project, Kanban worktrees, and Kanban's own
  state directory. `projects.add` gained `createIfMissing`, set only by project creation.
- The task worktree contract names `kanban project create` as the one sanctioned way to create a
  project, only when the user asks for one.

### Changed

- `kanban task create` / `kanban task handoff` pointed at a folder that is not a git repository now
  says to run `kanban project create <path>` instead of only reporting the bare git error.
- This file is mandatory on every change (see `AGENTS.md` and the project memory).
