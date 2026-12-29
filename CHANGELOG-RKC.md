# RKC changelog

This fork's own changes, newest first. Upstream's `CHANGELOG.md` stays release-prep material; every
change to this fork prepends an entry here under `## Unreleased` in the same landing.

## Unreleased

### Fixed

- **A resumed task can no longer lose its spend.** A card that had landed, generated a time report and
  was then resumed showed $0.19 although it had cost $1.49. Three things compounded. `sessions.json`
  is written by the browser and only when the *board* changed, so a turn that ended while the browser
  was closed never reached it — the stored summary was the card's state at 00:05:15 while the session
  kept working until 00:27 (118 requests, $1.04) — and the next restart hydrated that copy.
  `resolveCarriedSpendPatch` then preferred the (stale) summary over the SDK's persisted session
  total instead of keeping the larger figure, so the resume carried $0.19 where the SDK recorded
  $1.22. And `workspace.saveState` / `buildWorkspaceStateSnapshot` overlaid the terminal manager's
  startup-hydrated summaries over the payload, writing that startup copy back over every Cline
  task's summary on each browser save. The carry now keeps `max(carried + usage, metadata.totalCost)`
  (never a sum); the overlay is newest-wins and live-wins
  (`src/core/session-summary-overlay.ts`); and opening a card's transcript — which already reads the
  persisted session — repairs the hydrated summary from it
  (`terminalManager.reconcileTaskSpendFromPersistedTotal`), so a card that hydrated stale heals
  itself. The usage ledger was never affected, which is how the gap was visible: it and the SDK's
  per-message costs agree on the full $1.4877.
- **Agent time is booked against the repository, not the task worktree.** `noteAgentTimeDelta` passed
  `summary.workspacePath` (the worktree) into `recordTaskAgentTime`, and the time-tracking store keys
  one record per repository path — so the durable agent-time mirror landed in a per-task file
  (`time-tracking/casabot-meetbot-7074483352.json`, 569,355 ms for ffb74) that `getTaskTime` never
  reads (the repository's record showed 0). The service remembers the repository from the session
  start and resolves a worktree-only summary through `resolveOwningRepositoryPath`.

### Changed

- **Time reports are generated, not finalized.** The report-generating turn is gone: `Generate
  report` runs one out-of-band completion (the configured Cline provider) and writes the report
  into the dialog, with a spinner in the report box while it runs and nothing in the transcript.
  The call is booked in the usage ledger as `auxiliary` (provider, model, tokens, cost, measured
  window), so report spend counts toward the cost and speed stats. A report is never final: it can
  be edited and saved, regenerated at any time, and the dialog flags it stale when the tracked
  total moved since it was generated. The report language defaults to the global setting
  (Settings -> Time tracking) with a per-report override in the dialog. The sidebar band shows a
  green check after `Report` instead of the word "finalized", and a Done card's detail carries
  `Restore task` plus `Generate time tracking report` (which never restores the card).

### Added

- **Time tracking now measures what it promises, and estimates the rest.** Agent time runs from the
  turn's first model request (`iteration_start`) to the turn end and is mirrored into the durable
  per-task record — `getTaskTime` takes the maximum of record, live summary and disk, because the
  dialog used to read a stale `sessions.json` snapshot and therefore showed `0m` for a whole task.
  Focused user time counts while a task's transcript viewer is open and the tab is visible (window
  focus is no longer required) and includes the create-task dialog; the gaps between two visits
  (2 min – 4 h) are inferred as between-turn time, optionally judged by Jev (reject-only). The
  finalizing `time_tracking_report` call may now also estimate the work before and after the task
  (`preTask` / `postTask`), grounded in the land's next steps, and the card reaching Done stamps the
  completion moment. Estimates are labelled and reported apart from the measured total. The
  sidebar band is one row: `Time`, two chips (`U:` focused, `A:` agent) and `Report`, with the full
  breakdown behind the tooltip and in the dialog.
- **Going back to a task no longer re-reads its transcript.** The live chat store is a delta buffer
  (it drops a task's messages the moment nothing observes it), so every re-selection paid the whole
  persisted-history read — seconds and tens of MB of heap for a maxed 1M-token conversation.
  `web-ui/src/stores/transcript-cache-store.ts` now keeps loaded transcripts in a byte-bounded LRU
  keyed by project **and** task, and `useClineChatSession` serves a hit with no history request and no
  loading placeholder. The task on screen is pinned and never evicted; a project switch hands its
  entries back; `reloadChat` (fork, prong switch, prune, `/clear`) and the runtime's
  `task_chat_cleared` frame invalidate instead of serving, so a stale copy can never win. An entry
  records the summary `updatedAt` it was written from: a quiet task costs no request, while one that
  ran while off screen is shown at once and refreshed behind it. The budget is a browser preference
  (`Settings → Appearance`, `LocalStorageKey.TranscriptCacheBudgetMb`, default 64 MB); lowering it
  evicts immediately.
- **`board.json` no longer carries base64, and `sessions.json` no longer carries whole transcripts.**
  Card images move into a content-addressed store (`src/state/card-image-store.ts`,
  `~/.cline/kanban/card-images/<sha256>.<ext>`, `KANBAN_CARD_IMAGE_STORE_DIR`): the card keeps the key,
  `GET /api/card-images/<ref>` serves the bytes to the browser, and a session start hydrates them back
  into the inline shape the agent needs. A settled session summary is persisted *projected*
  (`src/state/session-summary-projection.ts`): the activity prose a card renders is bounded to 160
  characters, every field a surface reads (cost, git status, land, review, warning, guard, timing,
  checkpoints, prongs) is kept whole, and a live state is never touched. Entries whose card no longer
  exists are pruned after 14 days (`src/state/session-prune.ts`,
  `KANBAN_SESSION_PRUNE_RETENTION_DAYS`); a settled card in Done is compacted, never deleted, because
  its summary is what renders its cost and git chip. Both happen at the one write seam and, for
  boards written by older builds, in a startup maintenance pass
  (`src/state/workspace-state.ts` → `runWorkspaceStateMaintenance`), which bumps the revision only
  when a file actually changed so a connected browser re-reads it.
- **Credentials now come from an external secret manager, and Kanban stores bindings instead of
  values.** `src/security/secrets/` maps a logical name (`openrouter.apiKey`) to `{ provider, ref }`
  in `~/.cline/kanban/secrets.json` (mode `0600`), resolved on use through a provider seam —
  **Bitwarden Secrets Manager** (`bws`, machine account + access token), the OS keychain, 1Password,
  or a plain environment variable — with the environment variable named by each secret's definition
  as the fallback. Resolution order is binding → settings field → `process.env`, so every existing
  install keeps working and an unreachable vault can never stop startup. Values cache for five
  minutes (misses for thirty seconds) because `bws` is a process per read; the access token travels
  in the child's environment, never in argv. Settings → Secrets shows provider availability and one
  row per secret with a **Test** that reports a verdict, never a value. Setup and troubleshooting:
  `docs/fork/secrets-bitwarden.md`.
- **An agent session no longer inherits the runtime's credentials.** Every PTY task session used to
  receive the whole of `process.env`, so `env` inside a task worktree printed the app's provider keys
  and its vault token. Agent sessions are now built by `buildTaskSessionEnvironment`, which removes a
  named deny list (`OPENROUTER_API_KEY`, `TYPESAFE_API_KEY`, `CLINE_API_KEY`, `OCA_API_KEY`,
  `BWS_ACCESS_TOKEN`, `BW_*`, `OP_SERVICE_ACCOUNT_TOKEN`, `KANBAN_INTERNAL_AUTH_TOKEN`) and adds only
  the secrets granted to that task (`~/.cline/kanban/task-secret-grants/<task>.json`, written from the
  UI — no CLI verb and no agent can create one). An explicit shell terminal is unchanged, and
  `KANBAN_SESSION_ENV_KEEP_SECRETS=1` restores the old behaviour for an install that needs it.
- **Credential material is scrubbed before it can reach a log line or an error message.**
  `secret-redaction.ts` catches `Bearer …`, `sk-…`, `ghp_…`, `xoxb-…` and `api_key=…` by shape, plus
  every value the resolver has actually read, and it is wired into `cline-log-serializer` — the one
  seam all log payloads pass through — so a provider error body or a failing `bws` call can no longer
  print a key into `kanban.log`.
- `docs/fork/sandbox-runbook.md` — the confinement runbook: threat model, what the shipped secret
  scoping already fixes, the host-sandbox option (Seatbelt / bubblewrap / `sandbox-runtime`), an
  honest assessment of containerising Kanban (what makes it insecure, a compose shape, egress
  filtering), and the verification checklist.
- **Switching back to a project you already opened is instant.** The web UI keeps one client-side
  state entry per project (`web-ui/src/stores/project-state-store.ts`: board, session summaries,
  revision, git info and path) instead of replacing a single board and re-reading it. A cached project
  renders in the frame it is selected — no project-switch overlay, no inner spinner — and the runtime's
  revision is the only thing that can invalidate it: an unchanged revision makes the return snapshot a
  no-op, a newer one re-hydrates the board, an older one is ignored. The store is an LRU of the last
  five projects (`~/.localStorage` key `kanban.project-state-cache-limit`) with the project on screen
  pinned, and projects are never merged. `useWorkspaceSync` now only *reconciles* — it merges the
  project's live session frames at read time, so no streamed patch costs a store write — while
  `workspace.getState` is a first-visit fallback and the conflict refetch, not a switch step, and the
  local board is persisted only while the project on screen is the one the runtime stream points at.
- **A finalized time report can be published into Zoho Sprints.**
  `src/time-tracking/zoho-sprints/` is a hand-written client (Zoho publishes no OpenAPI document and no
  timesheet SDK) plus the pure logic that decides what may be logged: the report's own `totalHours`, the
  mapped project/item/user, and a `[kanban:<taskId>]` marker that makes a re-publish replace its
  predecessor instead of double-billing — and refuse (`ambiguous_existing`) when it cannot prove which
  entry is ours. Six Zoho behaviours are encoded with the reason: form-encoded-only writes (a JSON body
  succeeds and is ignored), mandatory `action` parameters, `index`/`range` on the user listings, `+` in a
  form value, 30 requests/minute (`7421` → `rate_limited`), and a write that returns no id. The connection
  (client id/secret, tokens, team, Sprints user) lives in `~/.cline/kanban/zoho-sprints.json` under a lock
  and `chmod 600`, the project/item mapping in `zoho-sprints-mappings.json`; a refresh does not re-issue
  the refresh token, so it is carried forward. `zohoSprints` tRPC procedures cover the connection, the
  pickers, the mapping and `publish`; `RuntimeTaskTimeReport.totalHours` and
  `RuntimeTaskTimeRecord.published` are the two contract additions. Reference and live-account probes:
  `docs/zoho-sprints-api.md`. Runtime change: `npm run build` + a `kanban` restart.

- **A stopped turn is visible in a project you are not looking at.** Session summaries are now
  delivered to every connected client instead of only to the browser subscribed to that project:
  `task_sessions_updated` frames stay workspace-tagged and tiny and are fanned out globally, a
  connecting client is replayed one frame per tracked workspace from `src/server/live-session-summaries.ts`,
  and the web UI keys them per project (`RuntimeStateStreamStore.sessionsByWorkspaceId`, structurally
  shared so one project's frame does not recreate another's) while the board still mirrors only the
  open project. Chat deltas and board snapshots stay workspace-scoped — they are the heavy frames.
  The first consumer is the top bar's attention bell: a waiting turn guard, a failed turn or an armed
  queued message in any project, ranked and clickable, derived purely from those summaries (no fetch,
  no polling). Clicking an item switches project and opens the card once that board has hydrated.
- **This fork now documents itself.** `RKC_CUSTOMIZATIONS.md` is the inventory an engineer needs before
  changing anything here: every feature area with its modules, entry points and defaults; the prompt
  surfaces an agent receives and the file that owns each; the machine-local state files and what writes
  them; the security posture (remote-mode-only passcode, prompt-enforced sandbox, agent-executed tools);
  and the full list of upstream-owned files the fork modifies — its merge seams.
- The statistics block in it is generated from git by `scripts/rkc-fork-map.mjs`, wired as
  `npm run fork:map`: `--write` refreshes the block, `--check` fails when it is stale, `--added` /
  `--seams` print the raw lists, and `KANBAN_FORK_BASE` maps against another ref. It carries file
  inventories only — never commit counts or diff sizes — and counts untracked files as additions, so it
  is right before a land as well as after it, and ordinary work does not make it stale.
- The engineering docs index (`docs/README.md`) points at it as the second thing to read, and
  `STRUCTURE.md` records where it lives and how to regenerate it.
- **Queue a composer message for the end of the agent's turn.** A secondary *Queue* button beside
  Send/Stop arms the task: the runtime sends what is in the composer the moment this turn ends —
  with another card selected, another project open or the tab closed — and auto-continue skips that
  turn, so a queued message resumes the task instead of racing a nudge. The composer is never
  frozen: keep editing, keep attaching, and Send still sends now; the copy the runtime holds is
  refreshed as you type. The arm lives on the runtime (`summary.queuedTurnAt` is the only persisted
  trace, the message never is), so a restart drops it rather than firing a stale message, and a
  Pause, an SDK abort, `/clear` or a session stop drops it too.
- **Turn guard: a stop-and-ask before an agent spends past its allowance, or keeps circling.** Two
  triggers share one confirmation dialog. *Spend* stops the turn when the task's total spend (the
  same figure the cost pill shows) reaches the next multiple of a configurable step — default on, $4
  a step, so it asks at $4, $8, $12 — and *repeat* stops it when the agent issues the same tool call
  with the same input five times inside a short window, which is what a stuck model does (a
  screenshot of one burning $11 on `editor README.md` / `run_commands` over and over is why it
  exists). The runtime stops the turn itself (the Pause machinery, so the card keeps its column and
  the work is intact), records the question on the session summary, and the browser shows a modal
  quoting the task's spend — or the call that repeated — with *Stop here* / *Confirm & continue*.
  Confirming raises the allowance to the next step above the spend (or resets the repeat window) and
  resumes with the ordinary Continue prompt; `Stop here` leaves the task idle and the same question
  comes back on the next send, so dismissing is never a silent "yes". Auto-continue skips a guarded
  task without reporting an error, because a nudge would spend past an unanswered question.
  Settings → Turn guard edits the step size and the repeat threshold.
### Changed

- **Auto-continue now fires for every project, not only the one the browser has open.** The trigger
  moved from the web UI (`useAutoContinue`) into the runtime: `src/auto-continue/auto-continue-scheduler.ts`
  subscribes to the state hub's new `onTaskSessionSummary` seam, so a turn that ends in a background
  project is judged and nudged there and then — and the same finished turn is never nudged late when
  the project is reopened. The decision itself is unchanged (`handleEvaluateAutoContinue` /
  `decideAutoContinue`, the optional Jev judge, the recorded decision and its cost on the session
  summary). A turn is identified by the settled stretch between two `running` summaries rather than
  by `state:updatedAt` (which moves on every patch, so recording a stop used to look like a new turn),
  a settled turn the runtime never watched run is adopted rather than nudged, and a turn already
  spoken for by the composer's queued message (`queuedTurnAt`) or a waiting turn guard
  (`pendingGuard`) is left alone. The card and composer badges are unchanged: they still read the
  recorded decision from the summary.
- **Auto-review and the base-branch autosync no longer depend on which project the browser has
  open.** Both were client-owned reactions, so a card finished in a background project only moved
  on — and only got its checkout fast-forwarded — once that project was opened. The triggers moved
  into the runtime, on the same `onTaskSessionSummary` seam auto-continue now uses. `src/auto-actions/`
  decides from the session summary the runtime already records (a successful land settles the card
  to `awaiting_review`; that is the arming fact) and acts: `commit`-mode cards move to Done,
  `pr`-mode cards get their PR prompt once, and a review that arrives with uncommitted work fires
  the card's configured git action. A settled turn the runtime never watched run is adopted rather
  than acted on, so a restart does not finish cards nobody saw land. `useReviewAutoActions` is
  deleted — a second copy in the browser would double an agent turn.
- The base-branch ladder (fast-forward → settle Kanban's memory commits → rebase a memory-only
  divergence) is now `runBaseBranchAutosync`, and `task_land` runs it after the push, so a land in
  another project leaves that checkout level with the branch and says so in the land's message.
  `use-base-branch-autosync` was reduced to asking the runtime (`workspace.autosyncBaseBranch`) for
  the open project and reporting the outcome; it no longer decides or reconciles anything itself,
  and the `⇅` control keeps the explicit divergence actions and the agent hand-off dialog.

### Fixed

- **The runtime no longer dies with `TypeError: Cannot read properties of undefined (reading
  'updateTimeout')` while a task lands.** `proper-lockfile` keys its in-process lock registry by the
  path it is asked to lock, and Kanban handed it the shared target: the base-branch sync, the task
  land and the worktree setup each create their own lock directory in the git common dir, and a land
  takes the sync lock while holding its own. The second lock overwrote the held one's registry entry,
  so the held lock's release failed with `ENOTACQUIRED` — stranding `kanban-task-land.lock` on disk,
  which made the next land retry into a stale lock — and its refresh timer then threw out of an fs
  callback, which the process safety net could only log as `unhandled uncaughtException`. A lock is
  now locked by its lockfile path (`src/fs/lock-request.ts` owns that identity), which is what the
  registry keys on; `options.lockfilePath` still decides where the lock directory is created, so
  nothing changes on disk for another Kanban process. Identical lockfile paths in one `withLocks`
  call are acquired once, and a release that fails for any reason other than `ERELEASED` is reported
  instead of silently swallowed. `test/runtime/locked-file-system-lock-keys.test.ts` reproduces the
  crash with the real library.
- **The board can no longer sit on its loading spinner forever.** The sidebar's Linked projects dialog
  is mounted for the whole session, and it seeds its draft selection from `useLinkedProjects` in an
  effect; that hook answered an unanswered (closed-dialog) query with a fresh `[]` per render, so the
  seed effect re-ran on every render, without end. The loop pinned the main thread, and the board's
  hydration — a deliberate low-priority `startTransition` — was interrupted before it could commit:
  every request had been answered, the sidebar was live, and the content area still spun.
  `useLinkedProjects` now hands out one stable empty list, and both re-seed effects return the current
  value when an equal selection or policy arrives under a new array identity.
- **Teaching a project shorthand from Settings → Memory can no longer look like a dead button.**
  The parser skips a row it cannot read, but nothing validated on the way in, so an unreadable value
  was written to `global-memory.md`, the API answered 200 with an unchanged project list, and no
  error appeared anywhere. `global-memory-shorthand-rules.ts` is now the one home for the rule, used
  by the zod request, `upsertGlobalShorthand` (so `kanban memory alias` is covered too) and the
  editor's disabled state plus inline hint.
- The teach/remove outcome is reported where the click happened: `useGlobalMemory` toasts success and
  failure instead of parking the message in the section footer below the textarea, the typed value
  survives a failed write, and the project dropdown submits `workspaceId` (two checkouts can share a
  folder name).
- A shorthand that already names another project comes back as
  `{ ok: false, conflict: { shorthand, previousProject } }` and opens a confirmation dialog, which is
  the only way to reach `force` from the UI. Nothing is re-pointed silently.

### Added

- **Every project row says when it is working.** Project rows in the sidebar now carry the same
  spinner as the header, on the count-pill line immediately left of the `IP` pill, so a task running
  in another project is visible without switching to it. The count is produced by the runtime
  (`src/server/running-task-tracker.ts`) from live session summaries and rides the global
  `projects_updated` frame as `RuntimeProjectSummary.runningTaskCount`; the header's total is now the
  sum across projects rather than the selected board's. The "which session counts" rule moved into
  `src/core/running-task-session.ts` and is shared with the web UI, and the shell-session task ids
  moved to `src/terminal/shell-session-task-id.ts` (imported as `@runtime-shell-session-task-id`).
- **Spend and model speed, recorded per request.** A new machine-wide ledger
  (`~/.cline/kanban/usage/<YYYY-MM>.json`, hourly buckets per provider/model/project) is fed by the
  one event that describes a single model request completely: the SDK's `usage` event. It answers
  what the old per-task totals could not — spend **today**, spend **this week**, and whether a
  provider/model pair is getting slower — and it keeps going when a task's session is rebuilt
  (`/clear`, restore from Done, a runtime restart), because it never diffs a summary.
- **The top bar shows today's and this week's spend**, with a neutral trend arrow comparing the same
  elapsed span (today vs yesterday at this time, this week vs the same span last week). Clicking it
  opens a **Usage** dialog: today/week cards, a daily bar series (7/30/90 days), a provider × model
  table with cost, tokens, weighted tok/s and its own speed delta, a per-project list, and the day
  the ledger begins. Generation speed lives here rather than on the board, because the honest use
  for it is "something feels slower, let me look".
- A request the provider never priced is counted and marked, never shown as a free `$0.00`; Kanban's
  own paid calls (the auto-continue judge) are recorded as *auxiliary* so the day's total is honest
  about them. Nothing is backfilled from `sessions.json` — it has no per-request timestamps.
- The pill can be switched off in the dialog (browser-local); the wallet icon in the top bar stays as
  the way back.

- **A handoff is a tool, a link and a live tracker.** `task_handoff` (native Cline sessions) files
  the follow-up through the same guards as `kanban task handoff`, links it back, and returns one
  link per task for the transcript widget. The widget lists the project, the title and both links
  (project board and the task), with a spinner while the handed-off agent works, an amber "In
  review" when it stops for a human, and a green check only once the card is Done.
- **Auto-start is a per-project setting, not a guess.** Each project's **Linked projects** dialog
  now carries a *Task handoffs* block: start handed-off tasks automatically (on by default) and
  the most tasks one call may start (default 4, 2–8). It is stored beside the links, machine-local,
  never committed. The agent may override it for one handoff only when the user said so, and the
  worktree contract states the project's actual policy so "it will start by itself" is a fact.
- The contract now says a handoff to a project this one is not linked to needs the user's explicit
  go-ahead, and that a hand-made clone/checkout inside the worktree is not the alternative to a
  handoff.
- `CreatedTask` (so `kanban task create` too) reports the target `projectId` and an opening `url`
  (`/<projectId>?task=<id>`), navigation only — auto-start happens in the runtime, not on a click.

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

### Fixed

- **Context compaction now follows the provider's measurement instead of its own estimate.** A card
  could read `909k/664.6k` with auto-compaction on while "Compact now" answered "already short
  enough" (and the pre-flight guard silently sent the request unchanged). Three causes, each real:
  the prompt budget subtracted the catalog `maxTokens` — a *capability* figure — so DeepSeek's 1 M
  window got a 664 k budget; the token estimate read Cline's array-shaped tool results
  (`[{ query, result }]`) as one token **and** every truncation stage skipped them, hiding roughly
  half of a long task's bytes; and a char-based estimate was allowed to overrule a measurement the
  provider had already made. The budget now reserves `min(maxTokens, 32 000)`, one shared reader
  counts *and* shortens those array payloads in place, and `compactPersistedMessagesForContextOverflow`
  scales its target by the measured/estimated ratio and never refuses a compaction the caller asked
  for. The manual control is now the decision itself, its outcomes are honest (`nothing_reducible`
  instead of "already short enough"), and every non-failure is reported as a plain, quantified toast
  rather than a red error.
- A compaction that changes anything records its statistics on the session summary
  (`lastCompaction`: count, reason, `measuredBefore`, and `measuredAfter` once the next request
  reports its own size), shows them in the Compact button's tooltip, and writes the sizes into the
  transcript note. While the session is being stopped and restarted for it, the composer's activity
  line says "Compacting context", so the seconds it takes no longer look like a hang.
- A pre-flight compaction that cannot shorten anything any more now leaves a warning instead of
  dispatching the request silently and letting the provider's rejection arrive as a mystery.
- **A `task_land` call is no longer refused over a slightly long line.** The report sections keep a
  small overrun exactly as written (up to 15 % over the limit, e.g. a 206-character subtitle) and
  clamp a real one at a word boundary with `…`; only a missing, empty or placeholder section is
  refused. Refusing a length only bought a retry that produced the same line again.
- **The transcript no longer shows the loop's internals.** A `task_land` call whose arguments were
  unusable opens no widget row, and the SDK mistake tracker's
  `Retrying: 1 tool call(s) failed: [task_land] {…}` note is not written to the transcript (the
  activity line reads "Retrying a tool call…"). History hydration makes the same decision, so a
  reload cannot resurrect the row.
- **A tool payload is never written as the agent's prose.** A run's `outputText` for a completing
  tool (the land's JSON, including a failed landing) and a tool call a provider surfaced as text are
  no longer rendered as an assistant message, live or from persisted history.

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
