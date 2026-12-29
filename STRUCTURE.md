# Kanban — Project Structure

Kanban is a local, long-lived runtime plus a browser control client for running many
coding agents in parallel. Each task card can get its own git worktree and agent
session. The runtime owns git, worktrees, PTY terminals, and native Cline sessions;
the web UI streams live state over a websocket instead of polling.

## Top level

```text
kanban/
├── src/                  runtime (Node): CLI, tRPC, git, terminals, Cline SDK boundary
├── web-ui/               browser app (React + Vite)
├── packages/desktop/     desktop wrapper/orchestrator
├── test/                 runtime unit/integration tests (vitest)
├── docs/                 stable human-facing architecture/onboarding docs
├── .plan/                active plans and deep change-history context
├── scripts/              build/dev/dogfood tooling, and the fork map generator
├── RKC_CUSTOMIZATIONS.md this fork's inventory: feature areas, state files, seams
└── packages/             workspace packages
```

## Runtime (`src/`)

| Path | Responsibility |
| --- | --- |
| `cli.ts`, `index.ts` | CLI entry, startup/shutdown, runtime wiring |
| `commands/` | CLI subcommands: `task` (+ `handoff`), `project create`, `workspace checkouts`, `memory`, `hooks`, and the shared `command-output` / `content-input` plumbing |
| `core/` | shared contracts, agent catalog, validation, task helpers, shutdown budget, the shared "a task session is running" rule (`running-task-session.ts`) |
| `server/` | HTTP server, workspace registry (+ restart recovery of crashed sessions), runtime state hub, live per-project running counts (`running-task-tracker.ts`) and live session summaries for the cross-project stream (`live-session-summaries.ts`), assets |
| `trpc/` | tRPC routers (`app-router`, `runtime-api`, `workspace-api`, `projects-api`, `hooks-api`, `time-tracking-api`, `usage-api`) |
| `terminal/` | PTY sessions, terminal state mirror, websocket bridge, restart settlement of session summaries, the shell-session task ids (`shell-session-task-id.ts`) |
| `cline-sdk/` | native Cline integration behind local boundary modules |
| `workspace/` | worktrees (task + reconcile scratch, and their ownership guard), dependency provisioning (ignored-path mirroring, materializer, setup command), granted linked checkouts, git operations, diffs, checkpoints, file search |
| `projects/`, `config/`, `state/`, `prompts/` | project paths, project-creation guards + the new-projects location, runtime config, persisted state, prompts |
| `skills/` | Agent Skills support: the two writable roots derived from the runtime's own search list, `SKILL.md` discovery (mirrors the runtime), the launch-prompt block, the session skills index, and the portable doc-index block |
| `memory/` | repo-local `.kanban/` memories, machine-wide global memory, the local raw-history archive (append-only, watermarked), consolidation/compaction, automatic memory commits |
| `time-tracking/` | per-task time records (focused user time, before-task time, manual positions, generated reports), the machine-wide settings/prompt defaults (en/de), the pure totals + between-turn-reading maths, and the invoice-format report renderer |
| `time-tracking/zoho-sprints/` | publishing a finalized report into Zoho Sprints: the data-centre host map, the OAuth/token client, the typed Sprints client (form-encoded writes, `action` parameters), the machine-local connection + mapping stores, and the pure publish plan |
| `usage/` | the machine-wide spend ledger: hourly buckets per provider/model/project (`~/.cline/kanban/usage/<YYYY-MM>.json`), the recorder that turns one completed request into a bucket and flushes it under a lock, the pure bucket/trend maths and the overview builder behind `usage.getOverview` |
| `auto-continue/` | task status protocol (prompt block + marker parsers), the pure auto-continue decision, the conservative decision-request detector, the runtime evaluate handler that records every decision, the Jev decision judge over OpenRouter's or TypeSafe's Decisions API, and the project-level diagnostics aggregate |
| `auto-actions/` | turn-end automation for every project, not just the open one: the pure auto-review decision (`review-auto-action.ts`), the runtime service that fires the card's git action or moves it to Done from the session-summary seam (`task-auto-actions.ts`), the delivery into a Cline chat or a CLI agent's PTY (`review-action-delivery.ts`) and what Done means for a task Kanban finished itself (`task-done-transition.ts`) |
| `queued-turn/` | the composer's queued turn: its shape/normalisation and which settled state is a turn end (`queued-turn.ts`), plus the in-memory per-task arms the session service dispatches (`queued-turn-store.ts`). Deliberately not persisted — a stale auto-send after a restart is the one outcome it must not produce |
| `auto-continue/` | task status protocol (prompt block + marker parsers), the pure auto-continue decision, the conservative decision-request detector, the runtime evaluate handler that records every decision, the runtime trigger (scheduler + turn tracker + board lookup) that judges settled turns in every project, the Jev decision judge over OpenRouter's or TypeSafe's Decisions API, and the project-level diagnostics aggregate |

### Native Cline boundary (`src/cline-sdk/`)

`sdk-provider-boundary.ts` and `sdk-runtime-boundary.ts` are the only modules allowed
to import `@clinebot/*` directly. Everything else talks to:

- `cline-provider-service.ts` — provider settings, models, OAuth, launch config
- `cline-session-runtime.ts` — live SDK session host + task/session bindings
- `cline-message-repository.ts` — disposable in-memory chat cache backed by SDK
  persistence; LRU-bounds hydrated tasks and trims idle entries
- `cline-event-adapter.ts` + `cline-session-state.ts` — event → state mutations
- `cline-provider-error.ts` — unwraps provider error payloads (`responseBody`, `metadata.raw`,
  `cause`) down to the one readable message shown in the composer; a generic wrapper is
  skipped so a more specific sibling wins
- `cline-provider-failure-message.ts` — when only a generic wrapper survives (the AI SDK
  OpenAI-compatible provider drops the in-stream upstream body), names the provider and model
  and points at the log instead of echoing "Provider returned error"
- `cline-runtime-logger.ts` — SDK log sink; its `onError` observer is the only place the raw
  provider error object is still intact. Writes are gated by `CLINE_LOG_ENABLED`, land in
  `resolveClineSdkDataDir()/logs/kanban.log`, and a **test run** (VITEST / `NODE_ENV=test`) only
  writes when `CLINE_LOG_PATH` is set explicitly — tests mount the runtime with a fake host and
  then call its logger by hand with canned provider failures
- `cline-log-serializer.ts` — JSON-safe view of a log value: an `Error` keeps its name / message /
  `statusCode` / `responseBody` / `data` / `cause` (and its non-enumerable `message`) instead of
  collapsing to `{}`, with cycles marked and depth capped
- `cline-tool-history-repair.ts` — drops a `tool_use` with no `tool_result` (and an orphan
  `tool_result`) from persisted history, plus the failure predicate and the two notices
- `cline-turn-settle.ts` — tracks whether an interrupted turn actually stopped
- `cline-compaction-settings.ts` — aggressiveness presets → SDK `CoreCompactionConfig`, the output
  reservation (`min(catalog maxTokens, 32 000)`), the prompt budget (window − reservation, floored at
  half the window), the trigger maths, and `toSdkCompactionConfig`, which keeps Kanban-only fields
  (`retentionRatio`) out of the SDK
- `compaction-tuning.ts` — `~/.cline/kanban/compaction.json`: `outputReserveTokens` and
  `retentionRatio`, machine-wide and hand-edited on purpose (no Settings field)
- `cline-compaction-resolver.ts` — runtime config + catalog context window + tuning → compaction
  config plus the prompt budget the meter divides by
- `cline-compaction-diagnostics.ts` — the one-line summary of the resolved config that each session
  start logs, so \"compaction never fired\" is answerable from `kanban.log`
- `cline-history-compaction.ts` — condenses a conversation to a token target (drop assistant prose →
  truncate tool output → drop tool exchanges → truncate older user bodies), keeping every user
  instruction and the newest turn; the target is calibrated by the measured prompt
  (`ContextCompactionReport`)
- `cline-message-truncation.ts` — middle-truncation of one message's oversized blocks (including the
  array-shaped `[{ query, result }]` payloads Cline stores), `readToolResultPayloadText` as the one
  reader used by both counting and shrinking, and the notice prepended to the first surviving
  instruction
- `cline-compaction-report.ts` — the transcript note for a compaction, with the measured size before
  and the estimated size after
- `cline-generation-rate.ts` — output tokens/sec for one finished request, measured from the
  streamed chunks it saw (the SDK reports token counts without any duration), plus the
  time-weighted task average that request contributes to
- `cline-task-session-service.ts` — task-oriented facade used by `runtime-api.ts`
- `task-spend-carry.ts` — keeps a task's already-incurred spend when its summary is rebuilt, and
  raises a summary a stale restart hydrated to the SDK's persisted session total
- `session-summary-carry.ts` — keeps the agent's last report, activity line, warning, context
  figures and turn checkpoints across the same rebuild

A turn stopped mid-tool (a Done move stops the session and then deletes the worktree) leaves an
assistant `tool_use` with no `tool_result` in the persisted history, and the AI SDK refuses that
history before any model call (`AI_MissingToolResultsError`). `cline-tool-history-repair.ts` drops
the unpaired call from the copy handed to the SDK in `cline-session-runtime.startTaskSession` — the
one seam every start, restore and cold start passes through — and reports what it dropped as a
session warning. Hydration closes the same call as interrupted so the transcript does not spin, and
a turn that still fails is repaired and re-dispatched **once** by
`cline-task-session-service` (retiring the old session through the runtime-level `stopTaskSession`,
never the service one that writes `interrupted`). `docs/dangling-tool-call-upstream.md` records the
SDK-side fix this stands in for.

### Shutdown & restart settlement

A restart is **not** a session death. Nothing touches the board: every card keeps its column
and its worktree, and only the session dimension is settled to what is true afterwards
(nothing is running).

```text
SIGINT / SIGTERM / SIGHUP
   -> core/graceful-shutdown.ts   duplicate-signal suppression + wall-clock watchdog
   -> server/shutdown-coordinator
        TerminalSessionManager.settleSessionsForShutdown()
           running        -> idle + restart note      (session-summary-settlement.ts)
           awaiting_review-> kept, pid cleared
        persist settled summaries (workspace lock)  -> close runtime server
        -> clean worktree setup locks
   -> cli.ts onTimeout            forced exit when the budget expires

startup: WorkspaceRegistry.ensureTerminalManagerForWorkspace
   -> server/restarted-session-recovery.ts   a SIGKILL/crash left `running` behind
        settleRestartedSessionRecord -> mutateWorkspaceState -> hydrateFromRecord
```

Key invariants:

- `interrupted` is the board's "the session is gone" signal, and the UI answers it by moving
  the card to Done. Only a **deliberate** stop may write it (`stopTaskSession` /
  `abortTaskSession`, project removal via `markInterruptedAndStopAll`). A runtime restart must
  never produce it, or every open card lands in Done on the next launch.
- `session-summary-settlement.ts` owns the one restart rule, shared by shutdown and startup
  recovery. It settles only what is still live, keeps everything else on the summary (agent,
  cwd, usage/cost, checkpoints, hook activity, the agent's git/kanban claims) and returns the
  same object when there is nothing to settle, so a second pass never rewrites the record.
- Shutdown no longer deletes task worktrees: the card that owns one is still open. Worktrees are
  reclaimed when a card is actually moved to Done, which already deletes it.
- The settle is persisted under the workspace lock and only replaces a summary that is not newer,
  so it cannot undo a summary another instance wrote in the meantime.
- `--skip-shutdown-cleanup` skips even the settle (dogfood/dev runs); a second instance must not
  rewrite the sessions of a live one.
- The watchdog budget is resolved by `core/shutdown-timeout.ts`:
  `--shutdown-timeout <ms>` > `KANBAN_SHUTDOWN_TIMEOUT_MS` > 120s default. It caps the
  **whole** cleanup sequence from the moment the signal arrives — it is not an inactivity
  timer, so slow cleanup work consumes the same single budget.
- Cleanup is scoped to workspaces this runtime **manages**. Indexed workspaces it never
  opened belong to another Kanban instance and are left to that instance.
- Outer launchers keep their own force-kill caps around that budget: the desktop shell
  SIGKILLs its runtime child after 30s (`DEFAULT_CHILD_SHUTDOWN_TIMEOUT_MS`) and
  `scripts/dogfood.mjs` after 150s.

### Task worktrees

```text
card -> in progress / cold chat send
   -> resolveTaskSessionWorktree            (the one way a session gets its cwd)
        resolveTaskCwd (probe: rev-parse --verify HEAD)
          ready       -> use it, nothing is built
          missing / unusable
             -> ensureTaskWorktreeIfDoesntExist
                  probe worktree path
                    ready       -> reuse, refresh the saved head record, mirror ignored paths
                    missing     -> build a staging tree, then promote it
                    broken      -> preserve patch + head commit, build staging, warn
                    unavailable -> return ok:false, touch nothing
                  rebuild commit = saved patch commit > saved head commit > task base ref
trash / project removal
   -> deleteTaskWorktree: capture dirty patch + always record HEAD commit -> remove
                           + sweep *.staging-* / *.retired-* leftovers
```

Key invariants:

- Worktrees are disposable, so a delete must leave enough state behind to rebuild them
  exactly: `~/.cline/kanban/trashed-task-patches/<task>.<head>.patch` only covers *dirty*
  changes, and `~/.cline/kanban/task-worktree-state/<task>.json` records the worktree HEAD
  commit. Rebuilding from the task base ref alone rewinds a task that committed its work
  inside its own worktree.
- Only a probe failure that proves the directory is not a usable worktree
  (`isRebuildableWorktreeProbeError`) may trigger a rebuild. Every other git failure
  returns `ok:false`: force-removing a healthy worktree on a transient git error is how
  uncommitted task work was lost.
- A rebuild is **staged, not destructive** (`task-worktree-swap.ts`): the replacement is built
  at a sibling `*.staging-*` path, then renamed in — `target -> *.retired-*` first, then
  `staging -> target`, with `git worktree prune` before the promote and `git worktree repair`
  plus a readiness probe after it. The retired tree is removed only once the new one is
  verified; a failed promote restores it and falls back to the previous in-place rebuild.
  Running `git worktree add` at the live path is what handed a running agent a directory that
  was still being checked out, i.e. a tool call that failed once and succeeded on retry.
- `resolveTaskCwd({ ensure: false })` **probes**; a path that merely exists is never handed to
  a session, because an exists-only directory (half-built, already removed) is exactly the
  case `ensure` exists to repair.
- A rebuild is **reported, not silent**: the ensure `warning` rides back through
  `resolveTaskSessionWorktree`, and `cline-task-session-service.noteTaskSessionWarning` puts it
  on the session summary's `warningMessage`, which the composer renders as a one-line row
  ("a tool call that ran while the worktree was rebuilt may have failed; retry it"). It is
  recorded *after* the start/send, because dispatching a turn clears the previous warning.
- The web UI toasts that `warning` **once**: `useTaskSessions.ensureTaskWorkspace` owns the toast,
  so `use-board-interactions` must not re-toast `ensured.response.warning`. Both the backlog
  kickoff and a restore from Done used to do exactly that, which popped the identical notice
  twice (the restore one reading "Restored the task worktree at its last saved commit …").
- Shutdown never deletes a worktree, because the card that owns it is still open (see
  *Shutdown & restart settlement*). A worktree is reclaimed when its card is moved to Done or
  when its project is removed, and only for workspaces this runtime **manages** — an indexed
  workspace it never opened belongs to another Kanban instance.
- `~/.cline/worktrees/<taskId>/<repo>` and `~/.cline/kanban/reconcile-worktrees/<id>` are
  Kanban-owned and are **never projects**. `workspace/kanban-worktree-roots.ts` owns the
  roots and `git worktree list` owner lookup; `loadWorkspaceContext` remaps a cwd inside
  one of them to the repository that owns it (so `kanban task …` / `kanban memory …` run
  from a task worktree act on the real project and memory), `listWorkspaceIndexEntries`
  filters them out, `pruneKanbanWorktreeWorkspaceEntries` deletes leftover entries at
  registry startup, and `projects.add` refuses one with the owner named.
- The commit/PR prompt templates never check out the base ref inside the task worktree;
  they land work with a push to `git push origin HEAD:refs/heads/<base>` or from a scratch
  worktree. Prompts saved verbatim from older defaults are migrated on load
  (`config/legacy-default-prompt-templates.ts`).

#### Dependency provisioning

```text
git ls-files --ignored                                     (ignored-paths.ts)
   --exclude-per-directory=.gitignore   repository .gitignore files
   --exclude-standard                   plus core.excludesFile and .git/info/exclude
   -> classify (dependency | build-output | file) and dedupe nested roots
   -> worktree-dependency-mirror.ts
        dependency     symlink -> reflink -> hardlink -> bounded copy (worktree-materializer.ts)
        build-output   skipped: sharing dist / target / .next corrupts parallel builds
        file           mirrored as-is (untracked .env and friends)
   -> managed-excludes.ts keeps the .git/info/exclude block listing the symlinked roots
   -> every skip is reported: reportRuntimeWarning plus the ensure-level `mirroring` report
```

- Dependency directories are shared so a task can build immediately, build outputs never are,
  and Turbopack/Next dependency directories are **cloned** (`worktree-build-detection.ts`)
  because a symlinked `node_modules` breaks Turbopack's resolver.
- A project can opt into `worktreeSetupCommand` (`config/project-worktree-config.ts`, stored in
  `<repo>/.cline/kanban/config.json` beside the shortcuts). When it is set, the base checkout's
  dependency directories are not mirrored — an install inside the worktree would mutate the
  checkout every task shares — and `worktree-setup-command.ts` runs the command in the worktree
  instead. With nothing to share and no configured command, the ensure returns a note carrying
  the suggestion `detectWorktreeSetupCommand` derives from the base checkout's lockfiles.
- Provisioning problems never fail an ensure: they arrive as the ensure `warning` (and as
  `mirroring` / `setup` on the response). Anything outside `src/cli.ts` reports them with
  `reportRuntimeWarning` (`core/runtime-logger.ts`) — `grit/no-console.grit` fails the lint
  otherwise.


### Linked checkouts (granted extra repositories)

A task owns one worktree, but interrelated projects mean a task legitimately needs a *second*
repository. The perimeter is therefore stated as **data** — this worktree plus any checkout
Kanban granted for this task — instead of an absolute "one directory" rule that can only ever
say no. Only the user widens it; an agent can ask, never grant itself.

```text
~/.cline/kanban/project-links/<workspaceId>.json   { links: [{ label, projectId }] }  (machine-local)
~/.cline/kanban/task-linked-checkouts/<task>.json  { labels }                          (per task opt-in)

resolveLinkedCheckoutGrants (repoRoot, taskId, worktreePath)
   = links ∩ opt-in, with the base ref resolved from the linked repo
        -> cline-task-session-service.startTaskSession -> buildTaskWorktreeContract
                                                                  (link + grant lists in the prompt)

materializeLinkedCheckout
   -> <worktree>/.kanban/checkouts/<label>  = git worktree add --detach <linked repo>
      container gets a self-ignoring .gitignore ("*")

ensureTaskWorktreeIfDoesntExist / deleteTaskWorktree
   -> ensureLinkedCheckoutsForTask      re-create a missing checkout from the saved head/patch
   -> captureLinkedCheckoutsForTask     head commit + dirty patch into task-worktree-state

kanban workspace links | link <project> --user-approved        project-level relation
kanban workspace checkouts list|grant <label>|publish          per-task grant + publish
web-ui LinkedProjectsDialog (top bar)                          links, multiselect of projects
web-ui detail section (LinkedCheckoutsSection)                 per-task grant/revoke + publish
```

Key invariants:

- **Location is inside the task worktree** (`<worktree>/.kanban/checkouts/<label>`) so the
  injected "work only inside this worktree" rule stays literally true, and the container is
  self-ignoring so the nested checkout never appears in `git ls-files --others`, the Changes
  view or `changedFiles`. A sibling directory under `~/.cline/worktrees/` would contradict the
  contract's own "every other directory there belongs to another task" line.
- **Links are machine-local, never in the repository.** `~/.cline/kanban/project-links/<workspaceId>.json`
  holds `{ label, projectId }` only: name and path come from the live project index at read time
  (a repository that moves keeps its links, an unregistered one resolves as `missing`). Nothing
  about the relation goes into git — a dirty config file in the checkout blocks base-branch
  fast-forwards, and the relation is a property of this Kanban install, not of the source.
- **Linking is not granting.** A link says "this project often needs that repo"; the per-task
  opt-in (`task-linked-checkouts/<task>.json`) is what materialises a checkout and what the
  contract lists. The contract must never name a path the task did not opt into, and there is no
  auto-grant: every task is granted explicitly.
- **Who may change what.** The user creates links in the top bar's **Linked projects** dialog and
  grants per task in the detail band. An agent may create either only when the user explicitly
  asked (`kanban workspace links add … --user-approved`,
  `kanban workspace checkouts grant … --user-approved`), and no CLI verb removes a link or a
  grant — removal is the user's, in the UI.
- **The contract names the links, not just the grants.** The session prompt lists the project's
  linked projects and says a linked project is worked in (or its grant requested), while a
  handoff is the tool for everything else. Without that list an agent asks whether the second
  repository "needs a link first" on every cross-project turn.
- **Kanban publishes, not the agent.** `kanban workspace checkouts publish` commits (normal
  commit, hooks included), pushes `HEAD:refs/heads/<base>` and fast-forwards the linked repo's
  checkout through `base-branch-sync`. The contract forbids a hand-run `git push` in a linked
  checkout and only lets a turn claim the published git status after that command succeeds.
- **A rebuild stays lossless.** A linked checkout dies with the worktree it lives in, so
  `deleteTaskWorktree` records its HEAD commit and dirty patch
  (`~/.cline/kanban/linked-checkout-patches/<task>.<label>.<head>.patch`) in
  `task-worktree-state/<task>.json`, and `ensureLinkedCheckoutsForTask` restores both. Failure
  rides back as the same `warning` channel the worktree rebuild uses.
- **An agent may not clone its way in.** Cloning another repository into the worktree (a `tmp/`
  copy) is explicitly forbidden: it is invisible to Kanban, dies with the worktree, cannot be
  published, and its files pollute the task's own `git status`.
- **The UI band is chrome, not a scroll area.** `LinkedCheckoutsSection` renders only when the
  project declared checkouts, sits above `ColumnContextPanel` in the detail sidebar's column, and
  is `shrink-0` so the card list below keeps the scrolling.
- **A granted checkout is never a project.** `loadWorkspaceContext` remaps a cwd inside
  `<worktree>/.kanban/checkouts/…` to the linked repository that owns it (via
  `git worktree list`), so a `kanban …` call made there acts on that project instead of minting
  a phantom entry for a disposable path.
- `getTaskWorktreePath` is exported from `workspace/task-worktree.ts` for these callers; every
  other module derives the path from `<repo>/.kanban/config.json` + task id, never from the cwd.

### Cross-project handoff

A linked project is worked in place through a granted checkout. When the work genuinely belongs in
a separate task in another project, the follow-up is filed with the `task_handoff` tool (native
Cline sessions) or `kanban task handoff` (CLI fallback), both of which refuse to create anything
until the brief carries the decisions and both use the same creation guards.

```text
task_handoff / kanban task handoff --project-path <other> --brief-file -   (stdin; --brief never preferred)
   -> core/task-handoff-brief      validate Goal / Decisions already made / Scope here /
                                   Out of scope / Contract / Acceptance  (+ placeholders, aliases)
        invalid -> { ok: false, error }  naming the sections + a fillable skeleton  (no task is created)
        valid   -> brief + "## Origin" provenance block
   -> workspace/task-board-client  createTask in the target project (requireRegistered: no new project)
   -> workspace/task-handoffs      <origin>__<target>.json  (machine-local, --link-back default)
   -> workspace/task-start         start the follow-up under the origin project's handoff policy
        -> cline-sdk/task-handoff-tool  returns { originTaskId, autostart, tasks[{ url, started }] }
        -> web-ui task-handoff-widget   rows + live status (watchTasks -> handoff_tasks_updated)
```

Key invariants:

- **The handoff policy belongs to the origin project and never enters git.** It is stored beside
  the links (`~/.cline/kanban/project-links/<workspaceId>.json`, `handoff: { autoStart,
  maxTasksPerCall }`, defaults on / 4) and edited in the linked-projects dialog. The tool may
  override it only for one call, and only because the user said so; the contract states the
  project's actual policy so the agent can tell the user what a link will do. `maxTasksPerCall`
  bounds auto-started work only.
- **The widget's status is pushed, not polled.** Board state and chat deltas are workspace-scoped, so
  the origin's browser never receives the target project's board: `handoff.watchTasks` registers the
  origin's targets once, `handoff.getTaskStatuses` seeds the store on mount/focus, and the hub emits
  one deduped global `handoff_tasks_updated` frame from `flushTaskSessionSummaries` and
  `broadcastRuntimeWorkspaceStateUpdated`. `stores/handoff-task-status-store.ts` is what the
  widget reads; `done` means the Done column, review is its own "In review" state.
- **A task URL only navigates.** `core/task-deep-link.ts` builds `/<projectId>?task=<id>` and is
  returned as `CreatedTask.url` (so `kanban task create` too). Auto-start is a runtime action at
  handoff time; a link that also started work would spend money on a page open and would override
  a project whose auto-start is off.
- **A handoff is not a summary.** A follow-up starts in another project with none of the conversation
  that produced it, so a thin brief makes the next agent re-derive the analysis and re-ask the user.
  The validation is strict on purpose: an advisory warning would be ignored in exactly the turns that
  need it, and `--brief-file -` means length is never the reason to shorten.
- **The brief is the task's prompt**, so the card renders it, the user can edit it, and the sections
  survive a rebuild — there is no second store to fall out of sync.
- **A board dependency cannot cross boards.** `addTaskDependency` resolves both tasks in one board
  (`resolveDependencyEndpoints` → `getTaskColumnId`), so the cross-project edge is
  `~/.cline/kanban/task-handoffs/<origin>__<target>.json`. A record is written at filing time and says
  nothing about liveness: whether the origin still needs the follow-up is the reading board's question,
  and `deleteTaskHandoffsForTask` is the cleanup seam.
- **The command derives the origin task from the cwd** (the worktree path shape, like
  `workspace checkouts`), which is why the contract can name one command with no ids. Filing into the
  same project is refused — that is a plain `kanban task create`.

### Creating a project

A handoff needs a project to file into, and a folder that is not a git repository cannot be
registered. `kanban project create` is the one agent-facing way to bring a new project into
existence; it never asks the agent to run `mkdir`/`git init` itself.

```text
kanban project create <name|path>            (names resolve under the configured location)
   -> commands/project         read the new-projects location, resolve the argument
   -> projects/project-creation  guards: location containment, no nesting inside a registered
                                 project, no Kanban worktree, not home / filesystem root
   -> projects.add { createIfMissing, initializeGit }
        -> trpc/projects-api   re-runs the guards, mkdir -p, git init + initial commit, register
        -> runtime state hub   projects_updated (the sidebar picks the project up live)
```

Key invariants:

- **The location is a machine-wide setting**, `~/.cline/kanban/new-projects.json` → `root`, edited
  in Settings → General. It lives in its own file (like auto-continue settings) because
  `runtime-config.ts` rebuilds `config.json` from a fixed key list on every save — a hand-edited key
  there would be dropped. A bare name is created under it; an absolute path outside it is refused.
- **Creation refuses nesting.** `git rev-parse --show-toplevel` resolves a folder inside another
  repository to the *outer* checkout, so a "new project" there would silently re-register the parent.
  A submodule belongs to the project that owns it.
- **Only creation is constrained.** The dashboard's add/clone flow and `task handoff --project-path`
  targeting an existing project are untouched; the dashboard may keep registering checkouts anywhere.
- **`createIfMissing` is the switch.** Garden-variety `projects.add` calls do not set it, so creating
  a folder stays a deliberate act of project creation rather than a side effect of adding a path.

`CHANGELOG-RKC.md` is this fork's own changelog; every change prepends an entry under
`## Unreleased`. Upstream's `CHANGELOG.md` remains release-prep material.

`RKC_CUSTOMIZATIONS.md` is the fork's inventory: the feature areas and where they live, the prompt
surfaces an agent receives, every machine-local state file, the security posture, and the list of
upstream-owned files the fork modifies (its merge seams). Its statistics block is generated from git by
`scripts/rkc-fork-map.mjs` (`npm run fork:map -- --write`, `--check` to verify, `--added` / `--seams`
for the raw lists), so it cannot drift from the branch.

### Context compaction

```text
runtime-config (knob + overrides) + compaction-tuning (hand-edited, no UI)
   -> cline-compaction-resolver  (sdk-provider-boundary: knownModels[].contextWindow, memoized)
                                 -> compaction config + prompt budget (window - reservation)
   -> cline-compaction-settings  (preset -> compaction config, trigger tokens, reservation cap)
   -> cline-session-runtime      (config.compaction, kept in the last-start request)
                                 (toSdkCompactionConfig: retentionRatio never crosses the boundary)
                                 (one info log line: cline-compaction-diagnostics)
SDK events
   -> cline-event-adapter        (usage -> summary.contextTokens / contextTokensAt)
                                 (first usage after a compaction -> lastCompaction.measuredAfter)
                                 (notice reason=auto_compaction -> status message + contextWindowTokens)
   -> summary streams to the web UI context meter (denominator = contextBudgetTokens)
Turning a turn over
   -> cline-task-session-service (pre-flight: measured prompt >= trigger -> compact, then dispatch;
                                  a compaction that cannot shrink anything leaves a warning)
                                 (overflow from a rejected *or* resolved failure -> compact + retry once)
runtime.compactTaskSession (trpc, user click, force: true)
   -> cline-task-session-service.compactTaskSession -> same compaction path, empty prompt
      -> cline-history-compaction  (measurement-calibrated ladder -> ContextCompactionReport)
      -> cline-message-truncation  (readToolResultPayloadText + per-part shrinking)
      -> cline-compaction-report   (transcript note, with the measured/estimated sizes)
      outcome: compacted | nothing_reducible | no_history | session_busy | failed
```

Key invariants:

- Compaction is **SDK-owned by default**. Kanban supplies config and renders the result, and it
  never estimates tokens for the *meter*: the measured prompt a provider reports is the only number
  the readout and the pre-flight guard use.
- The SDK's own pre-turn hook cannot be the guarantee. It weighs `chars / 4` of the messages alone —
  no system prompt, no tool schemas — and compares that with `contextWindowTokens × thresholdRatio`,
  so a code-heavy prompt reads 10–20 % smaller than the provider counts it and can overflow while the
  estimate sits below the trigger. That is why `cline-task-session-service` keeps its own guard and
  answers to `summary.contextTokens` instead.
- `conservative` equals the SDK defaults (threshold 0.95, preserve 20000). Changing that
  preset changes what "stock Cline behaviour" means, and now also where the pre-flight guard trips.
- `contextBudgetTokens` (window − reservation, floored at half the window) is what the meter divides
  by. The reservation is `min(catalog maxTokens, outputReserveTokens)` (`outputReserveTokens` defaults
  to 32 000 in `compaction-tuning.ts`): a catalog `maxTokens` is a capability figure, and subtracting
  DeepSeek's 384 k from a 1 M window gave every conversation a 664 k budget, which made a 909 k
  prompt read as 137 % of a limit the provider was still accepting.
- **The measurement decides, the estimate only guides.** `chars / 4` over what `readMessageText` can
  see cannot be the verdict: it reads JSON-heavy tool output at roughly half its real cost, and until
  `readToolResultPayloadText` existed it also counted an array-shaped tool result (`[{ query, result }]`)
  as one token while no stage could shorten it. `compactPersistedMessagesForContextOverflow` therefore
  scales the target by `measuredPromptTokens ÷ estimate` (clamped), never refuses a compaction the
  caller asked for (`force` / a measurement), and returns `null` only when no stage changed anything.
- Two numbers have no Settings surface and live in `~/.cline/kanban/compaction.json`
  (`compaction-tuning.ts`): `outputReserveTokens` and `retentionRatio` (share of the trigger a
  compaction aims to keep, default 0.8). They are not in `config.json`, which is rebuilt from a fixed
  key list on save and would drop a key without a UI field. `retentionRatio` rides on the compaction
  config as a Kanban-only field and `toSdkCompactionConfig` strips it before the SDK sees it.
- A compaction is visible without a dialog: `latestHookActivity` is stamped with
  `hookEventName: "auto_compaction"` while the session is stopped and restarted, and
  `summary.lastCompaction` keeps the statistics (`count`, `measuredBefore`, `measuredAfter`,
  `savedTokensTotal`) after the next request reports its own size.
- **Compaction keeps the task's spine and discards its bulk.** `cline-history-compaction.ts` condenses
  a conversation to the target in ordered stages, stopping as soon as it fits: drop assistant prose
  (oldest first — the plan lives in `IMPLEMENT.md` / `TODO.md`), middle-truncate tool output and file
  payloads, truncate the same output harder, drop whole tool exchanges, and only then middle-truncate
  older user bodies. **No user instruction is ever dropped** and the first one and the current turn are
  never truncated; `resolveKeepFrom` marks everything before the newest user instruction as fair game.
- A tool exchange is dropped as a **pair**. Removing a `tool_use` while its result stays leaves the
  orphan the AI SDK refuses, so `dropToolExchanges` removes the call, every result answering it, and
  only the orphaned blocks of a mixed message.
- `cline-message-truncation.ts` owns the surgery itself (`middleTruncate`, per-block shrinking, the
  notice prepended to the surviving first instruction); `cline-context-overflow-compaction.ts` keeps
  the overflow detector, the user-facing copy and the limit parser.
- Compacting clears `contextTokens` / `contextTokensAt`: the measurement described a conversation that
  no longer exists, and the next request reports its own.

### Sending a reply mid-turn

A message typed while the agent owns the turn is **steered** into that running turn instead of
stopping it. Only a reply that cannot be steered (it carries images) interrupts the turn and is
delivered as a turn of its own on the *same* SDK session.

```text
runtime.sendTaskChatMessage (trpc)
   -> cline-task-session-service.sendTaskSessionInput
        prepareInputDelivery
          pending Pause marker          -> awaitCanceledTurn   (wait for the session to settle)
          recoverDroppedSteerInputs     -> re-send a steer the canceled turn threw away
          summary.state === "running"
            no images                   -> delivery "steer"    (no abort, streaming state kept)
            images                      -> interruptInFlightTurn
                                             pendingTurnCancelTaskIds.add(taskId)
                                             cline-session-runtime.abortTaskSession
                                             cline-turn-settle.waitForSettle  (onTurnSettled, 5s)
        -> push user message + emit summary
        -> steerReceiptsByTaskId: { prompt, settled }        only for delivery "steer"
        -> cline-session-runtime.sendTaskSessionInput -> ClineCore.send({ delivery })

session `ended` (a turn boundary)
   -> onTurnSettled -> recoverDroppedSteerInputs
        await every steer receipt's dispatch (the queue state is final for that prompt)
        session gone / summary interrupted   -> deliberate loss, drop the receipts
        turn still live                      -> verify at the next boundary instead
        cline-session-runtime.listSessionPendingPrompts
             receipt still queued as "steer" -> the SDK will run it as its own turn
             receipt missing                 -> dropped, dispatch it again as its own turn
```

Key invariants:

- `steer` is the SDK's own channel for this: `RuntimeHost.runTurn` enqueues the prompt and the
  agent loop consumes it via `CoreSessionConfig.consumePendingUserMessage` at the top of its next
  iteration, injecting it as a user message before the next API call. The turn survives and the
  reply cannot be dropped.
- Never send a mid-turn prompt **without** a delivery hint: for an interactive session whose agent
  cannot start a run yet, `runTurn` defaults to `queue`, and `PendingPromptsController.enqueue`
  returns silently while the session is `aborting`. That combination is what made a typed reply
  look sent and never run.
- **A resolved `send` proves nothing about a steer.** `PendingPromptsController.enqueue` refuses a
  prompt that arrives while the session is aborting without reporting it, and `abort()` calls
  `clearAborted`, which empties the whole pending queue. So a Pause taken right after a send used to
  stop the turn *and* swallow the reply while every call reported success. Only
  `listSessionPendingPrompts` (`ClineCore.pendingPrompts.list`) can say whether the SDK still holds
  a prompt — and it is decisive in both directions, because `completeInteractiveTurn` drains whatever
  is still queued as its own turn. `src/cline-sdk/cline-steer-recovery.ts` matches the receipts
  against that queue (one pending entry per receipt, so two identical replies are not collapsed).
- The recovery adds **no transcript line**: the user's bubble was already recorded when the send was
  accepted, and the reply is simply dispatched again. Receipts are dropped for a session that is
  stopped, cleared or aborted (`interrupted`), because that is a deliberate end, not a lost message.
- Steer only carries prompt text, so images still take the interrupt path.
- `ended` is a **turn** boundary for interactive sessions, not session death, and it is the only
  report that the SDK has cleared `aborting` (`completeInteractiveTurn` emits it, then clears the
  flag). The agent's own `done` / `run-finished` / `run-failed` / terminal `error` events all
  arrive first — waiting on those lets the next send race into a session that still refuses input.
- `cline-event-adapter` reports that boundary through `onTurnSettled`; never infer a turn boundary
  from `ended.payload.reason` strings.
- The runtime keeps the task→session binding (and the MCP tool bundle) across turns; only `stop`,
  `clear`, `dispose`, or a send that reports `session not found` drops it.


### Workspace state caching

`board.json`, `sessions.json` and `meta.json` are read on every websocket snapshot, every
project-count rebuild and every save, and each read validates a potentially huge board
through zod. `src/state/workspace-state.ts` caches the parsed values keyed by file
identity (inode + mtime + size), invalidates on every write and on workspace removal, and treats
the returned objects as immutable.

The git probes used while resolving a workspace are cached too: the repository info TTL
cache (`invalidateGitRepositoryInfo`) and the resolved repo path cache. `spawnSync` git
calls on the hot path were a fixed cost per user action.

Broadcasts are deduped before they reach clients: `projects_updated` by a task-count
signature and `workspace_state_updated` by workspace revision plus git state, so checkpoint churn cannot
re-send a full board that did not change.

### The persisted shape of a board and its sessions

Both files are read (and zod-validated) by both processes on every project switch, so what they hold
is part of the design, not an implementation detail.

- `src/state/session-summary-projection.ts` — pure. `projectSessionSummary` turns a *settled* entry
  (`interrupted` / `awaiting_review`, no waiting `pendingGuard`) into the shape a surface renders: the
  activity prose (`activityText`, `finalMessage`, `toolInputSummary`) is bounded to
  `SETTLED_ACTIVITY_PREVIEW_CHARS` (160) and everything else — cost, `lastLand`, `reportedGitStatus`,
  review, warning, guard, checkpoints, prongs, timing — is kept whole. A live state, and an entry
  already compact, are returned by **identity**, which is what lets the caller decide "nothing to
  write" without comparing deep values. `projectWorkspaceSessions` applies it to a whole record.
- `src/state/session-prune.ts` — pure. `pruneDeadSessionSummaries` deletes an entry whose card is on
  no board once `updatedAt` is older than `DEFAULT_SESSION_PRUNE_RETENTION_MS` (14 days,
  `KANBAN_SESSION_PRUNE_RETENTION_DAYS`). It never touches `running`/`idle`/`failed`, never a guard
  question, and never a card the board still has: a Done card's summary is *compacted*, not deleted,
  because it is what renders that card's cost and git chip.
- `src/state/card-image-store.ts` — the machine-wide content-addressed store
  (`~/.cline/kanban/card-images/<sha256>.<ext>`, `KANBAN_CARD_IMAGE_STORE_DIR`). `putCardImage` writes
  once per distinct content, `readCardImageFile` serves a key, `hydrateTaskImages` turns keys back into
  the inline shape a session start needs. A key that is not `<64 hex>.<png|jpg|gif|webp>` is not a key,
  so a ref cannot reach a path outside the store.
- `src/state/card-image-migration.ts` — pure transform + store writes: `externalizeBoardImages` replaces
  a card's inline `data` with a key (no-ops when a card has no inline image, so it is safe on every
  save).
- `src/core/task-image.ts` — the shared key grammar, the mime↔extension mapping, the route constant and
  `resolveTaskImageSrc` (store URL, else `data:` URL). The web UI imports it as `@runtime-task-image`
  (`web-ui/tsconfig.json` + `vite.config.ts` + `vitest.config.ts`).
- `src/state/workspace-state.ts` — applies both at the two write seams (`saveWorkspaceState`,
  `mutateWorkspaceState`) and returns the persisted shape, so the browser's copy stays the small one.
  `maintainWorkspaceState(workspaceId)` rewrites one project's files into that shape under its lock and
  bumps the revision only when something changed; `runWorkspaceStateMaintenance()` runs it over every
  indexed project, detached from registry startup. Its result reports bytes before/after, images moved
  and entries pruned.
- Serving: `src/server/runtime-server.ts` answers `GET /api/card-images/<ref>` with
  `Cache-Control: private, max-age=31536000, immutable` (the path *is* the content hash), behind the
  same passcode gate as the rest of `/api/`.

### Project memory

Per-project memory is stored **inside the repo** at `<repoRoot>/.kanban/`. Only distilled
memories are committed; raw history never is.

```text
session starts (task + home)
   -> resolveSessionMemoryInjection(repoPath)   global block, then <repo>/.kanban/memory.md
   -> appended to the agent's system prompt (or prompt-prefix fallback)

every finished agent turn                     (the high-signal feed)
   -> InMemoryClineMessageRepository.onTurnFinished   (hookEventName "agent_end")
   -> archiveTurnCompletion      one entry per turn, status markers stripped

Cline chat trims past 400 retained messages   (the bulk feed)
   -> InMemoryClineMessageRepository.onDiscard
   -> archiveDiscardedMessages
   -> project-memory-archive (LOCAL: ~/.cline/kanban/workspaces/<id>/archive/*.jsonl)
        append-only; the active file seals at 4 MB into <taskId>~<n>.jsonl
        and is never rewritten, truncated or deleted by a consumer

consolidation scheduler / manual job
   -> project-memory-consolidation
        reads entries past the workspace watermark (archive-state.json)
        -> runSdkOneShotCompletion (default model, via sdk-provider-boundary)
        -> writes <repo>/.kanban/memory.md (size-capped)
        -> advances the watermark; the raw history stays
   -> compaction when memory exceeds maxBytes   (automatic) / on demand (manual)
   -> project-memory-commit   one path-limited commit of memory.md for the whole pass (new commit
                              every time; it never amends), inside the base-branch sync lock
   -> memory-only-push        push Kanban's own commits, every pass (not only after a commit):
                              prepare with no lock (fetch, gates, model merge) -> land under the
                              lock: build the commit in a temporary index off origin, push it,
                              then move the checkout onto it (origin first, checkout second)

branch sync (`workspace.syncBaseBranch`) holds the same lock
   -> ahead set is all Kanban's?  -> memory-only-push, then report `memory-settled`
   -> otherwise                   -> `diverged` (the user's commits never move)
   -> a memory settle that declined names its gate (`memorySettleSkipped`) in the message

no work to do
   -> ProjectMemoryJobResult.skipped           why, so the dialog can say so
```

Memory settings are split by scope, and the UI mirrors that split:

```text
Settings -> Memory            (global, ~/.cline/kanban/memory-defaults.json)
   creation prompt / compaction prompt

Top bar brain button          (project, <repo>/.kanban/)
   ProjectMemoryDialog -> ProjectMemorySection
      memory.md content, inject / auto-consolidate / compact toggles, size budget,
      consolidate now / compact now
```

Key invariants:

- `src/memory/*` never imports `@clinebot/*`; LLM passes go through `sdk-provider-boundary.ts`.
- Injection reads the **main repo root**, not the task worktree, so worktrees always see current memory.
- `.kanban/config.json` holds **project-scoped** overrides only (toggles, size budget);
  `~/.cline/kanban/memory-defaults.json` holds the **global** prompts. A project can never pin a prompt.
- The consolidation scheduler is unref'd and best-effort; it never blocks task startup.
- Automatic memory is **committed, not just written**. `project-memory-commit` runs once per
  automatic pass and commits only `<repo>/.kanban/memory.md` (`git commit -- <path>`), tagged
  `[UPD] update project memory`, so the user's staged and unstaged work stays exactly as they
  left it. It always creates a **new** commit: it never amends. Folding a run of memory commits
  into one memory commit is the push path's job, where the `--force-with-lease` against the exact
  commit Kanban fetched proves origin's tip is still the memory commit being replaced — an amend
  in the checkout cannot prove that (a pushed memory commit looks local while the remote-tracking
  ref is stale) and rewriting a commit that is not Kanban's is how local `main` ends up forked
  from origin with a twin of a landed commit. The commit takes the base-branch sync lock, so it
  cannot race the land's fast-forward for the user's index. It skips when git is mid operation
  (`MERGE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `rebase-*`), when git ignores `.kanban/`, and
  when the file did not change; `--no-verify` keeps project hooks (test suites, linters) out of a
  background pass. Hand-edited memory (dialog, `kanban memory …`) stays a normal working-tree
  change.
- Kanban **pushes the memory commit it made**, on every pass, not only in the instant after a
  commit: a push that lost a race (a task land pushing the same branch, an offline moment) is
  retried by the next tick, and the branch sync settles a memory-only divergence before it
  reports one.
- **Origin first, the user's checkout last.** The memory landing builds its commit in a temporary
  index (`memory-push-commit.ts`: `read-tree` → `update-index` → `write-tree` → `commit-tree`),
  pushes it, and only then moves the checkout onto it with one atomic `git reset --hard` — the same
  plumbing `turn-checkpoints.ts` uses for its checkpoint commits, and the user's index and worktree
  are not touched before the push. The old order was the opposite (`reset --soft origin/<branch>`
  then `commit --amend`, then the push), so a rejected push or a runtime that died mid-way left the
  branch rewritten, the local memory commit gone and the index describing a tree no ref pointed at:
  a landed commit showing up as staged reverts, repairable only by a hand-run `git reset --hard`.
  The move is gated (the branch must be the one checked out here, and the only dirty path allowed
  is the memory file, whose merged content the commit already carries) and never forced; when it
  cannot be made the push still stands and the sync says so. The model merge runs **outside** the
  lock, because holding a repo lock across a model call is what made a land report "Could not sync
  main. Lock file is already being held"; a lock that is still busy after the retry budget is
  reported as the outcome `lock-busy`, not as a failure.
- **A declined memory landing names its gate.** `memory-push-skip.ts` owns the reason list (the
  contract's `runtimeMemoryPushSkipReasonSchema`), the wording and which reasons will not clear
  themselves; `RuntimeBaseBranchSyncResponse.memorySettleSkipped` and the memory job's
  `push.skipped` carry it to the land message, the `⇅` control's sync report and the dialog toast. While
  every gate returned `error: null`, a checkout that could never be settled looked exactly like one
  with nothing to do: the sync printed a bare "local commits that are not on origin" and
  `memory-push-retry.ts` — the short in-memory streak behind the give-up report — was reset on
  every pass, so a stuck state was silent forever. Stuck skips now count toward that streak;
  `nothing_ahead`, `user_work_ahead`, `lock_busy` and `no_base_ref` do not.
- The archive has **two feeds**, and it needs both. `onTurnFinished` appends one short entry per
  finished turn (`hookEventName: "agent_end"`, deduped against the SDK's double `run-finished` /
  `done` report) with the status-protocol trailer stripped, which is what a normal task actually
  produces; `onDiscard` only fires past 400 retained messages. Without the turn feed the archive
  stays empty and every consolidation pass is a silent no-op.
- **Automatic** compaction is gated by `maxBytes`; a **manual** compaction is not. The dialog's
  "Compact now" calls `compactProjectMemory(…, { force: true })` because a click is a request to
  condense now — the budget exists to keep the background pass cheap. A forced pass still refuses
  an empty memory (`memory_empty`) or one below `MANUAL_COMPACTION_MIN_BYTES`
  (`memory_too_small`), because those would only burn a model call.
- A pass that does no work **reports why** rather than looking dead: `ProjectMemoryJobResult.skipped`
  carries `consolidation_disabled` / `compaction_disabled` / `no_archived_history` / `memory_empty` /
  `within_size_limit` / `memory_too_small` / `empty_result`, and
  `utils/project-memory-job.ts` turns it into the dialog's message. `useProjectMemory` also toasts a
  successful pass (with the processed count) and names the job that is running, and the section
  renders `response.job` (background pass running / last error) so an automatic pass is visible too.

- The raw archive is **permanent**. A pass never deletes what it read: it advances a watermark
  (`archive-state.json`, `{ file, entries }` per task) instead, so the same files can feed a second
  consumer and stay an audit and search trail. Rotation (seal at 4 MB into `<taskId>~<n>.jsonl`) is
  what makes a watermark sound — truncating a file would shift every entry index.
- A watermark pointing into a file that no longer exists (an explicit prune) resets to the oldest
  surviving file. The consolidation prompt merges duplicates, so the worst case is one redundant
  model call, never a lost fact — `memory.md` already holds the distillation.

### Global memory

Machine-wide memory lives at `~/.cline/kanban/global-memory.md` and is **never committed**: it
describes this machine and this Kanban install, so it has no repository to belong to. It carries
three things — project shorthands, cross-project relations, and this-machine/Kanban facts.

```text
session start (task + home)
   -> resolveSessionMemoryInjection(repoPath)      one block, never half of it
        resolveGlobalMemoryInjection   live index -> project table, then the notes
        resolveProjectMemoryInjection  <repo>/.kanban/memory.md

global-memory.md
   ## Project shorthands    | CBM | casabot-manager |    parsed, never rendered verbatim
   everything else          the block's notes, bounded by the configured budget
```

Key invariants:

- **Identity is derived, knowledge is curated.** A project's id, folder name and path are read from
  `~/.cline/kanban/workspaces/index.json` on every render, so a stored path can never go stale; only
  the shorthand table and the prose live in the file. A shorthand cannot be derived from a folder
  name, so it is learned from the user and never guessed.
- A shorthand is used only when the **live index confirms it**: a row naming an unregistered project
  is dropped, and a shorthand claimed by two projects is dropped from both. Ambiguity fails closed —
  guessing would point the agent at the wrong repository.
- The block is bounded by `maxBytes` (default 8 KB, `global-memory.json`, 1 KB–512 KB). The project
  table is measured first and may take at most `PROJECT_TABLE_BUDGET_RATIO` (60 %); the notes get
  what is left and are truncated, so a large machine cannot squeeze them out of the block.
- A registered project whose directory is missing is marked `[missing]` rather than dropped: an
  unmounted volume must not read as "no such project", and the agent is told to verify the path.
- The block lands in the **system prompt** at session start, so no transcript stripper has to know
  about it and it never becomes a chat message, a card title or a git artifact.
- `global-memory.md` is written by several task agents at once, so every write is atomic and locked
  (`lockedFileSystem`); the block itself is read fresh per session start.

Write surface — the block teaches these, so an agent records what it learns without a UI action:

```text
kanban memory alias <project> <shorthand>   resolve a name/id/path, then edit ONE table row
kanban memory alias --remove <shorthand>
kanban memory global append "<fact>"        append a bullet to the file
kanban memory global show|set|clear         the document itself
kanban memory projects                      shorthand/name/path table (+ rendered block size)
memory.global.{get,save,append,saveSettings,setShorthand,removeShorthand}   (tRPC, unscoped)
```

Key invariants:

- The API and the CLI edit **one table row**, never rewrite the file: `global-memory-shorthands.ts`
  is a pure markdown transform, and the store runs it as a locked read-modify-write.
- A shorthand that already names a *different* project is a **conflict**, not an update. Re-pointing
  `CBM` silently would make the block wrong for the project that used to own it, so nothing applies
  it: `setShorthand` returns `{ ok: false, conflict: { shorthand, previousProject } }` and the
  settings UI asks before re-sending with `force` (`--force` on the CLI).
- **The rule is enforced on the way in as well.** `global-memory-shorthand-rules.ts` owns
  `isValidShorthand` (1–16 characters, letters/digits/dot/dash/underscore, starting with a letter or
  digit) and `SHORTHAND_RULE_TEXT`. `parseShorthandTable` skips rows it cannot read, so a writer that
  accepted one would leave a row in the file that every surface ignores — a 200 response and a list
  that never changes. The zod request, `upsertGlobalShorthand` and the editor all use that one module
  (the browser imports it through the `@runtime-global-memory-shorthand-rules` value alias).
- `memory.global.*` are plain `t.procedure`s like the memory prompts: machine-wide state has no
  workspace to scope it to. The response carries `injectedBytes` (the rendered block size), because
  that is the number that answers "how much of my context is this costing".
- The CLI is file-plus-index only, so it works in any directory and needs no running runtime — which
  is what lets an agent inside a task worktree record a fact immediately.

### Archive management

Permanence needs a way out, so the archive has an inspection and housekeeping surface. It is
destructive, so every operation plans first and only acts on an explicit confirmation.

```text
kanban memory archive stats|list|export      what is stored, per workspace/task/file
kanban memory archive prune --older-than N   delete SEALED files whose newest entry is old
                                [--yes]      (without --yes: print the plan)

kanban memory archive compact --older-than N  replace a contiguous old range with ONE digest entry
                                [--yes]

~/.cline/kanban/archive-policy.json          { enabled, runIntervalHours, compactOlderThanDays,
                                               pruneOlderThanDays }  -- ships disabled
kanban memory archive housekeeping [--yes]    apply the policy (compaction, then pruning)
```

Key invariants:

- A prune deletes **whole sealed files**; it never rewrites one. A rewritten file invalidates the
  `{ file, entries }` watermark a consumer holds, so a file that straddles the cutoff is kept whole
  and reported as `straddling` instead of being cut in half. The active file is never a candidate.
- A digest **takes the lowest seal index of the range it replaces**, so read order (index ascending,
  active last) still holds. Only a *contiguous* run from the oldest sealed file may be digested;
  stopping at the first file that does not qualify is what keeps the digest from sorting between
  entries it does not cover.
- A digest inherits the range's **newest** timestamp. Compaction therefore keeps a summarised window
  and an age-based prune retires it on the same schedule as the entries it replaced — the layering is
  deliberate, not an oversight.
- Deleting or replacing files drops the affected task's watermark (`removeArchiveWatermarks`), so the
  next consolidation re-reads from the oldest surviving file and the merge prompt dedupes.
- The policy ships **disabled**, and a disabled policy reports `policy_disabled` rather than silently
  doing nothing. When it is enabled, the memory scheduler runs it at most once per
  `runIntervalHours` (see *Global memory pass* below); Settings -> Memory also renders the stats and
  a preview-then-apply pair for both actions.

### Global memory pass & team rules

```text
5-minute scheduler tick   (memory/project-memory-scheduler.ts, unref'd)
   -> project passes per managed workspace   (archive -> <repo>/.kanban/memory.md)
   -> consolidateGlobalMemory
        reads every project memory whose mtime/size changed   (global-memory-state.json)
        -> runSdkOneShotCompletion (default model, sdk-provider-boundary)
        -> writes ~/.cline/kanban/global-memory.md (budget-bounded)
        -> then compaction when it exceeds maxBytes (best effort)
   -> archive housekeeping, only when archive-policy.json is enabled

Settings -> Memory
   GlobalMemorySection    content, toggles, budget + rendered-size readout,
                          consolidate/compact, distill proposal -> append
     GlobalMemoryShorthandEditor           teach/remove a row, inline rule hint, preselected project
     GlobalMemoryShorthandConflictDialog   confirms a re-point before sending force
   ArchiveSection         stats, policy, preview -> apply for prune and compact
   MemoryPromptsSection   five prompts: project + global creation/compaction, archive digest
```

Key invariants:

- The pass reads **project memories, never the archives**: they are already distilled, they are the
  portable artefact, and the project pass owns and consumes the archive. This is also what makes the
  pass cheap — a tick with nothing new is one `stat` per project and no model call (`unchanged_inputs`).
- The per-project watermark is `{ mtime, bytes }` of `.kanban/memory.md` in
  `~/.cline/kanban/global-memory-state.json`. Anything else (archive offsets, entry counts) would
  drift as soon as the project pass rewrote a memory file.
- An LLM may rewrite `global-memory.md` but may **not** delete a shorthand row: the pass and the
  compaction both refuse such a rewrite (`shorthand_table_lost`) and keep the old file.
- `memory.global.distill` only ever returns a **proposal** (`files` etc. are excluded by the prompt: no
  machine paths, no shorthands, no credential locations). Writing it into a committed `.clinerules` is
  a separate explicit call (`memory.global.appendRules`), because a rule changes how every agent
  behaves in a published repository. That asymmetry is deliberate: memory is automatic, rules are not.
- Both prompts live in `memory-defaults.json` next to the project ones, so Settings -> Memory edits one
  place and no project can pin a prompt.

### Task status protocol & auto-continue

A finished agent turn and an out-of-turn agent look identical from the outside: the session just
stops producing output. So every task agent is asked to close each turn with a `GIT_STATUS:` line
(is the work committed / pushed?) and a `KANBAN_STATUS:` line (is anything left to do?). Kanban
decides from the second marker whether another nudge is worth it and renders the first as a card
badge.

```text
runtime-api.startTaskSession
   -> resolveTaskSessionPrompt        task sessions get the block, home sidebar sessions do not
   -> agent prompt: "# Task status protocol" + <task prompt>    (user request last)

Cline session / Kiro adapter
   -> buildPlanModePrompt             plan mode wraps that in the preamble (prompts/plan-mode-prompt.ts)

user message in the transcript
   -> stripTaskStatusProtocol + stripPlanModePrompt              only what the user typed

any agent message
   -> task-status-marker              one trailer-line scanner feeds both readers
        parseTaskStatusMarker         complete | partial | blocked | null
        parseGitStatusMarker          uncommitted | committed | pushed | null
                                      (turn end) -> summary.reportedGitStatus
                                                    summary.reportedKanbanStatus
                                                    summary.planOnlyTurn
                                                    -> card git badge / auto-continue pill

runtimeStateHub.onTaskSessionSummary     every summary of every tracked owner, all projects
   -> auto-continue-scheduler            the trigger (src/auto-continue/)
        auto-continue-turn-tracker       one judgement per settled turn between two `running`
                                         summaries; a settled turn it never saw running is adopted;
                                         queuedTurnAt / pendingGuard mark a turn as spoken for, and
                                         a `turn_canceled` turn is a deliberate stop
        auto-continue-task-lookup        the card's title + prompt + column (in_progress | review),
                                         read from the cached board, once per judged turn
        -> auto-continue-evaluate-handler   the summary is read from the owner, never from a caller;
                                            records the decision either way, with its inputs
                                            -> recordAutoContinueDecision -> summary.lastAutoContinueDecision
                                               (marker, sessionState, planOnlyTurn, nudgesUsed,
                                                nudgeBudget, judgeScore, delivery, error)
        -> deliver: sendTaskSessionInput(origin "auto_continue") | paste-then-Enter for a PTY agent
        -> markAutoContinueDelivery        delivery = sent | failed (+ deliveryError) on that decision

runtime.evaluateAutoContinue
   -> auto-continue-evaluate-handler   the same decision path, exposed for any other caller

runtime.acknowledgeAutoContinueNudge
   -> markAutoContinueDelivery         the same delivery write, exposed for any other caller

runtime.getAutoContinueDiagnostics
   -> auto-continue-diagnostics        pure aggregate over both owners' listSummaries()
                                       -> decisions / nudges / stops / judge failures / last error

decideAutoContinue(input)   (pure; the runtime reaches it through evaluateAutoContinue)
   enabled -> cancelled -> provenance -> plan mode -> session state
   marker complete | blocked | missing      -> stop
   partial -> detectDecisionRequest?         -> stop (awaiting_decision)
           -> checkpoint made progress? -> nudge budget? -> continue
                                   |
                                   v  (tier 1, only on survivors)
                       auto-continue-judge-factory -> jev-auto-continue-judge
                          two `noul`: "is the task finished?" + "is the agent waiting on the user?"
                          POST openrouter.ai/api/alpha/decisions  (~typesafe/jev-latest)
                            or api.typesafe.ai/v1/systemone       (jev-latest)
                          P(needs decision) >= threshold -> stop (awaiting_decision)
                           P(finished) >= threshold -> stop; else continue
                          refusal / no answer / error -> stop (+ structured error)
                          P(finished) -> AutoContinueJudgement.score -> judgeScore
                          usage.cost  -> AutoContinueJudgement.costUsd
```

Key invariants:

- `decide-auto-continue.ts` is **pure**: no session access, no LLM, no Kanban state, so the whole
  decision table is unit-tested. LLM opinion belongs behind `AutoContinueJudge`
  (`auto-continue-judge.ts`) and may only ever narrow a `continue` into a `stop`.
- Missing marker **fails closed**. An agent that ignores the protocol is never nudged, which is
  what stops a chatty agent from looping forever.
- `KANBAN_STATUS` is the other half of the protocol and is also **advisory**: it is the agent's
  claim, parsed in the same turn-end patch and stored as
  `RuntimeTaskSessionSummary.reportedKanbanStatus`. It exists because the transcript hides the
  trailer, so without it nothing in the UI can say what the agent reported — while the auto-continue
  decision is what actually acts on it.
- A **stop is recorded just as deliberately as a nudge**. `auto-continue-evaluate-handler.ts` owns the
  runtime half (build the judge, read the summary itself rather than trusting the browser's copy,
  record the outcome) and writes `lastAutoContinueDecision` through
  `recordAutoContinueDecision` (`auto-continue-record.ts`), which keeps the count/cost accumulation
  but stamps the reason for every outcome — `continue` or `stop`, and a failed evaluation too. A
  decision nobody can see is indistinguishable from a loop that never ran.
- The recorded decision carries **its inputs**, not just its verdict: the agent's marker, the session
  state, `planOnlyTurn`, `nudgesUsed`/`nudgeBudget`, Jev's `judgeScore`, and a structured `error` when
  the judge could not be reached. That is what lets the UI explain a stop without replaying the turn.
- The decision reads the **runtime summary's** final message, falling back to the browser's copy. The
  browser snapshot can lag behind a newer turn; the summary is the text the runtime actually saw.
- A judge transport failure **fails closed and stays visible**: `evaluateAutoContinue` returns
  `stop: "judge_failed: …"` *and* the message as `AutoContinueDecisionSummary.error`. A blocked
  provider, an expired key or a rate limit therefore shows up in the composer and in Settings instead
  of looking like an idle loop.
- A nudge is recorded before it is sent, so `acknowledgeAutoContinueNudge` reports delivery back
  (`markAutoContinueDelivery` → `delivery: sent | failed` with `deliveryError`). A late ack carries
  the decision's `at` and is ignored when a newer decision already replaced it.
- The `judgeConfirmationEnabled` setting is the judge-outage escape hatch: off means tier 0 (the
  agent's own report) is the only gate. It does not let a judged turn through — the judge is simply
  not consulted.
- The **column gate** in `auto-continue-task-lookup.ts` accepts `in_progress` **and** `review`. A
  native Cline turn ends in `awaiting_review`, and the board moves such a card from `in_progress` to
  `review` on that state — so gating on `in_progress` alone meant a task could only ever be nudged on
  its very first finished turn.
- `planMode` for a nudge comes from the **session** (`mode === "plan"`, or `planOnlyTurn` for the
  plan-only launch turn the adapter publishes), never from the card's `startInPlanMode`. That flag is
  a launch preference that outlives the plan turn, so reading it suppressed every later turn of every
  plan-first card.
- `auto-continue-turn-tracker.ts` identifies a turn as **the settled stretch between two `running`
  summaries**, never by `state:updatedAt`: recording a decision patches the summary, and every patch
  moves `updatedAt`, so a timestamp key re-opened a turn that had just been judged. A settled summary
  is judged once however often it is re-emitted, and the next judgement waits for the session to run
  again. A settled turn the runtime never saw running (a restart, a restore from Done) is **adopted**
  — nothing is sent — which keeps a restart from re-nudging every `partial` task.
- A settled turn another feature already claimed is never nudged: `queuedTurnAt` (the composer's
  queued turn, dispatched by the session service at the turn boundary) and `pendingGuard` (a turn
  guard waiting for the user) both mark it spoken for. The turn is still recorded as handled, so a
  later turn is judged normally.
- A turn the user **stopped** is a deliberate end: Pause, Stop and an interrupting reply settle to
  `idle` with `latestHookActivity.hookEventName === "turn_canceled"`, and nudging one would restart
  the turn the user just ended. The tracker filters those out with the same "handled" rule.
- `GIT_STATUS` is the git half of the protocol and is **advisory only**: it never feeds a
  decision. `cline-event-adapter` parses it once when a turn ends and stores it on
  `RuntimeTaskSessionSummary.reportedGitStatus`, so the card reads one field instead of re-parsing
  every transcript on render; the last turn's report replaces the previous one, and a turn that
  reports nothing clears it. It is the agent's claim, not a git probe — the card chip
  (`components/shared/git-status-pill.tsx`) says so in its tooltip, and PTY agents never produce one
  because they have no final message to parse.
- A report is only a **trailer line**: the scanner in `task-status-marker.ts` requires the marker to
  start its line (indentation and a list bullet are tolerated), cuts the value where the other
  marker begins, and ignores fenced code blocks. Agents paraphrase the protocol back at the user, so
  a `GIT_STATUS: pushed` quoted mid-sentence or inside a code fence is a description of the
  protocol, not a claim. The block ships placeholders (`<uncommitted|committed|pushed>`) rather than
  sample values for the same reason: an agent that repeats the example cannot look like it
  pushed anything.
- A plan turn **never claims** a git state. `cline-task-session-service` marks the launch
  turn of a "plan first" card (`planOnlyTurnTaskIds`, cleared as soon as a later turn of its own is
  dispatched — a steered reply stays part of the running turn), and `cline-event-adapter` records no
  `reportedGitStatus` for that turn or for a `mode: "plan"` session: those turns are told not to
  modify files, so there is nothing to commit or push.
- Neither the protocol block nor the plan-mode preamble is **shown in a chat message**:
  `cline-chat-message-item` renders a user message as
  `stripTaskStatusProtocol(stripPlanModePrompt(content))` and an assistant message through
  `stripTaskStatusMarkers` (which drops the `GIT_STATUS:` / `KANBAN_STATUS:` trailer lines). The
  stored messages stay faithful, so auto-continue still reads the raw text; a rehydrated
  transcript carries the scaffolding because the SDK persists the prompt it was handed. The web-ui
  pulls all three helpers through the `@runtime-task-status-marker` and
  `@runtime-plan-mode-prompt` aliases, which have to be declared in `web-ui/tsconfig.json`,
  `vite.config.ts` **and** `vitest.config.ts` — a value import is not erased like the type-only
  `@runtime-contract` one, so tsconfig paths alone are not enough.
- The block is prepended at the session start boundary, so the Cline SDK and PTY paths share it,
  and the user's own request stays the last thing the agent reads. Home sidebar sessions reuse
  that handler and are deliberately excluded, and the card's own `prompt`/derived title are left
  untouched.
- `prependTaskStatusProtocol` is idempotent; re-sends and trash restores never stack duplicate
  blocks.
- A turn that produced no new checkpoint (the same **tree OID** as the previous one) counts as
  stalled and stops the loop even when the agent claims `partial`. Checkpoint *commits* are always
  distinct (turn number + committer time), so comparing them would make the gate dead code.
- A turn that stopped to **ask the user for a decision** is never nudged, whatever marker it reported. Two layers agree on one reason, `awaiting_decision`: `decision-request-detector.ts` (pure, conservative — a list of questions, or a single closing either/or question; a runaway prose heuristic here would make nudging useless, so it fires only on those shapes) and a second Jev `noul` ("is the agent waiting on the user?") whose P is thresholded with the same `finishedThreshold`. The first is a tier-0 gate, the second a judge verdict mapped in `auto-continue-service.ts`; a `refusal`/missing closing answer on the decision question is "no opinion" and the finished verdict decides. The protocol block also asks the agent to report `blocked` for a decision request, so the common case never reaches either net.
- Tier 1 is a **probability decision**, not a chat completion: `decisions-client.ts` posts the
  documented Decisions envelope and `jev-auto-continue-judge.ts` thresholds two `noul` questions in
  the one call — `P(finished)` and `P(awaiting decision)` — reusing the same `finishedThreshold`. A
  `refusal` answer, a missing answer or an unrecognised response shape all resolve to "do not
  nudge"; the client never guesses at an alpha shape. A `refusal` on the decision question alone is
  "no opinion" and the finished verdict still decides.
- Two providers share that envelope: OpenRouter's alpha proxy (`openrouter.ai/api/alpha/decisions`,
  model `~typesafe/jev-latest`, accepts `session_id`) and TypeSafe's direct System One API
  (`api.typesafe.ai/v1/systemone`, model `jev-latest`, no `session_id`). `decisions-provider.ts`
  owns the endpoints, env vars and per-provider model normalization;
  `auto-continue-judge-factory.ts` picks the profile and builds the client.
- The judge's `usage.cost` rides back on `AutoContinueJudgement.costUsd`, so judge spend is
  reportable alongside the session cost readout without a pricing table.
- Settings live in `~/.cline/kanban/auto-continue.json` (`auto-continue-settings.ts`), not in
  `runtime-config.ts`, and ship disabled. `KANBAN_AUTO_CONTINUE_SETTINGS_PATH` overrides the path.
  They include `judgeConfirmationEnabled` (default `true`) and the finished threshold; the Settings
  panel words the threshold as "stop only when P(finished) is at least", because a *higher* value
  means more nudges, and offers `0.5 / 0.7 / 0.9` presets.
- Key resolution is provider-aware: OpenRouter uses the saved key, then `OPENROUTER_API_KEY`, then
  the main Cline provider's key when that connection is OpenRouter (`getSharedOpenRouterApiKey`).
  TypeSafe uses only its own key or `TYPESAFE_API_KEY`.
- Decisions are evaluated **runtime-side** (`evaluateAutoContinue`, which reads the session summary
  itself), so no key reaches the browser: the settings response reports
  `openRouterApiKeyConfigured`, `openRouterApiKeyShared` and `typeSafeApiKeyConfigured`, and the
  evaluate response hands back the nudge `prompt` for the caller to send.
- Runtime wiring: `runtime-server.ts` subscribes `auto-continue-scheduler.ts` to
  `runtimeStateHub.onTaskSessionSummary`, so every project's settled turns are judged whichever one
  the browser streams (see the flow above). A nudge is delivered with
  `sendTaskSessionInput(..., "auto_continue")` — recorded by the Cline service as a `"system"` note,
  so it never appears as a user message — or as the paste-then-Enter pair for a PTY agent, and the
  delivery result is written back with `markAutoContinueDelivery`. The web UI holds no trigger: the
  card and composer badges read the recorded decision from the summary. Settings live in
  Settings → Auto-continue (`components/shared/auto-continue-section.tsx`, with the provider selector
  and key fields in `auto-continue-provider-fields.tsx`, the judge toggle and threshold presets in
  the section, and the activity block in `auto-continue-health.tsx`); API keys are write-only.
- The settings are shared by **one store**: `stores/auto-continue-settings-store.ts` (a cached
  snapshot plus subscribers, consumed through `useSyncExternalStore` by the settings panel). Per-hook
  `useState` meant enabling the feature in Settings never reached the panel's own sections until a
  reload, and the runtime reads the settings file on every judged turn, so the switch needs no
  restart for the loop itself.
- The readout is `components/shared/auto-continue-pill.tsx`, driven by
  `utils/auto-continue.ts::resolveAutoContinueDisplay`, and it has three states: a muted
  `Nudges off` while the user's own per-task switch is on, an amber `Auto-continue ×N` once Kanban
  nudged, and a red `Nudge failed` when the loop meant to act and could not
  (`resolveAutoContinueError` — a `evaluate_failed` / `judge_failed: …` `error`, or a
  `delivery: "failed"`). A clean stop renders **nothing** on either surface: the agent reported
  `complete` / `blocked`, reported no marker at all (`missing_status`), plan mode, a judge verdict, a
  spent budget. The record behind it still covers every outcome, and Settings → Auto-continue →
  Activity is where "how often does the loop stop?" is answered. The composer's
  `components/detail-panels/auto-continue-diagnostics.tsx` shows the same states in the same box and
  adds a popover with the full decision lines from `describeAutoContinueDecision` (claim, reason,
  judge score, delivery, error) plus the switch. Both take their geometry from
  `components/ui/pill.tsx` (`PILL_BASE_CLASS`), the same box as `TaskCostPill` — a chip is never
  allowed its own height, because the composer footer aligns on one `items-end` baseline.
- The per-task switch is `RuntimeTaskSessionSummary.autoContinueDisabled`, set from that popover
  (`runtime.setTaskAutoContinueDisabled` → `ClineTaskSessionService` / `SessionManager`
  `setAutoContinueDisabled`). It lives on the summary rather than in the browser or on the card
  because it is a **standing instruction**: it has to survive a reload, a second browser, a runtime
  restart and a summary rebuild (`session-summary-carry.ts` carries it). Two enforcement points, on
  purpose — the scheduler's turn tracker skips the task (no decision call, no judge call) and tier 0
  stops with `disabled_by_user` ahead of every heuristic, so a second browser cannot restart a loop
  the user stopped. The muted chip stays visible so the switch can be found and undone; re-enabling
  applies from the **next** finished turn, because the turn the user vetoed is marked handled.

### Skills (reusable instruction sets)

A skill is a folder with a `SKILL.md` (YAML frontmatter `name` + `description`, then Markdown
instructions). The Cline runtime already discovers them, exposes them as `/slug` commands and, when
`configExtensions: ["skills"]` is passed, registers its own `skills` tool — so Kanban adds no new
format, only authoring, application and portability.

```text
~/.cline/skills/<slug>/SKILL.md            global (default; machine-local, never committed)
<repo>/.clinerules/skills/<slug>/SKILL.md  project (committed with the repo)
<repo>/.agents/skills, ~/Documents/Cline/skills   listed read-only (runtime scans them too)

writeWorkspaceSkill (cline-skills.ts)
   roots from resolveSkillsConfigSearchPaths (skill-paths.ts derives both writable ones)
   slug from the name (Agent Skills rules), frontmatter rendered, parsed back by the SDK
   rename = new directory + old removed; anything outside the two roots is refused

runtime.skills.{list,get,save,remove}      (trpc/skills-api.ts; every mutation returns the list)
kanban skill list|show|promote             (commands/skill.ts — file-level, no runtime)
skill_create                               (skill-create-tool.ts, extraTools for every session)

launch turn
   card.skillId -> resolveSkillForLaunch (worktree, then repo)
      -> resolveTaskSessionPrompt: protocol -> skill block -> user request
      -> transcript strips the block (prompts/task-skill-prompt.ts)

session context (both session paths)
   resolveSessionContextInjection = memory block + skills index
      -> listWorkspaceSkills(cwd, then repo) -> renderSkillsIndexBlock (grouped, budgeted)

portability
   PromoteSkillDialog action -> Backlog task with a fixed brief
      -> kanban skill promote <slug>  copies the skill + rewrites the doc index block
         (skills-doc-index.ts, <!-- kanban:skills:start/end -->, idempotent)
      -> task_land commits and pushes it
```

Key invariants:

- **The runtime is the authority on where a skill lives.** `skill-paths.ts` derives both writable
  roots from `resolveSkillsConfigSearchPaths`, and a test asserts membership — an SDK upgrade that
  moves a directory fails the suite instead of orphaning every skill.
- **Global is the default** when creating a skill (UI and tool). A project skill is an explicit
  choice: it is committed, and promoting one also names it in the project's agent docs so Codex,
  Copilot, Claude Code and friends can find it. `resolveSkillsDocTarget` prefers `AGENTS.md`, then
  `CLAUDE.md`, then `LLM_RULES.md`, and the block between markers is rewritten in place.
- **The card stores a reference, never the body** (`skillId` + a `skillName` snapshot). The body is
  resolved at launch, so editing a skill improves the next run and `board.json` stays small.
- **The launch block is deterministic**: a picked skill is inlined at the one prompt seam both the
  Cline session and the PTY adapters use — it never depends on the agent deciding to load it. The
  user's request stays the last thing in the prompt, and the block is delimited so the transcript
  can strip it.
- **The agent can also load a skill ad hoc**: the runtime's `skills` tool (its description carries
  the available names) plus Kanban's index block, which lists names, descriptions and
  `SKILL.md` paths (an agent with file reads needs no tool). The index is budgeted and skips
  disabled skills; a session with no skills gets no block at all.
- **A deleted skill never breaks a launch**: the turn starts without it and the log says why; the
  card and the detail picker still name it, marked missing.
- **`skill_create` writes into the task worktree** for `scope: project`, so the skill lands with the
  task's own commit; `scope: global` writes the machine-local root. Nothing outside the two roots is
  ever written, and an overwrite of a different skill needs `overwrite: true`.
- **Promotion is a task, not a runtime write into the checkout**: the UI files a Backlog card whose
  brief runs `kanban skill promote` and lands. The command itself is idempotent
  (`already_present`), so re-running it is harmless.

## Web UI (`web-ui/src/`)

| Path | Responsibility |
| --- | --- |
| `App.tsx` | composition root (hooks → surfaces) |
| `hooks/` | domain logic (navigation, sessions, chat, git actions, terminals) |
| `components/` | rendering; `ui/` holds Button/Dialog/Tooltip/etc primitives, `shared/` holds cross-surface pieces |
| `runtime/` | tRPC client, state-stream hook + reducer, workspace/config queries |
| `stores/` | module-level external stores consumed with `useSyncExternalStore` (per-project board/session cache, chat deltas, loaded transcripts, settings, handoff status) |
| `terminal/`, `resize/`, `telemetry/`, `utils/` | cross-cutting helpers |

### Card git state

One `GIT_STATUS` report drives three signals on the board card, so an idle-looking card still says
whether its work has been committed or pushed. The `committed` / `pushed` chip sits next to the
cost pill in the card's bottom-right corner group, with the auto-continue badge to its left; the
`uncommitted` state is carried by the buttons and the accent instead, which keeps the corner quiet
for the case that actually needs action.

```text
summary.reportedGitStatus
   uncommitted  -> Commit + Push / Open PR buttons + blue accent, no corner chip
   committed    -> "✓"  corner mark + green accent, prompt buttons retired
   pushed       -> "✓✓" corner mark + green accent, prompt buttons retired
   null (never reported: PTY agents, older sessions)
                -> worktree heuristic (review column + changedFiles > 0) + neutral accent
```

Key invariants:

- The in-progress spinner means **"an agent is working"**, not "this card is in this column".
  A card that survived a restart sits in `in_progress` with nothing running, so it renders a
  muted `CirclePause` (tooltip: reopen the task to resume) instead of a spinner that would never
  stop.
- The card's Commit + Push / Open PR visibility comes from `reportedGitStatus`, **not** from
  `changedFiles`: a pushed card keeps its dirty worktree (later edits) without re-offering the
  prompts. The detail action row (`task-action-row.tsx`) stays un-gated — a commit can come from
  the CLI or a hand-typed turn.
- `GitStatusPill` renders nothing for `uncommitted` / unknown on purpose; if you add a second
  surface for it, keep the chip's "one check = committed, two = pushed" reading.
- The chip is **only the checks**: no label, no border, no background, bigger glyphs than the text
  it sits near. The two checks share one gap-free group, so `✓✓` reads as a single mark.
- Its colour is a translucent green (`text-status-green/60`), not a solid token: composited over the
  surface it goes darker in the dark theme and lighter in the light theme, which is the muted
  reading in both. A solid token would need a per-theme override.
- The card corner and the chat composer row align their children with `items-end`, so every corner
  pill shares one bottom baseline. The corner reads `auto-continue badge | ✓✓ | task total`: the
  badge is the short form (`×N` rather than `Auto-continue ×N`, the full wording stays in its
  tooltip) so it does not crowd out the marks beside it, and it renders with `overlay` — an opaque
  `bg-surface-1` fill — because the group hovers over the worktree line and the warning tone's 10 %
  tint would otherwise let that text show through. The git chip is deliberately shorter than the
  bordered cost pill; every chip built from `ui/pill.tsx` (cost, auto-continue) is the same box, so a
  new one must not
  carry its own height outside that primitive's two sizes (`default` ≈22 px, `compact` `h-6`), and
  never reintroduce a `top-[…]` nudge to fake a centre alignment. In the composer footer the model
  chip, the cost pill (`TaskCostPill size="compact"`), `ClineContextUsageMeter` and
  `ClineOutputRateMeter` all occupy the `h-6` control height (`CLINE_METER_BOX_CLASS`; `compact`
  matches it because the pill's border alone offsets the text on a 22 px box), so their bottom edges
  and their text centres line up; the chip's wrapper is a **flex** row because an inline-flex button
  inside a block wrapper adds baseline strut under itself and lifts the chip off that shared line.
  The pill is the chip's immediate neighbour — model and spend read together — and carries no extra
  margin, so the row's `gap-2` holds it closer to the chip than the meters' `ml-*` holds them to it.
  The footer's right-hand action cluster carries no `ml-auto`: one `mx-auto` divider between the
  readouts and the controls splits the free space equally, so the row reads `readouts | actions`
  with the separator in the middle.
- A chip can only come from a genuine report: see the protocol section — only a trailer line counts
  (quoted or fenced mentions do not), and a plan turn records no claim at all. A card showing
  `git ✓✓` therefore means some turn claimed it pushed, not that git was probed.
- The accent lives on the card's inner div (`gitAccentClass`), and hover no longer rewrites the
  border, otherwise the state colour would disappear on mouse-over.

### Worktree base ref

A task's worktree is `git worktree add --detach`, so the checkout itself has no branch name: without
a separate label every surface would report a bare commit hash and the branch picked in the new-task
dialog would vanish the moment the task starts. `components/shared/base-ref-label.tsx`
(`BaseRefLabel`) renders that branch from `card.baseRef`, which is the stored creation/landing target
and already reaches the browser on the card and in the workspace metadata stream.

```text
card.baseRef
  -> board card        path  <glyph> <baseRef>  @<head>  (n files +a -d)
                       (a card with no worktree line — backlog, or a Done card whose project path
                        is unknown — gets a compact muted base-ref row instead)
  -> top bar           <branch or short head> (n files +a -d)  on <baseRef>
                       (desktop only; the card covers mobile)
```

Key invariants:

- The base ref is **added to** the worktree's own ref, never a replacement for it: the detached head
  is what the worktree sits at, the base ref is where its work is meant to land.
- It is a static string on the card, so the badge needs no fetch and no per-card subscription. Do not
  turn it into a query — cards must stay O(1) in card count.
- It is the *stored selection*, not a verified git fact: editing `baseRef` does not rebuild the
  worktree, and `kanban task land` pushes to the workspace's current branch. Resolving it against
  `origin/<baseRef>` is a separate, still-open item.
- The label explains itself with a native `title`, not the Radix tooltip, so it renders in any row
  (card body, top-bar cluster) without a `TooltipProvider`. Keep the ref as plain, selectable text:
  people copy branch names out of it.

### Default base ref for new tasks

The new-task dialog's "Worktree base ref" picker owns both jobs: the ref this task starts from, and
— through the **"Set as default"** checkbox beside it (on by default) — the **project** default that
preselects every later task. There is no separate default picker.

```text
runtime config `defaultBaseRef`   (~/.cline/kanban/projects/<id>/config.json, machine-local)
  -> App (useDefaultTaskBaseRef)  one owner: value + save + refresh
  -> useTaskBranchOptions         the stored ref when the repo still has that branch,
                                  else the checkout's current branch
  -> new-task dialog              preselects `defaultTaskBranchRef`
       BranchSelectDropdown       onBranchRefChange -> handleNewTaskBranchRefChange
       "Set as default" box       checked -> setNewTaskBranchRef + setDefaultBaseRef(value)
                                  unchecked -> one-off, nothing stored
       DefaultBaseRefWarning      names a stored default the repo no longer has
```

Key invariants:

- It is machine-local project config, written through `runtime.saveConfig` →
  `updateRuntimeConfig(workspacePath, …)`. It must **never** be written into the committed
  `<repo>/.kanban/config.json`: a dirty file in the user's checkout blocks base-branch fast-forwards.
- The card's own landing ref stays on the card and the top bar; the dialog's picker is where a new
  task's ref — and, with the box checked, the default — is chosen.
- A branch can be deleted or renamed upstream, so a stored default can outlive it. The runtime drops a
  value git would refuse (`normalizeDefaultBaseRef`), `useTaskBranchOptions` refuses to preselect a ref
  the repository no longer has, and `components/shared/default-base-ref-warning.tsx` (rendered under
  the dialog's picker) names the missing branch and the fallback in use. Never hand
  `git worktree add` a ref that is not in `git.branches`.
- The box is remembered in `localStorage` (`LocalStorageKey.TaskSetAsDefaultBaseRef`, default `true`)
  and defaults to checked, so the usual flow ("pick a branch, create the task") also sets the
  default. Unchecking it makes the pick one-off; checking it saves the currently picked branch.
  `App` wraps the two callbacks (`handleNewTaskBranchRefChange`,
  `handleNewTaskSetAsDefaultBaseRefChange`) — the dialog itself never saves.
- `use-task-editor` resets the selection to the default each time the composer opens, so an
  unchecked one-off never leaks into the next task.

### Project sidebar

`components/project-navigation-panel.tsx` is the sidebar shell (width drag, collapse, sections).
Its dismissible support cards live in `components/project-navigation-support-cards.tsx` and are
controlled from the shell, because one restore affordance has to flip both of them back on.

```text
hooks/use-project-navigation-support-cards
  dismissedCards  -> betaNotice / shortcuts visibility (localStorage-backed)
  hiddenCardIds   -> drives RestoreSupportCardsButton
  dismissCard / restoreCards
ProjectNavigationPanel
  Add Project row             -> above the scrollable project list, not its last row
  ShortcutsCard               -> isDismissed / onDismiss
  ProjectSupportFooter        -> beta notice, isDismissed / onDismiss
  RestoreSupportCardsButton   -> pinned last, only while something is hidden
  sortedProjects              -> utils/project-order.sortProjectsByName (name asc, path tiebreak)
```

Key invariants:

- Dismissal state belongs to the hook, never to an individual card — a card that owns its own
  `useState` cannot be un-hidden by the restore row.
- `SUPPORT_CARD_LABELS` in the support-cards file turns `hiddenCardIds` into the restore label
  ("Show beta notice & shortcuts"), so the wording always matches what is actually hidden. A new
  dismissible sidebar card registers in the hook's id list and that label map.
- The list is ordered alphabetically by the name it renders (`sortProjectsByName` in
  `web-ui/src/utils/project-order.ts`). Sorting by `path` — which is what the panel used to do —
  groups projects by parent directory, so a repo kept outside the usual workspace root
  (`~/dev/<repo>` next to `~/dev/projects/*`) sorts to the top and the list reads as unsorted. The
  path breaks a name collision so the order stays deterministic.

The sidebar header (the Cline-logo row) carries one app-wide readout, right-aligned, and every
project row carries the same spinner on its count-pill line:
`components/shared/running-task-indicator.tsx` renders the spinner and, where there is room, the
number of tasks with an agent turn in flight.

```text
runtime: running-task-tracker   Set<taskId> per workspace, fed by every session summary
   -> projects_updated          RuntimeProjectSummary.runningTaskCount   (global frame)
App                             runningTaskCount = countRunningTasksAcrossProjects(projects)
ProjectNavigationPanel
   header row                   RunningTaskIndicator count={…}             (right of "Cline v… RKC")
   collapsed rail               RunningTaskIndicator count={…} layout="stacked"  (foot of the rail)
   project row                  RunningTaskIndicator count={…} layout="compact"  (left of the IP pill)
RunningTaskIndicator            0 -> renders nothing; role="status" + native title (no TooltipProvider)
```

Key invariants:

- The number is produced **runtime-side**. The web UI only streams the selected workspace's session
  summaries, so a project row cannot count its own turns; `RuntimeProjectSummary.runningTaskCount` is
  stamped onto the global `projects_updated` payload by `src/server/running-task-tracker.ts`. The
  tracker holds a `Set` of running task ids per workspace: `note` is called from the hub's single
  `queueTaskSessionSummaryBroadcast` funnel (both session owners) and seeded once from each tracked
  manager's `listSummaries()`, so it stays O(running tasks) — never O(cards), which is why the
  broadcast path does not walk a board.
- The frame's dedupe signature (`buildProjectActivitySignature`) **includes** `runningTaskCount`: a
  turn ending (`running -> idle`) leaves every column count untouched, so without it the hub would
  drop the frame and the spinner would stay lit.
- "Which session counts" is one predicate, `isRunningTaskSession` in
  `src/core/running-task-session.ts`: `state === "running"` only — `awaiting_review` is the state the
  user is waiting on, and a native Cline card stays `in_progress` while its agent rests in review —
  and never the synthetic ids that share the same summary map: the home agent chat
  (`__home_agent__:<workspace>:<agent>`, `isHomeAgentSessionId`) and the shell terminals
  (`__home_terminal__`, `__detail_terminal__:<taskId>` — `src/terminal/shell-session-task-id.ts`,
  `isShellSessionTaskId`, read by the web-ui through `@runtime-shell-session-task-id`), which report
  `running` for their whole life.
- The header total is the **sum across projects** (`countRunningTasksAcrossProjects`), not the selected
  board's: a project worked in the background must not read as "0 tasks running". Zero renders
  nothing, and one derived value is handed to both the header and the rail so they cannot disagree.
- The row spinner is spinner-only and sits immediately left of the `IP` count it corresponds to (not
  at the row's edge); on the selected row, whose background is the accent, it turns `accent-fg`.

### Session usage readout

```text
SDK usage agent event (one agent run: per-call deltas + that run's totals)
   -> cline-event-adapter     contextTokens  <- inputTokens          (per-call prompt size)
                              usage           <- accumulated from cost / inputTokens /
                                                 outputTokens / cacheReadTokens / cacheWriteTokens
                                                 (run totals only as a monotonic fallback)
   -> task session summary    (usage + carriedCostUsd + autoContinueCostUsd / autoContinueCount
                               + outputRate        <- streamed span of that one request
                               + outputRateAverage <- Σ tokens / Σ window over the whole task)
   -> ClineChatComposer       TaskCostPill            (task total, immediately right of the model chip)
                              ClineContextUsageMeter  (context window bar)
                              ClineOutputRateMeter    (tok/s (avg …), opt-in, right of the meter)
   -> BoardCard               TaskCostPill            (same task total, card corner)
```

Key invariants:

- Kanban never computes cost. `cost` deltas are summed and the figures stay `null` when a provider
  does not report a cost, and the readout then renders nothing rather than `$0.00`.
- `contextTokens` is the **per-call** prompt size (which is the context size); `usage.*` are
  **session running totals**. Do not mix them up when touching `buildUsageSummaryPatch`.
- The SDK emits `usage` per **agent run** — the core builds a fresh agent runtime for every turn, so
  `totalCost` / `totalInputTokens` restart at zero on the next turn and only `cost` / `inputTokens`
  and friends are deltas. Kanban accumulates those deltas (`accumulateUsage`), keeps a known figure
  when an event omits it, and clamps a run total to `Math.max(previous, reported)`, so the task total
  never resets mid-session.
- A rebuilt summary (restore from Done, rebind after a restart, `/clear`) starts `usage` from nothing
  and carries the earlier spend as `carriedCostUsd` (`src/cline-sdk/task-spend-carry.ts`), which
  `utils/task-cost.ts` adds on top: task total = carried + session `usage` + auto-continue.
- The carry keeps the **larger** of the summary's own total (carried + usage) and the SDK's persisted
  session total (`metadata.totalCost`), never a sum: the summary is a browser-written copy that a
  restart hydrates behind by whole turns, while the persisted session covers the whole conversation
  (a session started from existing messages seeds its total from their `cost` metrics). The same rule
  applied to a live summary is `resolvePersistedSpendReconciliationPatch`, and the repair is applied
  where the persisted session is already read: `runtime.getTaskChatMessages` passes the total to
  `terminalManager.reconcileTaskSpendFromPersistedTotal`, so a card that hydrated stale heals when it
  is opened.
- The terminal manager hydrates *every* task's summary from `sessions.json` at startup, Cline ones
  included, so overlaying its entries is newest-wins (`src/core/session-summary-overlay.ts`): a
  manager summary applies only when it is running that task or is newer than the copy it would
  replace. `workspace.saveState` used to overwrite blindly, which wrote the startup copy back over
  every Cline summary on each browser save.
- `outputRate` is **one request's** generation speed, not a session average. The SDK reports token
  counts with no duration, so `cline-generation-rate.ts` measures the window itself — first streamed
  chunk to last, falling back to the `iteration_start` bracket only when a provider streams nothing.
  The window resets per request (`generationWindow` on the session entry is dropped on `usage` and on
  turn end), so a long tool pause can never dilute the next reading, and a sample under 250 ms or
  with no output tokens is dropped rather than shown (the previous figure stands).
- `outputRateAverage` is the **task-level** counterpart, and it is a running total, not a mean of the
  per-request figures: `accumulateOutputRateAverage` adds each accepted sample's `outputTokens` and
  `windowMs` and divides the sums, so a 100-token request cannot count as much as a 3,000-token one.
  A dropped sample returns the previous total untouched, so an unmeasurable request neither dilutes
  nor resets it. It lives on the summary — and therefore in `sessions.json` — which is what makes it
  reviewable historically: reopening a card, even from Done or after a restart, shows the same task
  average. `session-summary-carry.ts` carries it across a rebuild, and `/clear` keeps it next to the
  carried spend, because both are statements about the task rather than about the cleared
  conversation.
- The composer's tok/s readout is **opt-in** (`Settings → Appearance`, default off), stored as a
  browser preference in `stores/output-rate-meter-store.ts` (`useSyncExternalStore` + a `storage`
  listener). It is not runtime config: it is display-only, and one shared snapshot is what lets a
  save reach the already-mounted composer. `components/detail-panels/cline-meter-box.ts` holds the
  footer-row class both meters share with the model chip (`h-6`, 11px, tertiary) — a private copy per
  meter drifts the row.
- Shared display formatting lives in `web-ui/src/utils/format-usage.ts`
  (`formatTokenCount`, `formatCostUsd`, `formatCostUsdDetailed`); the task cost derivation and its
  tooltip live in `web-ui/src/utils/task-cost.ts` (`resolveTaskCostDisplay`).
- Every surface that shows spend renders `components/shared/task-cost-pill.tsx`: the board card, the
  detail sidebar (both `BoardCard`) and the chat composer. One component reading one summary is what
  keeps the composer and the card from quoting different numbers. On a card the pill sits in an
  absolutely positioned bottom-right corner group next to the auto-continue badge and the git mark,
  deliberately hovering over whatever text ends there; rows that would otherwise sit under it
  (Commit + Push / Open PR, the automatic-action cancel) reserve `cornerReserveClass`, sized by how
  many chips share the corner (`pr-16`, `pr-24`, or `pr-36` when all three are there) so the pills
  never cover a button. In the composer the pill is a **readout, not an action**: it closes the left
  group (after the context and tok/s meters) as `size="compact"`, and a centred separator divides
  that group from the controls, so the spend figure never reads as the price of pressing Send.

### Queued composer turn ("Queue")

"Queue" is a second way to deliver the composer's message: instead of sending now, the runtime sends
it the moment this task's turn ends, whichever project, card, tab or window the browser is on. It
never freezes the composer — the box stays editable, Send still sends now, and every edit is pushed
to the runtime's copy.

```text
composer  Queue / Unqueue  (ghost, left of Send/Stop)
   -> hooks/use-queued-turn        mirrors summary.queuedTurnAt, pushes the draft while armed
        -> runtime.setQueuedTurn   { taskId, queuedTurn: { text, mode, images } | null }
             -> queued-turn-store  the arm itself (in memory, per task)
             -> summary.queuedTurnAt   the marker every surface renders
turn ends
   -> cline-task-session-service.emitSummary  (one funnel for every summary change)
        -> scheduleQueuedTurnDispatch     deferred out of the settling event
             awaiting_review | failed -> sendTaskSessionInput(queued text)  = a normal user turn
             idle | interrupted       -> drop the arm (a Pause / a dead session is an end too)
             running                  -> wait
useAutoContinue  -> skips a turn whose summary carries queuedTurnAt (the runtime resumes it instead)
```

Key invariants:

- The arm is **runtime state**, not composer state: it has to fire when the card, the project or the
  whole tab is gone, which is exactly what a browser-side dispatch cannot do.
- The message is **never persisted**; only `queuedTurnAt` is. A restart drops the arm, because a
  queued message exists for the turn it was armed during.
- One arm fires **once**. It is consumed by the dispatch, by any input the session takes
  (`sendTaskSessionInput`), and by a deliberate end (`stopTaskSession`, `abortTaskSession`, a Pause,
  `/clear`, a summary rebuild).
- The dispatch is deferred out of the event that settled the turn and re-checks the state, because a
  newer turn or a stop can land in between.
- `useAutoContinue` must skip an armed turn: the queued message resumes it, so a nudge would start a
  second turn on top.

### Composer action button

```text
canSubmit  (draft or image)              -> Send       (always wins)
canCancel  (summary.state === running)   -> Stop       (nothing to send)
canContinue (continuePrompt !== null)    -> Continue   (nothing to send, last turn interrupted)
none of the above                        -> Send, disabled
```

- `components/detail-panels/cline-chat-composer-action.ts` owns that precedence and the three
  labels / accessible names, so the button's words and its click are decided together.
- `utils/task-session-continue.ts` owns *when* Continue exists and what it sends. The states are
  the ones a Pause, a runtime restart, a failure and a deliberate stop leave behind (`idle`,
  `failed`, `interrupted`; `idle` is shared because a Pause and a restart both settle there), and
  they are gated on a non-empty transcript because a fresh or `/clear`ed session is also `idle`.
  `failed` gets its own wording. `awaiting_review` is deliberately excluded — a finished turn is
  auto-continue's decision, not a manual Continue.
- `useClineChatPanelController` exposes the resulting `continuePrompt` (or `null`), so the
  affordance and its text cannot disagree. The panel sends it through the same
  persist-model-settings-then-send path as a typed message, in the composer's current mode. It is
  user-initiated, so the transcript records a **user** message — an auto-continue nudge is the
  system-note case.
- The composer focuses its textarea when history finishes loading, so Enter in the empty box fires
  the same continue the button does; a dead Send stays dead.
- All three labels share one fixed pill box (`min-w-44` + `whitespace-nowrap`): Continue renders
  ~23 px wider than Send at `px-12`, and a content-sized pill jumped on every state change.

### Cross-project session stream (performance-sensitive)

```text
session summary (native Cline or PTY owner)
   -> runtime-state-hub.queueTaskSessionSummaryBroadcast   (the one funnel)
        ├─ running-task-tracker.note        per-project running count (sidebar spinners)
        ├─ live-session-summaries.note      latest summary per task per project (replay source)
        └─ 150 ms batch -> task_sessions_updated { workspaceId, summaries } -> EVERY client
connect
   -> snapshot (open workspace) + one task_sessions_updated per tracked workspace
web-ui useRuntimeStateStream -> runtime-state-stream-reducer
   ├─ sessionsByWorkspaceId[workspaceId]   every project (one shared slice per project)
   └─ workspaceState.sessions              the open project only
   -> utils/cross-project-attention -> components/attention-indicator (top bar)
```

- Session frames are tiny and workspace-tagged, so they are delivered to every client; the board
  snapshot, workspace state and chat deltas stay scoped to the subscribed workspace because they are
  the heavy frames. `src/server/live-session-summaries.ts` is the replay source — seeded from each
  owner's `listSummaries()` and fed by the same funnel — so a (re)connecting client sees every
  project's stopped turn without asking any project for anything.
- The reducer leaves another project's slice identical when a different project's frame arrives, and a
  requested workspace change clears `workspaceState` but never `sessionsByWorkspaceId`: keeping the
  other projects is the point.
- The attention list is a pure read of that map — a waiting turn guard, a failed turn, an armed queued
  message. Card titles resolve only for the open project (its board is loaded); the row still names
  the project, and opening it parks a card selection until the target board hydrates.

### Per-project state cache (performance-sensitive)

```text
workspace snapshot / workspace_state_updated (the runtime's project only)
   -> useWorkspaceSync -> stores/project-state-store.applyProjectWorkspaceState
        revision <  entry.revision  -> "stale"      (a late frame never rewinds a board)
        revision != entry.revision  -> "hydrated"   (normalizeBoardData replaces the board)
        revision == entry.revision  -> "reconciled" / "unchanged" (sessions + git only)
task_sessions_updated (any project)
   -> sessionsByWorkspaceId[activeProjectId] merged into the entry at read time
      (newest summary wins per task; no store write per frame)
project on screen
   -> App board/sessions = that project's entry; setBoard/setSessions write back into it
```

- `stores/project-state-entry.ts` owns the entry shape and the pure rules (`resolveProjectStateSnapshot`,
  `mergeProjectSessions`); `stores/project-state-store.ts` owns the entries, the LRU, the clock and the
  listeners, so the reconciliation is testable without a module-level cache.
- One entry per project — `{ board, sessions, revision, git, path, hydrated }` — and never a merge
  across projects. The store is an LRU (default 5, `kanban.project-state-cache-limit` through
  `setProjectStateCacheLimit`) with the project on screen pinned against eviction; transcripts are
  a separate card (`stores/chat-message-store.ts`).
- A project the store already holds renders in the frame it is selected: `useProjectNavigation`
  exposes `activeProjectId` (the requested project once cached, else the stream's) and drops
  `isProjectSwitching` for a cached target, so neither the overlay nor the inner spinner appears.
  `isProjectStatePending` — no hydrated entry — is the only loading signal.
- A snapshot is reconciled into `currentProjectId`, the project the runtime stream describes, never
  into the project on screen: during a cached switch the two differ for a moment, and one project's
  board must never be attributed to the other.
- `workspace.getState` is a first-visit fallback and the revision-conflict refetch, never a switch
  step — `useWorkspaceSync` asks only when the project has no hydrated entry.
- The local board is persisted only while `activeProjectId === currentProjectId`.
- Entries are immutable snapshots, like the runtime's board cache: copy a board before mutating it.

### Chat streaming (performance-sensitive)

```text
runtime cline event
   -> cline-message-repository.emitMessage
   -> runtime-state-hub  (coalesces task_chat_message frames, ~60ms)
   -> websocket /api/runtime/ws
   -> useRuntimeStateStream (onmessage)
        ├─ session/project/workspace events -> runtime-state-stream-reducer
        └─ task_chat_message/cleared       -> stores/chat-message-store
   -> useTaskChatStream(taskId) (subscribed surfaces only)
   -> useClineChatSession (merges on-demand history + live deltas)
   -> ClineChatMessageList (react-virtuoso in browser, plain fallback in jsdom)
```

Key invariants:

- Streamed chat is **not** stored in the top-level App reducer, so chat deltas do not
  re-render the whole app.
- `chat-message-store` retains messages only for tasks with an active subscriber and
  caps retention; unobserved threads fall back to on-demand history loads.
- `task-chat-messages.ts` is the single equality/upsert/merge implementation shared by
  the store and the chat session hook.
- The transcript's sticky-bottom state lives in `web-ui/src/hooks/use-bottom-stick.ts` and is
  driven by real scroll events: streamed content grows the scroller without emitting one, so
  growth never unpins it, while react-virtuoso's `atBottomStateChange` flips on every
  `SIZE_INCREASED` and would latch auto-scroll off mid-turn. The list's `footer` (activity line,
  credit-limit notice) renders **below** the scroller, so the scroller's end is the transcript's
  true end. The wrapper is rendered only when the panel passes something
  (`panelFooter !== null`) and owns no vertical padding — the composer block supplies the gap, so
  an idle card has no dead band above the composer.
- The line above the composer is a live **activity line**, not a "Thinking…" plate:
  `utils/agent-activity-status.ts` resolves one short label from
  `summary.latestHookActivity.hookEventName` (dispatch → `Starting session…`, `assistant_delta` →
  `Replying…`, `tool_call` → the adapter's own `Using <tool>(<target>)`, `auto_compaction` →
  `Compacting context…`, `agent_error` → `Retrying after an error…`, otherwise `Thinking…`). It
  returns `null` when no turn is live, which is what hides the line for an `awaiting_review`,
  `idle`, `failed` or `interrupted` session. `cline-agent-activity-indicator.tsx` renders it with
  the braille spinner in **every** phase plus a phase-local `m:ss` elapsed time
  (`utils/format-elapsed.ts`, shared with the land widget); the timer is keyed on the phase, never
  on the summary object, because the summary changes on every streamed chunk.
- The transcript shows a debounced loading placeholder while its persisted history loads
  (`useClineChatSession` → `isLoadingHistory`; `useStableLoading` for the delay + minimum visible),
  so a first click on an old task or a restore from Done no longer renders a blank pane. It only
  covers an **empty** transcript (an early streamed message is never hidden), and
  `cline-transcript-loading.tsx` is a two-line placeholder (header + subline) rendered in place of
  the scroller in both list branches.
- `use-runtime-state-stream` resets the chat store only on a **workspace change**, never on a
  same-workspace reconnect `snapshot`: a reconnect does not remount the chat panel, so it never
  re-loads history, and wiping the buffer there would drop the just-sent bubble until a new delta
  arrived.
- The send fallback in `useClineChatSession` **unions** freshly loaded history with the local list
  (`mergeTaskChatMessages`), never replaces it — a send that races an abort can come back with no
  echoed message, and a history reload that predates the turn would otherwise erase the optimistic
  bubble.
- A user turn is shown **before** the runtime accepts it. `useClineChatSession` inserts an
  optimistic bubble synchronously (`hooks/use-optimistic-user-messages.ts` over the pure
  `hooks/optimistic-user-messages.ts`) and `useClineChatPanelController` empties the composer in
  the same tick, because a cold thread spends seconds in `workspace.ensureWorktree` + SDK host
  start; a message that sits in the box until the round trip returns reads as a frozen pane with
  nothing in the transcript. Pending bubbles are their own list, composed **after** the confirmed
  transcript, and are retired by content match when the runtime echoes its own copy (the stream
  delta or the mutation's `chatMessage`); a send that reaches nothing drops the bubble and restores
  the draft and its attachments. `/clear` gets no bubble — it is a command, not a recorded turn.
  `isDispatching` (a send in flight, distinct from `isLoadingHistory`) is handed to the activity
  resolver too, so a cold start reads as `Starting session…` while the summary is still `idle`.
- A `task_chat_cleared` frame makes the store report an **explicit empty buffer**, and
  `useClineChatSession` answers it by dropping what it shows *and* re-reading the persisted history
  (`reloadToken` in the load effect). The clear alone is not enough: it arrives when the runtime
  discards the live chat — a restore from Done, which rebuilds the transcript from persisted history,
  or a `/clear` that empties it — and nothing else would ever load that history again, so the
  transcript stayed blank until its surface remounted. The clear is emitted at the *start* of a
  restore, after the panel has already loaded the transcript (the restore waits on the worktree
  rebuild first), which is why the transcript looked fine for a few seconds and then vanished.
- The unsent composer draft is persisted per task in `localStorage`
  (`storage/composer-draft-store.ts`, `LocalStorageKey.ComposerDrafts`, keyed
  `${workspaceId}:${taskId}`). `useClineChatPanelController` restores it on mount / scope change,
  debounces writes, flushes on unmount, and clears it the moment a send starts — restoring it if
  the send reaches nothing — so a draft survives a reload, no longer bleeds into the next card the
  way a plain `useState("")` did, and never sits in the box while the transcript already shows the
  turn.
- A transient runtime-stream disconnect (sleep/wake, Wi-Fi hand-off) does **not** unmount the app:
  `hooks/use-connection-grace.ts` keeps the whole tree mounted behind a non-blocking
  `components/reconnecting-banner.tsx` pill for a short window, and `App` only swaps in
  `RuntimeDisconnectedFallback` after a sustained outage (~2.5 s). Never map `isRuntimeDisconnected`
  straight to an early return — that unmount throws away the in-memory draft and transcript.

### Transcript cache (performance-sensitive)

The live chat store is a delta buffer: it drops a task's messages as soon as no surface observes it,
so selecting a task again used to re-read its whole persisted history. A maxed 1M-token conversation
is a few MB of text, which is seconds of runtime work spent on a transcript that had just been thrown
away.

```text
useTranscriptCacheScope   (pin + write, the "when" half)
   ├─ pin      activateTranscriptCacheEntry(projectId, taskId)          on selection
   └─ write    writeCachedTranscript(...) on every messages/stamp change

useClineChatSession       (the "what" half)
   ├─ load     readCachedTranscript -> hit: show it, no history request
   │           hit + moved summary stamp -> show it, then refresh in the background
   │           miss -> onLoadMessages -> setMessages -> write effect stores what is on screen
   ├─ reload   invalidateCachedTranscript -> the load above re-reads history
   └─ scope    key = `${projectId}\0${taskId}`
```

Key invariants:

- `stores/transcript-cache-store.ts` is the only owner: a `Map` keyed by project **and** task, an
  insertion-ordered recency clock, `retainedBytes` maintained on every write/delete, and LRU eviction
  to the configured budget. There is no copy of a transcript in it — entries hold the array the hook
  already has, and the byte figure is its text plus a small per-message overhead
  (`measureTranscriptBytes`, one property read per message).
- **The runtime stays the source of truth.** Every seam that knows the conversation moved on drops
  the entry instead of serving it: `reloadChat` (a fork, a prong switch, a prune, a cleared chat),
  `task_chat_cleared` in `runtime/use-runtime-state-stream.ts`, and a project switch
  (`hooks/use-workspace-sync.ts` → `invalidateProjectTranscripts`). History is never *written* from
  the cache into the runtime.
- An entry records the summary `updatedAt` it was written from. A hit whose stamp still matches means
  nothing ran since, so no request is made; a moved stamp means a turn ran while the task was off
  screen, and the cached transcript is shown at once while history refreshes behind it
  (`isCachedTranscriptCurrent`). The hook reads the stamp through a ref, never as an effect
  dependency: a streamed turn moves it on every delta.
- The task on screen is pinned (`activeKey`) and is never evicted, even when it alone exceeds the
  budget — evicting it would cost exactly the re-read the cache exists to avoid.
- The budget is a browser preference (`Settings → Appearance` → `TranscriptCacheBudgetField`,
  `LocalStorageKey.TranscriptCacheBudgetMb`, default 64 MB, clamped 1–256). Lowering it evicts
  immediately via `setTranscriptCacheBudgetMb`; it is not runtime config, because the cache lives in
  this tab.
- `hooks/use-transcript-cache-scope.ts` owns both ETL-ish steps — the pin and the write — and is
  called by the chat session hook *before* its load effect, so the pin is in place before anything can
  evict or write. The write effect runs on `[messages, projectId, taskId, historyUpdatedAt]` with the
  scope and stamp in one ref: the commit that switches tasks still carries the **outgoing** task's
  messages, so they are filed under their own key and stamp rather than mislabelled as the newly
  selected task.
- `web-ui/vitest.setup.ts` resets the store before every test. The cache is process-wide memory, so
  without it one test's transcript would answer the next test's load.

### Chat transcript controls (copy, jump to top/bottom, edge fades)

```text
components/ui/button.tsx   variant "floating"  raised chrome for a control over content
   -> card-detail-view.tsx                       "Show changes pane"  (right-2 top-2 z-30)
   -> detail-panels/cline-transcript-scroll-buttons.tsx
        "Scroll to top"     (right-2 top-11)   reserves the changes toggle's slot
        "Scroll to bottom"  (right-2 bottom-2)

detail-panels/cline-transcript-edge-fades.tsx   28 px gradient strips over the scroller's
                                                top/bottom edge, only while content is hidden there

components/ui/copy-button.tsx   one icon-only button, Copy -> Check for 1.6 s
   -> utils/clipboard.ts        navigator.clipboard.writeText, else a hidden textarea
   -> detail-panels/cline-chat-message-item.tsx   assistant reply,  "Copy response"
   -> detail-panels/cline-code-block.tsx          fenced code,     "Copy code"
```

Key invariants:

- One control family: the floating controls are `variant="floating" size="sm"` (28 px box, 16 px
  icon), the copy buttons are `variant="ghost" size="xs"` (24 px box, 14 px icon). Copy is a step
  smaller and has no outline — a raised chip in a code-block corner competed with the code.
  Both are real `Button` variants; never reproduce the chrome with a `className`, because `cn` is a
  plain join and a repeated `bg-*`/`border-*` would resolve by stylesheet order.
- react-markdown emits `pre > code` for every fence, so the **block frame is owned by the `pre`
  override** (the `<code>` child's props carry the language and the raw source). A `code`-side
  `language-` check cannot tell a block from inline code — an untagged fence has no class at all —
  and a `code` override that returns its own `<pre>` nests a second scroller.
- The copy button anchors to the wrapper `div`, never to the `<pre>`: a child of an
  `overflow-x-auto` scroller scrolls away with the code it is meant to copy.
- The jump controls anchor to the scroller's **wrapper**, never inside the scroller, for the same
  reason — an absolutely positioned child of a scrolling element travels with the content it is
  meant to jump past. `showTop` / `showBottom` come from `useBottomStick`'s `atTop` / `atBottom`
  (the same scroll listener that drives the pin), so a short transcript offers neither, and only
  the way back that is actually needed is offered. Jumping down re-pins, so following resumes;
  jumping up needs nothing — the resulting scroll event unpins.
- The **edge fades** (`cline-transcript-edge-fades.tsx`) are 28 px gradient strips in that same
  wrapper, `pointer-events-none` and `aria-hidden`, rendered before the jump controls so a control
  over content keeps its chrome (the changes toggle wins at `z-30`; the top strip ends above the
  jump button's `top-11`). They answer "is anything hidden past this edge", so they read
  `useBottomStick`'s `hasMoreAbove` / `hasMoreBelow`, not `atTop` / `atBottom`: the stick tolerates
  48 px of slop, and a fade keyed on that would vanish while a line was still hidden, so those flags
  use a 2 px epsilon. A gradient rather than a `mask-image` on the scroller, because a mask also
  clips the scroller's own scrollbar and react-virtuoso owns that element's inline styles. The colour
  is `--transcript-edge-fade`, defaulting to `surface-0`; the sidebar agent panel sits on `surface-1`
  and sets the variable so its fade matches its own background.
- Both fades are re-measured through `refreshEdges()` on every content change, because a virtualized
  list settles and grows without emitting a scroll event. That refresh reads the edges **only**: it
  runs right after an asynchronous scroll request, so re-deriving the pin there would read the old
  position and stop a transcript that is still following.
- `CopyButton` and the jump controls label themselves with a native `title`/`aria-label`, not
  `ui/tooltip`, so they render in virtualized rows and in tests that mount the component without a
  provider (same reasoning as `base-ref-label`).
- Copy is a **response-level** affordance: an assistant reply copies the markdown that is on
  screen, i.e. with the `GIT_STATUS` / `KANBAN_STATUS` trailer already stripped.
- The copy button reveals on `group-hover` / `focus-visible` and stays visible below `md` (touch has
  no hover); the reply reserves its corner with `pr-8` and insets the button to `right-1`, the same
  edge as the code-block control (`right-1`), so it does not sit on the row's rim.
- `utils/clipboard.ts` falls back to `execCommand` because `navigator.clipboard` only exists in a
  secure context — an instance served over plain http from a LAN address or tunnel has none.

### Conversation prongs (fork / switch / prune)

```text
user bubble (detail-panels/cline-chat-user-message.tsx)
   pencil  "Fork from this message"        -> cline-chat-fork-dialog.tsx   (edit form, no confirm)
   scissors "Prune the task to this point" -> cline-chat-prune-dialog.tsx  (AlertDialog)

hooks/use-cline-chat-message-actions.ts   dialogs + prongs view + reloadChat() on success
   -> hooks/use-cline-chat-panel-controller.ts -> detail-panels/cline-agent-chat-panel.tsx
        detail-panels/cline-chat-prong-switcher.tsx   "‹ 2 / 3 ›" above the scroller

runtime.forkTaskChatSession / switchTaskChatProng / pruneTaskChatSession
   -> trpc/runtime-api.ts   resolveProngLaunch (worktree + launch config + compaction)
   -> cline-task-session-service.ts   openTaskProng (runtime-level stop, then startTaskSession
        with rebuildFromHistory) -> forkTaskSession / switchTaskProng / pruneTaskSession
        pure helpers: cline-chat-fork.ts (the cut), task-prongs.ts (the graph)
```

Key invariants:

- A **prong is Kanban's**, the SDK session is disposable: every open replays the prong's history
  into a new session and re-stamps `prong.sessionId`. `prongs` / `activeProngId` ride the session
  summary, so they persist in `sessions.json` and survive a rebuild through
  `session-summary-carry.ts`; `/clear` collapses the graph to one empty prong.
- The **cut is a position in the persisted conversation** (the Nth human turn, text-checked), never
  a transcript row id: ids are random per hydration and one persisted message expands into several
  rows. `tool_result` carriers are `user` messages in the SDK format but not human turns.
- **One prong at a time**: fork/switch/prune refuse while a turn runs and stop the bound session
  through the runtime, not the service's `stopTaskSession` (that one writes `interrupted`, which
  moves the card to Done).
- **A replaced conversation is emptied before it is re-read**: `reloadChat()` clears the list and the
  optimistic bubbles, *then* re-reads, because the history load merges. The runtime also broadcasts
  `task_chat_cleared` so the live store buffer drops the old branch.
- The switcher's number is a **position among surviving prongs**, so a prune cannot make it lie; the
  prong's own number and fork point live in the tooltip. The dialog state is local to the panel
  (a click opened it), unlike the turn guard's, which is driven by runtime state.

### Large boards (performance-sensitive)

```text
session summary flush / state save / websocket connect
   -> workspace-registry.buildProjectsPayload / buildWorkspaceStateSnapshot
   -> state/workspace-state    (file-identity cache for board.json / sessions.json / meta.json)
                               (TTL cache for detectGitRepositoryInfo + resolved repo path)
   -> runtime-state-hub        (dedupe projects_updated by payload signature)
                               (dedupe workspace_state_updated by revision + git signature)

App render
   -> hooks/use-workspace-sync  (reconciles into stores/project-state-store by revision;
                                 a cached project renders without a fetch or a spinner)
   -> components/kanban-board   (stable canLinkTasks / onCardSelect)
   -> components/board-column   (hooks/use-incremental-card-list, >150 cards render 120 first)
   -> components/board-card     (memo; resolves backlog-edit vs detail-open internally)
   -> detail ColumnContextPanel (collapsed sections are unmounted, not display:none)
```

Key invariants:

- Persisted workspace files are read on every snapshot, count rebuild and save, so parsed
  values are cached and keyed by file identity (inode + mtime + size). Cached values are shared:
  treat anything returned by `src/state/workspace-state.ts` as immutable and copy before
  mutating.
- `detectGitRepositoryInfo` and `resolveWorkspacePath` shell out to git with `spawnSync`.
  They are cached (TTL) and must be invalidated through `invalidateGitRepositoryInfo`
  after branch changes (see `workspace-api` checkout).
- `BoardCard` is memoized, so every prop it receives must stay referentially stable:
  resolve per-card decisions inside the card and pass shared `useCallback` handlers.
- `ColumnContextPanel` must only mount the sections that are open — mounting the Done
  column's hundreds of cards behind `display:none` is what made opening a task slow.
- `ColumnContextPanel` is the detail view's sidebar and it lives in a **column** under
  `LinkedCheckoutsSection`, so its root carries `flex: 1 1 auto`. Its only child is the
  scroller at `flex: 1 1 0`, and a basis-0 child inside an auto-height column resolves to
  zero height — every column then disappears behind the panel's `overflow: hidden`.
- Text measurement in `task-prompt.ts` is capped to a window sized by the visible line
  budget; never measure a whole prompt per card.

### Inline task editor

The backlog inline editor (`components/task-inline-create-card.tsx`) is rendered by the
home board when no task detail is open, and by the detail sidebar (`ColumnContextPanel`)
when one is. It must be mounted on **exactly one** surface at a time — the hidden home
board stays mounted behind the detail view, so mounting it in both places gives each
copy a document-level click-outside handler that closes the other on any click.

```text
useTaskEditor
  editingTaskId          -> which backlog task is being edited (data)
  isEditTaskDialogOpen   -> inline editor is expanded into the create/edit dialog
App
  inlineEditorTaskId = isEditTaskDialogOpen ? null : editingTaskId
  home board   owns editor when !selectedCard
  detail panel owns editor when  selectedCard
TaskInlineCreateCard (mode="edit")
  click outside every [data-kanban-inline-task-editor] -> save (onCreate)
  "Edit in dialog" -> onExpandToModal -> TaskCreateDialog variant="edit"
```

### New task dialog (draft guard)

`components/task-create-dialog.tsx` backs both the "New task" dialog and the backlog task's
"Edit task" dialog. Every user-initiated dismissal funnels through one guard
(`hooks/use-unsaved-draft-guard.ts`) so an accidental overlay click, Escape or header close
cannot throw away typed work.

```text
overlay click / Escape / header X / Cancel
   -> TaskCreateDialog.handleDialogOpenChange(false)
   -> useUnsavedDraftGuard.requestClose()
        draft unchanged -> onOpenChange(false) -> useTaskEditor.handleCancelCreateTask
        draft modified  -> DiscardTaskDraftDialog
                             "Keep editing"  -> stay open, draft untouched
                             "Discard draft" -> onOpenChange(false)
```

Key invariants:

- **Entry points:** the top bar's plus button (rendered right after the back arrow — back is always
  the outermost control — and only while a project is open and not mid-switch), the Backlog column's
  "Create task" button, the detail sidebar's copy and the `c` hotkey all call the same
  `useTaskEditor.handleOpenCreateTask`.
- **Layout:** the prompt composer sits on top; the settings below it are a two-column grid (base ref
  + its "Set as default" box and warning on the left, skill picker on the right), then one row with
  the "Start in plan mode" and "Automatically" checkboxes side by side, then the agent/model picker.
- The signature is prompt + attached image ids + the multi-row `taskPrompts`; row edits stay
  local to `taskPrompts` until "Back to single prompt", so they have to be covered.
- A new task passes the **empty** signature as its pristine state, so anything present when the
  dialog closes counts as unsaved work. The edit variant omits it and captures the draft at open
  time, so a pre-filled task only prompts once its prompt actually changed.
- Programmatic closes (Create / Save / the "Create more" reset) never reach the guard, so a
  successful create is never followed by a discard confirmation.
- `mod+enter` / `alt+shift+enter` are disabled while the confirmation is showing, so a hotkey
  cannot create a task behind the alert.
- The signature also covers the picked **skill** (`skillId`): it is a choice that is not part of
  the prompt text, so an overlay click would otherwise throw it away. The picker
  (`components/task-skill-picker.tsx`) renders `No skill` plus the project's and the machine's skills
  with their descriptions, marks a card's skill as `(missing)` when it no longer exists, and offers
  `Manage skills` -> `SkillsDialog` (list + editor + delete + `Copy into this project`).
- The dialog's base-ref picker also carries the project default ("Set as default", see "Default
  base ref for new tasks").

### Task prompt box

`components/task-prompt-composer.tsx` is shared by the new-task dialog and the backlog inline
editor, and it owns the textarea's height: `resize: none`, a `minHeight` / `maxHeight` pair applied
to both the auto-resize clamp and the inline style, and previews for `@file` mentions and dropped
images.

- The dialog is `!max-w-3xl` and passes its own taller box: **ten full lines** at rest
  (`219` = the box's `p-3` 24 px + 10 × ~19.5 px line boxes at its 13 px text), with the max raised
  by the same delta (`357`) so the 138 px growth range is unchanged. The constants are derived in
  `task-create-dialog.tsx` (`DIALOG_PROMPT_*`), so changing the line count moves both bounds
  together. The width prefix is required: it goes through `cn`, a plain join, so an unprefixed
  utility only wins by stylesheet order.
- The backlog inline editor passes nothing and keeps the `80` / `200` defaults — its column is
  ~360 px, so a global bump would inflate the card instead of the dialog.

### Task action row

The row under the agent composer in the task detail view is one shared component,
`components/detail-panels/task-action-row.tsx`, used by both the native Cline chat
panel and the CLI terminal panel.

```text
card-detail-view  (showActionRow = in_progress | review, projectRepoPath = main repo root)
   ├─ ClineAgentChatPanel -> onSendPrompt = composer send (forces act mode)
   └─ AgentTerminalPanel  -> onSendPrompt = onSendTaskPrompt (types into the session)

TaskActionRow  (buttons are flex-grow items -> the row is always fully occupied)
   ├─ Commit + Push         -> onCommit (useGitActions -> chat or terminal)
   ├─ Open Feature Branch   -> onOpenFeatureBranch (useGitActions -> chat or terminal)
   ├─ Open PR              -> onOpenPr (useGitActions -> chat or terminal)
   ├─ Create Project Memory -> buildTaskKnowledgePrompt("project_memory")
   ├─ Add to .clinerules    -> buildTaskKnowledgePrompt("cline_rules")
   └─ Move Card To Done     -> last item, always at the right edge

Settings -> Action Prompts (runtime config)
   commitPromptTemplate / openPrPromptTemplate / featurePromptTemplate   ({{base_ref}})
   projectMemoryPromptTemplate                            ({{repo_path}}, {{memory_path}})
   clineRulesPromptTemplate                               (no variables)
```

Key invariants:

- Buttons are **always rendered**. They are disabled only when the handler is missing
  or that action is in flight — never hidden because the worktree looks clean, since a
  commit/PR may have been produced from the CLI.
- The three git landings read as one family with one call to action: `Commit + Push` is the only
  solid `primary` button, because it is the one action that moves the base ref. `Open Feature
  Branch` and `Open PR` use the muted `accent` variant (accent tint plus accent outline) — on the
  action row and on the board card alike, since the card renders the same two branch landings —
  and the knowledge buttons stay `default`. The distinction is the button's variant, never a
  `className` override — `cn` is a plain join, so a repeated `bg-*`/`text-*` resolves by
  stylesheet order.
- There is no reopen button: **selecting a card resurrects a CLI agent's session**. A restart
  leaves every card where the user left it with nothing running, so
  `hooks/use-task-session-resurrect` fires once per selected `in_progress` / `review` card (a
  failed attempt is not remembered, so re-selecting retries) and calls
  `handleResurrectTaskSession`. That probes `runtime.getTaskSessionLiveness` first, because
  `state` cannot tell a live `awaiting_review` session from a settled one, and only then ensures
  the worktree and starts the session with `resume: true` (Cline `resumeFromPersistence`, PTY
  `--continue`/`--resume`) — no kickoff prompt, and the card never moves. A resume also skips the
  prompt/memory injection in `prepareAgentLaunch`: the continued conversation already carries it.
- The resurrect is **not wired for the native Cline chat** (`card-detail-view` passes no
  `resurrect` when `showClineAgentChatPanel`). A finished card is waiting for the user, and the
  chat reopens its persisted session on the first send anyway; a resumed session with no turn
  dispatched onto it would render as an agent that is working. A CLI terminal is the opposite
  case: without a live process it cannot be typed into, so it is resumed on selection.
- A session's **status is not a turn**. `@clinebot/core` announces `status: "running"` for every
  newly created session row, so `cline-event-adapter` never promotes a settled summary to
  `running` on a status event; only real turn activity does. A rebuilt summary keeps the agent's
  last `GIT_STATUS`/`KANBAN_STATUS` report, activity line, warning, context figures and turn
  checkpoints (`session-summary-carry.ts`), so opening a card does not blank its git badge.
- `Commit + Push` and `Open Feature Branch` deliberately oppose each other. Commit + Push lands
  on the worktree's base ref (moving the user's checkout); Open Feature Branch lands the same
  work on a branch of its own via `kanban task land --branch <name>`, which pushes that branch
  and leaves the base ref and the checkout untouched. Both push, and both are one-shot prompts:
  Kanban does not remember a task's feature branch.
- Commit/PR prompts are never column-gated: `useGitActions` sends them from any column.
- Prompt buttons mirror the composer's send/pause button: while the agent owns the turn
  (`summary.state === "running"`) they grey out, because the composer offers Pause instead
  of Send. `Move Card To Done` and the automatic-action cancel stay usable — they stop work
  rather than queue a turn. CLI terminals have no send/pause toggle, so their row stays live.
- Knowledge prompts always run in `act` mode so memory/rules get written.
- Every action prompt template is editable in Settings -> Action Prompts. Defaults live in
  `src/config/runtime-config.ts`, reach the web UI via `*PromptTemplateDefault`, and the
  `{{token}}` variables are declared next to each builder.
- `web-ui/src/prompts/action-prompt-template.ts` owns the shared resolve/interpolate
  helpers so Git and knowledge prompts cannot drift apart.
- `web-ui/src/git-actions/task-git-action-labels.ts` (`TASK_GIT_ACTION_LABELS`) owns the
  button wording for the two git actions. The detail action row, the review board card and
  the Settings -> Action Prompts entries all read it, so a rename cannot land on one surface
  and miss the others. The commit entry is "Commit + Push" because the prompt commits and
  pushes in one turn; the Settings PR prompt keeps its own "Make PR" wording.
- The commit prompt is a **push** procedure: commit in the task worktree, then push that
  commit to `refs/heads/<base ref>`. A rejected push is landed from a temporary scratch
  checkout, never by re-pointing the live worktree. It must never send the agent into the
  user's main checkout, and it never mentions cherry-picking or stashing. `legacy-default-
  prompt-templates.ts` lists the retired defaults so configs holding them migrate on load.
- `src/prompts/task-worktree-contract.ts` is appended to the Cline system prompt at
  session start. It states that the worktree is a detached HEAD, that checking out the
  base ref fails by design, and that sibling `~/.cline/worktrees/<id>/` directories
  belong to other tasks. Its git rules are stated by **effect**: `git fetch origin
  <base ref>` (no `--prune`, no `--all`) and reading `origin/<base ref>` are allowed,
  because they move no HEAD and no working tree and are how an agent discovers that the
  work it builds on has landed; `push`, `merge`, `rebase`, `pull`, `checkout`, `switch`,
  `reset`, `stash` and `clean` stay Kanban's, with the reason (the land lock, the
  `.kanban/` memory merge, a resumable paused rebase). A "this has to wait for another
  card" request is routed to `kanban task link` (a board dependency) rather than git.
  For a second repository it leads with the grant
  (`kanban workspace checkouts list`) and only then with `kanban task handoff`, because a
  handoff is the fallback, not the first move. Every command and flag it names must exist in the
  CLI — it once advertised `kanban task create --project <path>`, which the CLI rejects, and
  `task-worktree-contract.test.ts` now guards that line.
- `src/prompts/plan-mode-prompt.ts` owns the plan-mode preamble for the two paths that cannot
  take a plan-mode flag (the native Cline session and the Kiro adapter), so the wording lives in
  one place; `stripPlanModePrompt` hides it again when the transcript renders the prompt.
- `src/workspace/base-branch-sync.ts` fast-forwards the user's checkout of a base
  branch after a task pushes to origin. Local commits make it report `diverged` and
  stop; uncommitted edits are preserved through a plain fast-forward when git allows
  it, and through a stash that is re-applied by SHA otherwise. A conflicting re-apply
  keeps the stash and reports its ref instead of losing user work. Its git plumbing and
  response shaping live in `base-branch-sync-git.ts`, and the stash ladder lives in
  `base-branch-sync-stash.ts` (apply-by-SHA, never `pop`).
- A compromised `proper-lockfile` lock must never crash the runtime. `src/fs/locked-file-system.ts`
  always installs a non-throwing `onCompromised` (logs via `reportRuntimeWarning`) and its release
  loop reports anything but `ERELEASED`, so a sleep/stall-induced compromise self-heals instead of
  throwing from a background timer; the base-branch-sync lock uses a 30 s stale window
  (`BASE_BRANCH_SYNC_LOCK_STALE_MS`). `src/fs/lock-request.ts` normalises a lock request and owns the
  lock's identity: the lockfile path is what `proper-lockfile` is asked to lock, because its
  in-process registry is keyed by that path and three locks (base-branch sync, task land, worktree
  setup) share the git common dir as their target — keyed by the target, a nested second lock
  orphaned the held one (release failed with `ENOTACQUIRED`, its lock directory stranded, its
  refresh timer throwing `Cannot read properties of undefined (reading 'updateTimeout')`).
  `options.lockfilePath` still decides where the lock directory is created, so nothing changes on
  disk for other processes.
- `src/core/process-safety-net.ts` is the last-resort net,
  installed in `cli.ts`: it logs stray `uncaughtException` / `unhandledRejection` and keeps the
  process alive, escalating to a graceful shutdown only on a crash loop. An **expected** rejection is
  reported once and never counted: `core/expected-background-errors.ts` recognises the aborted
  provider stream (`Run aborted`, thrown by undici inside the AI SDK on every Pause with a request in
  flight), so pausing and resuming repeatedly cannot read as a crash loop and shut the runtime down.
- `kanban task land` (`workspace.landTask` → `src/workspace/task-land.ts`, with `task-land-commit.ts`
  for the `index.lock`-retrying commit and `task-land-message.ts` for the fallback subject) is the
  task analogue of `linked-checkout-publish`: it commits the task worktree, integrates
  `origin/<branch>` into it (`src/workspace/task-land-integration.ts`), pushes, and fast-forwards
  the user's checkout through `base-branch-sync`. The task worktree is Kanban's own disposable
  checkout and *is* rebased; the user's checkout never is. `--message` is the agent's commit
  message for work the land has to commit itself (a commit the agent already made is kept, message
  and all), otherwise the card title supplies the subject. A rebase that conflicts is left paused in
  the worktree (`outcome: "conflicted"` + `conflictFiles`, with the file list repeated inside
  `message`) for the next land to resume, or unwound by `kanban task land --abort`. Land never runs
  `rebase --abort` on a continue that fails after the agent staged its resolution, and a commit whose
  change is already upstream is `--skip`ped, so a resolution can never be lost. `stage`
  (`commit`/`fetch`/`integrate`/`push`) names the step that stopped. Landings are serialised per
  repository by `getTaskLandLock` (`kanban-task-land.lock`, separate from the sync lock because a
  land takes that one at the end and file locks are not reentrant). Conflicts confined to
  `.kanban/**` are merged with `mergeProjectMemoryContent` instead of being handed back, and
  `landAutoRebase` turns the integration off. The worktree contract and the commit prompt default
  point agents at it and forbid hand-run git against a base checkout, so Kanban owns every base-ref
  change; the conflict policy they teach comes from `src/prompts/conflict-resolution-policy.ts`, the
  same block the divergence hand-off prompt renders.
- **A land outlives its caller.** `kanban task land` is only a client; the work runs in
  `landTaskWork` inside the runtime, so an agent shell that cuts commands off at 30 s kills the
  report, not the land (`docs/shell-tool-timeout-upstream.md` explains that budget and why
  `CoreSessionConfig` cannot change it). Three modules make the outcome recoverable:
  `src/workspace/task-land-result-store.ts` records every response per task
  (`~/.cline/kanban/task-land-results/<task>.json`) from `workspace-api.landTask` *before* it
  returns; `src/workspace/task-land-status.ts` is the read-only probe behind
  `kanban task land --status` (`workspace.getTaskLandStatus` — a query that takes **no** lock and
  runs only reading git commands, so it can answer while a land is running); and
  `task-land-inflight.ts` makes a second land for the same task *join* the first
  instead of queueing ~3 minutes on `kanban-task-land.lock` and timing out again. An `--abort` never
  joins, because it is a deliberate second operation. The probe also derives the `gitStatus` the
  agent should report and names a paused integration's files, so "did my land work?" is a command
  rather than a guess.
- `kanban task land --branch <name>` lands the same work **without touching the base ref**: it commits
  the worktree, integrates `origin/<name>` when that branch already exists, and pushes
  `HEAD:refs/heads/<name>`, then skips `base-branch-sync` because the user's checkout does not sit on
  that branch. `parseTaskLandRequest` refuses the ref shapes git rejects (a leading dash, whitespace,
  `..`, a trailing slash, a `.lock` suffix) and strips a `refs/heads/` prefix. This is what the
  `Open Feature Branch` action prompt uses.
- Project memory is kept out of git's way by modules that only make sense together:
  `src/memory/memory-path-scope.ts` (`isMemoryPath` / `isMemoryOnlyAhead` — which changes and which
  commits are Kanban's own; the ahead set is read from the **commit range**
  `git log <remote>..HEAD`, never from `git diff <remote> HEAD`, because a tree diff also lists
  what the incoming side changed and a checkout that is behind would stop reading as memory-only),
  `src/memory/project-memory-merge.ts` (model-backed 3-way merge of two memory versions,
  deterministic union as the no-model fallback, compaction when the merge exceeds the size budget),
  `src/memory/memory-only-push.ts` (the decision ladder: gates first, then the locks) with
  `src/memory/memory-push-settle.ts` (`prepareMemoryLanding` decides and merges with no side
  effects; `applyMemoryLanding` re-reads origin, builds the commit and pushes it) on top of
  `src/memory/memory-push-commit.ts` (the commit in a temporary index, and the gated atomic move of
  the checkout onto it), `src/memory/memory-push-skip.ts` (the reason list, its wording, and which
  reasons will not clear themselves), `memory-push-retry.ts` (the failure streak behind the give-up
  report), and `src/workspace/memory-safe-checkout.ts` (carry a pending `.kanban/memory.md` through
  a branch move instead of stashing it into a conflict). Every landing is one of: fast-forward push,
  fold into a memory-only origin tip under a lease, or settle a behind-and-ahead checkout onto
  origin — and all three build the commit off `origin/<base>` first and move the checkout last.
  `src/workspace/base-branch-memory-settle.ts` runs the push whenever the ahead set is memory-only
  (the sync ladder calls it, reports `memory-settled`, and puts the skip reason on the response).
  The memory pass pushes on **every** tick, so a lost race is retried instead of stranding the
  commit. `autoRebaseMemoryOnlyDivergence` lets the autosync rebase what could not be settled, and
  `memorySquashOnOrigin` controls the fold. The merge prompt is editable in Settings -> Memory
  (`mergePrompt`).
- A diverged branch that carries **the user's own commits** is the only state Kanban does not
  resolve by itself: it is reconciled by `workspace.reconcileBaseBranch` →
  `base-branch-reconcile.ts`, or left to the `⇅` control. Rebase is the default and merge is an
  explicit alternative; a conflict aborts the operation and restores the stash before returning
  `reconcile-conflicted`, so a failed attempt leaves the checkout untouched. A memory-only
  reconcile pushes the memory it rebased (`lock: false`, the caller holds the sync lock); a
  divergence the user owns is never pushed. Any rebase/merge/cherry-pick already in progress
  blocks the call (`reconcile-blocked`).
- The ladder itself is `src/workspace/base-branch-autosync.ts` (`runBaseBranchAutosync`): sync
  (fast-forward + memory settle) → rebase a memory-only divergence → report. It runs where the
  change happened, so a **land in a project nobody has open** settles that checkout too —
  `task-land.ts` calls it after the push and appends what the reconcile did to the land's
  message. The same ladder is reachable on demand through `workspace.autosyncBaseBranch`, which
  is what `use-base-branch-autosync` asks for the open project once per (branch, behind count);
  that hook now only asks and reports, it never decides or reconciles anything itself.
- The divergence has no toast. It is derived state (`aheadCount > 0 && behindCount > 0`),
  so `use-base-branch-autosync` stays silent about it and the top bar renders a one-glyph
  `⇅` control next to the branch button. The control's popover owns the actions; the
  automatic path only reconciles when Settings → General → "Rebase diverged branches
  automatically" is on, or for Kanban's own memory-only divergence. The hook is nevertheless
  the **trigger for the hand-off**: when the runtime's automatic memory-only reconcile comes
  back `reconcile-conflicted` it calls `onAgentHandoffNeeded`, the top bar threads that as
  `branchReconcileHandoffToken`, and `useBaseBranchReconcile` consumes it once to open the
  hand-off. `reconcile-conflicted` / `reconcile-blocked` are not silent outcomes, so a failed
  reconcile never looks like "nothing happened".
- Agent-assisted conflict resolution is a two-step hand-off, both steps gated on
  Settings → General → "Offer agent-assisted conflict resolution":
  `prepareBranchReconcileWorktree` creates a scratch worktree under
  `~/.cline/kanban/reconcile-worktrees/`, starts the rebase there and returns the
  conflicted files; the prompt (Settings → Action Prompts → "Resolve Divergence") names
  that path and forbids every other checkout. `landBranchReconcileWorktree` verifies the
  result first — no operation in progress, clean tree, origin an ancestor, same commit
  count — and only then moves `refs/heads/<base>` and resets the checkout through the
  stash ladder. The agent never touches the user's working copy.
- The project-memory prompt needs the **main repo root** (`projectRepoPath`), because
  `<repo>/.kanban/memory.md` is not inside the task worktree; the `.clinerules` prompt
  targets the task worktree instead so the learning can be committed with the task.

### Task time tracking

- **Agent time runs from the turn's first model request to the turn end.** `cline-turn-timing.ts`
  arms `turnStartedAt` on the adapter's `iteration_start` (`armTurnTimingPatch` is a no-op when
  already armed, so one turn is one clock) and books the elapsed span at `run-finished` / `done` /
  `settleTaskLandCompletion` / terminal `error` / session `ended` / `emitTurnCanceled` /
  `recordTaskFailure`; it parks (settle + re-arm on resume) when a turn stops on a user-attention
  tool. `clearActiveTurnState` is **not** a turn boundary — the adapter also calls it for a bare
  session-status event. Contributions are clamped (`MAX_TURN_CONTRIBUTION_MS`), a summary rebuild
  carries the total (`session-summary-carry.ts`), and a shutdown/restart settles a stale start at
  `updatedAt`, never at "now". The settled increment is mirrored into the durable task record
  (`emitSummary` → `noteAgentTimeDelta` → `recordTaskAgentTime`, first summary per task seeds the
  baseline), because `sessions.json` is written from the browser's copy of the board state;
  `timeTracking.getTaskTime` takes `max(record, live summary, disk)`. The booking goes to the
  **repository's** record (`bookAgentTime`: `repoPathByTaskId` from the session start, or
  `resolveOwningRepositoryPath` for a worktree-only summary) — the summary's `workspacePath` is the
  task worktree, and a worktree-keyed record is never read back.
- **Focused time is the transcript viewer being open.** `useTaskViewTracking` (in `card-detail-view`)
  samples every 15 s and credits a tick while the tab is visible; `window.blur` does not stop it. A
  gap larger than one tick is discarded and starts a new session — that is what makes a sleeping
  machine book nothing (no idle detector, no wake-up handler). The client flushes about once a
  minute and on hide/unmount; `time-tracking-api.ts` accumulates in memory and persists coarsely, so
  a heartbeat never rewrites `sessions.json` or re-broadcasts the board. Time in the create-task
  dialog is measured user time too and rides the same endpoint (`recordTaskViewTime`).
- **Focus sessions, inferred gaps, estimates.** Heartbeats carry `sessionId` + `sessionStartedAt`,
  so the record holds bounded `focusSessions` (`{ id, startedAt, endedAt }`).
  `time-tracking-focus-gaps.ts` counts the gaps between consecutive sessions inside
  `MIN_INFERRED_GAP_MS` (2 min) .. `MAX_INFERRED_GAP_MS` (4 h); `time-tracking-focus-gap-judge.ts`
  optionally asks the shared Decisions provider one `noul` per closed gap and may only reject one
  (verdicts in `focusGapVerdicts`, asked once, `judgeFocusGaps` opt-in). `estimatedPreMs` /
  `estimatedPostMs` / `estimatedReason` come from the generation's optional `preTask` / `postTask`
  fields, grounded in the land's `nextSteps` (read from the last
  `task_land` message by `time-tracking-report-prompt.ts`); the card reaching Done stamps
  `doneAt` once.
- **Records are machine-local**: `~/.cline/kanban/time-tracking/<project>-<hash>.json`
  (`KANBAN_TIME_TRACKING_STORE_DIR` overrides the directory), one file per project, `{ tasks }`,
  written under `lockedFileSystem`. A record holds `agentTimeMs`, `timeFocussedMs`, `focusSessions`,
  `focusGapVerdicts`, the estimates, `doneAt`, up to 20 manual positions (30-minute steps) and the
  last five reports; `reportGeneratingSince` / `reportError` describe a running or failed generation. Legacy
  fields (`userMs`, `beforeTaskMs`) migrate on load into `timeFocussedMs`, and `finalizedAt` is dropped
  (`time-tracking-store-migration.ts`).
- **A report is generated out of band, never as a turn**: `timeTracking.generateReport` starts a
  one-shot completion (`time-tracking-report-runner.ts` → `runSdkOneShotCompletionWithUsage`, the
  configured Cline provider) with the prompt built by `time-tracking-report-prompt.ts`; the reply
  is parsed by `time-tracking-report-generation.ts` (JSON contract + `REPORT_GENERATION_SYSTEM_PROMPT`),
  rendered by `buildTimeTrackingReport`, saved, and the pre-/post-task estimates recorded. There is
  no session, no transcript entry and no card move, so it also works for a Done card. The record
  carries `reportGeneratingSince` / `reportError` while it runs and the dialog polls `getTaskTime`
  (`useTaskTime`, 1.5 s) to show it in its report box. The call is booked in the usage ledger as
  `kind: "auxiliary"` with provider/model/tokens/cost and the measured generation window.
- **A report is never "final"**: `saveReport` edits the text (`saveTaskTimeReportText`, `editedAt`),
  the primary button is `Generate report` and replaces the report (the newest of the last five is
  what the dialog shows), and `reportStale` compares the report's `trackedMs` snapshot with the
  current measured total. The sidebar band shows a green check after `Report` when a report exists.
  The report language defaults to the global `language` setting; the dialog's picker overrides it
  for one report only. A Done card's detail renders `DoneCardActions` (Restore task, then Generate
  time tracking report → the dialog with `autoGenerate`).
- **The buckets overlap on purpose**: watching the agent work counts on both clocks, so the readout
  and the report keep agent / focused / manual apart, and `totalMs` is that measured sum. The
  inferred between-session time, the pre-/post-task estimates and the between-turn reading span are
  estimates: shown with a tilde, summed in `estimatedMs`, never added to `totalMs`.
- **The sidebar band is one row**: `TaskTimeSection` renders `Task time`, two centred chips (`U:`
  focused, `A:` agent) and the `Report` button; a chip reads `42m` under an hour and `1h 7m` past
  it (`utils/format-duration.ts`, exact hours drop the minutes). The full breakdown is the chips'
  native `title` (`buildTaskTimeBreakdown`) and the dialog (`task-time-dialog.tsx`).
- Settings (machine-wide, like the memory prompts): `~/.cline/kanban/time-tracking.json` —
  `enabled`, `trackUserTime`, `measureBeforeTaskTime`, `inferBetweenFocus`, `judgeFocusGaps`,
  `language` (default `en`), style, number format and the two report prompt templates; edited in
  Settings → Time tracking.

### Usage accounting (spend and generation speed)

- **One sample per completed model request, recorded at the event seam.** The adapter's `usage`
  branch reports that request's own token/cost deltas and measured window through
  `onRequestUsage`; `ClineTaskSessionService` adds task, workspace and the resolved provider/model,
  and `src/usage/usage-recorder.ts` folds it into a bucket. Session summaries are never diffed: a
  rebuild (restore from Done, restart rebind, `/clear`) moves `carriedCostUsd`, so a diff would be
  neither monotonic nor attributable.
- **`~/.cline/kanban/usage/<YYYY-MM>.json`** (`KANBAN_USAGE_STORE_DIR` overrides) holds one file per
  month, bucketed by day × hour × kind (`agent` / `auxiliary`) × provider × model × project.
  `record` is synchronous and O(1) into a pending overlay; a debounced flush (30 s, and on shutdown
  from the server's `close`) merges it under the file lock, so the SDK event path never does I/O and
  the board rebuild path is untouched.
- **A price is only ever the provider's.** Per-request `cost` when reported, else the growth of the
  run's `totalCost` (baseline reset when it goes backwards = a new agent run). Neither → the request
  counts and `unpricedRequests` says so, so a scope with no price renders `—`, never `$0.00`.
  Kanban's own paid call (the auto-continue judge) is recorded as `auxiliary` from `runtime-api`.
- **Comparisons use the same elapsed span**: today vs yesterday up to the same clock time, this week
  (Monday 00:00 → now) vs the same span last week. The boundary hour is included on both sides, so
  the in-progress hour is visible; the asymmetry is bounded by one hour.
- **`usage.getOverview` is machine-wide** (a plain procedure, like the time-tracking settings) and
  returns today/week with their predecessors, a daily series for the chosen range, and
  provider/model/project breakdowns whose weighted `Σ outputTokens / Σ windowMs` rate supports
  "is this model slowing down?". Generation speed is only *shown* in the dialog; cost is the readout
  that stays on screen.
- **The top bar carries the always-on spend pill** (`UsageSpendPill`: today, this week, neutral trend
  arrows) and App fetches the overview once for both it and `UsageDialog`, so the two cannot
  disagree. Switching the pill off is browser-local (`stores/usage-pill-store.ts`) and leaves the
  wallet icon as the way back. No history is backfilled from `sessions.json` (it has no per-request
  timestamps); the dialog names the day the ledger begins.

## Configuration & persistence

- Kanban runtime config: selected agent, shortcuts, action prompt templates (commit, PR,
  project memory, .clinerules), project list,
  context compaction settings (auto-compact, aggressiveness, strategy, window override).
- Workspace state/project config: per-project board/UI state.
- Cline provider settings, keys, OAuth tokens: SDK-backed provider store.
- Cline chat history: SDK persisted session artifacts (source of truth on reload).
- Project memory: `<repo>/.kanban/memory.md` (committed; automatic passes commit it themselves)
  + `.kanban/config.json` (project overrides: toggles, size budget).
  Both features share that one file through `config/project-config.ts`, which merges a writer's
  own keys instead of replacing the document.
- Granted checkouts per task: `~/.cline/kanban/task-linked-checkouts/<task>.json` (local, never git).
- Credential bindings: `~/.cline/kanban/secrets.json` (local, mode `0600`, override
  `KANBAN_SECRETS_SETTINGS_PATH`). Bindings only — a provider id and a reference, never a value.
- Granted secrets per task: `~/.cline/kanban/task-secret-grants/<task>.json` (local, never git,
  written from the UI only; override `KANBAN_TASK_SECRET_GRANTS_DIR`).
- Usage ledger: `~/.cline/kanban/usage/<YYYY-MM>.json` (local, never git), one file per month,
  hourly buckets per kind/provider/model/project.
- `task_land` (`src/cline-sdk/task-land-tool.ts`) is the Cline-session path to a landing: the
  runtime executes an `extraTools` handler with **no timeout**, so a land can run the repository's
  pre-commit checks for minutes. The tool takes the human-facing sections as separate arguments
  (`headline`, `subtitle`, `whatChanged`, `nextSteps`, `acceptance`, validated by
  `src/workspace/task-land-report.ts`) plus `message`/`branch`, streams progress (`git-stream.ts`
  runs git line by line; `task-land-progress.ts` derives phase, elapsed, latest line and finished
  test files), and returns the facts, the sections and a bounded `outputTail` to the model. It is
  advertised only for task sessions; home sessions and CLI agents keep `kanban task land`.
  `commitTaskWork` retries an `index.lock` clash by wall-clock budget (2 attempts, 2 min), because
  each attempt re-runs the hook. The sections travel with the recorded result
  (`task-land-result-store.ts`), which is what a widget or a card reads later.
- The tool's arguments and their rejection live in one place: `src/cline-sdk/task-land-tool-input.ts`
  owns the schema (whose descriptions state every limit), `parseTaskLandToolInput` and
  `resolveTaskLandToolInput`. Lengths are **soft**: a section over its limit but within 15 % is kept
  exactly as written, and a real overrun is clamped at a word boundary with `…`, because a model
  cannot count characters and refusing a 206-character subtitle only buys a retry. Only *content* is
  refused (missing, empty, placeholder), and a refusal is a **correctable round-trip**, not a
  landing: the tool returns `{ ok: false, outcome: "invalid_input" }` (the `afterTool` hook marks it
  `isError`, so the turn continues), `cline-event-adapter` opens no row at `content_start` /
  `content_end` (`entry.suppressedToolCallIds`), the SDK's mistake-tracker notice for a `[task_land]`
  failure is not written to the transcript (`isTaskLandToolFailureNotice`), and
  `cline-message-repository` makes the same decision when it rehydrates persisted `tool_use` blocks —
  a reload must not resurrect a widget for a call that only produced a correction for the model.
- Nothing serialized is ever written as the agent's words: `src/cline-sdk/cline-text-noise.ts`
  (`shouldWriteAssistantText`) rejects a whole text that is a tool call (`isSerializedToolCallText`)
  or a `task_land` payload (`isTaskLandToolPayloadText`). Every whole-text writer applies it —
  `assistant-message`, `content_end`, `run-finished` / `done` (whose `outputText` is the payload of a
  `completesRun` tool, including a *failed* landing) and hydrated history. A streamed reply that
  turns out to be a serialization is emptied (`clearActiveAssistantMessageContent`) rather than left
  half-visible.
- The land's surface is the transcript: `task-land-widget.tsx` renders a `task_land` tool call as
  a job (spinner → ✓✓ / error, border colour, elapsed, finished test files, and a Summary
  disclosure with the agent's sections + the captured output). Its live data rides on the tool
  message itself: the tool's `emitUpdate` reaches the adapter as a **`content_update` /
  `contentType: "tool"`** agent event (the runtime translates its own `tool-updated` event first),
  `readTaskLandProgress` narrows the payload, and `updateToolCallProgress` patches
  `meta.toolProgress` on the in-flight message — already the stream the browser receives.
- `task-land-stepper.tsx` is the step ladder (Commit → Integrate → Push → Checkout): done steps
  carry a green check and a green connector, the running one a spinner and `aria-current="step"`,
  and a failed land marks the step it stopped at in red. `task-land-phases.ts` owns the ladder's
  pure state: `resolveTaskLandActivePhase` takes the phase from live progress while it runs and
  from the reported `stage` once it stopped, `resolveTaskLandPhaseState` decides each step's state,
  and `resolveTestFileProgressPercent` turns the finished-file count into the bar.
  `task-land-widget-utils.ts` keeps the parsing (sections, outcome, review, git status), and
  `task-land-summary.tsx` renders the report itself, which the widget only offers once the landing
  succeeded — its sections describe an outcome. The report unfolds **inside the land's own
  transcript row**, under the button that opens it (`aria-expanded` + a chevron), and opening it
  aligns the **card's** top with the transcript's top (`scrollIntoView({ block: "start" })` on the
  card root, not on the panel): a landing ends the turn, so its row is usually the last one, and
  landing the whole green box in the frame the top bar and sidebar leave is what keeps the click
  from looking like a no-op.
- The turn a successful landing ends: `task_land` declares `lifecycle: { completesRun: true }`, so
  the agent run stops as soon as a landing returns — the sections the agent passed ARE the report,
  and another model turn would only restate them. A failed landing is marked
  `isError` by the `afterTool` hook in `src/cline-sdk/task-land-completion.ts` (the only way a
  returned, not thrown, result can keep the agent loop running), so the agent gets the turn back
  with the structure it needs to recover. The landing settles its own turn from inside Kanban:
  `cline-task-session-service`'s `recordTaskLandOutcome` records `lastLand` and, for a completed
  landing, applies `buildTaskLandCompletedTurnPatch` (`src/cline-sdk/task-land-completion.ts`) —
  the land's line becomes the card's final message, `reportedKanbanStatus` is `complete`, and the
  summary moves to `awaiting_review` through Kanban's own broadcast. `cline-event-adapter` applies
  the same patch when the SDK reports the run ending (`readTaskLandCompletion`), so whichever
  arrives first the card reads the same and a session whose event stream went quiet cannot leave a
  landed card `running`. The tool reports the result *before* running the review (`onResult` /
  `onReview` are separate callbacks), and `restartTaskSession` carries `workspacePath`, `baseRef`
  and both callbacks so a restarted session keeps its `task_land` tool.
  The card's committed/pushed checks read `RuntimeTaskSessionSummary.lastLand`, which outranks the
  agent's `GIT_STATUS:` claim and is rehydrated from the durable land record on a rebuild — that is
  what keeps ✓✓ after a restore from Done.
- **Auto-review's card action runs runtime-side** (`src/auto-actions/`), for every project rather
  than only the open one. `createTaskAutoActions` is bound to the runtime state hub
  (`onTaskSessionSummary`, the listener seam auto-continue also uses) and called from `queueTaskSessionSummaryBroadcast` — the one
  funnel both session owners pass — so a summary settling into `awaiting_review` (including the
  settle a successful land writes from inside Kanban) is enough to act. The rule is pure
  (`review-auto-action.ts`): a landed card moves to Done for `commit` mode because the work is
  already pushed, and asks for its PR once for `pr` mode; a review that arrives with uncommitted
  work fires the card's configured git action once (`src/prompts/task-git-action-prompt.ts` builds
  the prompt from the same Settings template the action row uses), and the card moves to Done on
  the settled turn that leaves the worktree clean. Arming is per task, the decision is keyed on the
  turn plus the landing (`reviewAutoActionKey`) so a re-emitted summary cannot act twice, and only
  the `awaiting_review` state counts — `awaiting_review` from a plain session-status event is not a
  turn. Done means Done: the card moves, its session is stopped and its worktree dropped (lossless,
  like any trash move). A blocked send is reported through `reportRuntimeWarning`, never silently.
  `useReviewAutoActions` is gone from the web UI: a browser that fired a second copy would double
  an agent turn. It only acts on a turn this run watched settle — the first summary a run sees for a
  task is adopted, never acted on, so cards hydrated at startup are left for a human.
- The deterministic commit review (`src/review/task-review.ts`) runs on every landed commit, in the land tool before
  it returns: it reads the commit's file list and a bounded `git show` per file, so it stays
  cheap and model-free. A focused test (`.only`) is the one `fail` — it disables the suite — while
  `.skip`, source-without-test, a `package.json` change without a version bump, `.kanban/`-only
  commits and debug leftovers warn. The verdict is carried as `RuntimeTaskSessionSummary.lastAutoReview`
  (and in the tool result, so the widget's Summary lists the findings); the card shows a pill only
  for a non-`ok` verdict. A judge second opinion is a future opt-in layer that may only add
  findings, never clear a `needs_fix`.
- The progress denominator comes from the project, not a cache: `src/workspace/task-land-test-count.ts`
  follows the repository's pre-commit hook through `package.json` to its `vitest run <filters>` and
  runs `vitest list --filesOnly` with the same filters (that command only resolves include
  patterns — it imports no test file, ~0.2 s here). The tool sets `filesTotal` on the progress
  reporter before the land starts, so the widget's bar is exact from the first finished file; a
  failed probe simply leaves the count without a denominator.
- Cross-project handoffs: `~/.cline/kanban/task-handoffs/<origin>__<target>.json` (local, never git) —
  which follow-up in another project blocks which task, written by `kanban task handoff`.
- Last task land per task: `~/.cline/kanban/task-land-results/<task>.json` (local, never git) — what
  `kanban task land --status` reads when the caller never received the response.
- Global memory: `~/.cline/kanban/global-memory.md` (machine-wide, never committed) +
  `~/.cline/kanban/global-memory.json` (inject toggle, block size budget).
- Global memory prompts: `~/.cline/kanban/memory-defaults.json` (Settings -> Memory).
- Raw memory history archive: `~/.cline/kanban/workspaces/<id>/archive/*.jsonl` (local only, never
  git; append-only) + `archive-state.json` (consumption watermarks).

## Testing

```bash
npm run test            # runtime tests (vitest)
npm run web:test        # web UI tests (vitest, jsdom)
npm run typecheck       # runtime typecheck
npm run web:typecheck   # web UI typecheck
```

Runtime tests: `test/runtime/` (unit), `test/integration/` (flows).
Web tests live next to source as `*.test.ts(x)`.

## Turn guard (spend steps + repeated tool calls)

- `src/turn-guard/turn-guard-settings.ts` — machine-wide `~/.cline/kanban/turn-guard.json`
  (`spendGuardEnabled`, `spendEveryUsd`, `repeatGuardEnabled`, `repeatThreshold`; defaults on, $4,
  10), locked atomic read/write, corrupt file falls back to the defaults.
- `src/turn-guard/turn-guard-spend.ts` — pure: `resolveSpendGuardCheck` (blocked when the task total
  reaches `step × everyUsd`), `nextSpendGuardStep`, `resolveSpendGuardStep`.
- `src/turn-guard/turn-guard-repeat.ts` — pure: the repeat detector. A call's identity is the **whole
  call** (`toolName` + a sha256 of the canonical, key-sorted input), never the truncated display
  summary the card shows, which is carried only as the label a `repeat` question displays.
  `isWaitToolCall` exempts a `run_commands` call that only waits (`sleep`), and
  `repeatSignatureWindow(threshold)` derives the window (`max(12, 2 × threshold)`) so raising the
  threshold does not stop catching a two-call alternation. Per-turn history lives on
  `ClineTaskSessionEntry.recentToolSignatures`.
- `src/turn-guard/turn-guard-message.ts` — the one wording for the activity line, the modal body and
  the refused-send error; every variant names where the answer is given (`GUARD_CONFIRM_AFFORDANCE`).
- `src/core/task-spend.ts` — the one task total (carried + `usage` + auto-continue), shared with the
  web-ui through `@runtime-task-spend`.
- Runtime: `cline-task-session-service` evaluates the spend trigger after a usage patch and the
  repeat trigger from the adapter callback, stamps `pendingGuard` on the summary and aborts the turn.
  `refuseTurnForGuard` is the one gate, used by **both** dispatch seams — `sendTaskSessionInput` and
  the launch turn in `startTaskSession` (a cold start after a restart used to walk past the
  question). Any turn that actually starts clears `pendingGuard` (a question and a `running` summary
  must never coexist: both triggers early-return while one is set). `confirmTaskGuard` raises
  `spendGuardStep` (next multiple above the spent total) or resets the repeat window. `sessions.json`
  carries `spendGuardStep` / `pendingGuard` and `session-summary-carry.ts` keeps both across a rebuild.
- tRPC: `runtime.getTurnGuardSettings`, `runtime.saveTurnGuardSettings`, `runtime.confirmTaskGuard`.
- Web UI: `components/shared/turn-guard-section.tsx` (Settings → Turn guard),
  `hooks/use-pending-guard.ts` (which question the dialog auto-opens for; a dismissal is cleared when
  the selected card changes), `hooks/use-turn-guard-confirm.ts` (the one confirmation action),
  `components/turn-guard-dialog.tsx` (mounted once in `App`),
  `components/detail-panels/turn-guard-pending-row.tsx` (the same question above the composer for the
  selected card, so a dismissed dialog is never a dead end),
  `components/shared/turn-guard-sentence.tsx` (the one sentence both render),
  `runtime/turn-guard-query.ts`.

### Cross-project attention (the top-bar bell)

- `utils/cross-project-attention.ts` — pure: one item per task that is waiting on the user (a
  `pendingGuard`, a `failed` turn, an armed `queuedTurnAt`), ranked guard → failed → queued and
  newest-first within a kind. Synthetic sessions (the home agent chat and shell terminals) are
  excluded, and a card title resolves only for the open project because that is the only board the
  browser has.
- `components/attention-indicator.tsx` — the bell and its popover list, rendered by `top-bar.tsx`
  from `App`'s derived `attentionItems`; it renders nothing when nothing needs the user. Opening an
  item is a project switch plus a parked card selection (`pendingAttentionTarget`), applied once the
  target board has hydrated — the jump is what reveals the card.

## Secrets (external credential bindings)

`src/security/secrets/` — Kanban stores **bindings**, never values. A logical name
(`openrouter.apiKey`) maps to `{ provider, ref }`; the value is redeemed at use.

- `secret-names.ts` — `KNOWN_SECRETS` (name, label, description, env fallback, preferred provider)
  and `deriveEnvVarName` (`openrouter.apiKey` → `OPENROUTER_API_KEY`). Adding a secret is a row here.
- `secret-provider.ts` — the interface (`isAvailable`, `read`, optional `list`) plus
  `SecretResolutionError` with reasons `unavailable | not_found | denied | timeout | invalid_response`.
- `secret-command.ts` — the single spawn seam: `execFile`, no shell, bounded output, timeout, and a
  `spawnError` so "not installed" is distinguishable from "refused".
- `env-secret-provider.ts`, `keychain-secret-provider.ts` (macOS `security` / Linux `secret-tool`,
  ref `service:account`), `bitwarden-secret-provider.ts` (`bws secret get|list`, token via the child
  env, never argv), `onepassword-secret-provider.ts` (`op read`, service-account token).
- `secret-resolver.ts` — the only consumer API: `resolveSecret` / `requireSecret` /
  `readCachedSecret` (sync, for the auto-continue key path) / `primeSecrets` / `testSecret` /
  `describeSecretSettings` / `listSecretOptions`. Order is **binding → the definition's env var**;
  values cache 5 min, misses 30 s. `configureSecretProviders` replaces the set (tests).
- `secret-settings.ts` — `~/.cline/kanban/secrets.json` (`schemaVersion`, `defaultProvider`,
  `bindings`), mode `0600`, locked write, corrupt file → defaults, `null` removes a binding, names
  validated on write so a binding that cannot be read back is refused.
- `task-secret-grants.ts` — `~/.cline/kanban/task-secret-grants/<task>.json`, `{ name, envVar|null }`.
- `session-secret-env.ts` — `SESSION_ENV_DENY_LIST` and `buildAgentSessionEnvironment`; a task session
  is `buildTaskSessionEnvironment` (deny list + grants), an explicit shell terminal keeps
  `process.env`. `KANBAN_SESSION_ENV_KEEP_SECRETS=1` is the escape hatch.
- `secret-redaction.ts` — shape patterns plus every value the resolver has read; wired into
  `cline-sdk/cline-log-serializer.ts`, so a provider body or a `bws` failure cannot print a key.
- tRPC (`src/trpc/secrets-api.ts` + `app-router.ts`, machine-wide): `secrets.getSettings`,
  `saveSettings`, `test`, `listOptions`, `getTaskGrants`, `saveTaskGrants`. Saving invalidates and
  re-primes the resolver, so a sync consumer sees a new binding immediately.
- Runtime wiring: `runtime-server.ts` builds `createSecretsApi()` into the tRPC context and primes
  the known secrets once at startup (non-blocking — a vault outage must not stop boot).
- Web UI: `runtime/secrets-query.ts`, `hooks/use-secrets.ts`, `components/shared/secrets-section.tsx`
  (Settings → Secrets: provider availability, one row per secret with provider + ref + Test).
- Setup and troubleshooting: `docs/fork/secrets-bitwarden.md`. Confinement: `docs/fork/sandbox-runbook.md`.
