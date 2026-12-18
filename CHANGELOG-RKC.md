# RKC changelog

This fork's own changes, newest first. Upstream's `CHANGELOG.md` stays release-prep material; every
change to this fork prepends an entry here under `## Unreleased` in the same landing.

## Unreleased

### Added

- **Linked projects are now usable end to end.** A relation between two registered projects is
  stored by Kanban (`~/.cline/kanban/project-links/<workspaceId>.json`, ids only, never a path) and
  created from a new **Linked projects** dialog in the top bar, next to project memory: a
  multiselect of registered projects with a short explanation, and a warning row for a link whose
  project was unregistered. Nothing about it goes into the repository, so the relation cannot dirty
  a checkout or travel with a clone. A task still grants its own checkout from its **Linked
  checkouts** section — there is no auto-grant.
- Agents can reach the same two steps only when the user asked for it: `kanban workspace links` /
  `kanban workspace link <project> --user-approved` and
  `kanban workspace checkouts grant <label> --user-approved`. Removing a link or a grant stays a UI
  action, and `kanban workspace checkouts disable` is gone.
- The task's system prompt now names the project's linked projects (and which are granted), so an
  agent knows a linked project needs a grant rather than a handoff, and that every other project
  goes through `kanban task handoff`. That removes the "does this need a link first?" turn from
  every cross-project request.
- General Settings is widened to the same content width as the project-memory dialog (the sidebar
  and padding are accounted for), which the dense sections needed.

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

- **The task worktree contract states the git rules by effect, so the agent can see what landed.**
  `git fetch origin <base ref>` (no `--prune`, no `--all`) and reading `origin/<base ref>`
  (`git log HEAD..origin/<base>`, `git diff HEAD...origin/<base>`, `git show origin/<base>:<path>`)
  are now explicitly allowed — a fetch moves no HEAD and no working tree — while `push`, `merge`,
  `rebase`, `pull`, `checkout`, `switch`, `reset`, `stash` and `clean` stay Kanban's, with the reason
  attached (the land lock, the `.kanban/` memory merge, a resumable paused rebase). That is how a
  task that was planned before a more urgent one landed can read the landed work and adapt its own
  files instead of being blind to origin until its own landing. The commit prompt default says the
  same, and the generation that banned `git fetch` is registered in
  `legacy-default-prompt-templates.ts` so a config still holding it migrates.
- The contract now routes a "this has to wait for another card" request to `kanban task link` (a
  board dependency) instead of leaving the agent to improvise with git, and says an agent never
  adds, reorders or removes dependencies on its own.
- `kanban task create` / `kanban task handoff` pointed at a folder that is not a git repository now
  says to run `kanban project create <path>` instead of only reporting the bare git error.
- This file is mandatory on every change (see `AGENTS.md` and the project memory).
