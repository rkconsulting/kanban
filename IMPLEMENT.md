# IMPLEMENT

## GOAL

A task that spans two projects (backend + frontend are separate projects) must not lose its context.
An agent refuses to leave its worktree — correctly — but the follow-up it filed in the other project was
a compressed one-liner, so the next agent re-derived the analysis and re-asked questions the user had
already answered. Prefer doing the work in place through a granted checkout; when a handoff is
unavoidable, make it carry the decisions; and let Kanban send the user to the blocking task and back.

## ANALYSIS

Verified in the code before any change:

- `src/prompts/task-worktree-contract.ts` told every agent to run `kanban task create --project <path>`.
  No such flag existed (`task create` registered `--project-path`), so the one sanctioned cross-project
  instruction died on `error: unknown option '--project'` and the agent improvised.
- Nothing could carry context: a card's only free text is `prompt`, and `--prompt <text>` is one shell
  argument. A model writing a long spec through it shortens it — the mechanical cause of the compression.
- The "work in the other repo from here" path existed and was unreachable: `linkedProjects` had no writer
  (`saveLinkedProjectDeclarations` had zero callers), and the detail section renders only after something
  is declared.
- A board dependency cannot cross boards: `addTaskDependency` → `resolveDependencyEndpoints` resolves both
  tasks in one board, so a follow-up in another project has no edge to live on.

## IMPLEMENTATION

### Phase 1 — a handoff that carries the decisions (shipped)

- [x] `core/task-handoff-brief.ts`: validate Goal / Decisions already made / Scope here / Out of scope /
      Contract / Acceptance; refuse with the missing sections named plus a fillable skeleton; append the
      provenance block (`## Origin`) the follow-up task needs in order to trust the brief.
- [x] `commands/task-handoff.ts`: `kanban task handoff --project-path <path> --brief-file -` (stdin, so
      length is not the problem), `--project` alias, refuses the same project, `--link-back` default.
- [x] `workspace/task-handoffs.ts`: the cross-project edge (machine-local, one record per pair) that the
      redirect will read.
- [x] `commands/task-board-client.ts`: `createTask` and the runtime plumbing extracted out of `task.ts`,
      so a second command module can create a task without an import cycle.
- [x] `commands/content-input.ts`: one `--text` / `--file` / stdin reader shared with the memory commands.
- [x] Contract + `append-system-prompt.ts`: grant first, then handoff; never name a flag that is not there.

### Phase 2 — make the grant reachable

- [ ] `kanban workspace link|unlink <label> <path>` + tRPC `workspace.saveLinkedProjects`
      (`saveLinkedProjectDeclarations` is the whole implementation; it still has no caller).
- [ ] Declare from the UI: `LinkedCheckoutsSection` needs an empty state plus an "add related repository"
      row, otherwise the feature is invisible until someone hand-edits committed JSON.
- [ ] Grant at creation: `task create --linked <label>` and a checkbox list in the new-task dialog, so it
      is not a second manual step after the task exists.
- [ ] `kanban task land` publishes granted checkouts (or the commit prompt names
      `kanban workspace checkouts publish`), so a card cannot report green with an unpushed sibling.

### Phase 3 — redirect the user

- [ ] Surface the handoff records in the runtime/UI: the origin is blocked by a follow-up in another
      project, and the follow-up knows its origin.
- [ ] Navigate with the existing detail-task URL (`buildDetailTaskUrl` / `parseDetailTaskIdFromSearch`)
      plus the target project id, so a click crosses projects without a new routing concept.
- [ ] When the follow-up lands, send the user back to the origin task.
- [ ] Drop the records when either task is trashed (`deleteTaskHandoffsForTask` exists, unused).

### Notes

- Runtime code: `npm run build` + a `kanban` restart before this is live.
- Deliberately not built: a raw clone into the worktree. `.kanban/checkouts/<label>` already is that, and
  it is restored losslessly and published by Kanban.
