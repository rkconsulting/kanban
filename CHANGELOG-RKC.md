# RKC changelog

This fork's own changes, newest first. Upstream's `CHANGELOG.md` stays release-prep material; every
change to this fork prepends an entry here under `## Unreleased` in the same landing.

## Unreleased

### Added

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
