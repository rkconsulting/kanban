# TODO

## Next — fork maintenance (from the rkc-custom review)

`RKC_CUSTOMIZATIONS.md` is the map; this is the queue behind it.

- [ ] **Security hardening**, smallest first: (a) make link/grant approval a real gate — the UI writes
      a short-lived intent record and `kanban workspace …` consumes it instead of trusting
      `--user-approved`; (b) default `task_handoff` auto-start **off** for tool-initiated calls;
      (c) frame injected memory as data, not instructions; (d) redact `Bearer …` / `sk-…` / `api_key=`
      in provider error detail before it is shown or logged; (e) `Host`/`Origin` allowlist on `/api/*`.
- [ ] **CLI reference** — `docs/fork/cli.md` for `task land|status|start|handoff|link`, `project create`,
      `workspace …` and `memory …`; update `man/kanban.1`; a guard test that every registered verb
      appears (same shape as the worktree-contract guard).
- [ ] **Seam reduction (pilot on `api-contract.ts`)** — move fork schemas to `src/contracts/rkc/*`
      re-exported from `api-contract.ts` (no import churn), mount fork procedures from
      `src/trpc/rkc-procedures.ts`, then measure the conflict surface on the next upstream pull before
      continuing with `app-router.ts` and `cline-event-adapter.ts`.
- [ ] **One settings store** — `machineSettingsStore<T>()` for path resolution, env override,
      corrupt-file fallback, normalisation and locked writes; migrate auto-continue and time-tracking
      first. Add `schemaVersion` to the machine-local JSON files so a shape change cannot silently
      reset a user's settings.
- [ ] **Simplification passes** — `task-land-*` 15 files → 4–5; trim this file to "next 10" plus an
      archived backlog; revisit archive digest/prune, global-memory shorthands and the tok/s meter
      against actual use before keeping them.
- [ ] **`AGENTS.md` split** — move per-area narrative to `docs/fork/<area>.md`, keep the hard rules and
      an index in `AGENTS.md` (146 KB is injected into every session). Measure agent behaviour after.
- [ ] **Upstream issue #692** — the chapter table still describes 18 chapters and 41 commits; refresh it
      against the current areas and sizes before the next round of PRs.
- [ ] **Keep the map honest** — run `npm run fork:map -- --check` in the pre-push story so the
      inventory cannot drift from the branch.
- [ ] **Cache-limit field in Settings → Appearance** — `setProjectStateCacheLimit` /
      `kanban.project-state-cache-limit` are the knob today (default 5, clamped 1–20) but have no UI
      affordance; add the number input next to the tokens/sec switch.

## Next — secrets & sandbox (follow-ups to the Bitwarden layer)

Shipped: `src/security/secrets/` (bindings in `~/.cline/kanban/secrets.json`, Bitwarden Secrets
Manager via `bws`, keychain/1Password/env providers, log redaction, per-task grants, agent-session
env scoping), Settings → Secrets, and two guides (`docs/fork/secrets-bitwarden.md`,
`docs/fork/sandbox-runbook.md`). Deliberately left for later:

- [ ] **Per-task grant UI** — the store (`task-secret-grants.ts`) and the tRPC procedures exist, but
      the detail band has no control yet. Follow `linked-checkouts-section.tsx`: its own `shrink-0`
      sibling above `ColumnContextPanel`, never on the card (cards stay O(1)).
- [ ] **`kanban secret` CLI** — `list` / `test` for setup verification, and a `run -- <cmd>` broker
      that injects a task's granted secrets for one command (task id derived from the worktree path,
      like `workspace checkouts`). That is the shape that keeps a long-lived value out of the
      transcript; it must go through the runtime's internal-token API, not read the vault directly.
- [ ] **MCP `env`/`headers` placeholders** — `cline_mcp_settings.json` still holds tokens in plaintext.
      Resolve `{{secret:name}}` at launch from the resolver, so the MCP service stops being the largest
      remaining plaintext surface.
- [ ] **Zoho Sprints client secret** — when that workstream starts, wire it through
      `zoho.clientSecret` from day one instead of adding a plaintext field.
- [ ] **Sandbox layer 3 (server)** — the compose shape in `docs/fork/sandbox-runbook.md`: one
      container, named volumes, no docker socket, `BWS_ACCESS_TOKEN` the only secret. Needs a decision
      on where projects live (volume vs read-only bind mount), not new code.
- [ ] **Sandbox layer 2 (laptop)** — evaluate `sandbox-runtime` (Seatbelt/bubblewrap) around the agent
      binary; the profile it needs is listed in the runbook.
- [ ] **Rotate `auto-continue.json` keys** — the settings file still accepts plaintext
      `openRouterApiKey` / `typeSafeApiKey` for backwards compatibility. Once every install has a
      binding, drop the fields and migrate a present value into a binding on load.
## Shipped — a resumed task keeps its spend, and the summary stops being written back to its startup copy

A card landed, a report was generated, the app restarted, and the card's cost fell from ~$1.49 to
$0.19. Three defects stacked up; all three are fixed, and an already-stale card heals when it is
opened.

- [x] **`resolveCarriedSpendPatch` takes the larger figure** (`src/cline-sdk/task-spend-carry.ts`):
  `carriedCostUsd = max(carried + usage, persisted metadata.totalCost)` — the summary is a
  browser-written copy that a restart hydrates behind by whole turns, and the SDK's total covers the
  whole conversation. `resolvePersistedSpendReconciliationPatch` is the same rule for an existing
  summary (raise `carriedCostUsd` by the difference, idempotent).
- [x] **`sessions.json` is no longer overwritten with the startup copy.**
  `overlayLiveSessionSummaries` (`src/core/session-summary-overlay.ts`) is newest-wins (live-wins)
  and replaces the blind overlay in `workspace.saveState` and
  `buildWorkspaceStateSnapshot` — the terminal manager had hydrated every Cline summary at startup
  and wrote it back over the newer ones on each save.
- [x] **Opening a card repairs its spend.** `loadTaskSessionMessages(taskId, onPersistedSpendUsd)`
  reports the spend of the persisted session it just read, and `runtime.getTaskChatMessages` hands it
  to `terminalManager.reconcileTaskSpendFromPersistedTotal`.
- [x] **Agent time is booked against the repository, not the worktree** — `bookAgentTime` uses
  `repoPathByTaskId` (from the session start) or `resolveOwningRepositoryPath`, so the durable mirror
  lands in the record `getTaskTime` reads. The worktree-keyed files already minted
  (`casabot-meetbot-7074483352.json` for ffb74: 569,355 ms) are left in place — the hash cannot tell
  a worktree from a real project.
- [x] Tests: `task-spend-carry.test.ts` (max rule + reconciliation), `session-summary-overlay.test.ts`,
  `workspace-api-save-state.test.ts`, `runtime-api.test.ts` (card-open repair),
  `session-manager.test.ts` (reconcile emits), `cline-task-session-service.test.ts` (agent-time repo
  path); 182 runtime files / 1763 tests, 58 integration tests, typecheck and biome clean.
- [ ] **Next — server-owned session state**: summaries are still persisted only by the browser (and
  only when the board changes), which is the root cause behind this class of loss. See the discussion
  in the task that shipped this fix.

## Shipped — time reports are generated, editable, and never final

The report used to be written by a real agent turn, so it appeared in the transcript and could only
be produced once per "finalize". It is now a generated document you can edit, regenerate and
replace.

- [x] Out-of-band generation: `timeTracking.generateReport` → `time-tracking-report-runner.ts`
(`runSdkOneShotCompletionWithUsage`), JSON contract in `time-tracking-report-generation.ts`,
validated + rendered by Kanban; `reportGeneratingSince`/`reportError` on the record and a 1.5 s poll
in `useTaskTime` drive the dialog's spinner; nothing reaches the transcript. The usage sample is
recorded as `auxiliary` with provider/model/tokens/cost and the generation window.
- [x] No "finalize": `generateReport` / `saveReport` (editable text, `editedAt`), `reportStale` vs the
report's `trackedMs` snapshot, primary button "Generate report", language picker (default from
Settings → Time tracking, one-off override). The `time_tracking_report` tool and its completion
hooks were removed.
- [x] Sidebar band: green check after `Report`; Done card detail: `DoneCardActions` (Restore task,
Generate time tracking report with `autoGenerate`).
- [ ] **Next — Sync to Sprints UI**: the server side (connection, catalog, publish, mapping) exists,
the browser has no picker yet. Needs a project + item picker (backlog/open items), remembering the
mapping, and auto-creating an item — which needs the `ZohoSprints.items.CREATE` scope and an
endpoint that is not in `docs/zoho-sprints-api.md` yet, plus global item-default settings.

## Shipped — time tracking measures what it promises, and estimates the rest

Agent time reads `0m` for a whole task, focused time missed the hours spent with the viewer open
while a terminal had focus, and nothing counted the "stepped away to deploy" stretches. All three
are addressed, and the sidebar band now fits on one row.

- [x] **Agent time**: armed on the turn's first `iteration_start` (`armTurnTimingPatch`, no re-arm on
a later iteration), settled from the same turn ends plus `recordTaskFailure` (which used to leave
the marker armed), and mirrored into the durable record (`noteAgentTimeDelta` → `recordTaskAgentTime`,
first summary seeds the baseline). `timeTracking.getTaskTime` takes `max(record, live summary, disk)`
— the disk read alone was the `0m` bug.
- [x] **Focused time**: `useTaskViewTracking` moved into `card-detail-view` (enabled = the viewer is
mounted), counts while the tab is visible and no longer stops on `window.blur`; heartbeats carry
`sessionId` + `sessionStartedAt`; the create-task dialog rides `recordTaskViewTime` and
`recordBeforeTaskTime` / `beforeTaskMs` are gone (migrated into `timeFocussedMs`).
- [x] **Inferred between-turn time**: bounded `focusSessions` on the record,
`time-tracking-focus-gaps.ts` (2 min – 4 h, `sumInferredGaps`), optional reject-only Jev judge
(`time-tracking-focus-gap-judge.ts`, verdicts stored once, `judgeFocusGaps` opt-in).
- [x] **Estimates**: `time_tracking_report` accepts `preTask` / `postTask`, clamped/snapped by
`readEstimateHours`; the finalize prompt (`time-tracking-finalize-prompt.ts`) carries the land's
`nextSteps` and the tracked totals incl. the estimates; `doneAt` is stamped once when the card is
in Done. `estimatedMs` is reported apart from `totalMs`.
- [x] **UI**: one-row `TaskTimeSection` (`Time`, `U:`/`A:` chips, `Report`), native-`title`
breakdown (`buildTaskTimeBreakdown`), the dialog lists every bucket with the estimates marked `~`,
Settings → Time tracking gained `inferBetweenFocus` and `judgeFocusGaps`.
- [x] Tests: turn-timing (arm once, re-arm after park), adapter iteration_start, store (focus
sessions, agent delta, verdicts, estimates, doneAt, legacy migration), focus gaps + judge, the
tool's estimates, the tracking hook (defocused-but-open counts), the breakdown text. Runtime 178
files / 1732 tests, integration 55 tests, web-ui 141 files / 1017 tests, both typechecks and
`biome check` clean.

## Shipped — going back to a task no longer re-reads its transcript

The live chat store is a delta buffer: `chat-message-store.ts` drops a task's messages the moment no
surface observes it, so every re-selection paid the whole persisted-history read. A maxed 1M-token
conversation is a few MB of text — seconds of runtime work per visit, and the heap it had just freed
came straight back.

- [x] `web-ui/src/stores/transcript-cache-store.ts` — loaded transcripts in a byte-bounded LRU, keyed
      by project **and** task, `retainedBytes` maintained on every write/delete, entries holding the
      hook's own array (no copy) and measured by `measureTranscriptBytes` (one `.length` read per
      message plus a per-message overhead). The task on screen is pinned and survives an eviction pass
      even when it alone exceeds the budget.
- [x] `useClineChatSession` — a hit is shown with no history request and no loading placeholder; a hit
      whose summary `updatedAt` moved is shown *and* refreshed in the background; a miss is the old
      path. `reloadChat` invalidates before re-reading, and the write effect files the **outgoing**
      task's messages under its own key and stamp (the switch commit still carries them).
- [x] Invalidation seams: `task_chat_cleared` in `use-runtime-state-stream.ts`, and the project switch
      in `use-workspace-sync.ts` (`invalidateProjectTranscripts`).
- [x] Budget as a browser preference — `Settings → Appearance` → `components/transcript-cache-budget-field.tsx`,
      `LocalStorageKey.TranscriptCacheBudgetMb`, default 64 MB, clamped 1–256; saving a smaller budget
      evicts on the spot.
- [x] Tests: `stores/transcript-cache-store.test.ts` (byte measurement, LRU eviction, pinned active
      task, project invalidation, empty-transcript handling, budget clamping) and four new
      `use-cline-chat-session.test.tsx` cases (no history request on re-selection, background refresh on
      a moved stamp, cleared chat re-reads, two projects kept apart). `web-ui/vitest.setup.ts` resets
      the cache before every test.
- [x] Mutation-checked: dropping the cache read, dropping the active pin, and dropping the reload
      invalidation each fail a test.

## Shipped — stored state stays small: projected summaries, pruned dead entries, stored images

The switch got cheap; the data it draws from did not. One project's `sessions.json` held 1195 entries
(1030 of them settled Done cards) at 5.5 MB, because a settled entry carried the agent's final message
twice, and one `board.json` carried 716 KB of base64 across two cards.

- [x] `src/state/session-summary-projection.ts` — a settled summary (`interrupted` /
      `awaiting_review`, no waiting guard) is persisted projected: `activityText`, `finalMessage` and
      `toolInputSummary` are bounded to 160 characters, everything a surface reads (cost, `lastLand`,
      `lastGitStatus`, review, warning, guard, checkpoints, prongs, timing) is kept whole, and a
      running/idle/failed entry is returned by identity. Applied in one place, `projectWorkspaceSessions`,
      so a "no change" record is not rewritten.
- [x] `src/state/session-prune.ts` — an entry whose card no longer exists is deleted once it is older
      than the window (14 days, `KANBAN_SESSION_PRUNE_RETENTION_DAYS`). Never a `running`/`idle`/
      `failed` entry, never a guard question, and never a card the board still has: a Done card's
      summary is what renders its cost and git chip, so it is compacted, not deleted.
- [x] `src/state/card-image-store.ts` + `card-image-migration.ts` + `src/core/task-image.ts` — images
      move to `~/.cline/kanban/card-images/<sha256>.<ext>` (machine-wide, content addressed,
      `KANBAN_CARD_IMAGE_STORE_DIR`), the card keeps `{ ref, mimeType, name, bytes }`, and the bytes
      come back through `GET /api/card-images/<ref>` (browser) or `hydrateTaskImages` (a session
      start). `web-ui/src/components/task-image-strip.tsx` renders either shape.
- [x] `maintainWorkspaceState` / `runWorkspaceStateMaintenance` (`src/state/workspace-state.ts`) — the
      startup pass that applies all three to boards written by older builds. Detached from startup,
      lock-protected per workspace, and the revision is bumped only when a file changed.
- [x] Measured on this machine (read-only projection over the real files): `sessions.json` 92.3 MB →
      5.7 MB in total; the largest project 5.5 MB → 983 KB and this one 5.5 MB → 477 KB; boards
      3.50 MB → 2.67 MB, with the 1.5 MB board at 746 KB once its 716 KB of base64 is gone.
- [ ] Follow-up: the remaining board bytes are task **prompts** (632 KB of that 1.5 MB board). Moving
      them out would need a fetch in the editor and at task start, so it is a separate decision.
- [ ] Follow-up: the browser still receives hydrated image bytes for a task it starts; only the board
      and the strip use the store URL.

## Shipped — a project switch is a re-render from memory

A switch replaced the single board, merged the previous project's sessions into a map nothing pruned,
and re-read everything on the way back in. Now one client-side entry per project answers the render and
only a revision difference can invalidate it.

- [x] `web-ui/src/stores/project-state-store.ts` — one entry per project (`board`, `sessions`,
      `revision`, `git`, `path`, `hydrated`), LRU of 5 with the project on screen pinned, projects
      never merged. The **revision** decides: older snapshot ignored, different revision re-hydrates
      the board, equal revision returns `"unchanged"` with the same board object.
- [x] `hooks/use-workspace-sync.ts` reconciles into the project the *stream* describes and stops being
      the board's owner; `workspace.getState` is now only a first-visit fallback and the
      revision-conflict refetch, so a switch makes no query.
- [x] `hooks/use-project-navigation.ts` exposes `activeProjectId` (the requested project once cached,
      else the stream's) and turns `isProjectSwitching` off for a cached target, so the overlay and
      the inner spinner are reserved for a project being opened for the first time.
- [x] A return shows the project's live turns immediately: its `sessionsByWorkspaceId` slice is merged
      into the entry at read time (newest wins), so no streamed patch costs a store write.
- [x] Board persistence is gated on `activeProjectId === currentProjectId`, so a board can never be
      written into the project the runtime is not on.
- [x] Tests: a second switch makes no state query and returns the same board object; a revision bump
      re-hydrates; the LRU evicts the least recently used and keeps the active one; two projects'
      boards and sessions never mix. The three guards were mutation-checked.

## Shipped — a finalized time report can be published to Zoho Sprints

Time tracking produced an invoice-style report that had nowhere to go. It now has one target: a task's
report is logged as an item log hour in Zoho Sprints, with the project/item mapping, the connection and
the evidence kept machine-local. Runtime side only — the Settings and dialog surface is the next step.

- [x] `src/time-tracking/zoho-sprints/` — `host` (one data-centre value → accounts + API hosts),
      `auth` (grant-code exchange, refresh, `/oauth/user/info`; a refresh never re-issues the refresh
      token, so it is carried forward), `client` (the eleven endpoints we use, form-encoded writes,
      `action` and `index`/`range` parameters), `decode` + `records` (the `*JObj`/`*_prop` envelope and
      `log_prop`, keyed on shape so an undocumented listing still reads), `settings` (+ tokens, lock,
      `chmod 600`), `mappings` (workspace → Zoho project, task → item), `runtime` (one token ladder), and
      `publish-plan` (pure) / `publish` (perform + receipt).
- [x] `RuntimeTaskTimeReport.totalHours` — the billable figure the report claims, stored so a timesheet
      export logs the same number instead of re-parsing the prose; `RuntimeTaskTimeRecord.published`
      keeps the last five receipts, so a restored card still knows its hours were logged.
- [x] Idempotency without an id: the note carries `[kanban:<taskId>]`, a re-publish reads the project's
      log hours back, deletes its own entries and adds one; an unprovable case refuses
      (`ambiguous_existing`) rather than double-billing.
- [x] `zohoSprints` tRPC router — connection (`getConnection`/`saveConnection`/`getAuthorizeUrl`/`connect`),
      `publish` (workspace-scoped, every refusal a named outcome), pickers (`listTeams`/`listProjects`/
      `listUsers`/`listSprints`/`listItems`) and the mapping (`getMapping`/`saveProjectMapping`/
      `saveTaskItem`).
- [x] `docs/zoho-sprints-api.md` — hosts, scopes, endpoints, the seven silent-failure traps, the record
      envelopes, and the curl probes for a live account (with the four values only a real call can settle).
- [x] Tests: hosts/formatting/envelope/plan (21), auth (9), client request building (9),
      settings+mapping stores (12), publish end-to-end with a fetch double (7). Three guards
      mutation-checked: form encoding, the double-billing refusal, and the receipt write.

Not done, deliberately: no Zoho Desk yet (the same seam, its own phase), no Zoho-side item creation, no
approval or billing-status changes, and no automatic publish — writing billable hours is always a click.

Next for this workstream: the Settings → Time tracking card (data centre, client id/secret, authorize URL,
code paste, team/user pickers), the publish block in `task-time-dialog` (item picker, preview, result), and a
`kanban zoho` CLI for the same probes.

## Shipped — a stopped turn is visible in a project you are not looking at

One websocket carried one workspace's session summaries, so a turn guard that stopped a task — the
runtime already had the question, the browser had nowhere to show it — stayed invisible until that
project was opened. The delivery layer was the missing half; the hub already saw every summary.

- [x] `src/server/live-session-summaries.ts` — the latest summary per task per project, fed by the
      same `queueTaskSessionSummaryBroadcast` funnel that feeds the running counts and seeded from each
      owner's `listSummaries()`, so a connecting client can be replayed every project.
- [x] `src/server/runtime-state-hub.ts` — `task_sessions_updated` is fanned out to every client (it is
      workspace-tagged and tiny), and a (re)connecting client receives one frame per tracked workspace
      after the snapshot. Chat deltas, the board snapshot and workspace state stay workspace-scoped.
      `disposeWorkspace` / `close` drop the replay source.
- [x] `web-ui/src/runtime/runtime-state-stream-reducer.ts` — `sessionsByWorkspaceId`, one structurally
      shared slice per project; a frame for another project never touches `workspaceState.sessions`,
      and `requested_workspace_changed` keeps every project's slice.
      `use-runtime-state-stream` no longer filters session frames by the active workspace, and
      `use-project-navigation` threads the map out.
- [x] `web-ui/src/utils/cross-project-attention.ts` — pure: one item per waiting task (a
      `pendingGuard`, a `failed` turn, an armed `queuedTurnAt`), guard → failed → queued, newest first
      inside a kind; synthetic sessions excluded; card titles resolve only for the open project.
- [x] `web-ui/src/components/attention-indicator.tsx` in `top-bar.tsx` — the bell + list, rendered only
      when something needs the user; opening an item switches project and parks the card selection
      (`pendingAttentionTarget`) until the target board hydrates.
- [x] Tests: `test/runtime/server/live-session-summaries.test.ts`; three real-socket cases in
      `runtime-state-hub.test.ts` (a frame for a workspace the client did not request, the connect
      replay, a disposed workspace is not replayed); the reducer's cross-project cases;
      `cross-project-attention.test.ts`; `attention-indicator.test.tsx`. Mutation-checked against the
      global fan-out, the reducer's non-active-workspace branch and the guard rule.

Follow-ups:

- [ ] The per-project data cache (boards, card titles) is its own card: with it, an attention row could
      name the card in another project and a jump would not need the target board first.
- [ ] Chat transcripts for other projects stay uncached by design; the attention feed only needs the
      summary, so keep it that way.

## Shipped — the fork documents itself (`RKC_CUSTOMIZATIONS.md`)

- [x] `RKC_CUSTOMIZATIONS.md` — feature areas with modules/entry points/defaults, prompt surfaces,
      machine-local state, security posture, and the upstream seam list.
- [x] `scripts/rkc-fork-map.mjs` + `npm run fork:map` — generated inventory block (`--write`,
      `--check`, `--added`, `--seams`, `KANBAN_FORK_BASE`), file-inventory only and counting untracked
      files as additions so ordinary commits do not make it stale.
- [x] `docs/README.md` and `STRUCTURE.md` point at it.

## Shipped — queued composer turn ("auto-send this when the turn ends")

The composer can hold one message for the end of the agent's turn. It is a **runtime** arm, so it
fires whichever project/card/tab the browser is on, and it suppresses auto-continue for that turn
because the queued message is the resume.

- [x] `src/queued-turn/queued-turn.ts` — the shape, normalisation, and the one rule that decides a
      turn end (`awaiting_review` | `failed`); `idle`/`interrupted` are ends too but drop the arm.
- [x] `src/queued-turn/queued-turn-store.ts` — in-memory arms per task, never persisted, with a test
      seam; a stale auto-send after a restart is the outcome the design forbids.
- [x] `RuntimeTaskSessionSummary.queuedTurnAt` + `runtimeQueuedTurnSetRequestSchema`; the message
      itself stays out of `sessions.json` on purpose.
- [x] `cline-task-session-service` — `setTaskQueuedTurn`, the deferred dispatch noticed in
      `emitSummary` (the one funnel every summary change passes), the state re-read after the defer,
      and the consumption points (`sendTaskSessionInput`, `stopTaskSession`, `abortTaskSession`,
      `cancelTaskTurn`, `clearTaskSession`, a summary rebuild).
- [x] `runtime.setQueuedTurn` (workspace procedure; a PTY task has no transcript to delay a turn
      in and reports `false`, which the composer toasts).
- [x] Web UI — `runtime/queued-turn-query.ts`, `hooks/use-queued-turn.ts` (optimistic mirror of the
      summary, 250 ms debounced push while armed, flush on unmount, disarm on every send path), and
      the `ghost` Queue/Unqueue button left of Send/Stop in `cline-chat-composer.tsx`.
- [x] `useAutoContinue` records the turn as handled when `queuedTurnAt` is set, so a queued turn is
      never nudged — and stays handled after the marker clears.
- [x] Tests — 8 service cases (arm, fire, empty arm, pause, foreign abort, manual send, stop, no
      session), the auto-continue gate, and the composer/panel button pair. The boundary rule was
      mutation-checked: adding `idle` to it fails the foreign-abort case.

## Shipped — conversation prongs: fork, switch and prune a task's transcript

A task's chat was one line. Going back to an earlier instruction meant `/clear` (losing everything)
or living with it. It is now a tree of **prongs**: fork at any user turn to branch from just before
it with an edited message, switch between branches with `‹ 2 / 3 ›`, and prune a turn (and its tail)
when an instruction was sent to the wrong task. Nothing is ever rewritten in the SDK's own session —
a prong is replayed into a fresh session, exactly as compaction already did.

- [x] `core/api-contract.ts` — `runtimeTaskProngSchema`, `prongs` / `activeProngId` on the session
      summary, and the fork / prong-switch / prune request+response pairs (each with an `outcome` so
      a no-op says why).
- [x] `cline-chat-fork.ts` (pure) — turns a transcript row into a position in the persisted
      conversation: the Nth **human** turn (a `tool_result` carrier is not one), text-checked, with a
      unique-text fallback for a drifted conversation and a fail-closed `stale_transcript`.
- [x] `task-prongs.ts` (pure) — numbering, active prong, session pointer, and `prongsAfterPrune`
      (a fork made before the cut never contained it, so it survives; one made at or after it goes).
- [x] `cline-session-runtime.ts` — `readPersistedTaskSession(taskId, sessionId?)` pins a read to one
      prong's session instead of "the newest one".
- [x] `cline-task-session-service.ts` — `startTaskSession` builds the entry from `initialMessages`
      (it used to hand them to the SDK and ignore them locally), gains `prongId` / `prongs` /
      `rebuildFromHistory` / `clearTurnCheckpoints`, and stamps the prong's session when the start
      binds. New `forkTaskSession`, `switchTaskProng`, `pruneTaskSession` share one `openTaskProng`
      (runtime-level stop, never the service stop, and refused while a turn runs).
- [x] `session-summary-carry.ts` — the graph outlives a summary rebuild; `/clear` collapses it.
- [x] `trpc` — `runtime.forkTaskChatSession` / `switchTaskChatProng` / `pruneTaskChatSession`, plus a
      shared `resolveProngLaunch` (worktree + launch config + compaction) and a turn checkpoint for a
      fork, since a fork dispatches a turn.
- [x] web-ui — `useClineChatMessageActions` (dialogs + switch + `reloadChat`), fork/prune dialogs, the
      prong switcher, the user bubble extracted to `cline-chat-user-message.tsx` with its pencil and
      scissors, and `useClineChatSession.reloadChat` (empty *then* re-read, because the load merges).
- [x] Tests: the cut resolver, the prong list, six service cases (fork keeps the parent, refuses while
      running, stale row, switch pins the target's session, prune drops the fork, `/clear` collapses),
      the runtime-api fork path, the bubble affordances, the switcher, the fork dialog and the reload.
- [x] Docs: `AGENTS.md`, `STRUCTURE.md`, this file.

Gates: `tsc --noEmit` + `web:typecheck` clean, `vitest run` 139 files / 1371 tests, web-ui 119 files
/ 885 tests, biome clean.

### Follow-ups

- [ ] Per-prong turn checkpoints: switching a prong clears `latestTurnCheckpoint`, so the Changes
      pane's "last turn" mode has no anchor until the new branch runs.
- [ ] A prong list popover (a tooltip is the only place a prong's own number is visible today).
- [ ] Prune currently keeps forks made *before* the cut; a "prune everything" option may be wanted.
- [ ] Fold `sendTaskChatMessage`'s cold start onto the same launch resolver the prong paths use.
## Shipped — auto-continue fires for every project, not only the open one

The trigger lived in the browser (`useAutoContinue` in `use-board-interactions`), so a turn that ended
in a project nobody had open was never nudged — and the same finished turn could be nudged late, hours
afterwards, the moment the user came back. The runtime already receives every session summary of every
tracked workspace and already makes the decision, so only the trigger moved.

- [x] `src/server/runtime-state-hub.ts` — `onTaskSessionSummary(listener)`, called from
      `queueTaskSessionSummaryBroadcast` (the one funnel both session owners pass), so a runtime
      feature can see a project nobody is streaming. A throwing listener never breaks the stream.
- [x] `src/auto-continue/auto-continue-scheduler.ts` — the trigger: claim a settled turn once, read the
      card, call `handleEvaluateAutoContinue`, deliver the nudge, record the delivery.
- [x] `src/auto-continue/auto-continue-turn-tracker.ts` — per-task dedupe keyed on the **settled
      stretch between two `running` summaries** (a `state:updatedAt` key re-opened a turn whenever the
      decision patch moved `updatedAt`); a settled turn this runtime never saw running is adopted, and
      `queuedTurnAt` / `pendingGuard` mark a turn as spoken for.
- [x] `src/auto-continue/auto-continue-task-lookup.ts` — the card's title/prompt/column from the
      cached board, once per judged turn.
- [x] `src/server/runtime-server.ts` — subscribes the scheduler, delivers a nudge through
      `sendTaskSessionInput(origin "auto_continue")` or the PTY paste-then-Enter pair, records the
      delivery on whichever owner knows the task, and closes the scheduler before disposing sessions.
- [x] Web UI — `use-auto-continue.ts` (and its test) retired; `App` / `use-board-interactions` no
      longer pass an enabled flag or an evaluator; `auto-continue-query.ts` keeps only the settings,
      diagnostics and per-task switch helpers. The card and composer badges read the summary as before.
- [x] Tests: `test/runtime/auto-continue/auto-continue-scheduler.test.ts` — an unopened workspace is
      nudged exactly once, a re-emitted settled turn is not judged again, the next turn is, an armed
      queued turn and a pending guard are skipped, plan/budget/marker-less turns stop, a hydrated turn
      is adopted, the feature-off case records nothing, a Backlog/unknown card is skipped, the
      per-task switch applies from the next turn, and a failed delivery is recorded. Mutation-checked
      against both the settled-turn guard and the spoken-for reader.

Follow-ups:

- [ ] Board column moves are still client-side: a background nudge restarts the turn, but the card
      only moves from Review back to In progress when that project is opened. Decide whether the
      runtime should own that transition.
- [ ] The spend guard's per-task gate belongs in `auto-continue-turn-tracker.ts` now that the trigger
      is runtime-side (`summary.spendGuardPending`), not in a browser hook.

## Shipped — the board loads again: a seed loop could starve the hydration

The Linked projects dialog is mounted for the whole session, and a closed dialog's query answers
"nothing yet". That answer was a fresh `[]` on every render, and the dialog seeds its draft selection
from it in an effect — so the effect re-ran on every render, forever. The loop pinned the main
thread, and the board's hydration (a deliberate low-priority `startTransition`) was interrupted
before it could ever commit: the content area kept its spinner while the sidebar and every request
looked healthy.

- [x] `web-ui/src/hooks/use-linked-projects.ts` — `EMPTY_LINKED_PROJECTS` / `EMPTY_PROJECT_SUMMARIES`
      module constants, so a disabled or unanswered query returns one stable identity instead of a new
      `[]` per render.
- [x] `web-ui/src/components/linked-projects-dialog.tsx` — both re-seed effects use a functional
      update and return the current value when the selection/policy already matches, so an equal list
      under a new identity costs no render.
- [x] Tests: `web-ui/src/hooks/use-linked-projects.test.tsx` (a disabled query answers with the same
      array across renders) and a dialog case that re-renders with a fresh-but-equal list and asserts
      the draft is not re-seeded. Mutation-checked: reverting the stable list fails the hook case, and
      reverting the functional update loops the dialog case until it times out.

## Shipped — per-project "agent working" spinners in the project sidebar

The header's running-task readout showed only the selected workspace (the runtime stream is
workspace-scoped), so a task running in another project was invisible until you switched to it. The
runtime now computes a per-project count and the sidebar renders the same spinner on each project's
count-pill line, immediately left of the `IP` pill (spinner only; the pills carry the counts), and the
header total is the sum across projects.

- [x] `src/server/running-task-tracker.ts` — `Set<taskId>` of running tasks per workspace, fed from
      the hub's single summary funnel and seeded from each tracked manager, plus
      `buildProjectActivitySignature` (the dedupe key **must** include the running count) and
      `withRunningTaskCounts` (stamps the payload, does not mutate the input).
- [x] `src/core/running-task-session.ts` — one shared predicate for "a task turn is in flight"
      (`running` only; never the home agent chat or a shell terminal).
- [x] `src/terminal/shell-session-task-id.ts` — the synthetic shell task ids moved out of the web UI so
      the runtime can apply the same exclusion; web-ui reads them via `@runtime-shell-session-task-id`.
- [x] `src/core/api-contract.ts` — `RuntimeProjectSummary.runningTaskCount` (live value, patched by the
      hub; `0` on a disk-derived summary).
- [x] `src/server/runtime-state-hub.ts` — tracker wired into `queueTaskSessionSummaryBroadcast`,
      `trackTerminalManager` (seed), both projects send paths (broadcast + first snapshot), and
      `disposeWorkspace` / `close`.
- [x] `web-ui/src/components/project-navigation-panel.tsx` — spinner inserted immediately before the
      `IP` pill; `ProjectCountPill` extracted so the split does not duplicate the pill markup.
- [x] `web-ui/src/components/shared/running-task-indicator.tsx` — `compact` layout (spinner only),
      `onAccent` tone for the selected row, and a `testId` so the row copy is distinguishable.
- [x] `web-ui/src/utils/running-task-count.ts` — `countRunningTasksAcrossProjects`; `App` totals across
      every project (a stale runtime's missing field reads as 0, not `NaN`).
- [x] Tests: the predicate's negatives, the tracker (per project, idempotent, settles, synthetic ids,
      forget/clear), the signature (running-count-only change), and the panel row (position next to
      `IP`, spinner-only, count line without pills, absent when idle). Mutation-checked.


## Shipped — usage accounting: what the models cost, and how fast they are

Spend could not be answered at all: `sessions.json` keeps one total per task with no timestamps, so
"today" and "this week" were unanswerable, and the only rate figure was a per-task average. There is
now a machine-wide ledger fed by the one event that describes a single request completely.

- [x] `src/usage/` — `usage-paths` (monthly files, day/hour keys, project key), `usage-buckets`
      (the bucket and the group-by maths, cost rounding, `unpricedRequests`), `usage-trends` (local
      day/week windows, same-elapsed-span comparisons, DST-safe day stepping), `usage-store`
      (locked monthly files, tolerant of a missing/corrupt one), `usage-recorder` (O(1) `record`
      into a pending overlay, 30 s debounced flush, shutdown flush, cost recovery from the run
      total) and `usage-overview` (the response builder: today/week + predecessors, series, groups).
- [x] `api-contract.ts` — usage totals/period/day/group/project/range/overview schemas (one shape for
      the pill and the dialog). No existing schema changed.
- [x] The recording seam is the adapter's `usage` branch: `onRequestUsage` carries that request's own
      deltas, `ClineTaskSessionService` adds task/workspace/provider/model, and
      `auto-continue`'s judge cost is recorded as `auxiliary` from `runtime-api`.
- [x] `usage.getOverview` (plain procedure, machine-wide) + `createUsageApi`, `runtime-server`
      wiring (recorder created before the session services, flushed in `close`) and one drain on
      shutdown.
- [x] Web: `use-usage-overview` (one query, 60 s refresh, keeps the last figures on error),
      `usage-display` (spend/trend/rate wording, `—` for unpriced), `UsageSpendPill` in the top bar
      (today · week · neutral arrows, wallet icon as the way back when switched off),
      `UsageDialog` (period cards, daily bars, provider×model table with speed deltas, per-project
      list, store/history footnote, pill switch) and `usage-pill-store` (browser-local).
- [x] Tests: bucket maths, window/comparison maths (incl. DST), recorder end-to-end (hour windowing,
      run-total cost recovery incl. a restarted run, unpriced counts, grouping, flush + reload,
      history start), the adapter's one-sample-per-request contract, `createUsageApi`, and the web
      display/pill/dialog suites. Four guards mutation-checked (the adapter callback, the cost
      fallback, the unpriced counter, the rate-trend sample gate).
- [x] Docs: `AGENTS.md` (the ledger section), `STRUCTURE.md` (module + "Usage accounting" +
      persistence), `CHANGELOG-RKC.md`.

Future: monthly export, an optional raw request log for p95 latency, and a per-project budget warning.

## Shipped — task handoffs: the tool, the auto-start policy, the link and the widget

A handoff used to be a shell command whose JSON the agent had to re-type, and the follow-up sat in
Backlog until someone clicked Start. It is now one tool call that files the task through the same
guards, starts it under a per-project policy, and shows its progress in the origin's transcript.

- [x] `src/cline-sdk/task-handoff-tool.ts` — `task_handoff` for task sessions only (not
      `completesRun`): validates every brief before creating anything, refuses the origin project,
      caps a call at the project's `maxTasksPerCall` when auto-starting (10 otherwise), and reports
      created tasks even when a later one fails.
- [x] `src/workspace/linked-project-links.ts` — the machine-local links file also stores
      `handoff: { autoStart, maxTasksPerCall }` (defaults on / 4, clamped to 1–8); a links-only
      save keeps the stored policy, so the dialog's one Save cannot reset it.
- [x] `web-ui/src/components/linked-projects-dialog.tsx` — a *Task handoffs* block (toggle + batch
      limit) saved with the links; `RuntimeLinkedProjectsResponse`/save request carry it.
- [x] `src/workspace/task-start.ts` — `startTaskInProject` extracted from `kanban task start`
      (worktree → session → card move), shared with the tool's auto-start;
      `src/workspace/task-board-client.ts` moved out of `commands/` so the tool creates tasks
      through the CLI's guards (the tool also refuses an unregistered project).
- [x] `src/prompts/task-worktree-contract.ts` — names `task_handoff`, the explicit user go-ahead for
      non-linked projects, the "a hand-made checkout is not the alternative" rule, and the project's
      auto-start policy.
- [x] `src/core/task-deep-link.ts` + `CreatedTask.url` — one link shape (`/<projectId>?task=<id>`),
      navigation only.
- [x] Zero-poll status: `handoff.watchTasks` registers the origin's targets once, the status is
      seeded once on mount/focus (`handoff.getTaskStatuses`), and the hub pushes a deduped global
      `handoff_tasks_updated` frame from the two places that already know a workspace changed.
      `stores/handoff-task-status-store.ts` feeds
      `components/detail-panels/task-handoff-widget.tsx` (review ≠ done).
- [x] Tests: the tool (brief, same project, cap, override, failed start, partial batch), the status
      resolver and signature, the deep link, the handoff settings round-trip/clamp, the contract
      lines, the widget and its phase table, and the status store.

## Shipped — the worktree contract allows the fetch, not the rebase

An agent in a task worktree could read nothing from `origin`, because the commit prompt banned
`git fetch` next to the verbs that move a branch. A fetch moves no HEAD and no working tree, so the
rules are now stated by effect: refresh and read origin, adapt your own files, leave integration and
pushing to the land.

- [x] `src/prompts/task-worktree-contract.ts` — `git fetch origin <base ref>` (bounded: no
      `--prune`/`--all`) plus reading `origin/<base ref>`, with the reason an early rebase would only
      move the same conflict earlier; `push/merge/rebase/pull/checkout/switch/reset/stash/clean`
      stay Kanban's, with the reason (land lock, `.kanban/` memory merge, resumable paused rebase).
- [x] `src/config/runtime-config.ts` — commit prompt default grants the read and drops `fetch` from
      the banned list; `src/config/legacy-default-prompt-templates.ts` registers the retired text so
      a config holding it migrates.
- [x] `kanban task link` guidance in the contract for a "this has to wait for that card" request,
      with the dependency never invented by the agent.
- [x] Tests: `task-worktree-contract.test.ts` (fetch granted and bounded, no copyable
      `git rebase origin/<base>`, dependency line) and `runtime-config.test.ts` (commit prompt reads
      origin, retired generation registered). Both mutation-checked.
- [ ] Future: a `kanban task sync` (fetch + landed-commit report + integration under the land lock,
      with a `git merge-tree` conflict prediction and the existing stash ladder) — only if a task
      turns out to need to *build* against a merged base mid-flight. Design agreed but not built.

## Shipped — task time tracking, and a report the agent finalizes on demand

A card now knows how long its agent worked and how long it sat in front of the user, and one
explicit click turns that — plus deployment/support positions the tracker cannot see — into an
invoice-style entry. Nothing about the old behaviour changed for anyone who leaves the feature off.

- [x] `src/cline-sdk/cline-turn-timing.ts` — `beginTurnTimingPatch` / `settleTurnTimingPatch` /
      `settleStaleTurnTimingPatch`, armed on dispatch and settled at **real** turn ends only
      (`run-finished`, `done`, land completion, terminal `error`, session `ended`,
      `emitTurnCanceled`), parked/re-armed around a user-attention tool, clamped by
      `MAX_TURN_CONTRIBUTION_MS`. The session-status branch also calls `clearActiveTurnState`, so
      the negative case is pinned in the adapter suite.
- [x] `api-contract.ts` — summary `agentTimeMs` / `turnStartedAt` / `timeReportFinalizedAt`, plus
      the time record, report, totals, settings and request/response schemas.
- [x] `src/time-tracking/` — store (`~/.cline/kanban/time-tracking/<project>-<hash>.json`, locked,
      one file per project, 30-minute manual steps), machine-wide settings with both prompt
      templates (English default, German from the supplied invoice prompt), pure totals and
      between-turn reading maths, and the deterministic invoice renderer (comma vs dot, Swiss
      "ss").
- [x] `src/cline-sdk/time-tracking-tool.ts` — `time_tracking_report` as an `extraTools` handler:
      structured sections in, record written by Kanban, `lifecycle.completesRun`, failure flipped
      to `isError` by the new shared `task-tool-hooks.ts`; `readTimeTrackingReportCompletion`
      keeps the tool's JSON out of the transcript.
- [x] `timeTracking` tRPC router + `time-tracking-api.ts` — get/recordView/recordBeforeTaskTime/
      finalize/getSettings/saveSettings. User time is accumulated in memory and persisted coarsely,
      so a heartbeat never rewrites `sessions.json`. `finalize` saves the positions and dispatches
      one turn through `runtime.sendTaskChatMessage`.
- [x] Web UI — `useTaskViewTracking` (15 s ticks; visible + focused + a selected card; sleep-sized
      gaps dropped), `useTaskTime`, a `TaskTimeSection` band in the detail sidebar (agent, you,
      manual, between-turn estimate, finalized marker) opening `TaskTimeDialog` (manual rows,
      finalize, editable report + copy), the new-task dialog measuring `open → create` and saying
      so in-app, and Settings → Time tracking (toggles, language, style/format, both prompts).
- [x] Tests: turn-timing maths (incl. the double-report no-op and the stale-turn settlement), the
      adapter's status-event negative case, the store (clamp, 30-minute steps, corrupt file), the
      totals/reading/render pure functions, the tool's validation and completion rules, and the
      tracking hook (hidden tab, defocus, sleep gap, unmount flush, no card). Runtime 132 files /
      1323 tests, web-ui 899 tests, both typechecks and `biome check` clean.

Next: a monthly, multi-project report (the supplied prompt's own shape) reusing the same renderer,
and the Zoho Sprints hand-off (project mapping + an explicit publish action) behind an interface
seam — neither is started.

## Shipped — an agent can create the project a handoff needs

An agent that had planned a new project could not bring it into existence: the CLI had no project
command, `projects.add` requires an existing git repository, and a folder inside another repository
resolves to the outer checkout. Everything else in the flow (a validated handoff brief) already
existed; only the project was missing.

- [x] `commands/project.ts` — `kanban project create <name|path>` (alias `projects`): resolves the
      argument, calls `projects.add` with `createIfMissing` + `initializeGit`, and prints the
      project plus the handoff command to run next.
- [x] `projects/project-creation.ts` — the guards (new-projects location containment, no nesting
      inside a registered project, no Kanban worktree or state directory, not home / filesystem
      root) and `ensureProjectDirectory` (`mkdir -p`).
- [x] `projects/new-project-settings.ts` — the machine-wide location in
      `~/.cline/kanban/new-projects.json` (own file: `runtime-config.ts` rebuilds `config.json` from
      a fixed key list, so a hand-edited key there is dropped).
- [x] `projects-api.addProject` — `createIfMissing` branch re-runs the guards, creates the folder,
      then runs the existing `initializeGit` / registration ladder; every other caller is unchanged.
- [x] `projects.getSettings` / `projects.saveSettings` (machine-wide) + Settings → General →
      New projects card (`use-new-project-settings`, `new-projects-section.tsx`).
- [x] `task-board-client.resolveRuntimeWorkspace` — a non-git target now says to run
      `kanban project create <path>`.
- [x] Contract line: `kanban project create <name>` only when the user asks for a new project; no
      hand-run `mkdir`/`git init`; no project inside an existing repository.
- [x] Tests: `projects/project-creation.test.ts`, `projects/new-project-settings.test.ts`,
      `projects-api.test.ts` (create-if-missing ordering + refusals), contract line, API validation.
- [x] Docs: `CHANGELOG-RKC.md` (new, mandatory on every change — see `AGENTS.md` and project memory),
      `AGENTS.md`, `STRUCTURE.md`.

## Shipped — skills (reusable instruction sets)

- [x] `src/skills/skill-paths.ts` — the two writable roots derived from
      `resolveSkillsConfigSearchPaths` (project `.clinerules/skills`, global `<CLINE_DIR>/skills`),
      Agent-Skills slug rules, scope classification, the managed-file guard.
- [x] `src/skills/skill-discovery.ts` — mirrors the runtime's discovery (a `SKILL.md` in a search
      directory or one level down), first-found wins so a project skill shadows a global one.
- [x] `src/cline-sdk/cline-skills.ts` — list/find/resolve-for-launch/write/remove through the SDK's
      own parser; rename moves the directory; writes and deletes are confined to the two roots.
- [x] `src/cline-sdk/cline-skill-promotion.ts` + `src/skills/skills-doc-index.ts` — copy a global
      skill into a repo and rewrite the `<!-- kanban:skills -->` block of its agent instructions
      (AGENTS.md → CLAUDE.md → LLM_RULES.md), idempotently.
- [x] `src/core/api-contract.ts` + `src/trpc/skills-api.ts` + `runtime.skills.*` — workspace-scoped
      CRUD; every mutation returns the refreshed list.
- [x] `src/prompts/task-skill-prompt.ts` + `resolveTaskSessionPrompt` — the delimited skill block,
      ordered protocol → skill → user request, with `stripTaskSkillPrompt` for the transcript.
- [x] `src/skills/session-context-injection.ts` — `resolveSessionContextInjection` (memory + the
      budgeted skills index: names, descriptions, `SKILL.md` paths) used by the Cline system prompt
      and the PTY adapters alike.
- [x] `cline-session-runtime.ts` — `configExtensions: ["skills"]`, i.e. the runtime's own `skills`
      tool (the agent's load tool) and `/slug` commands.
- [x] `src/cline-sdk/skill-create-tool.ts` — `skill_create` for every session; project scope writes
      into the task worktree so it lands with the task.
- [x] `src/commands/skill.ts` — `kanban skill list|show|promote`.
- [x] web-ui: `use-skills`, `task-skill-picker` (in both task dialogs), `skills-dialog` +
      `skill-editor-form`, `use-task-editor` skill state, `use-task-sessions` sends `skillId`,
      `App` promotion handler (files a Backlog task with a fixed brief).
- [x] Tests: `test/runtime/skills/` (roots guard, discovery/shadowing, overwrite refusal, rename,
      foreign-delete refusal, promotion idempotency, prompt order/strip, index block).

Follow-ups (not shipped):

- [ ] Enable/disable a skill from the dialog (the SDK's `toggleSkillFrontmatter` is not exported from
      the package root, so it needs either a frontmatter writer or an upstream export).
- [ ] `kanban skill create|edit|delete` (CLI currently exposes list/show/promote only).
- [ ] Show the skill on the board card (deliberately deferred: the corner group is full).
- [ ] Promote a skill into another project (today the dialog files into the current project only).
- [ ] Scheduled/recurring tasks (the SDK's `~/.cline/cron/*.cron.md` specs are the natural base).

## Shipped — the memory landing pushes first, and says why when it cannot

Two checkouts came back from a land dirty and stayed that way: the index describing a tree no ref
pointed at (a landed commit showing up as ~50 staged reverts) and a local `main` forked from
origin by a twin of a landed commit with the same blobs and a stolen message. Both came from the
same order of operations and the same silence: the memory landing moved the user's checkout
*first* (`reset --soft origin/<branch>` → `commit --amend` → push), amended a commit that was not
its own from a `@{upstream}` ref that had never been fetched, and then declined with `error: null`
so the sync printed a bare "local commits that are not on origin" and reset the failure streak.

- [x] `src/memory/memory-push-commit.ts` — the memory commit is built in a temporary
      `GIT_INDEX_FILE` (`read-tree` → `update-index` → `write-tree` → `commit-tree`, the plumbing
      `turn-checkpoints.ts` uses) and the checkout is moved afterwards by one atomic
      `git reset --hard`, gated on the branch being the one checked out here and on the only dirty
      path being `.kanban/memory.md` (whose merged content the commit carries). `listChangedCheckoutPaths`
      reads porcelain with `trimStdout: false` — `runGit` trims by default and that ate the leading
      space of the first line, shifting every path by one character.
- [x] `src/memory/memory-push-settle.ts` — `prepareMemoryLanding` decides and merges with **no side
      effects** (the LLM merge runs outside the repo lock); `applyMemoryLanding` re-reads origin,
      refuses if it moved under the merge, builds and pushes the commit, then moves the checkout.
      No `reset --soft`, no `commit --amend`; the fold into origin's memory tip is a
      `--force-with-lease` push of a commit built off `origin^`, not a local rewrite.
- [x] `src/memory/memory-only-push.ts` — every gate names itself (`memory-push-skip.ts` owns the
      reason list, which is the contract's `runtimeMemoryPushSkipReasonSchema`); the ahead set must
      be the memory file alone, not any `.kanban/**` file; a busy lock reports `lock_busy`.
- [x] `src/memory/memory-push-skip.ts` — reasons, wording, and which of them will not clear
      themselves; `describeMemoryPushSkip` is what the sync, the land and the dialog say.
- [x] `src/memory/project-memory-commit.ts` — never amends (removed `shouldAmendHeadCommit`, whose
      stale-ref check let a published commit look local), takes the base-branch sync lock so it
      cannot race the land's fast-forward for the user's index, and retries `add` as well as
      `commit` on an `index.lock`.
- [x] `src/workspace/base-branch-memory-settle.ts` + `base-branch-sync.ts` + `base-branch-sync-git.ts`
      — `memorySettleSkipped` on the response and in the diverged message, stuck skips counting
      toward the streak (`nothing_ahead` / `user_work_ahead` / `lock_busy` / `no_base_ref` are
      transient), a sync lock budget that outlasts a memory push (600 × 50 ms), and a still-busy
      lock reported as outcome `lock-busy` instead of `failed` ("Could not sync main. Lock file is
      already being held" was a land losing its fast-forward to a memory pass).
- [x] `api-contract.ts` — `memorySettleSkipped` on the sync response, `push.skipped` on the memory
      job, `runtimeMemoryPushSkipReasonSchema`, outcome `lock-busy`; the web autosync treats
      `lock-busy` as silent and `useProjectMemory` toasts a stuck push (manual runs only).
- [x] Tests: `memory-push-commit.test.ts` (the commit leaves the index and worktree untouched; the
      move refuses a dirty checkout and allows a dirty memory file), 4 new real-git cases in
      `memory-only-push.test.ts` (a rejected push changes nothing locally, a staged user file is
      reported as `user_changes_in_checkout`, an uncommitted memory edit is merged and landed, a
      plan whose origin tip moved re-decides), 3 in `base-branch-sync.integration.test.ts` (the
      reason in the message, `lock-busy`, the lock budget), the two rewritten
      `project-memory-commit` cases, and the web push notice.
- [x] Docs: `AGENTS.md` (four bullets), `STRUCTURE.md` (flow diagram, module list, invariants).

Gates: `npx tsc --noEmit` + `npm --prefix web-ui run typecheck` clean, `test/runtime` +
`test/utilities` 130 files / 1303 tests, web-ui 120 files / 895 tests, the touched integration
suites, `biome check` on 751 files (2 pre-existing infos).

## Shipped — the transcript footer tells the truth, and stops reserving dead space

The line above the composer said "Thinking..." for the entire turn (while the model was called,
while text streamed, while a tool ran for minutes, while the conversation was compacted), and the
band around it was double-padded: the footer wrapper's `pb-3` plus the composer block's `py-3` put
24 px between the line and the composer, and an *empty* footer still reserved 12 px.

- [x] `web-ui/src/utils/agent-activity-status.ts` — one resolver over
      `summary.latestHookActivity.hookEventName`: dispatch → `Starting session…`, `assistant_delta`
      → `Replying…`, `tool_call` → the adapter's own `Using <tool>(<target>)`, `auto_compaction` →
      `Compacting context…`, `agent_error` → `Retrying after an error…`, otherwise `Thinking…`;
      `null` when no turn is live, so presence *is* visibility
- [x] `cline-agent-activity-indicator.tsx` (replaces `cline-thinking-indicator.tsx`) — braille
      spinner kept in **every** phase, shimmering label, phase-local `m:ss` elapsed time keyed on
      the phase (the summary object changes on every streamed chunk), `truncate` so a long tool
      target cannot wrap, and `aria-hidden` on the ticking counter
- [x] `utils/format-elapsed.ts` — the land widget's `m:ss` formatter, extracted so both readouts
      share one format
- [x] `cline-chat-message-list.tsx` — the footer wrapper renders only when the panel passes
      content and owns no vertical padding; panel composer block is `pb-3 pt-2`
- [x] Tests: resolver phases (incl. the user-attention `awaiting_review` case), the indicator's
      spinner/label/elapsed and its reset on a phase change, no-footer-when-idle, and the four
      panel label assertions (streaming is `Replying…`, a tool is `Using Read`, a send is
      `Starting session…`)
- [x] Docs: `STRUCTURE.md` chat-transcript invariants, `AGENTS.md` tribal bullet

## Shipped — a landed task settles its own turn

A land the `task_land` tool completed left its card `running` with no ✓✓ and no green border when
the SDK's run-end reports never reached Kanban (a session whose event stream went quiet after a
provider failure): the card only learned the land from `lastLand` / `awaiting_review` frames, and
those were never sent. The landing is Kanban's own work, so it now settles the turn from inside
Kanban, and a slow review can no longer delay the checks.

- [x] `cline-task-session-service.recordTaskLandOutcome` — writes `lastLand` and, for a completed
      landing (`landed` / `nothing-to-do`), applies the turn-completion patch and moves the summary
      to `awaiting_review` through Kanban's own broadcast. A `conflicted` / `failed` land still
      hands the turn back to the agent.
- [x] `task-land-completion.ts` — `readTaskLandTurnCompletion` + `buildTaskLandCompletedTurnPatch`
      are the one builder both settles use; `cline-event-adapter`'s `done` / `run-finished` settle
      now shares it, so the second report is a no-op instead of a second opinion.
- [x] `task-land-tool.ts` — `onResult` fires the moment the land returns and `onReview` carries the
      review separately, so a slow `git show`/probe cannot hide the checks or the settlement.
- [x] `cline-session-runtime.ts` — `restartTaskSession` replays `lastStartRequestByTaskId`, which
      now keeps `workspacePath`, `baseRef`, `onTaskLandResult` and `onTaskLandReview`; without them
      a restarted session had no `task_land` tool at all and one built without the callbacks wrote
      the durable record but never recorded `lastLand`.
- [x] Tests: service (settles a landed response, keeps the turn for a conflicted one), the shared
      builder, the tool's report-before-review ordering, and the restart carry — all mutation-checked.
- [x] Docs: `AGENTS.md` (the rule), `STRUCTURE.md` (the settle path).

Gates: `tsc --noEmit` clean, `test/runtime` 128 files / 1294 tests, `test/utilities` +
`test/integration` 9 files / 55 tests, biome clean.

## Shipped — the task total sits beside the model chip

Model and spend are one thought, so the composer's cost pill now sits immediately right of the model
picker (`[ model ▾ ] ( $0.42 ) 231k/1M 520 t/s (avg 450)`) and the request-level meters follow it.

- [x] `cline-chat-composer.tsx` — `<TaskCostPill size="compact">` moved between the model chip's
      wrapper and `ClineContextUsageMeter`, keeping the chip's `h-6` line. It carries no margin of
      its own, so the row's `gap-2` holds it closer to the chip than the meters' `ml-*` holds them
      to it; the `mx-auto` separator still closes the readout group before the controls.
- [x] `cline-agent-chat-panel.test.tsx` — the footer test asserts the pill is the chip wrapper's
      next sibling, that the context meter follows it on the same `h-6` line, and that the action
      cluster still holds no cost pill. Mutation-checked (pill back after the meters fails it).
- [x] Docs: `AGENTS.md` (footer order), `STRUCTURE.md` (alignment paragraph + data-flow diagram).

Gates: `npx tsc --noEmit` clean, `cline-agent-chat-panel` vitest 35/35, biome clean on both files.

## Shipped — the land summary opens in the transcript row

The Summary button opened a modal, which put the agent's report in a dialog over the transcript
instead of beside the land it describes. The widget was already the right surface — a `task_land`
tool message is a row — so the report now unfolds in that row.

- [x] `task-land-summary.tsx` (renamed from `task-land-summary-dialog.tsx`) — `TaskLandSummary`
      renders the sections, the review and the captured output as an inline panel; the `Dialog` and
      its Close footer are gone.
- [x] `task-land-widget.tsx` — the button is a disclosure (`aria-expanded`, chevron) that toggles
      the panel under itself, and opening it aligns the **card's** top with the transcript's top
      (`scrollIntoView({ block: "start" })` on the card root): a landing ends the turn, so its row
      is usually the last one, and the box then reads as sitting inside the frame the top bar and
      sidebar leave. The duplicated "Land" section is dropped — the widget prints `outcome.message`
      above the button, so inline it repeated the same sentence inside one box.
- [x] Tests (`task-land-widget.test.tsx`) — the summary renders inside the row with no
      `[role="dialog"]` mounted, it folds away again, and opening scrolls the card (not the panel)
      with `block: "start"`. Mutation-checked (ignoring `summaryOpen` fails the fold test; disabling
      the reveal, targeting the panel, or `block: "nearest"` fails the reveal test; dropping
      `aria-expanded` or adding a `role="dialog"` fails the open test).
- [x] Docs: `AGENTS.md` (the rule and the reveal), `STRUCTURE.md` (the widget surface).

## Shipped — auto-continue stops for a turn that is waiting on a decision

An agent that ends a turn on "should I do X or Y?" reports `partial` (it does see work left) and was
nudged along — the one thing auto-continue must never do. Detection is deliberately conservative:
prose cannot be trusted to say "this is a question to the user", so the deterministic layer fires on
nothing weaker than a closing list of questions or a single closing either/or question, and the Jev
judge is the wider net.

- [x] `src/auto-continue/decision-request-detector.ts` (new, pure) — `detectDecisionRequest` drops
      fenced blocks, markdown headings and the status trailer, then reads the closing ~20 content
      lines. A **list** (≥ 2 question lines) or a **single closing either/or question** (`or` / `vs` /
      `which` / `either` / `prefer` / …) is a hit; a lone incidental question, a heading, or a fenced
      quote is not.
- [x] `decide-auto-continue.ts` — new `awaiting_decision` stop reason and a tier-0 gate placed
      **after** the marker gates (so `complete` / `blocked` / `missing_status` keep precedence) and
      before the stall/budget gates; the nudge prompt gains a line telling the agent to report
      `blocked` instead if it actually needs a decision.
- [x] `auto-continue-judge.ts` + `jev-auto-continue-judge.ts` — a **second `noul`** in the same
      Decisions call ("is the agent waiting on the user?"), `DECISION_QUESTION_KEY` +
      `buildDecisionQuestion`. Its P is thresholded with the same `finishedThreshold` and checked
      first (a decision request outranks "finished"); a `refusal` / missing answer there is "no
      opinion", never an error, and the finished verdict still decides.
- [x] `auto-continue-service.ts` — a judge `awaitingDecision` verdict maps to the same
      `awaiting_decision` reason (with `judgeScore: null`, since `judgeScore` means P(finished)), so
      the two layers are indistinguishable in the record.
- [x] `task-status-marker.ts` — the protocol block now says a decision request is `blocked`, not
      `partial`.
- [x] web-ui `utils/auto-continue.ts` — an `awaiting_decision` label for the composer popover; the
      badge stays silent, because a decision stop is a clean stop.
- [x] Tests: `decision-request-detector.test.ts` (11: list, either/or, incidental, heading, fence,
      trailer), the tier-0 gate (list, either/or, no-request continues, incidental continues, marker
      precedence), the second judge question (sent, high P stops, low P continues, refusal falls
      through), the service mapping, the protocol wording, and the web label. The detector gate was
      mutation-checked (forcing it off fails the two "stops … `awaiting_decision`" cases).
- [x] Docs: `AGENTS.md` (the decision rule + the plan-mode finding below), `STRUCTURE.md` (diagram +
      invariant), this file.

Not done, deliberately: a broad prose heuristic. Tier 0 fires only on unambiguous shapes and the judge
carries the rest — a detector that guessed more would suppress legitimate nudges and make the feature
useless.

**Open (item 5, from the same conversation): auto plan→act.** Plan mode for the native Cline agent is
*soft* — `startInPlanMode` still runs the session in `act` mode and only wraps the **launch** prompt
(`buildPlanModePrompt`), and the composer's Plan/Act tablist sets `summary.mode` without re-applying
that preamble — so today there is no real plan→act transition and the launch turn is the only plan
turn. There is **no existing plan** for an automatic toggle: `.plan/docs/planning-column-research.md`
is about an ACP "Planning column", and `auto-continue-plan.md` never mentions one. Sketch: after each
finished turn in a plan-mode session, one Jev `noul` ("is the plan complete enough to start
implementing?") decides whether to flip the session to `act` for the next turn — needs a decision on
where the flag lives and how not to start implementing without the user's consent.

Future improvement: feed the detector's signal into the judge `state` (`possible_decision_request`) so
the model weighs it without the heuristic ever being the only gate.

## Shipped — the land widget tells the truth, and a landed task stops there

Five defects in the landing experience, all visible in the transcript:

- [x] **The widget overflowed the transcript.** `react-virtuoso` lays its rows out in an
      absolutely positioned list that resolves `width: 100%` against the scroller's *padding* box,
      so the `px-2` on the `Virtuoso` scroller made every row 16 px wider than the padded content
      area — plain text hid it, a bordered widget did not. Measured in Chrome: a 470 px row inside a
      454 px box, clipped at the panel's right edge. The horizontal padding now lives on the
      `itemContent` wrapper (vertical padding stays on the scroller), and the scroller's classes are
      pinned by a test.
- [x] **The live progress never reached the widget.** The tool's `emitUpdate` arrives as a
      `content_update` / `contentType: "tool"` agent event — the runtime translates its own
      `tool-updated` event first — so the adapter's `tool-updated` branch was dead code (as were its
      `tool-started` / `tool-finished` twins, which the live `content_start` / `content_end`
      branches duplicated). Result: no phase, no elapsed time, and the test-file bar could never
      appear. The branch is now the live event, the duplicates are gone, and the bar shows as soon
      as the project's total is known (0/125 rather than nothing until the first file finishes).
- [x] **The step indicator is a real ladder.** `task-land-stepper.tsx` renders Commit → Integrate →
      Push → Checkout with a green check and a green connector for finished steps, a spinner plus
      `aria-current="step"` for the running one, and a red mark on the step a failed land stopped
      at (from its reported `stage`, `fetch` counted as part of the integration). Before the first
      report the commit step reads as current instead of everything sitting dim.
- [x] **The Summary button only exists after a landing.** Its sections describe an outcome, so they
      are useless (and misleading) while the land still runs; the button is gated on `landed`, and
      the report itself lives in `task-land-summary.tsx` so the widget stays small.
- [x] **A successful landing ends the turn, a failed one hands it back.** `task_land` declares
      `lifecycle: { completesRun: true }`; `src/cline-sdk/task-land-completion.ts` marks a
      `task_land` result with `ok !== true` as an `isError` result in an `afterTool` hook (a returned
      result is otherwise a success to the agent loop), so only a failure keeps the agent going.
      The adapter recognises the tool's own payload as the run's output text, does not write that
      JSON to the transcript as assistant prose, and settles the turn as a completion: the land's
      line becomes the card's final message, `reportedKanbanStatus` is `complete` (auto-continue has
      nothing to nudge), and the card waits in Review for the user. The commit and feature prompt
      defaults say so, and the feature prompt now does its documentation/version work *before* the
      single landing; both old texts are registered in `legacy-default-prompt-templates.ts`.
- [x] Tests: adapter (progress patch, failed-payload display, both completion reports), a new
      `task-land-completion.test.ts`, the tool's `completesRun`, and the widget's summary gating,
      stepper states and bar. Mutation-checked (reverting each fix fails its test). Runtime suite 135 files /
      1309 tests, web-ui 839 tests green; typecheck + `biome check` clean.

## Shipped — compaction now keeps the task's spine and discards its bulk

The first truncation policy dropped the older half of the conversation, which cannot shrink the real
culprit: one enormous `read_files` / command result is a *single message*, and dropping whole messages
left it in the retained half, so the turn still could not fit. The policy now works in stages and stops
as soon as the target is met.

- [x] `cline-history-compaction.ts` — ordered stages: drop assistant prose (oldest first; the plan lives
      in `IMPLEMENT.md`/`TODO.md`) → middle-truncate tool output and file payloads → truncate that
      output harder → drop whole tool exchanges → only then middle-truncate older user bodies. **No
      user instruction is dropped**, and the first instruction and the current turn are never touched.
- [x] `resolveKeepFrom` — everything before the newest user instruction is fair game, which is both
      narrower and more useful than a fixed "keep the last N messages" tail (that made a
      five-message conversation uncompactable).
- [x] `dropToolExchanges` — a call and every result answering it go **together**, so compaction can
      never leave the `tool_result`-without-`tool_use` history the AI SDK refuses; a mixed message
      keeps its prose and loses only the orphaned blocks.
- [x] `cline-message-truncation.ts` — `middleTruncate` (head + tail kept, the middle elided with a
      marker), per-block shrinking for text/thinking/file/tool_result, and the notice prepended to the
      surviving first instruction ("older assistant replies were dropped and long tool output was
      truncated; re-read a file or re-run a command if you need the detail").
- [x] `cline-context-overflow-compaction.ts` slimmed back to the overflow detector, the user-facing copy
      and the limit parser (252 → 130 lines); the no-budget path keeps the old one-half behaviour for
      a session whose compaction config is unknown.
- [x] Tests (`cline-history-compaction.test.ts`, 10 cases): middle-truncate keeps both edges; every
      user instruction survives when prose is enough; one 200 KB tool result is truncated rather than
      the conversation gutted; a dropped call never leaves its result; the newest exchange stays
      readable; the no-budget path still halves; nothing to do returns null. Two guards
      mutation-checked (removing the truncation stage, and dropping the call without its result).
- [x] Service tests moved to a budget the fixture is genuinely over (`smallBudgetCompaction`), and the
      restart assertion checks the notice the agent actually receives.
- [x] Docs: `AGENTS.md` (the staged policy, the pairing rule, why whole-message dropping cannot shrink
      one huge read), `STRUCTURE.md` ("Context compaction" + module list), this file.

## Shipped — the sidebar says how many tasks are actually working

In Progress was not the question: a native Cline card stays `in_progress` while its agent waits in
review, so the column could never tell "still working" from "your turn". The sidebar header now
shows a spinner plus the number of tasks with a turn in flight, and nothing at all when every task
is waiting for the user.

- [x] `utils/running-task-count.ts` — `countRunningTaskSessions` counts session summaries in
      `running` and skips the synthetic ids that share that map: the home agent chat
      (`isHomeAgentSessionId`) and the shell terminals (a shell is `running` for its whole life, so
      counting one would light the badge forever).
- [x] `terminal/shell-session-task-id.ts` — one home for `__home_terminal__` /
      `__detail_terminal__:<taskId>`, `getDetailTerminalTaskId` and `isShellSessionTaskId`, moved out
      of `use-terminal-panels` (and imported from there by the backlog actions + their test).
- [x] `components/shared/running-task-indicator.tsx` — spinner + mono count, `role="status"` with a
      native `title`/`aria-label` (no `ui/tooltip`, matching `base-ref-label`), renders nothing at
      zero, `layout="stacked"` for the collapsed rail.
- [x] `components/project-navigation-panel.tsx` — `runningTaskCount` prop, right-aligned in the
      Cline-logo header row, and at the foot of the collapsed rail (which has no header).
- [x] `App.tsx` — one `useMemo(() => countRunningTaskSessions(sessions), [sessions])` handed to the
      panel, so neither surface derives its own number.
- [x] Tests: `utils/running-task-count.test.ts` (running vs. awaiting/idle/failed, the two synthetic
      id families, the empty map) plus three panel cases (header shows the count, hides at 0, rail).
      115 web-ui files / 837 tests green; typecheck + `biome check` clean.
- [x] Docs: `STRUCTURE.md` (project sidebar), `AGENTS.md` (count session state, skip synthetic ids),
      this file.

## Shipped — a restored task keeps its transcript, and its rebuild notice is said once

Restoring a card from Done showed the transcript, then blanked it a few seconds later. Two
independent defects on the same path:

- [x] `hooks/use-cline-chat-session.ts` — a `task_chat_cleared` frame (a restore from Done, or
      `/clear`) arrives as an **explicit empty buffer**, and the hook wiped its list and stopped
      there. The runtime's clear is broadcast at the *start* of the restore's `startTaskSession`,
      i.e. seconds after the panel already loaded and rendered the persisted transcript (the
      restore waits on `workspace.ensureWorktree` first), so the panel went blank and nothing ever
      re-loaded it. The hook now drops what it shows *and* re-reads the persisted history
      (`reloadToken` in the load effect), so a restore shows its transcript again and a `/clear`
      still ends up empty.
- [x] `hooks/use-board-interactions.ts` — the worktree rebuild warning was toasted **twice**,
      verbatim: once by `useTaskSessions.ensureTaskWorkspace` (the shared helper that owns that
      warning) and again by the restore and backlog-kickoff call sites reading
      `ensured.response.warning`. The call sites no longer re-toast it; only the helper does.
- [x] Tests: the chat-session clear suite now pins "clears, then re-reads" (and stays empty for a
      `/clear`ed session), and the restore suite pins "no second toast". Both mutation-checked
      (dropping the reload fails the first; restoring the toast fails the second). 114 web-ui
      files / 830 tests green; typecheck + `biome check` clean.
- [x] Docs: `AGENTS.md` (the clear is a reload signal, and the one toast owner), `STRUCTURE.md`
      (chat streaming + the worktree rebuild note), this file.

## Shipped — the context meter measures the prompt budget, and compaction is guaranteed

Three defects, one root cause each: the meter divided by the model window while the provider charges
prompt **+ reserved output**; the numbers behind a compaction decision were never logged; and the
SDK's pre-turn hook estimates `chars / 4` of the messages alone, so a code-heavy prompt could overflow
while its estimate sat under the trigger. An overflow that arrived as a *resolved* run failure never
reached the compaction retry at all.

- [x] `cline-compaction-settings.ts` — `resolveEffectiveContextWindowTokens` keeps a
      `MIN_PROMPT_BUDGET_FRACTION` (half the window) floor so a catalog `maxTokens` advertising ~90 % of
      the window cannot hand compaction 104 k of 1 M and compact every turn; export
      `resolveCompactionTriggerTokens` as the one trigger maths.
- [x] `cline-compaction-resolver.ts` — returns `contextBudgetTokens` (window − reserved output)
      alongside the real window; `runtime-api` threads it into every `startTaskSession`.
- [x] `core/api-contract.ts` — `contextBudgetTokens` on the summary, plus
      `runtimeTaskContextCompact{Request,Response}Schema` with a reason for every no-op.
- [x] `cline-context-overflow-compaction.ts` — `estimateConversationTokens` (the SDK's yardstick, used
      only to decide *how much* to keep) and a `maxRetainedTokens` target, so one pass converges
      instead of halving blindly.
- [x] `cline-task-session-service.ts` — remembers the resolved config per task
      (`compactionByTaskId`); `compactBeforeDispatchIfOverBudget` compacts **before** dispatch when the
      measured prompt is past the trigger (the caller passes `preCompact`, because the summary already
      reads `running` by then); `applyTaskFailure` routes an overflow — rejected *or* resolved — into
      `startContextOverflowRecovery`, once per failure; `compactTaskSession` is the button's path;
      every compaction clears `contextTokens`/`contextTokensAt` and says what it did.
- [x] `cline-session-runtime.ts` + `cline-compaction-diagnostics.ts` — one **info** log line per start
      with `enabled` / strategy / threshold / budget / trigger, so "did my setting reach the SDK?" is
      answerable from `kanban.log`.
- [x] `session-summary-carry.ts` — carries `contextBudgetTokens` across a rebuild.
- [x] `runtime.compactTaskSession` (trpc) + `ClineContextCompactButton` beside the meter, offered once
      the meter is in its warning band or a rejection is on record, disabled while the agent works.
- [x] `cline-context-usage-meter.tsx` — divides by the budget, says so in the tooltip, and exports
      `resolveContextUtilization` so the readout and the button cannot disagree.
- [x] Tests: budget floor + trigger maths, target-aware compaction, diagnostics, the pre-flight guard
      (fires, stays quiet under the trigger, respects `enabled: false`), resolved-failure recovery, the
      three `compactTaskSession` outcomes, the meter's denominator, the carry, and the button
      (visibility, disabled state, single in-flight click). 21 runtime files / 333 tests and 114 web-ui
      files / 829 tests green; typecheck + `biome check` clean.
- [x] Docs: `AGENTS.md` (the SDK estimate gap, the measured-truth guard, the budget floor, the two
      overflow shapes), `STRUCTURE.md` ("Context compaction"), this file.

Follow-up worth doing: `cline-task-session-service.ts` is ~2200 lines. The compaction orchestration it
carries (`compactBeforeDispatchIfOverBudget`, `recoverFromContextOverflow`, `compactTaskConversation`,
`resolveCompactionTargetTokens`, `resolveMeasuredPromptTokens`, `noteContextCompaction`) is cohesive
enough to extract into its own module behind a small dependency interface; the pure parts
(`cline-compaction-report.ts`) and the tuning (`compaction-tuning.ts`) are already out.

## Shipped — compaction follows the measurement, not its own estimate

Reported: a card read `909k/664.6k` with auto-compaction on and "Compact now" answered "already short
enough". Three defects behind it, all measurable in the real conversation:

- [x] `resolveOutputReservationTokens` — the budget reserved the catalog `maxTokens` (DeepSeek: 384k
      on a 1M window), so every conversation got a 664k prompt budget. It now reserves
      `min(maxTokens, 32 000)`, giving that model 1 016 576 and a `balanced` trigger of 864 090.
- [x] `readToolResultPayloadText` (in `cline-message-truncation.ts`) — Cline stores a tool result's
      payload as an array of plain `{ query, result }` objects. The estimate counted each as
      `"[tool_result]"` (one token) and every truncation stage skipped them, so 218 blocks / ~547k
      chars of a real task were invisible to both.
- [x] `compactPersistedMessagesForContextOverflow` — returns a `ContextCompactionReport`, scales its
      target by `measuredPromptTokens ÷ estimate`, and never lets the estimate refuse a compaction the
      caller decided on (`measuredPromptTokens` or `force`). `null` now means "nothing may change".
- [x] `compaction-tuning.ts` — `~/.cline/kanban/compaction.json`: `outputReserveTokens` (32 000) and
      `retentionRatio` (0.8 of the trigger), hand-edited, no Settings field (the reason is the fixed
      key list in `runtime-config.ts`). Stripped before the SDK sees the compaction config.
- [x] `compactTaskSession` — the click is the decision (`force: true`), and the outcome set is
      `compacted | nothing_reducible | no_history | session_busy | failed` plus
      `measuredTokens`/`triggerTokens`. The pre-flight guard warns when nothing could be shortened
      instead of dispatching silently.
- [x] `RuntimeTaskSessionSummary.lastCompaction` + the activity line — statistics from the provider's
      own sizes (`measuredAfter` arrives with the next request), carried across a rebuild, shown in
      the Compact button's tooltip; the transcript note names both sizes and admits a shortfall.
- [x] Tests: reservation cap + the 1M case, array payloads counted and shortened in place, a
      measured-over-estimate compaction, `nothing_reducible`, the pre-flight warning, the
      after-size fill-in, the note's wording, the tuning store, and the button's plain/specific
      toasts. Mutation-checked: reverting the caller override or the array reader fails its test.
      Runtime and web-ui suites green, both typechecks clean, `biome check` clean.

## Shipped — auto-continue badge joins the card corner

The badge was a full-width chip on its own metadata row (~115 px of 12 px type, plus a row of card
height), sitting above the session-activity line and far away from the other readouts. It now closes
the card's bottom-right corner group, next to the `✓✓` git mark and the task total:

```text
[ ↻ ×N ]  [ ✓✓ ]  [ $0.42 ]
```

- [x] `utils/auto-continue.ts` — `AutoContinueDisplay` gains `shortLabel`: `×N` for a nudge, and
      the existing wording for `Nudge failed` / `Nudges off`, whose words are the whole meaning.
      `label` is unchanged, so the composer keeps the full text.
- [x] `components/ui/pill.tsx` — new `overlay` fill: an opaque `bg-surface-1` instead of the tone's
      10 % tint. The corner is absolutely positioned over the worktree line, and a translucent fill
      let that text show through. A `className` could not do it — `cn` is a plain join, so a second
      `bg-*` is resolved by stylesheet order. Exactly one `bg-*` is emitted either way.
- [x] `components/shared/auto-continue-pill.tsx` — `variant="full"|"short"` and `overlay` pass-through.
- [x] `components/board-card.tsx` — the badge leaves the metadata row (that row now exists only for
      the review pill, which also stops it rendering as an empty `mt-1` block on every card) and joins
      the corner group in `badge | ✓✓ | cost` order. `hasAutoContinueBadge` opens the corner when
      there is no cost or git chip, and `cornerReserveClass` is slot-counted (`pr-16` / `pr-24` /
      `pr-36`) so the Commit + Push / Open PR row stays clear.
- [x] Tests: short form + opaque fill on the pill (and the tint kept off-overlay), `shortLabel` per
      tone, the corner order (`badge.nextElementSibling` is the git chip), the badge-only corner, and
      the widened reserve. Four guards mutation-checked (full label under `variant="short"`, badge
      dropped from the corner condition, `overlay` removed, reserve reverted).
- [x] Docs: `AGENTS.md` (`Pill` `overlay`; the corner group and why both the short label and the
      opaque fill are load-bearing), `STRUCTURE.md` (card git state, the corner baseline paragraph,
      the reserve mapping).
- [x] Gates: `npm --prefix web-ui run typecheck`, web-ui vitest (110 files / 788 tests),
      `biome check` on the touched files.

## Shipped — transcript jump controls and one control family

A long transcript had no way back to its top except the wheel, and its clipboard buttons were three
different shapes: a raised chip in every code block, an icon flush with the row's rim on every
reply, and (for chrome) a `ghost` button dressed up with border and shadow through `className`.

- [x] `components/ui/button.tsx` — `variant="floating"`: `bg-surface-1` + `border` + `shadow-md`,
      the chrome a control needs when it sits *over* content. The changes-pane toggle uses it
      instead of patching `ghost`, so `cn`'s stylesheet-order join no longer decides its look.
- [x] `detail-panels/cline-transcript-scroll-buttons.tsx` — "Scroll to top" / "Scroll to bottom",
      `variant="floating" size="sm"` (28 px box, 16 px icon), native `title`/`aria-label` (no
      `ui/tooltip`: virtualized rows and provider-free tests). Top at `right-2 top-11`, which
      reserves the changes toggle's `top-2` slot; bottom at `right-2 bottom-2`.
- [x] `hooks/use-bottom-stick.ts` — publishes `atTop` / `atBottom` from the existing scroll
      listener, with an equality guard so an edge that did not change never re-renders. A short
      transcript shows neither control; only the way back that is needed is offered. Jumping down
      pins first (following resumes); jumping up unpins through the scroll event the jump emits.
- [x] `detail-panels/cline-chat-message-list.tsx` — both branches (virtuoso and the plain fallback)
      wrap the scroller in a `relative` container and render the controls as its siblings, never
      inside the scroller.
- [x] Copy buttons join the same family one step smaller: `variant="ghost" size="xs"` (24 px box,
      14 px icon). The code block loses its `subtle` chip; the reply button insets to `right-1`,
      the code block's edge, instead of sitting on the row's rim.
- [x] Tests: `useBottomStick` edges, controls rendered/hidden per edge, `scrollTo({ top: 0 })` and
      the true end, the overlay living outside the scroller, plain-fallback `scrollTop` jumps, and
      both copy styles. Mutation-checked: re-adding `subtle`, `right-0`, and always showing the top
      control each fail their guard. Web suite 113 files / 810 tests; typecheck and `biome check`
      clean.
- [x] Docs: `AGENTS.md` (floating variant, the control family, the overlay rule), `STRUCTURE.md`
      ("Chat transcript controls").

Note: web-ui only — `npm run web:build` + reload; no runtime build or `kanban` restart.

## Shipped — composer Continue button

An empty composer on a task whose last turn was interrupted showed a dead Send button. It now
offers **Continue**, which sends one canned prompt, and turns back into Send the moment the user
types.

- [x] `utils/task-session-continue.ts` — `resolveContinueTurnPrompt(summary, hasTranscript)`:
  `idle` / `failed` / `interrupted` with a transcript, `null` for `running`, `awaiting_review`,
  no summary or an empty transcript (a fresh or `/clear`ed session is also `idle`). `failed` has
  its own wording; `idle` shares the interrupted one because a Pause and a restart both settle
  there.
- [x] `components/detail-panels/cline-chat-composer-action.ts` — `send` → `cancel` → `continue`
  precedence plus the three labels/aria names, so the words cannot drift from the click.
- [x] `useClineChatPanelController` returns one `continuePrompt`; `cline-agent-chat-panel` sends it
  through the existing model-persist-then-send path in the composer's mode (normal user turn, not
  a system note).
- [x] `cline-chat-composer` — three-state button, Enter in the empty composer fires the same
  continue (the composer focuses itself when history loads), one fixed pill box
  (`min-w-44` + `whitespace-nowrap`; Continue measured 170 px vs Send 147 px at `px-12`).
- [x] Tests: state/prompt table, action precedence, controller `continuePrompt`, and panel cases
  for click, Enter, `failed` wording, typing back to Send, and the finished/empty-transcript
  guards. All four guards mutation-checked; web suite 112 files / 799 tests.
- [x] Docs: `AGENTS.md` (three-state button, Continue state table, transcript role, fixed pill),
  `STRUCTURE.md` (“Composer action button”).

Note: no runtime change — web-ui only (`npm run web:build` + reload).


## Shipped — composer cost readout joins the telemetry group

The chat composer showed the task's **total** spend beside the Send button, where it read as the
price of the message about to be sent. It now closes the footer's readout group
(model chip → context meter → tok/s → spend), on the meters' own line, with one centred separator
between the readouts and the controls.

- [x] `components/ui/pill.tsx` — `size="default" | "compact"`; `compact` is `h-6 px-1.5
      text-[11px]` (the composer footer's control height) and a tone still only changes colour, so
      the dark outline is kept. A `className` override could not do this: `cn` is a plain join, so
      `text-[11px]` beside `text-xs` is decided by stylesheet order.
- [x] `CostPill` / `TaskCostPill` forward `size`; the board card's corner chip keeps the default
      geometry (`text-xs`, `py-0.5`, no `h-6`).
- [x] `cline-chat-composer` — `<TaskCostPill size="compact">` after `ClineOutputRateMeter`, and one
      `mx-auto` divider replacing the action cluster's `ml-auto`: the two auto margins split the
      free space equally, so the separator is centred instead of hugging either group.
- [x] Tests: compact vs default geometry/tooltip on `TaskCostPill`, and the composer footer asserts
      the pill sits outside the action cluster, carries `h-6` + 11 px + the outline, and is followed
      by the `mx-auto` separator. Both guards mutation-checked (drop `size="compact"`; move the pill
      back into the action cluster).
- [x] Docs: `AGENTS.md` (`Pill` size axis + the footer's `readouts | separator | actions` row),
      `STRUCTURE.md` (footer alignment and spend-pill placement).
- [x] Gates: `npm --prefix web-ui run typecheck`, web-ui vitest (108 files / 768 tests),
      `biome check` on the touched files.

Note: web-ui only — `npm run web:build` + reload; no runtime build or `kanban` restart.

## Shipped — a tokens/sec readout with a task average beside it

The composer's tok/s meter answers "how fast is it right now"; this adds "how fast has this task
been", in parentheses, and keeps that figure with the task so it can be reviewed long after the turn
that produced it.

- [x] `cline-generation-rate.ts` — `accumulateOutputRateAverage(previous, sample)`: `Σ outputTokens /
      Σ windowMs`, i.e. **weighted by generation time**, so a 4-token request cannot count as much as
      a 4,000-token one (`samples` + `at` travel with it). A discarded sample returns the previous
      total untouched, so an unmeasurable request never dilutes or resets the average.
- [x] `api-contract.ts` — `outputRateAverage: { value, outputTokens, windowMs, samples, at }` on the
      session summary. Ondisk that means `sessions.json`, which is the whole "review it historically"
      answer: reopening a card — including from Done, or after a restart — shows the same figure.
- [x] `cline-event-adapter.ts` — the average rides the existing usage patch (one broadcast per model
      request, no new event, no timer); `cline-session-state.ts` defaults it to `null`.
- [x] Carried across a summary rebuild (`session-summary-carry.ts`), across a restart rebind, and
      across `/clear` — where it sits next to the carried spend, because it is a statement about the
      task, not about the conversation being cleared. The rebind also carries the live `outputRate`
      now, which used to blank the meter until the agent ran again.
- [x] `cline-output-rate-meter.tsx` — `38.2 tok/s (avg 41.6)`, the parenthetical only once the average
      covers ≥ 2 requests (one sample would just echo the live figure), with a tooltip that names the
      request count, the summed tokens/time and the weighting.
- [x] Tests: the weighted maths (and the null-sample short-circuit), the adapter accumulating across
      two requests, a token-less request leaving the average alone, the carry, `/clear`, and the
      meter's render rule. Each guard mutation-checked by reverting the fix.
- [x] Docs: `AGENTS.md` (running total, never a mean of rates), `STRUCTURE.md` (usage-readout section)

Runtime change, so the dogfood app needs `npm run build` + a restart, and `npm run web:build` + a
reload. Existing cards show an average after their next measured request; nothing back-fills, because
`sessions.json` has no per-request history to reconstruct it from.

## Shipped — `task_land`: landing as a tool call

A land runs the repository's pre-commit checks, and the agent's shell kills every command at 30
seconds, so `kanban task land` could never be observed: the caller died, the land finished unwatched,
and agents retried until they declared the task blocked. Cline sessions now get a Kanban-owned tool
whose handler the runtime executes without a timer.

- [x] `src/cline-sdk/task-land-tool.ts` — `task_land` with the four human-facing sections
      (`headline`, `subtitle`, `whatChanged`, `nextSteps`, `acceptance`) plus `message`/`branch`,
      validated strictly (`task-land-report.ts`); returns the land facts, the sections and a
      bounded `outputTail` to the model, which can then recover from a conflict in the same turn.
- [x] Registered through `extraTools` for task sessions only (`cline-session-runtime.ts`); home
      sessions and CLI agents keep `kanban task land`, whose shell path is unchanged.
- [x] `src/workspace/git-stream.ts` streams the commit's hook output, and `task-land-progress.ts`
      turns it into phase + elapsed + latest line + a finished-test-file count (ANSI-stripped),
      reported through the tool's `emitUpdate`.
- [x] `commitTaskWork` retries a busy `index.lock` by **time** (2 attempts, 2 min), not by five
      attempts that would each re-run a multi-minute hook.
- [x] The commit prompt and the worktree contract land through the tool; the retired default is in
      `legacy-default-prompt-templates.ts` so existing configs migrate.

- [x] `runtimeTaskChatToolProgress` on the tool message (`toolProgress`): the adapter turns the
      tool's `tool-updated` event into a live meta patch, so the widget ticks without a new
      broadcast channel. `task-land-widget.tsx` renders the call as a job — spinner → ✓✓ / error,
      border colour, phase stepper, elapsed, finished-test-file count, and a Summary modal with the
      agent's sections plus the captured output.
- [x] `RuntimeTaskSessionSummary.lastLand` outranks the agent's `GIT_STATUS:` claim for the card's
      checks, and a summary rebuild rehydrates it from the durable land record — the reason the ✓✓
      used to disappear after a resurrection.

- [x] Auto-review (`src/review/task-review.ts`): a landed commit is checked deterministically —
      `.only` (fail, it silently disables the suite), `.skip`, source-without-test, a
      `package.json` change without a version bump, `.kanban/`-only commits and debug leftovers
      (warn). The verdict rides `lastAutoReview` on the summary; a non-`ok` verdict adds a
      `Review: needs you` / `Review: fix` pill and the checks show in the widget's Summary.
- [x] Lands on one repository are a FIFO inside the runtime (`task-land-queue.ts`): the second
      land waits for the first instead of burning its lock retries and failing with `Another
      task's land is already running` — the failure this work hit while landing itself, with three
      tasks landing at once. Cross-process safety stays the file lock's job.
- [x] The land lock's stale window is 90 s, not five minutes: `proper-lockfile` refreshes a held
      lock every half window, so a leftover lock now costs a retry rather than a five-minute wait
      that reports `Another task's land is already running` (hit while landing this work).

- [x] The widget's progress bar has a real denominator: `task-land-test-count.ts` follows the
      repository's own pre-commit hook (`npm run <script>` → `package.json` → `vitest run
      <filters>`) and runs `vitest list --filesOnly` with those filters. It resolves the project's
      include patterns without importing a test file: **125 files in 219 ms** on this repo, live
      rather than cached. Best-effort — a land never fails because the probe could not answer.

- [x] A plan turn no longer moves its card to Review: the plan-only launch turn and a plan-mode
      session settle as `idle` (`isPlanTurn` in the adapter), and the board asks
      `shouldMoveSessionToReview` instead of moving on `awaiting_review` alone, so a persisted plan
      summary is covered too. A plan presentation (`plan_mode_respond`) is not a review stop, and
      auto-review stays land-only — a turn that wrote no commit has nothing to review.

Next: an opt-in judge second opinion layered on the deterministic review (it may only add
findings, never clear a `needs_fix`), and a browser notification when a land finishes.

## Shipped — three more lines in the new-task prompt box

The widened new-task dialog still only gave the prompt box ~3.5 resting lines, so a long task
description had to be reviewed through a small window. The dialog's box now carries three extra
lines; the backlog editor is untouched.

- [x] `web-ui/src/components/task-create-dialog.tsx` — `DIALOG_PROMPT_MIN_HEIGHT` / `MAX_HEIGHT`
      go from `92` / `230` to `152` / `290` (three ~19.5 px line boxes at the box's 13 px text).
      Both bounds rise together, so the growth range above the new resting height is unchanged.
- [x] `task-create-dialog.test.tsx` — pins the new `152px` / `290px` pair (mutation-checked: changing
      either constant alone fails the test); `task-inline-create-card.test.tsx` still pins the
      compact `80px` / `200px` backlog box.
- [x] Docs: `STRUCTURE.md` "Task prompt box" and `AGENTS.md` describe the dialog's taller pair
      instead of the old width-ratio scaling.
- [x] `npx tsc --noEmit`, the two touched vitest files, `biome check` on the touched files

Note: web-UI only, so the dogfood app needs `npm run web:build` + a reload (a task worktree has no
`web-ui/dist`; `npm run web:dev` from the worktree works against the live runtime).

## Shipped — "don't nudge this task"

Auto-continue did its job on a task the user wanted to run step by step: one nudge, and the agent
zoomed through the rest of the plan. The fix is a switch for **one task**, not for the feature.

- [x] `RuntimeTaskSessionSummary.autoContinueDisabled` — a standing instruction that lives on the
      summary, so it survives a reload, a second browser, a runtime restart and a summary rebuild
      (`session-summary-carry.ts` carries it). Never browser-local, never global.
- [x] `runtime.setTaskAutoContinueDisabled` (`runtimeTaskAutoContinueSuppressionRequestSchema`) →
      `setAutoContinueDisabled` on both session owners (`ClineTaskSessionService` via the message
      repository, and `SessionManager` for PTY), each emitting the patched summary.
- [x] Tier 0 stops with `disabled_by_user` **ahead of every heuristic**
      (`decide-auto-continue.ts` takes `userDisabled`; `auto-continue-service.ts` reads it off the
      summary), so the recorded reason is the user's own instruction, not "plan mode" or "budget".
- [x] `useAutoContinue` skips a switched-off task entirely — no decision call, no judge call — and
      records the vetoed turn as handled, so turning the switch back on applies from the **next**
      turn instead of nudging the turn the user just stopped.
- [x] `utils/auto-continue.ts` gains a third state: muted `Nudges off` (order: switch → failure →
      count). The chip is the way back, so it must stay visible while suppressed; the
      `disabled_by_user` reason is labelled for the tooltip.
- [x] A **Don't nudge this task / Allow nudges again** button in the composer badge's popover
      (`AutoContinueDiagnostics` gets `onSetNudgeDisabled` + saving/error props; the status/error
      logic is `hooks/use-auto-continue-suppression.ts`, wired in `cline-chat-composer`). The card
      badge keeps its `title` only — it has no popover and no button, and cards stay O(1).
- [x] Tests: decision gate + precedence, service skip without a judge call, suppression patch, carry,
      web display precedence + muted chip, hook skip + "re-enable waits for the next turn", and the
      popover button both ways (label swap + handler argument).
- [x] Docs: `AGENTS.md` (the switch is per-task and summary-backed; the muted chip is the affordance),
      `STRUCTURE.md` (readout states + the switch's two enforcement points)
- [x] `npx tsc --noEmit` (root + web-ui), runtime auto-continue/trpc suites, web-ui vitest,
      `biome check` clean

Note: this is runtime code, so the dogfood app needs `npm run build` + a `kanban` restart; the
composer button additionally needs `npm run web:build` and a reload.

Future improvements:
- Pre-emptive switching needs a nudge first: the only entry point is the composer badge, which
  appears once there is something to say. A per-task "no nudges" affordance in the new-task dialog or
  the detail sidebar would let a plan-heavy task start quiet.
- The switch is per task; "this project's tasks usually need step-by-step review" would want a
  project-level default (`auto-continue.json` is machine-wide today).

## Shipped — the log stops lying, and tests stop writing to it

A pasted log burst showed `providerId: "cline"` with `modelId: "claude-sonnet-4-6"` and
`"Model not found"` for `taskId: "task-1"`, on a machine whose `providers.json` has no `cline`
provider and whose `lastUsedProvider` is `openrouter`. Reproducing it took one command: running the
repo's own tests with `CLINE_LOG_ENABLED=1` and an isolated `CLINE_LOG_PATH` emitted byte-identical
lines. Tests mount `InMemoryClineSessionRuntime` with a **fake** SDK host and then call the captured
logger by hand with canned provider failures — with `CLINE_LOG_ENABLED` exported in the shell,
`vitest` inherits it and every one of those fixtures was appended to the **runtime's own**
`~/.cline/data/logs/kanban.log`, i.e. fabricated "Model not found" / context-window errors mixed
into the real traffic of the running app.

- [x] `cline-runtime-logger.ts` — `resolveLogDestination` (pure): an explicit `CLINE_LOG_PATH`
      always wins, a test run (VITEST / `NODE_ENV=test`) with no explicit path gets `null`, so a
      suite can never touch the runtime's log again
- [x] `resolveSeverityLevel` (pure) — a `severity: "error"` line reported through `logger.log`
      (how `@clinebot/llms` reports `streamText` failures) is logged at `error`, not `info`
- [x] `src/cline-sdk/cline-log-serializer.ts` — `toLoggableValue`: an `Error` serialized by
      `JSON.stringify` is `{}`, which is why the one line that mattered read `"error":{}`. Errors
      keep name / message / `statusCode` / `responseBody` / `data` / `cause`, including the
      non-enumerable `message` an API-call error class carries only on the prototype; cycles are
      marked `[circular]`, depth capped at 4
- [x] Tests: `cline-log-serializer.test.ts` (6), plus destination / severity / end-to-end line
      output in `cline-runtime-logger.test.ts`. All three guards mutation-checked — restoring the
      old severity mapping, the old destination rule or the raw `metadata` each fails its case
- [x] Docs: `STRUCTURE.md` module list, `AGENTS.md`
- [x] `npm run typecheck`, the two touched suites (17 passed), `biome check` on the four files

No configuration was reset and no model was mis-selected: `claude-sonnet-4-6` is the **Anthropic**
provider's catalog id (the `cline` provider's default is `anthropic/claude-sonnet-4.6`), and it
appears in the repo only as test fixture data. Runtime code, so the dogfood app needs
`npm run build` + a `kanban` restart.

Future improvements:
- The same trap exists for any future test that reaches a real log sink; a lint/CI guard that fails
  when `~/.cline/data/logs/kanban.log` grows during `npm test` would catch it earlier than a reader
  noticing impossible task ids.
- A resolved launch config still never cross-checks that its model belongs to its provider
  (`resolveLaunchConfig` reads the two independently), and
  `applyTaskDetailClineSettingsChange` fills a missing provider/model half from the workspace
  defaults. Not the cause here — a card can only get such a pair if a picker ever sends half a
  selection — but it is the shape that would produce a genuine "Model not found" on a real card.

## Shipped — the auto-continue badge only speaks when Kanban acted or failed

Two complaints about the same badge. It stood a full control-height (`h-7`, 28 px) proud of the $0.42
cost pill beside it in the composer, and it reported *inaction*: a muted `No nudge` on the card and
`Not nudged` for **every** quiet stop in the composer. "No nudging happened" is not news. "Kanban
meant to nudge and could not" is.

- [x] `web-ui/src/components/ui/pill.tsx` — one geometry (`PILL_BASE_CLASS`) and three tones
      (`neutral` / `warning` / `error`) for every small readout chip, with `pillClassName` for a call
      site that has to be its own element (the composer's popover trigger button). `CostPill` and the
      auto-continue badges all render through it, so they cannot drift apart again.
- [x] `components/detail-panels/auto-continue-diagnostics.tsx` — `h-7` removed; the badge is now the
      cost pill's box (~22 px) on the composer's shared `items-end` baseline.
- [x] `utils/auto-continue.ts` — `resolveAutoContinueDisplay` has exactly two states: amber
      `Auto-continue ×N` for a real nudge, red `Nudge failed` when the loop tried and could not
      (`resolveAutoContinueError`: a `evaluate_failed` / `judge_failed: …` `error`, or
      `delivery: "failed"`). The error outranks the count, which stays in the tooltip. The
      `includeQuietStops` option and the `stopped` tone are gone: a clean stop — `complete`,
      `blocked`, **no marker at all**, plan mode, a judge verdict, a spent budget — renders nothing on
      either surface.
- [x] Both badges use `TriangleAlert` for the failure (the old `ShieldAlert` read as "blocked").
- [x] Tests: `auto-continue` utils (clean stop + `missing_status` silent, count amber, judge outage
      red, undelivered nudge red with a non-zero count, `resolveAutoContinueError`), the card pill
      (quiet stop renders nothing, failure renders `text-status-red`), and a new
      `auto-continue-diagnostics.test.tsx` that pins the geometry (no `h-7`, cost-pill padding) and
      the red tone. The geometry guard was mutation-checked: re-adding `h-7` fails it.
- [x] Docs: `AGENTS.md` (the badge's two states, why a marker-less turn never reaches Jev, the `Pill`
      primitive), `STRUCTURE.md` (auto-continue readout, the pill geometry invariant)
- [x] `npm --prefix web-ui run typecheck`, web-ui vitest (108 files / 757 tests), `biome check` and
      `npm run lint` clean

Not done, deliberately: letting Jev judge a **marker-less** turn. `missing_status` returns before
tier 1 by design (fail-closed), and the judge can only guess from the prompt + final message — a wrong
`continue` burns a turn on work that may already be finished. The cheaper route is the already-deferred
`missing_status` re-ask further down this file.

Note: web-UI only, so the dogfood app needs `npm run web:build` and a reload (a task worktree has no
`web-ui/dist`; use `npm run web:dev` from the worktree to see it there).

## Shipped — a land that outlives its caller is no longer a mystery

An agent reported "the `kanban task land` CLI call timed out at 30 s, but the operation kept running
and completed". Both halves were true. The 30 s is `@clinebot/core`'s `run_commands` budget
(`bashTimeoutMs ?? 30000`), which SIGKILLs the command's whole process group; `CoreSessionConfig`
exposes no way to raise it and a per-call `timeout` argument is stripped by
`RunCommandsInputSchema`. The land itself runs **inside the runtime**, so killing the CLI killed only
the report — the work committed, integrated and pushed. A land legitimately takes 1–3 minutes here: a
commit through the pre-commit hook, a fetch, a rebase, a `.kanban/memory.md` merge (a model call), a
push, and a second fetch for the base checkout.

What made it survivable is that the outcome is now recoverable without starting another land:

- [x] `src/workspace/task-land-result-store.ts` — every land response is recorded per task
      (`~/.cline/kanban/task-land-results/<task>.json`) from `workspace-api.landTask` before it
      returns, so a caller that dies mid-request can still read what happened.
- [x] `src/workspace/task-land-status.ts` + `workspace.getTaskLandStatus` +
      `kanban task land --status` — a read-only query (no lock, reading git commands only) reporting
      the worktree, `gitStatus`, a paused integration's files, the last result and lands in flight;
      it also works out the `GIT_STATUS` the agent should report, and whether a land is still running
      for this task.
- [x] `task-land-inflight.ts` — a second land for the same task joins the one
      already running instead of queueing ~3 minutes on `kanban-task-land.lock` and timing out
      again; `--abort` never joins. The lock-busy response also says the other land belongs to a
      different task, so it cannot read as a failure of this work.
- [x] The commit and feature prompt defaults and `task-worktree-contract.ts` say the shell's 30-second
      cut-off is **not** a land failure, never to mark the task blocked for it, and to report from
      `--status`; the retired texts went into `legacy-default-prompt-templates.ts` (a new
      `LEGACY_DEFAULT_FEATURE_PROMPT_TEMPLATES` list, since the feature default grew the same bullet).
- [x] Tests: the probe against a real git worktree (clean / dirty / ahead / missing / feature branch /
      paused conflict / recorded result), joining an in-flight land (mutation-checked — without the
      join the test fails and the second call waits 15 s on the lock), both prompt defaults, the
      feature-prompt migration, and `parseTaskLandStatusRequest`.
- [x] Upstream: the analysis is a comment on cline/kanban#90 ("run_commands tool ignores timeout
      parameter", `bug` + `sdk`) and a `docs/shell-tool-timeout-upstream.md` note; the ask is a bounded
      per-call `timeoutMs` and `CoreSessionConfig.executorOptions`. It is framed on stock behaviour
      (`run_commands` with `sleep 36`) — the first version cited `kanban task land`, which exists only
      in this fork, and had to be edited. No `node_modules` patch, no retry loop.
- [x] Docs: `AGENTS.md` (the 30 s is the shell, not Kanban; the three pieces belong together),
      `STRUCTURE.md` (land + `--status` invariants, the new local state path), `docs/README.md`
      (upstream-limitations index)

Not done, deliberately: making the land itself fit in 30 s by dropping the memory merge. That merge is
what keeps project memory from blocking a push.

## Shipped — a tokens/sec readout, measured rather than guessed

Answers "how fast is this model, and does Kanban cost me throughput?" in the composer, without a
second tool — and it turned out to be free: the measurement is two `Date.now()` calls per streamed
chunk, the value is published once per request, and nothing new is broadcast.

- [x] `src/cline-sdk/cline-generation-rate.ts` — pure measurement: the request's own streamed span
      (first chunk → last chunk), `iteration_start` bracket only when a provider streams nothing,
      samples under 250 ms or without output tokens dropped so the previous figure stands
- [x] `cline-event-adapter.ts` — `generationWindow` on the session entry, stamped in the four
      streaming branches and cleared on `usage` / turn end, so one request's span never leaks into
      the next; `outputRate` rides the existing usage summary patch
- [x] `api-contract.ts` — `outputRate: { value, outputTokens, windowMs, at }`, carried across a
      summary rebuild by `session-summary-carry.ts`
- [x] `web-ui/src/components/detail-panels/cline-output-rate-meter.tsx` right of the context meter,
      sharing `cline-meter-box.ts` with it (the composer's `items-end` baseline), rendering nothing
      when unmeasured
- [x] Settings → Appearance switch, **default off**, through `stores/output-rate-meter-store.ts`
      (one `useSyncExternalStore` snapshot + a `storage` listener) so a save reaches the
      already-mounted composer — `react-use`'s `useLocalStorage` keeps a copy per component
- [x] Tests: generation-rate maths, adapter wiring (incl. the cross-request reset, mutation-checked),
      carry, meter render/hide, store default off and cross-tab sync
- [x] Docs: `AGENTS.md` metric + preference rules, `STRUCTURE.md` usage-readout section
- [x] `npx tsc --noEmit` (root + web-ui), `biome check`, `npm run test:fast` (1145), web-ui vitest (736)

The runtime measures always (the cost is negligible); only the readout is gated, so turning it on
shows the last completed request immediately instead of waiting for a new turn. Web-UI change, so
the dogfood app needs `npm run web:build` and a reload.

## Shipped — copy a reply, copy a code block

Two comfort features in the chat transcript: an assistant reply can be copied whole, and a fenced
code block has a copy button in its top-right corner.

- [x] `web-ui/src/components/ui/copy-button.tsx` + `web-ui/src/utils/clipboard.ts` — one icon
      button (`Copy` → `Check` for 1.6 s) over a copy helper that prefers
      `navigator.clipboard.writeText` and falls back to a hidden textarea + `execCommand`, so
      copying also works when the UI is served over plain http from a LAN host or tunnel.
- [x] `web-ui/src/components/detail-panels/cline-chat-message-item.tsx` — the assistant branch
      copies the reply's markdown (trailer already stripped) and reserves its corner with `pr-8`.
- [x] `web-ui/src/components/detail-panels/cline-code-block.tsx` +
      `cline-code-highlight.ts` — the fenced-block frame (and its copy button) extracted out of
      `cline-markdown-content.tsx`, which was at its 199-line cap.
- [x] `cline-markdown-content.tsx` now owns the block frame in the **`pre` override**: react-markdown
      emits `pre > code`, so a `code` side that returned its own `<pre>` nested two scrollers and
      its `language-` check could not tell a block from inline code — an untagged fence rendered as
      inline code and had no copy button.
- [x] Tests: `copy-button.test.tsx` (copy + feedback + reset + execCommand fallback + blank),
      `cline-code-highlight.test.ts`, `cline-markdown-content.test.tsx` (single scroller, untagged
      fence, inline code untouched), `cline-chat-message-item.test.tsx` (trailer-free copy, no
      button on other roles). Both guards mutation-checked (reverting the `pre` override fails 3
      markdown cases; removing the reply button fails the message-item case).
- [x] Docs: `STRUCTURE.md` "Chat transcript copy buttons", `AGENTS.md` (`pre`-override + CopyButton
      facts), web-ui tests (153 across the touched suites), `tsc --noEmit`, `biome check` clean

No new dependency. Web-UI only, so the dogfood app needs `npm run web:build` and a reload.


## Shipped — Open PR wears the same outline as Open Feature Branch

`Open PR` was the last git landing still filled solid, so it read as a second primary next to
`Commit + Push` instead of belonging with `Open Feature Branch`.

- [x] `web-ui/src/components/detail-panels/task-action-row.tsx` — `variant="accent"` on the PR
      action, which the Cline chat panel and the CLI terminal panel share
- [x] `web-ui/src/components/board-card.tsx` — same for the card's PR button, covering the home
      board and the detail sidebar's `ColumnContextPanel`
- [x] Tests: `task-action-row.test.tsx` asserts both branch landings carry the accent tint while
      `Commit + Push` stays solid; `board-card.test.tsx` asserts the same on the card. Both verified
      to fail with the variant reverted and to pass once restored.
- [x] Docs: `STRUCTURE.md` action-row invariant, `AGENTS.md` variants list
- [x] `npx tsc --noEmit`, web-ui vitest (39 across the two suites), `biome check` on the four files

`Commit + Push` deliberately stays the one solid call to action. Web-UI only, so the dogfood app
needs `npm run web:build` and a reload (a task worktree has no `web-ui/dist`).

## Shipped — the provider's real error reaches the board, and the context meter stops lying

A task parked with "OpenRouter provider failed (deepseek/…): Provider returned error", with the actual
reason (`context_length_exceeded`, `max_model_len=1048576`) sitting in `kanban.log` and never reaching
the UI. The detail was never lost — the failure arrived as a **resolved** send whose `text` was the
wrapper, so it was written to the transcript as an assistant message and skipped the failure path
entirely. The meter compounded it: it shows the last request that *completed*, so the turn that was
rejected is exactly the one it cannot see.

- [x] One failure recorder (`applyTaskFailure`) for both shapes: a rejected dispatch **and** a dispatch
      that resolved with a generic wrapper. A failed run is never written as assistant prose, and the
      launch path is covered too (`isGenericProviderErrorMessage(agentText)`).
- [x] `contextTokensAt` + `contextLimitHit: { limit, at }` on the session summary; the meter renders
      "as of the last completed request" and reads as over the limit after a provider rejection
      (`extractContextLimitTokens` parses `max_model_len` / `context_length_limit`).
- [x] Compaction reserves the model's output cap: `resolveSdkModelLimits` (catalog `contextWindow` +
      `maxTokens`) and `resolveEffectiveContextWindowTokens`, so the SDK compacts against a budget a
      request can actually fill. The summary keeps the real window for the meter.
- [x] The terminal overflow line keeps the provider's own wording (`max_model_len=1048576`) and
      appends the actionable sentence; the recoverable variant stays generic.
- [x] Tests: logger → observer → extractor hand-off, resolved-result failure (mutation-checked),
      rejected-dispatch payload, limit parsing, effective-window maths, meter rendering.

## Shipped — land is no longer a dead end, and the model writes the message

`kanban task land` conflicted, and the only documented next step was to run it again. The commit it
created was named after the task id, and a failed `rebase --continue` aborted the resolution the
agent had just made. The paused-rebase loop now has one written-down policy, the agent supplies the
message, and a resolution can no longer be thrown away.

Phase 1 — one conflict policy, three prompts
- [x] `src/prompts/conflict-resolution-policy.ts` — the shared block (keep both sides; take the
      rewrite and re-apply on top) rendered into the commit prompt, the worktree contract and the
      divergence hand-off prompt
- [x] `DEFAULT_COMMIT_PROMPT_TEMPLATE` — commit first with your own message, then land with
      `--message`; `conflicted` means the rebase is PAUSED; name `stage`/`error` on a failure
- [x] `legacy-default-prompt-templates.ts` — retired commit and divergence defaults, both migrated
      on load (`normalizePromptTemplateValue` now also guards the divergence default)

Phase 2 — the mechanism
- [x] `task-land-integration.ts` — never `rebase --abort` a continue that failed after the agent
      staged its resolution (report `failed` + `paused: true`); `--skip` a commit whose change is
      already upstream
- [x] `task-land.ts` — `stage` (`commit`/`fetch`/`integrate`/`push`), conflict files inside
      `message`, a per-repo `kanban-task-land.lock` (never the sync lock: not reentrant)
- [x] `--message` end to end (`api-contract`, `api-validation`, `commands/task`, `workspace-api`) +
      `task-land-message.ts` fallback subject from the card title; CLI exit code 1 on `ok: false`

Phase 3 — the automatic divergence path reaches the agent
- [x] `use-base-branch-autosync` — `onAgentHandoffNeeded` instead of a swallowed
      `reconcile-conflicted`; `reconcile-conflicted`/`reconcile-blocked` are no longer silent
- [x] `use-git-actions` → `App` → `top-bar` → `BaseBranchDivergenceControl` →
      `useBaseBranchReconcile` — `branchReconcileHandoffToken`, consumed once

Phase 4 — performance
- [x] `gemini`-free probe: `headCommit` from `git status`'s `# branch.oid` (one fewer process per
      tracked worktree per second; measured 29.5 → 22.5 ms per probe here)
- [x] `countUntrackedAdditions` bounded to 200 files / 1 MB each

Phase 5 — tests, docs, validation
- [x] `task-land.test.ts` (stage, paused-rebase kept, `--skip`), `task-land-message.test.ts`,
      `api-validation.test.ts`, contract/runtime-config prompt tests, autosync hand-off tests
- [x] `AGENTS.md`, `STRUCTURE.md`, `IMPLEMENT.md` cleared

Future improvements:
- Let the autosync's hand-off request also cover a *non*-memory divergence when
  `autoRebaseDivergedBranch` is on, instead of only when the user clicks `⇅`
- Measure the metadata poll with several real worktrees and consider an adaptive interval (1 s for
  the selected task, slower for the rest) now that the per-probe cost is lower

## Shipped — a roomier new-task dialog

The prompt box was capped at 9 visible lines and wrapped at 640 px, so a long task prompt could
only be reviewed through an inner scrollbar.

- [x] `web-ui/src/components/task-prompt-composer.tsx` — `minHeight` / `maxHeight` props (defaults
      stay 80 / 200) applied to both the auto-resize clamp and the inline style
- [x] `web-ui/src/components/task-create-dialog.tsx` — `!max-w-3xl` (672 → 768 px) and a prompt box
      scaled to the same h/w ratio (640x80/200 → 736x92/230)
- [x] `task-create-dialog.test.tsx` / `task-inline-create-card.test.tsx` — the dialog box is 92 / 230,
      the ~360 px backlog card keeps 80 / 200 (both mutation-checked: each fails when its own
      value is changed)
- [x] Docs: `STRUCTURE.md` "Task prompt box" section, `AGENTS.md` (dialog width override + shared
      composer bounds)
- [x] `npx tsc --noEmit`, the two touched vitest files (17 passed), `biome check` on the four files

Note: web-UI only, so the dogfood app needs `npm run web:build` + reload (or `npm run web:dev` from
the worktree, which has no `web-ui/dist`).

Future improvements:
- A viewport-relative cap (`min(320px, 40vh)`) would keep the whole box visible on short windows
  where the dialog body starts scrolling.

## Shipped — auto-continue is honest and debuggable

A provider-side TypeSafe block made every judge call fail closed, and the only trace was a reason
string in a card tooltip. The loop now records *why* it decided, whether the nudge was delivered,
and it can be inspected from the chat composer and Settings.

- [x] `api-contract.ts` — checkpoint `tree`; `lastAutoContinueDecision` gains `judgeScore`, `marker`,
      `sessionState`, `planOnlyTurn`, `nudgesUsed`, `nudgeBudget`, `delivery`, `deliveryError`;
      `judgeConfirmationEnabled`; diagnostics + nudge-ack schemas; `decisionAt` in the evaluate response
- [x] Judge failure is a structured `error`, not only a `judge_failed: …` reason; `judgeScore` rides
      back from Jev; the handler reads the final message from the summary and only falls back to the
      browser copy
- [x] `acknowledgeAutoContinueNudge` → `markAutoContinueDelivery` records `sent` / `failed` (+ error)
      on the decision, guarded by the decision's `at`
- [x] `auto-continue-diagnostics.ts` + `runtime.getAutoContinueDiagnostics` — pure aggregate over both
      owners' summaries (decisions / nudges / stops / judge failures / last error)
- [x] `stores/auto-continue-settings-store.ts` — one shared snapshot, so a save reaches the board
      without a reload
- [x] `auto-continue-diagnostics.tsx` in the composer: every stop reason, judge score, delivery and
      error, beside `TaskCostPill`; the card keeps its narrow `No nudge`
- [x] `stalled` compares checkpoint **tree OIDs** (`RuntimeTaskTurnCheckpoint.tree`)
- [x] Settings: judge-confirmation toggle, threshold wording + `0.5 / 0.7 / 0.9` presets, and an
      Activity block (`auto-continue-health.tsx`) with the last judge error
- [x] Tests: decision inputs, summary-first final message, judge failure error, judge skip, delivery
      patch, diagnostics aggregate, tree stall, settings store (11 runtime suites, 126 tests; web
      auto-continue suites 27 tests)
- [x] Docs: `AGENTS.md`, `STRUCTURE.md`

Note: runtime code, so the dogfood app needs `npm run build` + a `kanban` restart; the composer and
Settings changes additionally need `npm run web:build` + a reload (or `npm run web:dev`).

Future improvements:
- The diagnostics cover the **last decision per task** (that is what the summary stores). A bounded
  decision journal would show a time-ordered trail across re-decided tasks; the summaries already
  survive restarts, so this is only needed for history beyond the last decision.

## Shipped — a cross-project handoff carries its decisions

An agent that needed a change in a sibling repository compressed everything it had learned into one
`--prompt "…"` argument, so the next agent re-derived the analysis and re-asked the user the same
questions. Two faults made that worse: the worktree contract told agents to run
`kanban task create --project <path>`, which the CLI rejects (`error: unknown option '--project'`), and a
card's only free text is that one shell argument.

- [x] `src/core/task-handoff-brief.ts` — required sections (Goal, Decisions already made, Scope here,
      Out of scope, Contract, Acceptance), placeholder detection, aliases for the sloppier spellings an
      agent types, a refusal that names every problem plus a fillable skeleton, and the `## Origin`
      provenance block the follow-up task needs
- [x] `src/commands/task-handoff.ts` — `kanban task handoff --project-path <path> --brief-file -` (stdin,
      so length is not the problem), `--project` alias, refuses the same project, `--link-back` defaults
      to the current task so the follow-up is linked without an extra step
- [x] `src/workspace/task-handoffs.ts` — the cross-project edge, machine-local
      (`~/.cline/kanban/task-handoffs/`), because `addTaskDependency` only resolves two tasks in one board
- [x] `src/commands/task-board-client.ts` — `createTask` + runtime plumbing extracted out of the
      1400-line `task.ts`, so the handoff command reuses it without an import cycle
- [x] `src/commands/content-input.ts` — one `--text` / `--file` (`-` = stdin) reader, shared with the
      memory commands
- [x] `src/prompts/task-worktree-contract.ts` — grant first ("check `kanban workspace checkouts list`"),
      then handoff; "a handoff is not a summary"; file it early; no flag the CLI does not have
- [x] `src/prompts/append-system-prompt.ts` — `## task handoff` reference with the brief sections, the
      return shape and use-case examples
- [x] `task create` accepts `--project` as an alias for `--project-path`
- [x] Tests: brief validation (11), the handoff store (4), contract wording incl. the phantom-flag guard
      (12). The brief and contract guards were mutation-checked
- [x] `npx tsc --noEmit`, `biome check` on the touched files, whole suite green (1155)

Note: runtime code, so `npm run build` + a `kanban` restart before this is live.

Next for this workstream (also in `IMPLEMENT.md`):
- [ ] Declare linked projects from the CLI/UI — `saveLinkedProjectDeclarations` still has no caller
- [ ] `task create --linked <label>` + a grant list in the new-task dialog
- [ ] `kanban task land` publishes granted checkouts
- [ ] Surface handoff records in the UI and redirect origin → follow-up → origin
      (records for the redirect are already written; nothing reads them yet)

## Shipped — an interrupted tool call no longer strands a restored task

Moving a task to Done stops the turn mid-tool: the assistant `tool_use` is persisted, its
`tool_result` never is, and restoring the card rehydrated that history. The next turn then died
before reaching the model with `Tool result is missing for tool call …` (`AI_MissingToolResultsError`
from the AI SDK), next to the worktree rebuild notice, and every later message failed the same way.

- [x] `cline-tool-history-repair.ts` - drops a `tool_use` with no result and an orphan
      `tool_result`, plus the failure predicate and the two notices
- [x] `cline-session-runtime.ts` - repairs `initialMessages` at the single hand-off seam and
      reports what was dropped as a session warning
- [x] `cline-task-session-service.ts` - one notice, retires the poisoned session (runtime-level
      stop, never the service one that moves the card to Done), and automatically re-dispatches the
      failed prompt once from the repaired history; no loop, nothing asked of the user
- [x] `cline-message-repository.ts` - a historical tool call with no result hydrates as interrupted
      instead of "running" forever
- [x] `cline-session-state.ts` + `runtime-api.ts` - independent warnings compose instead of the
      newest replacing the others
- [x] Tests: repair helper, runtime hand-off, hydration, automatic recovery (once), no recovery
      without a recorded prompt or on an unrelated error, warning composition, spend kept
- [x] Docs: `AGENTS.md`, `STRUCTURE.md`, `docs/dangling-tool-call-upstream.md`

Note: runtime code, so the dogfood app needs `npm run build` + a `kanban` restart before the fix is
live.

Future improvements:
- The SDK should close a `tool_use` with an error `tool_result` when a run is cancelled mid-tool
  (see `docs/dangling-tool-call-upstream.md`); Kanban's repair is the interim defence.
- If the SDK persists the prompt before the model call, the automatic retry sends it a second time
  in the same turn (the duplicate is included in the task spend). A trailing-identical-user-message
  check could retry with a short "continue" instead, once that persistence order is pinned.

## Shipped — an accent variant so the git actions read as one group

`Open Feature Branch` rendered with `ActionButton`'s default (grey) variant, so it looked like the
non-git knowledge buttons next to it even though it lands work like Commit + Push and Open PR.

- [x] `web-ui/src/components/ui/button.tsx` — `accent` variant: accent tint, accent text, accent
      outline, with hover/active steps (theme-following, not a hard-coded blue)
- [x] `web-ui/src/components/detail-panels/task-action-row.tsx` — `variant="accent"` on the feature
      branch action
- [x] `task-action-row.test.tsx` — the feature branch action carries the accent tint and the
      knowledge actions do not (verified to fail without the variant)
- [x] Docs: `AGENTS.md` variants list, `STRUCTURE.md` action-row invariant
- [x] `npm --prefix web-ui run typecheck`, web-ui vitest (711), `biome check` on the touched files

Note: this is a web-UI-only change, so the dogfood app needs `npm run web:build` and a reload (a task
worktree has no `web-ui/dist`; use `npm run web:dev` from the worktree to see it there).

## Shipped — a review card waits for the user instead of "resuming" itself

Opening a finished task showed a spinner and "Thinking..." forever: the resurrect resumed the native
Cline session on selection, no turn was dispatched, and the SDK's `status: "running"` session row was
read as a live turn.

- [x] `cline-event-adapter.ts` — a bare session-status event never promotes a settled summary to
      `running` (only real turn activity does)
- [x] `card-detail-view.tsx` — `useTaskSessionResurrect` is skipped for the native chat panel; a CLI
      terminal is still resumed, because a PTY has no cold-start-on-send fallback
- [x] `session-summary-carry.ts` + `startTaskSession` — a rebuilt summary keeps the agent's last
      git/kanban report, activity line, warning, context figures and turn checkpoints
- [x] Tests: adapter `idle` + status running, the carry helper (4), card-detail-view panel gating
      (2, both verified to fail without the fix), in-place resume carrying (2)
- [x] Docs: `AGENTS.md` (two entries), `STRUCTURE.md` (detail-view invariants + module list)
- [x] `npm run typecheck`, `npm --prefix web-ui run typecheck`, `npm run test:fast` (1060),
      web suite (700), `biome check` on the touched files

Note: this is runtime code, so the dogfood app needs `npm run build` + a `kanban` restart before the
fix is live; a stale web bundle would instead show `npm run web:build`.

Future improvements:
- `RESURRECTABLE_COLUMNS` still holds `review` for CLI agents, deliberately: a PTY card cannot be
  typed into without a live process. If PTY cards ever get a "start from the action row" fallback,
  the column can drop to `in_progress`.
- A rebuild still parks the agent's own spend in `carriedCostUsd` rather than a per-model breakdown,
  so the composer's cost pill shows the total but the per-turn split restarts.

## Shipped — the new-task dialog owns the default base ref, and the top bar has its own new-task button

The project default base ref is no longer a band in the detail sidebar: it lives on the new-task
dialog's "Worktree base ref" picker as a default-on **"Set as default"** box (localStorage-backed),
so the pick that creates a task can also remember the branch. The top bar gained a **plus button**
after the back arrow that opens the same dialog the Backlog column's "Create task" button does,
and the dialog's prompt box now shows ten full lines over a two-column settings grid.

Phase 1 — runtime
- [x] `src/core/api-contract.ts` — `defaultBaseRef` on the config response + save request
- [x] `src/core/api-validation.ts` — `hasInvalidBranchNameCharacters` exported for reuse
- [x] `src/config/runtime-config.ts` — project-config field, `normalizeDefaultBaseRef`, read/write
      path, delete-when-empty, no-project guard
- [x] `src/terminal/agent-registry.ts` — `buildRuntimeConfigResponse` publishes it
- [x] `src/commands/task.ts` — `kanban task create` falls back to the stored default, and ignores a
      stored ref the workspace's branch list no longer has

Phase 2 — web-ui
- [x] `hooks/use-task-branch-options.ts` — configured default wins; a ref the repo no longer has is
      reported as `missingDefaultBaseRef` and never preselected
- [x] `hooks/use-default-task-base-ref.ts` — read/save/refresh + failure toast
- [x] `components/shared/default-base-ref-warning.tsx` — the missing-branch notice under the dialog's
      base-ref picker
- [x] `components/task-create-dialog.tsx` — the "Set as default" box on the base-ref picker, and the
      ten-line prompt box (`219` / `357`, derived from `DIALOG_PROMPT_*`)
- [x] `components/card-detail-view.tsx` — the sidebar band is gone
- [x] `components/top-bar.tsx` — the plus button, right after the back arrow (`onCreateTask`)
- [x] `App.tsx` — threads the default-base-ref callbacks into the dialog and `onCreateTask` into the
      top bar; `hooks/use-task-editor.ts` — `newTaskSetAsDefaultBaseRef` (localStorage, default on)

Phase 3 — tests, docs, validation
- [x] `test/runtime/config/runtime-config.test.ts` (round-trip, `refs/heads/` strip, cleared on null,
      refused invalid ref)
- [x] `use-task-branch-options.test.tsx`, `default-base-ref-warning.test.tsx`,
      `task-create-dialog.test.tsx` (set-as-default box, missing-branch warning, 219/357 prompt box),
      `top-bar.test.tsx` (plus button after the back arrow), `card-detail-view.test.tsx`
- [x] `STRUCTURE.md` ("Default base ref for new tasks", "New task dialog", "Task prompt box"),
      `AGENTS.md`, project memory
- [x] web-ui typecheck + vitest, `biome check` on the touched files

Future improvements:
- Offer a one-click "repair" for a stored default whose branch was deleted, instead of only naming it
- Show which branch each backlog task will start from in the task list
- Surface the default in Settings → Project worktree setup as well, for discoverability

## Shipped — the worktree base ref stays visible after the task starts

The base ref is picked from a dropdown when the task is created and then disappeared: task worktrees
are created detached, so the only ref any surface showed was a bare commit hash.

- [x] `components/shared/base-ref-label.tsx` — `BaseRefLabel` renders the ref as plain selectable
      text (optional glyph, optional prefix, nothing for an empty ref) with one tooltip wording;
      it explains itself with a native `title`, not the Radix tooltip, so a card row needs no
      `TooltipProvider` (that coupling alone failed 26 existing card tests)
- [x] `board-card.tsx` — the worktree line reads `path ⑂ <baseRef> @<head> (n files +a -d)`, i.e. the
      base ref is added next to the detached head and the change counts; a card with no worktree line
      (backlog, or a Done card whose project path is unknown) gets a compact muted base-ref row
- [x] `top-bar.tsx` — `on <baseRef>` beside the selected task's ref. Its label also falls back to
      `taskWorkspaceInfo.headCommit`, not only the snapshot, so a selected task never renders
      "initializing" while its info record already has the head
- [x] `card-detail-view.tsx` — a `shrink-0` "Worktree base ref" band above the card list
- [x] Tests: `base-ref-label` (6), plus base-ref cases in `board-card` (in-progress worktree line +
      backlog row), `top-bar` (store-mocked metadata) and `card-detail-view` (band present/absent)
- [x] Docs: `STRUCTURE.md` ("Worktree base ref"), `AGENTS.md` (a detached worktree has no branch name)
- [x] `npm --prefix web-ui run typecheck`, web suite (689 tests), `biome check` on the touched files

Future improvements:
- Resolve the base ref against `origin/<baseRef>` and warn when the local branch is behind, so a
  stale local branch cannot silently create worktrees on old commits
- Show the commit the worktree was actually created from (needs the base commit persisted in
  `task-worktree-state.json` and a runtime change)


## Shipped — a mid-turn reply survives a fast Pause

A reply typed while the agent owned the turn was dispatched as a `steer`, and a Pause taken right
after it stopped the turn **and** dropped the message: the send reported success and the reply never
reached the model, while the transcript still showed the bubble.

- [x] Root cause found in `@clinebot/core`: `PendingPromptsController.enqueue` returns silently while
      the session is `aborting`, and `abort()` calls `clearAborted`, which empties the whole pending
      queue — so both orderings of send-vs-Pause lose the reply without an error
- [x] `sdk-runtime-boundary.ts` / `cline-session-runtime.ts`: `ClineSdkPendingPrompt` plus
      `listSessionPendingPrompts(taskId)` (`ClineCore.pendingPrompts.list`); the host member is
      optional so no fake has to model it
- [x] `cline-steer-recovery.ts`: `SteerReceipt` + `selectDroppedSteerReceipts`, matching one pending
      entry per receipt so two identical replies are not collapsed
- [x] `cline-task-session-service.ts`: a receipt (`prompt` + dispatch promise) for every steer, and
      `recoverDroppedSteerInputs` at the turn boundary (`onTurnSettled`) and before the next input —
      wait out the in-flight dispatch, ask the SDK what it still holds, re-dispatch only what is gone.
      No extra transcript line (the bubble exists), receipts dropped for a stopped/cleared/aborted
      session, and a still-live turn defers verification to its boundary
- [x] `process-safety-net.ts` + `expected-background-errors.ts`: `Run aborted` (the aborted provider
      stream rejecting inside the AI SDK) is reported once and never counted by the crash-loop guard,
      so repeated pauses cannot shut the runtime down
- [x] Tests: `cline-steer-recovery.test.ts` (pure matching), `listSessionPendingPrompts` in the
      runtime suite, "re-sends a steered reply the paused turn threw away" / "leaves a steered reply
      alone when the SDK still holds it" / "does not re-send … into an aborted-away session", and the
      expected-error cases; `npm run typecheck` + `test:fast` green
- [x] Docs: `AGENTS.md` (two entries), `STRUCTURE.md` (mid-turn flow + safety net)

Future improvements:
- Recovery deliberately treats "absent from the pending queue" as dropped, so a steer the killed
  turn had already consumed is re-sent once (a visible duplicate rather than a silent loss). Tracking
  `pending_prompt_submitted` would remove the duplicate at the cost of still returning nothing for a
  consumed-then-killed reply.
## Shipped — resurrect on select, and an `Open Feature Branch` action

`Resume Session` only existed because a task whose agent process died could not be revived
any other way. The native Cline chat already reopens a task on send, so the button is
redundant there, and the honest replacement is to resurrect a retired task when it is
selected. The freed slot becomes `Open Feature Branch`: land the work on a new feature
branch instead of the worktree's base ref, with real documentation/versioning instructions.

- [x] Remove `Resume Session` from `task-action-row.tsx`, both panels, `card-detail-view`,
      `App`, `use-board-interactions` (keep `resumeTaskFromTrash` + `pendingTaskSessionById`)
- [x] `runtime.getTaskSessionLiveness` (contract, validation, runtime-api handler, router) backed by
      `ClineTaskSessionService.isTaskSessionLive` / `SessionManager.isTaskSessionLive`, because
      `state` cannot distinguish a live `awaiting_review` session from a settled one
- [x] Cline `startTaskSession`: a resume never rebuilds a session that is still live
- [x] `useTaskSessions.probeTaskSessionLiveness` plus `handleResurrectTaskSession`
      (probe -> ensure -> `startTaskSession({ resume: true })`), and a `use-task-session-resurrect`
      effect hook that fires once per selected `in_progress`/`review` card, reporting through the
      existing "Preparing worktree…" pending state
- [x] `kanban task land --branch <name>`: `targetBranch` in `task-land.ts` (push the branch, do not
      touch the base checkout), contract/validation/handler/CLI
- [x] `Open Feature Branch`: label, `buildTaskGitActionPrompt` action, default
      `featurePromptTemplate` (+ `{{base_ref}}`), config plumbing, Settings -> Action Prompts entry
- [x] Row order: Commit + Push -> Open Feature Branch -> Open PR -> knowledge prompts -> Move Card To Done
- [x] Tests: liveness probe, resurrect-once, branch landing (real git), feature prompt resolution,
      action-row rendering, settings variant
- [x] Docs: `STRUCTURE.md`, `AGENTS.md`, `README.md`, `docs/architecture.md`

Future improvements:
- Remember a task's feature branch so later `Commit + Push` also targets it.
- `Open PR` currently invents its own branch (`kanban/task-<sha>`); it could reuse the feature branch.

## Shipped — project memory can no longer strand a branch

Every land reported "the local checkout carries commits not on origin". Those commits were always
auto-memory updates: a memory push that lost a race with a land was never retried, and the
memory-only check silently failed on a checkout that was also *behind*, so the divergence could
never be reconciled.

- [x] `memory-path-scope.ts`: the ahead set is read from the commit range (`git log <remote>..HEAD`),
      not `git diff <remote> HEAD` — a tree diff also lists what the incoming side changed, so a
      checkout that is behind never read as memory-only
- [x] `memory-push-settle.ts`: settling a behind-and-ahead checkout (`reset --keep` onto origin, the
      merged memory committed on top, pushed), next to the existing fast-forward and squash landings;
      `memory-only-push.ts` keeps the decision ladder and takes the base-branch sync lock
- [x] `project-memory-consolidation.ts`: the push runs on **every** pass, so a lost race is retried
- [x] `base-branch-sync.ts`: a memory-only ahead set is settled before any divergence is reported
      (`memory-settled`); `base-branch-reconcile.ts` pushes memory it rebased
- [x] `memory-push-retry.ts`: a failure streak, so a push that keeps failing is reported once instead
      of retried silently forever — the autosync toasts that give-up instead of rebasing over it
- [x] Tests: diverged memory-only push (linear history, both facts kept), the staged-change and
      non-memory-file refusals, the sync settle, the three-attempt give-up, the retry on a no-op pass
- [x] Docs: `AGENTS.md`, `STRUCTURE.md`, `docs/architecture.md`

Future improvements:
- A memory push that keeps failing (protected branch, expired credential) has no dedicated UI
  surface beyond the toast an autosync run produces; the top-bar divergence popover could name it.
- The retry streak is in memory, so a runtime restart re-arms the notification. Persisting it per
  repository would keep the "already told the user" state across restarts.

## Shipped — tamed auto-memory commit churn

The memory scheduler committed `chore(memory): …` every ~5 minutes during active work, leaving runs
of 10 memory commits between real work commits.

- [x] `PROJECT_MEMORY_COMMIT_MESSAGE` → `"[UPD] update project memory"` per repo commit conventions
- [x] `project-memory-commit.ts`: when HEAD is itself a memory commit (only `.kanban/memory.md`
      changed) that is unpushed, fold the new memory in with a partial `git commit --amend -- <path>`
      instead of a new commit; other staged work stays staged; already-pushed commits are never amended
- [x] Shared `index.lock` one-shot retry across commit and amend paths
- [x] Tests: `[UPD]` message, amend-in-place (count unchanged, only memory.md, latest content),
      work-commit boundary forces a new commit, pushed commit not amended, staged work survives amend
- [x] Docs: `AGENTS.md`, `STRUCTURE.md`, `docs/architecture.md`

Future improvements:
- Scheduler cadence is fixed at 5 minutes (`DEFAULT_INTERVAL_MS`, injectable only in tests); a config
  knob could let a user slow it down.

## Shipped — a restored task can be continued after a runtime restart

Restoring a card from Done and sending a message failed with
`Cline SDK send failed: No previous Cline session config is available for task …` and kept failing
on retry, even though the transcript was visible.

- [x] Root cause: `sendTaskSessionInput` returned a truthy `running` summary for a **normal** task
      with no live session and no cached start config, then the background dispatch hit
      `restartTaskSession` (which needs an in-memory config only a `startTaskSession` in this process
      sets) and threw. Only home sessions returned `null` up front, so the caller's recovery branch
      never ran. The transcript showed because persisted history is readable on its own
- [x] `cline-task-session-service.ts`: `sendTaskSessionInput` returns `null` for **any** task with no
      live session and no restart config (after waiting out a start already in flight,
      `awaitInFlightStart`), so the caller can reopen the task instead of dead-ending
- [x] `cline-task-session-service.ts`: a scheduled start is tracked per task (`taskStartInFlight`,
      cleared in `finally` and on `dispose`), so a reply typed before it binds waits for it rather
      than starting a second session
- [x] `runtime-api.ts` `sendTaskChatMessage`: the no-session path cold-starts the persisted session
      with the current launch config in the prepared worktree (`startTaskSession` with
      `resumeFromPersistence`) for tasks and home sessions alike, replacing the dead
      rebind-then-retry-the-same-send recovery
- [x] Tests: normal-task send returns null without cached config; an in-flight start is awaited and
      not double-started; the chat handler cold-starts (worktree prepared, warning reported);
      `npm run typecheck`, `npm run test:fast` (996)
- [x] Docs: `AGENTS.md`

Future improvements:
- `resolveTaskBaseRef` reads the whole board to find one card's base branch on the cold-send path; a
  task index would make it cheaper.



## Shipped — the transcript shows a loader while its history loads

Clicking a task for the first time (especially a long, existing one) left the transcript pane blank
while `getTaskChatMessages` hydrated the SDK history — it looked frozen. Restoring from Done hit the
same gap. A delayed, min-visible two-line loader now sits where the transcript renders.

- [x] `use-cline-chat-session.ts`: lazy-init `isLoading` to `Boolean(onLoadMessages)`; return
      `isLoadingHistory` (keep `isSending` including it so `canSend` still blocks mid-load)
- [x] `hooks/use-stable-loading.ts`: delayed-show (~150 ms) + min-visible (~300 ms) so a fast load
      never flashes a spinner
- [x] `use-cline-chat-panel-controller.ts`: `isLoadingTranscript` =
      `useStableLoading(isLoadingHistory && messages.length === 0)` (only an empty transcript, so a
      streamed message is never hidden)
- [x] `cline-transcript-loading.tsx`: two-line centered placeholder (header `Loading transcript…`
      + muted subline)
- [x] `cline-chat-message-list.tsx`: `loading` prop renders the placeholder in both list branches
- [x] `cline-agent-chat-panel.tsx`: pass `loading`, drop the "Thinking..." footer while loading
- [x] Tests: `use-stable-loading` timing, panel two-line loader, message-list placeholder,
      `isLoadingHistory` on the session hook (web suite 668 green)
- [x] Docs: `AGENTS.md`, `STRUCTURE.md`

Future improvements:
- The label is generic for both first open and restore-from-Done. Per-phase wording would need the
  panel to know whether the worktree rebuild or the history fetch is in flight

## Shipped — the composer keeps your draft and the transcript across a reconnect

A laptop sleep drops the WebSocket; `App.tsx` used to unmount the whole tree behind
`RuntimeDisconnectedFallback`, and the composer draft + live transcript, both in-memory only, were
lost. A send-then-stop could also revert the transcript because the optimistic bubble was not durable.

- [x] A. `storage/composer-draft-store.ts` + `LocalStorageKey.ComposerDrafts`: per-task text draft,
      debounced writes, cleared on successful send, flushed on unmount, restored on task switch —
      it also fixes the draft bleeding across cards, which the controller never reset per task
- [x] B. `use-runtime-state-stream`: reset the chat store only on a workspace change, not on a
      same-workspace reconnect; `use-cline-chat-session`: the send fallback unions history with the
      local list instead of replacing it
- [x] C. `hooks/use-connection-grace.ts` + `components/reconnecting-banner.tsx`: keep the workspace
      mounted behind a non-blocking "Reconnecting…" pill for a short window; only a sustained outage
      swaps in the blocking fallback (and the draft still flushes on that unmount)
- [x] Tests: draft store, connection grace, controller restore/clear-on-send, chat-session union;
      `npm --prefix web-ui run test` (672) + typecheck + biome green
- [x] Docs: `STRUCTURE.md`, `AGENTS.md`

Future improvements:
- Persist attached images with the draft (base64 blobs — deliberately out of scope)
- Durable "pending outgoing" message so a turn aborted before it is committed to the persisted SDK
  session can be restored after a runtime *process* restart (deliberately skipped — risk/overkill)

## Shipped — restoring a card shows that it is working

A Done -> Review restore (button or drag) and a Backlog -> In Progress start both wait seconds on
`workspace.ensureWorktree` and `startTaskSession` while the card renders as if nothing happened, so
the app looked frozen.

- [x] `use-board-interactions.ts`: `resumeSessionLoadingById` became `pendingTaskSessionById`, set
      by `setTaskSessionPending` around all three waits (restore, start, resume) with a
      re-entrancy guard and a `finally` clear so a failed restore cannot strand a spinner
- [x] `board-card.tsx`: `isPreparingWorktree` puts the spinner in the status marker (Review
      included, where `sessionSummary.state` was the only spinner trigger), swaps the activity line
      for "Preparing worktree…", and disables Done / Commit + Push / Open PR while it runs
- [x] Threaded through `App.tsx` -> `KanbanBoard` -> `BoardColumn` -> `BoardCard` and
      `CardDetailView` -> `ColumnContextPanel`, because both surfaces render the same card
- [x] Tests: card indicator and disabled actions, plus flag set/clear/guard around the restore flow
- [x] Docs: `AGENTS.md`

Future improvements:
- The indicator is one label for the whole wait. Real per-phase progress ("rebuilding worktree" vs
  "starting agent") would need `ensureTaskWorktreeIfDoesntExist` to report progress, which it
  cannot do over a single tRPC response

## Shipped — a restart persists task status

A Ctrl-C restart used to move every open card to Done, mark its session `interrupted` and delete
its worktree. It now leaves the board untouched and only settles what was actually live.

- [x] `terminal/session-summary-settlement.ts` — one pure settlement rule (`running` -> `idle` +
      restart note, `awaiting_review` kept, everything else untouched) shared by shutdown and
      startup recovery
- [x] `TerminalSessionManager.settleSessionsForShutdown()` — stop active PTYs without the
      `interrupted` flag, keep the async exit handler from rewriting the summary
- [x] `shutdown-coordinator.ts` — persist settled summaries only: no board write, no trash move,
      no worktree deletion
- [x] `workspace-registry.ts` — settle hydrated `running` summaries left behind by a SIGKILL/crash
- [x] Board card: the in-progress spinner means "running", not "in this column"; a resting card
      gets a muted marker instead
- [x] Resume Session action row button + `resume` start flag (Cline `resumeFromPersistence`,
      PTY `--continue`/`--resume`), `resumeFromTrash` renamed to `resumeSession` in the launch path
- [x] `useAutoContinue` seeds the last-seen turn key on first observation (no re-nudge on load)
- [x] Tests: shutdown keeps cards/summaries/worktrees, crash recovery, settlement helper, resume
      plumbing, resting card marker, auto-continue seeding
- [x] Docs: `STRUCTURE.md`, `AGENTS.md`, `DEVELOPMENT.md`

Future improvements:
- A card that stops because the runtime died still has no state of its own (`idle` + a note is
  the current answer); revisit if the note proves too weak
- `useAutoContinue` still passes `cancelled: session.state === "interrupted"`, which its own
  state gate makes unreachable — the runtime should supply turn-cancel knowledge instead

Current track: **global memory** — phases 0 and 1 are done; the rest of the plan is below.

## Shipped — the archive is permanent (phase 0)

- [x] `project-memory-paths.ts` exports `getRuntimeHomePath` and `getWorkspaceArchiveStatePath`;
      task ids are normalised to `[A-Za-z0-9._-]`, which is why `~` is free as the seal separator
- [x] `project-memory-archive.ts`: the active file seals at 4 MB into `<taskId>~<n>.jsonl` instead
      of truncating; files are listed in rotation order (sealed oldest-first, active last);
      `readArchiveEntriesSince(watermark, budget)` returns a resume point; appends take a
      workspace archive lock; `clearArchive` and the truncation path are gone
- [x] `project-memory-archive-state.ts`: per-workspace consumption watermarks (`{ file, entries }`
      per task), immutable update, tolerant of a hand-edited or missing file
- [x] `project-memory-consolidation.ts`: consumes past the watermark and persists the new one after
      a successful pass — a pass never deletes its input
- [x] Tests: rotation and sealed ordering, watermark tail-reading inside a file and across files,
      "the archive survives consolidation", reset when a pruned file is gone, state normalisation

## Shipped — project identity + injection (phase 1)

- [x] `memory-text.ts`: shared `applyTemplate` / `boundText` / `shortenHomePath` / `byteLength`
      (`project-memory-prompt.ts` now imports them instead of keeping private copies)
- [x] `global-memory-paths.ts`, `global-memory-settings.ts` (8 KB default, 1–512 KB clamp, 60 %
      table reservation), `global-memory-store.ts` (atomic, locked writes)
- [x] `global-memory-directory.ts`: parses the `## Project shorthands` table, resolves rows against
      the live index, drops dangling rows and shorthands claimed twice, renders a `~`-shortened
      table grouped under its shared parent with a counted overflow
- [x] `global-memory-injection.ts`: the `# Global Memory` block — table measured first, notes given
      the remainder, `[missing]` markers for a registered project whose directory is gone, and a
      "this session is in …" line
- [x] `session-memory-injection.ts` composes global → project; both seams (`cline-task-session-service`
      and `prepareAgentLaunch`) use it, and the adapter field is `memoryPrompt`
- [x] Tests: shorthand parse/validation, dangling + ambiguous shorthands, reference resolution,
      table grouping/truncation, block budget, global-then-project composition

## Shipped — agent-writable surface (phase 2)

- [x] `global-memory-shorthands.ts`: pure markdown table edits (`upsertShorthandInMarkdown`,
      `removeShorthandFromMarkdown`) — one row changes, every other byte survives
- [x] `global-memory-store.ts`: `mutateGlobalMemoryContent` (locked read-modify-write),
      `appendGlobalMemoryFact`, `upsertGlobalShorthand` (returns a conflict instead of silently
      re-pointing a shorthand another project owns), `removeGlobalShorthand`
- [x] `api-contract.ts`: global memory response/size/settings/save/append/shorthand schemas, with
      `injectedBytes` on the response (the rendered block size is the number that matters)
- [x] `memory-api.ts` + `app-router.ts`: `memory.global.{get,save,append,saveSettings,setShorthand,
      removeShorthand}` as plain `t.procedure`s — machine-wide state has no workspace scope
- [x] CLI split into `commands/memory-{shared,project,global}.ts`; new `kanban memory alias`,
      `memory alias --remove`, `memory global show|set|append|clear`, `memory projects`
- [x] File-plus-index only, so the global commands work anywhere without a running runtime
- [x] The injected block now teaches the write commands, so "capture that now" needs no button
- [x] Tests: markdown table edits (incl. empty file), conflict + `--force`, unknown project listing,
      settings clamp, append, contract round-trip; CLI smoke-tested against a temp HOME
- [x] Docs: `STRUCTURE.md` (write surface + invariants), `AGENTS.md`

## Shipped — archive management (phase 3)

- [x] `project-memory-archive-manage.ts`: `describeArchive{File,Task,Workspace}` stats,
      `planArchivePrune` / `executeArchivePrune` (whole sealed files only, straddling files kept and
      reported), `exportArchiveTask`
- [x] `project-memory-archive-digest.ts`: LLM compaction — a contiguous old sealed range becomes ONE
      digest entry at the range's **lowest** seal index, so read order stays correct
- [x] `project-memory-archive-state.ts`: `removeArchiveWatermarks`, so a prune or digest resets the
      consumers that pointed into the replaced files
- [x] `project-memory-archive-policy.ts` + `-housekeeping.ts`: `archive-policy.json` (ships disabled),
      and a runner that compacts first, then prunes
- [x] CLI `kanban memory archive stats|list|export|prune|compact|housekeeping` — every destructive
      action prints its plan first and needs `--yes`
- [x] Tests: stats aggregation, prune candidates vs straddling vs active, watermark reset, export,
      digest placement + `tooSmall`, policy clamping, dry run vs apply, digest-then-prune layering;
      CLI smoked end-to-end against a temp HOME (stats → prune dry run → prune → export)
- [x] Docs: `STRUCTURE.md` (Archive management + invariants), `AGENTS.md`

## Shipped — memory settings UI (phase 4)

- [x] `runtime/global-memory-query.ts` + `hooks/use-global-memory.ts`: document, toggles, budget,
      shorthand teach/remove, consolidate/compact with skip-reason toasts, distill + append
- [x] `runtime/global-memory-query.ts` + `hooks/use-archive.ts`: stats, policy, and preview-then-apply
      for both destructive archive actions
- [x] `components/shared/global-memory-section.tsx`, `-shorthand-editor.tsx`, `-distill-panel.tsx`,
      `archive-section.tsx`, and a shared `setting-toggle-row.tsx` (replacing per-section copies)
- [x] Settings -> Memory renders global memory, the archive block and the four prompts (project +
      global creation/compaction), all in one section, no new nav id
- [x] Size readout shows the **rendered** block next to the file size, because the rendered block is
      what a session pays for
- [x] Tests: `global-memory-section` (rendered-size readout, shorthand removal,
      proposal-only append), prompt drafts/defaults for both layers; 627 web tests green

## Shipped — global memory pass + team rules (phases 5–6)

- [x] `global-memory-consolidation.ts`: reads project memories past an `{ mtime, bytes }` watermark,
      one model call per pass, `shorthand_table_lost` guard, job state + every skip reason
- [x] `global-memory-prompt.ts`: both prompts (editable in `memory-defaults.json`)
- [x] `project-memory-scheduler.ts`: global pass each tick, archive housekeeping at most once per
      `runIntervalHours` and only when the policy is enabled
- [x] `memory.global.{consolidate,compact,distill,appendRules}` + `memory.archive.*` tRPC
- [x] `global-memory-distill.ts`: proposal-only distillation, `.clinerules` file **and** directory
      targets, appending is a separate explicit call
- [x] Tests: consolidation incl. unchanged-inputs and shorthand guard, distill proposal + both
      `.clinerules` shapes

## Shipped — the archive digest prompt is editable

- [x] `archiveDigestPrompt` joins the prompts in `~/.cline/kanban/memory-defaults.json`, so Settings ->
      Memory edits five prompts: project creation/compaction, global creation/compaction, and the
      archive digest
- [x] `executeArchiveDigest` reads the saved prompt (built-in text stays the fallback), so the
      wording that shapes what a later search finds in place of a pruned range is not buried in code
- [x] Contract + `memory.getPrompts` / `memory.savePrompts` carry the new prompt and its default
- [x] Tests: the digest uses the built-in prompt when unconfigured and the saved one when set;
      prompt drafts/defaults cover the new field

## Later phases (planned)

- **Search** (next track): streaming scan over the archives, memory files, and a derived, rebuildable
  SDK transcript index (`~/.cline/kanban/search-index/`). Measured basis: 5 325 SDK sessions /
  5.2 GB raw, but ~2 % prose and ~14 % reasoning — index only text plus truncated tool heads, no
  SQLite, no new dependency. Session `cwd` is `~/.cline/worktrees/<taskId>/<repo>`, so the 5-char task
  id in the path attributes a session to its card.
- Migrate `project-memory-section.tsx` to the shared `SettingToggleRow`

## Shipped — teaching a shorthand reports what happened

- [x] `global-memory-shorthand-rules.ts`: the rule has one home (`isValidShorthand`,
      `SHORTHAND_RULE_TEXT`), shared by the parser, the zod request, the store and the browser
      (`@runtime-global-memory-shorthand-rules` value alias in tsconfig + vite + vitest)
- [x] `upsertGlobalShorthand` refuses an unreadable value *before* the locked write — the parser
      drops such a row, so the old behaviour was a 200 response, an unchanged list and a dead-looking
      button (covers `kanban memory alias` as well)
- [x] `memory.global.setShorthand` returns `{ ok, memory } | { ok: false, conflict }` instead of
      throwing, so the UI can offer the explicit re-point
- [x] `useGlobalMemory.teachShorthand` toasts success/failure and hands the conflict to
      `global-memory-shorthand-conflict-dialog.tsx`; the input keeps its text unless the write
      succeeded
- [x] Editor selects by `workspaceId`, preselects the current project, shows the rule inline and
      disables Teach with a reason instead of silently
- [x] Tests: validator, store rejection (file untouched), API conflict-as-value, editor teach /
      invalid / keep-on-failure / confirm-and-force, hook outcomes + toasts; each guard
      mutation-checked

## Shipped — global memory design decisions worth keeping

- [x] Layer A is derived only (id / folder name / path) — abbreviations are learned from the user,
      never guessed from folder names
- [x] Shorthands live in global memory as a parsed table, not in a second store
- [x] Archives stay permanent; consumers use watermarks (a pass must never delete its input)

## Shipped — the task detail sidebar fills its column again

- [x] Root cause found in the layout, not the data: `6b102885` turned the detail view's left
      panel into a flex **column** (`flex min-h-0 min-w-0 flex-col`) so it could stack
      `LinkedCheckoutsSection` above `ColumnContextPanel`, but the panel root carries no `flex`
      value — it only stretched implicitly as a flex *item* in the old row. Its only child is the
      scroller at `flex: 1 1 0; min-height: 0`, i.e. a basis-0 child in an auto-height column,
      which resolves to zero height. `overflow: hidden` then hid every column, so the sidebar
      looked empty with a sliver of border at the top
- [x] `column-context-panel.tsx`: the panel root gets `flex: 1 1 auto` (basis `auto`, not `0`, so
      it still behaves under an indefinite-height parent), with a comment saying why it is
      load-bearing
- [x] `linked-checkouts-section.tsx`: the band is `shrink-0` — it is chrome above the list, and
      the panel owns the shrinking/scrolling
- [x] Regression test in `column-context-panel.test.tsx`: renders the panel inside a column with a
      sibling band and asserts the panel grows and the scroller still fills + scrolls (jsdom has no
      layout engine, so the contract is asserted on the inline flex longhands)
- [x] Docs: `AGENTS.md` (symptom → cause → rule for new siblings), `STRUCTURE.md` (both the
      large-board invariants and the linked-checkouts invariants)
- [x] `npm --prefix web-ui run typecheck`, the panel suite and `biome check` on the touched files
      green

## Shipped — "Provider returned error" stops being the whole story

- [x] Root cause found in the installed SDK, not by guessing: `@ai-sdk/openai-compatible@2.0.46`
      parses an in-stream SSE `{"error":{...}}` chunk with `openaiCompatibleErrorDataSchema`, whose
      `z.object` **strips `error.metadata`**, and `doStream` then enqueues only
      `chunk.value.error.message`. `streamText.onError`, the SDK logger observer, `run-failed`, and
      every Kanban layer receive the bare string `"Provider returned error"`. Only an HTTP-level
      failure keeps `APICallError.responseBody`, which is why the previous fix worked there
- [x] `cline-provider-error.ts`: `extractProviderErrorDetail` now runs a **specific-search pass**
      first (a generic wrapper no longer short-circuits the walk, so an `error` string next to
      `metadata.raw` is unwrapped) and only then a permissive pass that still returns the wrapper
      for a genuine wrapper-only payload; `isGenericProviderErrorMessage` is exported
- [x] `cline-provider-failure-message.ts`: `describeProviderFailure` leaves a specific message
      untouched and enriches a wrapper-only failure with the provider + model and a next step
      (retry / status page), pointing at the Kanban log and `CLINE_LOG_ENABLED=1` for the raw payload
- [x] Wired at both failure seams: `cline-event-adapter` `error` / `run-failed` (input gains
      `providerId` / `modelId`) and `cline-task-session-service.emitTaskFailure` (new
      `modelIdByTaskId`, cleared with the provider map); credit-limit and context-overflow detection
      still read the raw message
- [x] `docs/provider-stream-error-detail-upstream.md` — local draft of the upstream issue, so the
      real fix can land in `@clinebot/llms` / `@ai-sdk/openai-compatible` instead of a Kanban hack
- [x] Tests: sibling `metadata.raw` with a bare wrapper string, generic-vs-specific sibling,
      wrapper-only fallback, and the synthesis (provider/model naming, no-provider wording,
      unknown-provider title-case, one-line collapse); adapter wrapper enrichment
- [x] `npx tsc -p tsconfig.json --noEmit`, `npx vitest run test/runtime/cline-sdk` (provider +
      adapter + service + message suites) green

Future improvements:
- Delete the synthesis once the upstream provider forwards the streamed error body; then
  `describeProviderFailure` has real detail to show and this track's fallback is obsolete.

## Shipped — auto-continue actually nudges, and a non-nudge says why

- [x] Root cause found in the live workspace state, not by reading code: task `ea39c` reported
      `KANBAN_STATUS: partial` with `autoContinueCount: 0`. Two client-side gates each suppressed
      every nudge — `useAutoContinue` required the card to be in `in_progress`, while a native Cline
      turn ends in `awaiting_review` and the board moves that card to `review` in the same commit;
      and it passed the card's `startInPlanMode` as `planMode`, which is a launch preference that
      outlives the plan turn, so every plan-first card was suppressed forever
- [x] `useAutoContinue` nudges `in_progress` **and** `review`, and reads plan mode from the session
      (`mode === "plan"`, or the `planOnlyTurn` the adapter publishes for the one launch turn)
- [x] `RuntimeTaskSessionSummary` gains `reportedKanbanStatus` (the agent's claim, sibling of
      `reportedGitStatus`), `planOnlyTurn`, and `lastAutoContinueDecision`
- [x] `cline-event-adapter`: `resolveTurnReportability()` replaces `canReportGitStatus()` and
      `buildTurnFinishedSummaryPatch()` stamps both markers plus `planOnlyTurn` in one patch
- [x] `recordAutoContinue` → `recordAutoContinueDecision` (`src/auto-continue/auto-continue-record.ts`
      builds the patch): count/cost still move only on a real nudge, every outcome stamps the reason
      including a failed evaluation
- [x] `auto-continue-evaluate-handler.ts` owns the runtime half, so `runtime-api.ts` is a call site:
      reads the summary itself instead of trusting the browser, records `continue`/`stop`/failure
- [x] `components/shared/auto-continue-pill.tsx` + `utils/auto-continue.ts`: amber `Auto-continue ×N`,
      and a muted `No nudge` **only** when the agent claimed `partial` and Kanban did not act
- [x] Tests: handler decision recording (4), adapter reportability (3), the hook's two gates (4), the
      pill (5)
- [x] Docs: AGENTS.md (both gates, "a non-nudge must say why", `reportedKanbanStatus`),
      STRUCTURE.md (flow + invariants + the readout)
- [x] `npm run typecheck`, `npm run web:typecheck`, `npm run test:fast` (844), `npm run
      test:integration` (50), `web:test` (633), `biome check .`

## Auto-continue: next round (deliberately deferred)
- [ ] `missing_status` re-ask: one short "report the two marker lines" turn when tier 0 stops with no
      marker, counted against the nudge budget and capped at once per turn. Needs a setting
      (`nudgeOnMissingStatus`, default **off**) so fail-closed stays the out-of-the-box behaviour
- [ ] Judge-failure policy: today a transport/Jev error is indistinguishable from a "finished" verdict.
      A `judgeFailurePolicy: "stop" | "continue"` setting (default `stop`) would let a broken alpha
      endpoint stop blocking the loop
- [ ] Cancellation signal: `useAutoContinue` passes `cancelled: session.state === "interrupted"`, which
      the `FINISHED_TURN_STATES` gate two lines above already makes unreachable. The runtime owns
      turn-cancel knowledge — it should supply it instead
- [ ] Auto-continue settings are global (`~/.cline/kanban/auto-continue.json`) but the hook reloads them
      per project; a settings change does not reach an already-mounted board until the next project switch


## Shipped — agent prompts say commit / push, and the commit id is reported plainly

- [x] Root cause: both symptoms were Kanban-shipped prompt text, not model behaviour. The status
      protocol asked "did you publish the work?" while the words it accepts are
      `uncommitted` / `committed` / `pushed`, so agents answered "published" for a bare local commit;
      and `DEFAULT_COMMIT_PROMPT_TEMPLATE` said "Record the commit hash C", which agents echoed as an
      assignment (`C = <hash>`) instead of a commit id
- [x] `src/auto-continue/task-status-marker.ts`: the block asks "is the work committed, and is it
      pushed?", and planning / investigating "does neither". The heading and the closing line stay
      byte-identical — `stripTaskStatusProtocol` falls back to them to cut longer-lived transcripts
- [x] `src/prompts/task-worktree-contract.ts`: "Commit in this worktree, then push that commit to the
      branch it was created from" (the block every task agent gets at session start)
- [x] `DEFAULT_COMMIT_PROMPT_TEMPLATE` / `DEFAULT_OPEN_PR_PROMPT_TEMPLATE`: the `C` placeholder is
      gone (`git rev-parse HEAD`, `<commit id>`), the report is labelled `Commit:` / `Pushed:` and
      asks for a bare hash, and "publish" is replaced by push wording
- [x] Both retired defaults are registered in `src/config/legacy-default-prompt-templates.ts`, so a
      config still holding them verbatim migrates on load; a hand-edited prompt is left alone
- [x] Vocabulary aligned in `AGENTS.md`, `STRUCTURE.md`, `docs/architecture.md`, and in the
      `canReportGitStatus` / `GitStatusPill` / board-card comments
- [x] Tests: wording guards for the protocol block and the worktree contract, the commit/PR default
      report shape, and the legacy registration
- [ ] Manual: if `~/.cline/kanban/config.json` holds a *customised* commit prompt, reset it in
      Settings -> Action Prompts — migration deliberately leaves edited prompts alone

## Shipped — one task, several repositories (granted checkouts)

The worktree contract said "work only inside this directory", so a task that legitimately needed a
sibling repo worked around it by cloning into `tmp/` — which Kanban cannot see, cannot publish, and
loses on the next rebuild, while the clone's files pollute the task's own diff. The rule is now a
*list* that only the user can widen.

- [x] `src/prompts/task-worktree-contract.ts`: the perimeter is this worktree **plus** the granted
      checkouts, named inline; "do not clone other repositories into this worktree", "ask the user or
      file a linked task", "widening the perimeter is the user's decision"
- [x] Links between registered projects in `~/.cline/kanban/project-links/<workspaceId>.json`
      (`linked-project-links.ts`, ids only — name/path derived from the live index, an
      unregistered project reads as `missing`); per-task opt-in in
      `~/.cline/kanban/task-linked-checkouts/<task>.json` (`linked-checkout-optins.ts`).
      Linking never grants, and the relation never dirties the repository
- [x] `linked-checkouts.ts`: materialises `git worktree add --detach` of the linked repo at
      `<worktree>/.kanban/checkouts/<label>`, container self-ignored (`*`), base ref resolved from
      the linked repo's branch → `origin/HEAD`
- [x] `linked-checkout-publish.ts` owns publishing (commit with hooks → push `HEAD:refs/heads/<base>`
      → `base-branch-sync`), so the agent never runs raw git in the other repo and cannot report a
      pushed status it did not push
- [x] Lossless rebuild: `deleteTaskWorktree` records each checkout's HEAD + dirty patch
      (`~/.cline/kanban/linked-checkout-patches/…`) in `task-worktree-state`, and
      `ensureLinkedCheckoutsForTask` restores them through the existing `warning` channel
- [x] `loadWorkspaceContext` remaps `<worktree>/.kanban/checkouts/…` to the linked repo's checkout,
      so a `kanban …` call from there cannot mint a phantom project
- [x] `config/project-config.ts`: `.kanban/config.json` is written by more than one feature over
      time, so writers merge their own keys instead of replacing the document (project links moved
      out of it: they are machine-local now)
- [x] `kanban workspace links | link <project> --user-approved` (`workspace-links.ts`) and
      `kanban workspace checkouts list|grant <label> --user-approved|publish` (`workspace.ts`), tRPC
      `workspace.getLinkedProjects|saveLinkedProjects|getLinkedCheckouts|setLinkedCheckoutEnabled|publishLinkedCheckouts`,
      the top bar's `LinkedProjectsDialog` (registered-project multiselect) and the task detail
      section (`LinkedCheckoutsSection`) for grants. Removing a link or a grant is UI-only
- [x] Tests: contract wording (incl. no copyable status claim), label/path guards, declarations
      (self/worktree/dupe rejection, shared config file), opt-ins, and a real-git test proving the
      task worktree's `git status` and `git ls-files --others` stay clean with a checkout inside it
- [ ] Model-initiated request (`kanban workspace checkouts request`) surfacing an approval in the UI —
      deliberately not shipped: widening the perimeter must stay a user action
- [x] Cross-project handoff: shipped as `kanban task handoff --project-path … --link-back` (see the
      top section), and the contract now names the project's linked projects so an agent knows whether
      a cross-project request needs a grant (linked) or a handoff (not linked) before it asks. Still
      open from that workstream: `task create --linked <label>` (grant at creation) and publishing
      granted checkouts from `kanban task land`

## Shipped — a Kanban worktree can no longer become a project

- [x] Root cause: projects are only ever created by `loadWorkspaceContext(cwd, { autoCreateIfMissing: true })`,
      which resolves `git rev-parse --show-toplevel` — inside a linked worktree that is *the worktree*. Any
      Kanban command run from a task worktree (`kanban task …`, and `kanban memory append …`, which the
      injected memory block invites) registered `~/.cline/worktrees/<taskId>/<repo>` as a project, and every
      worktree rebuild made the same entry look resurrected. The same seam wrote `memory append` into the
      worktree's own `.kanban/memory.md` instead of the real project memory
- [x] `src/workspace/kanban-worktree-roots.ts`: `~/.cline/worktrees` and
      `~/.cline/kanban/reconcile-worktrees` roots (path-format aware, cached per home so symlinked homes
      resolve too) + `resolveOwningRepositoryPath` from `git worktree list` (main tree first)
- [x] `resolveWorkspacePath` remaps a Kanban-worktree cwd to the owning checkout and refuses when no owner can
      be resolved; `getTaskWorktreesHomePath` and the claude workspace-trust check share the same predicate
- [x] `listWorkspaceIndexEntries` filters worktree entries; `pruneKanbanWorktreeWorkspaceEntries()` deletes
      leftovers (entry + state directory) at registry startup; `projects.add` refuses one and names the owner
- [x] `reconcile-worktrees` root moved out of `base-branch-reconcile-worktree.ts` into the shared module
- [x] Project-memory prompt no longer implies it must be run from the project root
- [x] Tests: roots/owner unit tests, worktree remap + hidden/prune integration tests, `projects.add` rejection
- [x] Docs: `STRUCTURE.md` task-worktree invariants, `docs/architecture.md` workspace section, `AGENTS.md`
## Shipped — a worktree rebuild can no longer hand a running agent a missing directory

- [x] Root cause: a reopened Done card's agent could not read a file in its own worktree once and
      the retry worked. Not a permission problem (Kanban has no read allowlist for task files; the
      SDK derives its workspace root from the session `cwd` = the worktree), but two seams let a
      session be bound to a directory that was missing or half-built: `resolveTaskCwd({ ensure:
      false })` accepted any *existing* path, and `sendTaskChatMessage` rebinds a persisted session
      and restarts it at its **old** worktree path with no ensure while the restore's rebuild runs
      fire-and-forget from the UI
- [x] `resolveTaskCwd({ ensure: false })` probes (`rev-parse --verify HEAD`) and distinguishes
      "missing" from "not usable", so a path that merely exists is never handed to a session
- [x] `resolveTaskSessionWorktree` (probe -> ensure, warning carried back) is the one way a session
      gets its cwd: `startTaskSession` and the cold chat-send path, which resolves the card's
      `baseRef` from workspace state (`resolveTaskBaseRef` -> `loadWorkspaceState`)
- [x] `src/workspace/task-worktree-swap.ts` — staged rebuild: build at a `*.staging-*` sibling,
      `git worktree prune` once the old tree is aside, rename the staged tree onto the live path,
      `git worktree repair` + readiness probe after it, retired tree removed only once verified,
      `*.staging-*` / `*.retired-*` leftovers swept by ensure and delete, failed promote restores
      the previous tree and falls back to the old in-place rebuild
- [x] `cline-task-session-service.noteTaskSessionWarning` — a rebuild/restore warning lands on
      `summary.warningMessage` (composer row) and the rebuild text says a failed tool call can be
      retried; recorded after the start/send because a dispatch clears the warning
- [x] Tests: staged rebuild keeps the live path git-consistent (exactly one registration, survives
      a later `git worktree prune`, no leftovers), an exists-only directory is rejected by
      `resolveTaskCwd` and rebuilt by `resolveTaskSessionWorktree`, cold send prepares the worktree
      before the rebind and reports the rebuild
- [x] Docs: `STRUCTURE.md` (worktree flow + invariants), `AGENTS.md` (rebuild race, not a sandbox)
- [x] `npm run typecheck`, `npm run test:fast` (826), `npm run test:integration` (48), biome clean

Future improvements:
- The retired tree (`*.retired-*`) is removed with `rm -rf`; a crash between promote and cleanup
  leaves it behind until the next ensure sweeps it.
- `git worktree repair` needs git >= 2.30. Older git falls back to the in-place rebuild (same
  behaviour as before), so a retry-succeeds read failure is still possible there.
- `resolveTaskBaseRef` reads the whole board to find one card's base branch; a task index would
  make the cold send path cheaper.

## Shipped — memory consolidate / compact stopped being dead buttons

- [x] Root cause: every early exit returned `{ ok: true, processed: 0 }` and the UI only reacted to
      `!ok` or a `commit`, so a click was pixel-identical to a dead button. On top of that,
      compaction was gated on `maxBytes` (16 KB default vs a ~10.9 KB memory here, so it could never
      run), and the archive was only fed by a >400-message trim that a normal task never reaches
      while the 5-minute scheduler drained whatever did land
- [x] `runtimeProjectMemoryJobSkipReasonSchema` + `skipped?` on
      `runtimeProjectMemoryJobResponseSchema`; every early exit in `project-memory-consolidation.ts`
      reports why (`consolidation_disabled`, `compaction_disabled`, `no_archived_history`,
      `memory_empty`, `within_size_limit`, `memory_too_small`, `empty_result`)
- [x] Manual compaction is **forced**: the tRPC surface passes `{ force: true }` (the size budget
      only gates the automatic pass) while a forced pass still refuses an empty memory or one under
      `MANUAL_COMPACTION_MIN_BYTES`
- [x] Turn-level archive feed: `InMemoryClineMessageRepository.onTurnFinished` (the adapter's
      `agent_end` stamp, deduped across the SDK's double `run-finished` / `done` report) ->
      `archiveTurnCompletion`, one short entry per turn with the task-status trailer stripped
- [x] `use-project-memory` toasts the outcome (processed count, skip reason, failure), names the
      running job, and reports `not_a_git_repository` / gitignored skips that were previously silent
- [x] `ProjectMemorySection` shows a spinner + "Consolidating…" / "Compacting…" and renders
      `response.job` (background pass running / last error)
- [x] Tests: consolidation + compaction skips and forced compaction, archive turn feed, repository
      turn observer, tRPC force wiring, hook feedback, section rendering
- [x] Docs: `STRUCTURE.md` project-memory flow + invariants, `docs/architecture.md`

## Shipped — the `git` publication chip only reports what an agent actually claimed

- [x] Root cause: `parseGitStatusMarker` matched `GIT_STATUS:` **anywhere** in the final message, so
      an agent that quoted the protocol back (`GIT_STATUS: pushed` copied from the block, inline or
      in a fence) was recorded as having pushed. A "plan first" launch turn is told to plan only and
      not modify files, yet it carries the same block — that is why a `git ✓✓` chip appeared right
      after the first plan-mode answer, with the green accent and the Commit / Open PR prompts retired
- [x] `src/auto-continue/task-status-marker.ts` — one trailer-line scanner now backs both parsers and
      the transcript stripper: the marker must *start* its line (indent/bullet tolerated), the value
      ends where the other marker begins, and fenced code blocks are ignored. A marker mentioned
      mid-sentence or quoted in a fence reports `null`
- [x] `renderTaskStatusProtocol` ships placeholders (`<uncommitted|committed|pushed>`,
      `<complete|partial|blocked>`) instead of copyable sample values, and says that planning or
      investigating is not publishing
- [x] `src/auto-continue/task-status-prompt.ts` — the prompt seam (`prependTaskStatusProtocol`,
      `resolveTaskSessionPrompt`) lives on its own so the protocol module stays under the line budget
- [x] `cline-task-session-service` keeps a `planOnlyTurnTaskIds` marker for a "plan first" launch
      turn (cleared when a turn of its own is dispatched, kept for a steered reply);
      `cline-event-adapter` records no `reportedGitStatus` for that turn (or for a `mode: "plan"`
      session), so a plan turn can never claim a publication state
- [x] `web-ui/src/components/shared/git-status-pill.tsx` — 11px label, opaque `bg-surface-1` body
      (a translucent green shifted shade on the hover surface), muted `text-status-green/80` with no
      border (the outline competed with the cost pill), checks in one gap-free group so `git ✓✓`
      reads as a single mark, and `relative top-[2px]` to line the shorter chip up with the
      bordered cost pill beside it
- [x] Tests: trailer-line parsing, fenced/inline/placeholder negatives, plan-only + plan-mode adapter
      cases, chip class assertions; `npm run test:fast` + `test:integration` + `web:test` + both
      typechecks + biome clean
- [x] Docs: `STRUCTURE.md` (protocol + card publication state), `AGENTS.md`

## Shipped — a mid-turn reply steers the running turn instead of vanishing

- [x] Root cause: `sendTaskSessionInput` interrupted the running turn, then dispatched the reply
      with **no delivery hint**. For an interactive session whose agent cannot start a run yet the
      SDK's `RuntimeHost.runTurn` defaults to `delivery: "queue"`, and
      `PendingPromptsController.enqueue` returns silently while the session is `aborting` — so the
      reply showed up in the transcript and never reached the model. The wait that was supposed to
      prevent this resolved on the agent's `done`, which still arrives while the run is unwinding
      (only `completeInteractiveTurn`'s `ended` clears `aborting`), so the transfer window never
      closed
- [x] `cline-task-session-service.ts` — `prepareInputDelivery` replaces `settleTurnBeforeInput`: a
      running turn gets `delivery: "steer"` (no abort, streaming state and activity line kept), a
      reply with images still interrupts (`interruptInFlightTurn`, the steer channel is text-only),
      and a pending Pause is waited out first
- [x] `cline-event-adapter.ts` — `onTurnEnded` → `onTurnSettled`, fired **only** from the session
      `ended` branch; `done` / `run-finished` / `run-failed` / terminal `error` no longer settle it
- [x] `cline-session-runtime.ts` + `sdk-runtime-boundary.ts` — `delivery` threaded through to
      `ClineCore.send`, typed from the SDK (`ClineSdkPromptDelivery`) instead of a local union
- [x] `web-ui/.../cline-chat-composer.tsx` — the action button is Pause only when there is nothing
      to send (`primaryActionIsCancel = canCancel && !canSubmit`), so a typed draft still sends
      instead of pausing the turn
- [x] Tests: mid-turn steer (no abort, `delivery: "steer"`, same streamed message continues),
      image reply still interrupts and survives the settle timeout, settle only on `ended`,
      composer keeps Send with a draft; `npm run typecheck`, `npm run test:fast` (786),
      `npm run web:typecheck`, `web:test` (604), biome clean

Future improvements:
- `awaiting_review` while a turn is still live (a user-attention tool / follow-up question) still
  goes through the SDK's own queue rather than steering, so a reply there waits for the turn end.
- A steered reply is only consumed at the top of the agent's next loop iteration, so a long
  single tool call delays it; consider a composer hint that says so.

## Shipped — the status protocol block is prepended, prompt scaffolding stays out of the transcript

- [x] `src/auto-continue/task-status-marker.ts`: the block is a preamble now —
      `renderTaskStatusProtocol` / `hasTaskStatusProtocol` / `prependTaskStatusProtocol` (was
      `…Closer` / `append…`), still idempotent and still a no-op for an empty prompt, so the user's
      own request is the last thing the agent reads. New `stripTaskStatusProtocol` cuts the block
      out for display (byte-exact block, line-based fallback for a drifted one, blank-line
      normalisation) and handles the legacy appended shape as well
- [x] `src/trpc/runtime-api.ts`: the seam comment says what the seam now does (prepend, request
      last); nothing else about the seam changed
- [x] `src/prompts/plan-mode-prompt.ts`: `buildPlanModePrompt` + `stripPlanModePrompt` —
      the plan-mode preamble the native Cline session and the Kiro adapter each carried a verbatim
      copy of now lives in one module (`buildClineStartPrompt` and the Kiro inline block are gone)
- [x] web-ui: a user message renders `stripTaskStatusProtocol(stripPlanModePrompt(content))`, so
      neither the protocol block nor the plan preamble shows up — the live message is recorded from
      the decorated prompt and a rehydrated one comes from the SDK's persisted dispatch prompt, so
      the strip has to happen at render. New `@runtime-plan-mode-prompt` alias in
      `web-ui/tsconfig.json`, `vite.config.ts` and `vitest.config.ts`
- [x] Tests: prepend/idempotency/trim, strip for prepended + legacy + drifted + mid-message,
      plan-mode build/strip, user-message rendering (plain, prepended, plan-wrapped), "request last"
      in `runtime-api`; `npm run test:fast` (799), `web-ui` vitest (606), both typechecks and biome
      clean
- [x] Docs: `STRUCTURE.md` (protocol flow, plan-mode module, alias rule), `AGENTS.md` (prepend,
      user-message strip, plan-mode preamble ownership)

Future improvements:
- Ask for the block on **every** turn instead of only the first, so a resumed session that lost the
  early history still reports a status.
- A system-prompt seam for PTY agents would let prompt scaffolding stop riding inside the user's
  message at all.
## Shipped — one honest, monotonic cost readout on every surface

- [x] Root cause #1: the SDK reports `usage` per **agent run** (the core builds a fresh agent
      runtime per turn), so `totalCost` restarted at zero on every message and the readout reset
      mid-session. Only `cost` / token-delta fields are per-call
- [x] Root cause #2: the composer rendered `usage.totalCostUsd` alone while the card and detail
      sidebar rendered carried + session + auto-continue — two formulas, two numbers
- [x] `src/cline-sdk/cline-event-adapter.ts` — `accumulateUsage` sums the per-call deltas onto the
      summary's totals, keeps a known figure when an event omits a field, and clamps a run total to
      `Math.max(previous, reported)`; `contextTokens` stays the per-call prompt size
- [x] `src/cline-sdk/task-spend-carry.ts` + `src/core/api-contract.ts` — carry/`usage` docs now
      describe run-scoped events and delta accumulation; carrying a replaced summary keeps the whole
      task spend instead of only the last turn's
- [x] `web-ui/src/utils/task-cost.ts` — `resolveTaskCostFromSummary`, `buildTaskCostTooltip` and
      `resolveTaskCostDisplay` own the derivation, the tooltip and the "is it displayable" rule
- [x] `web-ui/src/components/shared/task-cost-pill.tsx` — one pill rendered by the board card, the
      detail sidebar and `ClineChatComposer` (`cline-chat-cost-indicator.tsx` deleted)
- [x] Tests: delta accumulation across turns, missing-cost no-blank, monotonic clamp, whole-spend
      carry on restore; `task-cost` display/tooltip, `task-cost-pill`, card tooltip assertions
- [x] `npm run typecheck`, `npm run web:typecheck`, `npm run test:fast` (790), `web-ui` vitest (607),
      biome clean

Future improvements:
- Decide whether the composer should also surface a per-turn figure (e.g. on hover) now that the
  headline number is the task total.
- A restored card's `carriedCostUsd` and a resumed session's own totals could be reconciled against
  the SDK's persisted `metadata.totalCost` once a run reports usage, to catch drift after a crash.

## Shipped — a paused turn can no longer throw the card into Done

- [x] Root cause: the SDK reports every run ending twice (agent `done`, then session `ended`), both
      with `reason: "aborted"`. The first report consumed the cancel marker and went idle; the
      second fell through to `state: "interrupted"`, which the board reads as "the session is gone"
      and answers by moving the card to Done. `sendTaskSessionInput` also cleared the cancel marker
      up front and only waited for an interrupt when the summary was `running`, so a reply typed
      right after a Pause was dispatched into a session that was still aborting (the SDK drops those
      prompts) and the late `aborted` event lost the turn entirely.
- [x] `cline-event-adapter.ts` — all three `aborted` branches go through `resolveAbortedTurnPatch`
      (a `running` summary settles to `idle`, anything else keeps its state so a credit-limit / error
      warning survives), so an aborted turn is never `interrupted`; `emitTurnCanceled` keeps the
      cancel marker so both halves of the burst count as a cancel, and a `run-failed` for a running
      turn is still reported while a marker is around
- [x] `cline-task-session-service.ts` — `settleTurnBeforeInput` waits out a pending Pause before
      dispatching (and still interrupts a turn the agent owns); the cancel marker records the
      turn-end count it aborted at and survives until the newer turn is live
- [x] `cline-turn-settle.ts` — `turnEndCount` + `waitForSettle(taskId, sinceCount, ms)`, so a wait
      whose turn already reported back resolves immediately instead of stalling for the timeout
- [x] Tests: pause → send before the turn reports back, pause → both reports, aborted-not-interrupted
      in all three terminal branches, already-settled fast path, new-turn failure with a marker
- [x] `npm run typecheck`, `npm run test:fast` (786), biome clean

Future improvements:
- `stopTaskSession` / `abortTaskSession` still map to `interrupted`, which is also what the board
  uses for "move the card to Done". That is fine for the deliberate paths, but a card that stops
  because the runtime died has no state of its own yet.
- The web-ui could show *why* a session went idle ("turn canceled") instead of just dropping the
  progress indicator.

## Shipped — real provider errors in the chat composer

- [x] `src/cline-sdk/cline-provider-error.ts` — `extractProviderErrorDetail` unwraps
      `responseBody` / `data` / `cause` / `error.metadata.raw` (and bare `code`) down to one
      readable line; `preferProviderErrorDetail` keeps Kanban's own lifecycle messages
- [x] `cline-runtime-logger.ts` — `onError` observer, because the SDK logger is the only place
      the untouched AI SDK error (with the provider body) still exists
- [x] `cline-session-runtime.ts` — reduces the observed error to one line per task
- [x] `cline-task-session-service.ts` — stashes it per task (dropped when the next turn starts),
      prefers it for start/send failures and task events
- [x] `cline-event-adapter.ts` — shared extractor for agent errors / tool results, detail
      preference in the `error` and `run-failed` branches, including credit-limit,
      context-overflow and retry-message decisions
- [x] `web-ui/.../cline-chat-error-row.tsx` — one truncated line, click to expand, full text in
      `title`; used by the composer warning, the attachment warning and the panel error row
- [x] Tests: extractor, logger observer, adapter preference, runtime forwarding, overflow
      detection inside a wrapper, and the UI row
- [x] `npm run typecheck`, `npm run test:fast` (720), `npm run web:typecheck`,
      `web-ui` vitest (583), biome clean

Future improvements:
- If `@clinebot/llms` ever exposes the raw provider error on the agent event, drop the logger
  observer and read `agentEvent.error` directly.
- The generic-wrapper list (`GENERIC_PROVIDER_ERROR_PATTERNS`) is a heuristic; extend it as new
  wrapper phrasings show up rather than loosening `preferProviderErrorDetail`.

Completed tracks are kept below as a record.

## Shipped — the task-detail transcript always follows its newest content

- [x] Root cause: the transcript's stick was read from react-virtuoso. `followOutput` reacts to
      the data count, so a message that keeps streaming never triggers it, and
      `atBottomStateChange` reports `atBottom: false` (`SIZE_INCREASED`) whenever content outgrows
      its follow-up scroll — read as "the user scrolled up", that latched auto-scroll off for the
      rest of the turn. The `footer` (thinking indicator / credit-limit notice) also lived inside
      the scroller, where `scrollToIndex(index: "LAST", align: "end")` stops at the last item and
      leaves the footer, i.e. the true bottom, below the fold
- [x] `web-ui/src/hooks/use-bottom-stick.ts` — pinned state from real `scroll` events only (growth
      emits none), `pin()` for deliberate jumps, 48px tolerance
- [x] `cline-chat-message-list.tsx` — one shared `useStickToNewestContent` per branch: re-pins on
      every content change, re-asserts one frame later for items measured after the first pass,
      re-pins when the transcript empties (task switch) or the last message is the user's;
      virtualized branch scrolls with `scrollTo({ top: MAX_SAFE_INTEGER })` (clamps to the true
      end) plus `alignToBottom` / `atBottomThreshold`; the footer renders below the scroller
- [x] Tests: `use-bottom-stick.test.tsx`, `cline-chat-message-list.test.tsx` (virtualized branch
      with a stubbed `ResizeObserver`), streaming-growth case in `cline-agent-chat-panel.test.tsx`;
      588 web tests green, `tsc --noEmit` and biome clean

Future improvements:
- Offer a "jump to latest" pill while the user is scrolled up, instead of only re-pinning when
  they scroll back to the bottom themselves.

## Shipped — `GIT_STATUS` marker + card badge (is the work committed / pushed?)

- [x] `src/auto-continue/task-status-marker.ts`: `GIT_STATUS_MARKER`, `parseGitStatusMarker`
      (protocol words plus the loose phrasings — "not yet committed", "committed + pushed"),
      closer documents both markers; the auto-continue nudge prompt restates both
- [x] `src/core/api-contract.ts`: `runtimeTaskGitStatusSchema` + optional, nullable
      `reportedGitStatus` on `RuntimeTaskSessionSummary`
- [x] `src/cline-sdk/cline-event-adapter.ts`: one `buildTurnFinishedSummaryPatch` for both turn-end
      events records the marker; a turn without a marker clears the previous claim. Summary
      defaults in `cline-session-state.ts` / `terminal/session-manager.ts`
- [x] `web-ui/src/components/shared/git-status-pill.tsx` — compact corner chip: `git ✓` when the
      agent reports committed, `git ✓✓` when it also pushed, with a tooltip that says it is the
      agent's report; renders nothing for `uncommitted` / unknown
- [x] Card reads the report as one signal per state: `uncommitted` → Commit / Open PR buttons +
      blue accent, `committed` / `pushed` → corner chip next to the cost pill + green accent,
      no report → worktree heuristic + neutral accent. Corner group owns the absolute positioning
      and rows reserve `pr-16` / `pr-24`
- [x] Chat transcript hides the protocol trailer: `stripTaskStatusMarkers` (runtime helper) applied
      in `cline-chat-message-item`, reached through the `@runtime-task-status-marker` alias in
      tsconfig + vite + vitest configs
- [x] Tests: marker parser + stripper (28), adapter summary recording, `board-card` gating / chip /
      accent cases, `cline-chat-message-item` strip cases; `npm run test:fast` (737) +
      `web:test` (593) + both typechecks + biome + `web:build` clean
- [x] Docs: `STRUCTURE.md` (protocol diagram, card publication state), `AGENTS.md`

Future improvements:
- Cross-check the reported status against the worktree's real `changedFiles` / ahead count and
  downgrade a "pushed" claim that git contradicts.
- Ask the commit / open-PR action prompts to close with `GIT_STATUS:` so a manual commit flips the
  badge without waiting for the next agent turn.
- Show the same pill in the task detail header instead of only on the card.

## Shipped — auto-generated memories are committed automatically

- [x] `src/memory/project-memory-commit.ts` — `commitProjectMemory(repoRoot)` commits only
      `.kanban/memory.md` (`git commit -- <path>`), retries once on an `index.lock` race, and
      never throws. Skips a non-repo, an in-progress merge/rebase/cherry-pick, a gitignored
      `.kanban/`, and an unchanged file; `--no-verify` keeps project hooks out of a background pass
- [x] `project-memory-consolidation.ts` — injectable `commitMemory` dep, exactly one commit per
      automatic pass (after compaction, so the pass lands as a single commit), `commit` on
      `ProjectMemoryJobResult`
- [x] `src/core/api-contract.ts` — `runtimeProjectMemoryCommitSchema` + optional `commit` on the
      memory job response, so the outcome crosses the tRPC boundary
- [x] `web-ui` `use-project-memory` toasts committed / failed / skipped-for-git-operation outcomes;
      `project-memory-section.tsx` says automatic updates are committed
- [x] Tests: `project-memory-commit.test.ts` (real git: path-limited commit, unrelated dirty file
      untouched, no-op, gitignored, mid-merge, non-repo), `project-memory-consolidation.test.ts`
      (one commit per pass, none when idle/disabled, contract schema), `use-project-memory.test.tsx`
- [x] `npm run test:fast` (708) + `test/integration` (40) + `web:test` (585) + both typechecks + biome
- [x] Docs: `STRUCTURE.md`, `docs/architecture.md`, `AGENTS.md`

Future improvements:
- Show `skipReason` (`gitignored`, merge in progress, no changes) in the project memory dialog
  instead of only a transient toast.
- Offer the same path-limited commit for hand-edited memory behind an explicit toggle.

## Shipped — task cost survives a restored session

- [x] Root cause: the SDK's `usage` totals are per runtime process (`usageBySession` starts at
      zero when a persisted session resumes), and rebuild chains (`startTaskSession` on restore
      from Done, `rebindPersistedTaskSession` after a restart, `/clear`) created a summary with
      `usage: null` — so the card's cost pill vanished
- [x] `src/cline-sdk/task-spend-carry.ts` — pure carry: previous carry + previous run cost, with
      the SDK's persisted `metadata.totalCost` as the cold-start fallback; auto-continue counters
      ride along instead of resetting
- [x] `RuntimeTaskSessionSummary.carriedCostUsd` (optional, nullable) — persisted through
      `sessions.json`, so the figure survives a restart
- [x] Applied at all three entry-replacement points; `runtime-api.startTaskSession` passes the
      last known summary (from the sessions.json-hydrated terminal manager) for cold starts
- [x] `resolveTaskCost` sums carried + run + auto-continue; card tooltip gains an `Earlier runs:`
      line only when there is carried spend
- [x] Tests: `test/runtime/cline-sdk/task-spend-carry.test.ts`, three restore cases in
      `cline-task-session-service.test.ts`, `task-cost.test.ts`; 710 runtime + 40 integration +
      581 web tests green, both typechecks and biome clean

## Shipped — sidebar add-project placement + restorable support cards

- [x] `hooks/use-project-navigation-support-cards.ts` — one dismissal state for the beta notice and
      the shortcuts card (`dismissedCards`, `hiddenCardIds`, `dismissCard`, `restoreCards`)
- [x] `components/project-navigation-support-cards.tsx` — `ShortcutsCard` / `ProjectSupportFooter`
      took their dismissal props from the panel, plus `RestoreSupportCardsButton`
- [x] `project-navigation-panel.tsx` — "Add Project" above the list (expanded and collapsed rail),
      restore row pinned at the bottom of the projects section
- [x] Tests: add-project placement, dismiss → restore round trip with localStorage assertions
- [x] `npx vitest run` in `web-ui` (582 tests) + `npx tsc --noEmit` + biome clean

Future improvements:
- Give the terminal-agent tips card the same restore affordance instead of its own local state.
- Move the remaining `TerminalAgentHints` / `ProjectRow` out of `project-navigation-panel.tsx`
      if it keeps growing.

## Shipped — auto-continue key sharing + TypeSafe direct provider

- [x] Provider-aware key resolution: OpenRouter reuses the main Cline connection's key when that
      connection is OpenRouter (`cline-provider-service.getSharedOpenRouterApiKey`); TypeSafe uses
      only its own key or `TYPESAFE_API_KEY`
- [x] Settings gain `provider` (`openrouter` | `typesafe`) and `typeSafeApiKey`, with provider-aware
      model normalization (`~typesafe/jev-latest` ↔ `jev-latest`)
- [x] `openrouter-decisions.ts` → `decisions-client.ts` (required endpoint, `includeSessionId`,
      `DecisionsError`); new `decisions-provider.ts` profiles and `auto-continue-judge-factory.ts`
- [x] Settings UI: provider selector + provider-aware credential field
      (`auto-continue-provider-fields.tsx`), including the "reusing the Cline key" state
- [x] Tests: provider profiles/model normalization, key resolution (dedicated/environment/shared/
      TypeSafe), client envelopes for both providers, judge factory
- [x] `npm run typecheck`, `npm run web:typecheck`, `npx vitest run test/runtime/auto-continue`,
      biome on touched files

## Shipped — cost pill in the card corner, pill outline in the composer

- [x] `components/shared/cost-pill.tsx` — one outlined cost readout (`border-border`,
      `bg-surface-1`, `tabular-nums`) shared by the board card and the chat composer
- [x] Card: task total moved out of the metadata row and pinned `absolute right-1.5 bottom-1.5`
      in the card body, hovering over whatever text ends there
- [x] Card: Commit / Open PR and the automatic-action cancel reserve `pr-16` so the pill never
      covers a button
- [x] Composer: `ClineChatCostIndicator` renders the same pill instead of bare 11px text
- [x] `npx vitest run` on the touched component suites + `npm run web:typecheck` + biome clean

Future improvements:
- Extract the card's cost/tooltip derivation into a hook if the card keeps growing.

## Shipped — settings scroll-spy section ordering
- [x] Extracted `SettingsSectionHeader` (scroll anchor + sticky title band) so the repeated
      nine-copy header markup lives in one place in `runtime-settings-dialog.tsx`
- [x] Rendered the Auto-continue section between Action Prompts and Notifications, matching the
      sidebar order — the mismatch was what made the nav highlight jump backwards on scroll
- [x] Regression test: DOM `[data-settings-section]` order must equal the sidebar order
- [x] `npx vitest run` in `web-ui` (578 tests) + `npx tsc --noEmit` + biome clean

## Shipped — auto-continue (nudge agents that stop mid-task)
- [x] Phase A: task-prompt closer (`KANBAN_STATUS: complete|partial|blocked`) — free, fixes the cause
- [x] Phase B: `decideAutoContinue` pure module + tier-0 heuristics + `AutoContinueJudge` interface
      (provenance gate, plan-mode exclusion, abort/epoch cancel, checkpoint-stall detection,
      persistent nudge budget)
- [x] Phase D: OpenRouter decisions client (`POST /api/alpha/decisions`, `~typesafe/jev-latest`,
      `noul` questions, fail closed on `refusal`, `usage.cost` telemetry) + Jev judge
- [~] Phase C: `SdkOneShotJudge` dropped — prose completions are the wrong primitive for a
      probability decision; Jev answers with a thresholdable number and its own cost
- [x] Phase E1 (runtime): settings file (`~/.cline/kanban/auto-continue.json`, default off) +
      `getAutoContinueSettings` / `saveAutoContinueSettings` / `evaluateAutoContinue` tRPC +
      `auto-continue-service` joining tier 0 and tier 1 (key never leaves the runtime)
- [x] Phase E2 (web UI wiring): `use-auto-continue-settings.ts` query hook, `useAutoContinue` mounted
      in `use-board-interactions.ts` (per-agent transport + `autoContinueCount` bump), App wiring —
      the loop is live end to end
- [x] Phase E2c: transcript marker (`origin: "auto_continue"` → cline `"system"` note so a nudge
      never reads as the user typing) and the card `Auto-continue ×N` badge
- [x] Phase E2d: Settings → Auto-continue panel (`components/shared/auto-continue-section.tsx`:
      toggle, write-only key, model, threshold, budget)
- [x] Phase E2e: per-task cost tally (`utils/task-cost.ts` sums agent `usage.totalCostUsd` + the
      card's accumulated `autoContinueCostUsd`; card renders the total with a breakdown tooltip)
- [x] Phase E2f: `autoContinueCount` / `autoContinueCostUsd` live on `RuntimeTaskSessionSummary`,
      recorded runtime-side by `recordAutoContinue`, so the card, detail view and composer all read
      the summary they already receive

## Shipped — Project memory surface split
- [x] Memory prompts (`~/.cline/kanban/memory-defaults.json`) are global defaults edited in
      Settings → Memory (`memory.getPrompts` / `memory.savePrompts`, plain procedures);
      `normalizeProjectMemoryOverrides` drops prompt keys so a project config cannot pin one
- [x] Project state (content, inject/auto-consolidate/compact toggles, size budget, job actions)
      moved out of the global settings dialog into `ProjectMemoryDialog` behind the top-bar brain
      button; `saveSettings` no longer accepts prompts
- [x] `web-ui/src/components/shared/memory-prompts-section.tsx` +
      `hooks/use-project-memory-prompts.ts` own the prompt editors, reset-to-default and
      `{{token}}` documentation
- [x] Tests: `test/runtime/memory/project-memory-settings.test.ts` (scope split, clamping,
      legacy project prompts ignored), `use-project-memory-prompts.test.tsx`, top-bar button cases

## Shipped — Large-project performance (450+ Done tasks)
- [x] Phase 1 — Runtime: stop repeating full-board work
  - `src/state/workspace-state.ts`: file-identity cache for board/sessions/meta reads
  - `src/state/workspace-state.ts`: cached `detectGitRepositoryInfo` + repo path + invalidation
  - `src/server/workspace-registry.ts`: TTL cache for the `hasGitRepository` probe
  - `src/server/runtime-state-hub.ts`: skip unchanged `projects_updated` broadcasts
  - `src/server/runtime-state-hub.ts`: skip unchanged `workspace_state_updated` broadcasts
- [x] Phase 2 — Browser: stop the render storm
  - `task-prompt.ts`: bound the measurement window in `clampTextWithInlineSuffix`
  - `board-card.tsx`: memoize + stable `onCardSelect` / `onEditTask` props
  - `board-column.tsx` / `column-context-panel.tsx`: stable handlers, collapsed = unmounted
  - `use-incremental-card-list.ts` + "Show N more" for very large columns
  - `kanban-board.tsx`: memoized `canLinkTasks` so dependency props stay stable
- [x] Phase 3 — Responsiveness & lazy refresh
  - `use-workspace-sync.ts`: hydrate under `startTransition`
  - `use-project-navigation.ts`: `handleCancelProjectSwitch`
  - `project-switching-overlay.tsx`: spinner + project name + Cancel
- [x] Phase 4 — Docs + validation
  - Update `STRUCTURE.md` (new files) and `AGENTS.md` (perf invariants)
  - `npm run typecheck`, `npm run web:typecheck`, biome on changed files
- [ ] Measure the reported projects again (done-count, switch time, click time)

## Shipped — Action row fill + editable action prompts
- [x] Phase 1 — Runtime config + contract: `projectMemoryPromptTemplate` /
      `clineRulesPromptTemplate` (+ defaults) in `runtime-config.ts`; api-contract response/save
      schemas + `agent-registry.ts` response; `runtime-config.test.ts` save() call sites +
      persistence test
- [x] Phase 2 — Web UI prompt plumbing: shared `prompts/prompt-template.ts` helpers + git builder
      refactor; knowledge prompt builder takes `{{repo_path}}` / `{{memory_path}}`; templates
      threaded card-detail-view → panels → action row
- [x] Phase 3 — Settings UI: "Git Prompts" → "Action Prompts" (nav id, label, icon, copy); 4
      variants with per-variant placeholder + variables; draft state, reset-to-default, unsaved
      detection, save payload; `use-runtime-config.ts` / `runtime-config-query.ts` save types
- [x] Phase 4 — Flex row: buttons grow to fill the row with equal leftover space
- [x] Phase 5 — Validation + docs: config fixtures in web/runtime tests; `npm run typecheck`,
      `npm run web:typecheck`, biome; STRUCTURE.md / AGENTS.md / README notes

## Shipped — Task worktree commit/push flow
- [x] Commit/PR prompts publish by pushing the task commit instead of cherry-picking into the
      user's checkout; configs still holding the old text migrate to the current defaults on load
      (`src/config/legacy-default-prompt-templates.ts`)
- [x] `src/prompts/task-worktree-contract.ts`: system-prompt contract at session start — detached
      HEAD, `git checkout <base ref>` fails here by design, sibling worktrees belong to other
      tasks, and how to publish
- [x] `baseRef` threaded through `StartClineTaskSessionRequest` → `runtime-api` so the contract
      can name the branch
- [x] `src/workspace/base-branch-sync.ts` (+ `-git` / `-stash`): fast-forward the user's
      base-branch checkout after a push — local commits report `diverged` and stop, uncommitted
      edits survive either a plain fast-forward or a stash re-applied by commit SHA, and a
      conflicting re-apply keeps the stash and reports its ref
- [x] `workspace.syncBaseBranch` + `use-base-branch-autosync.ts`: once per (project, branch,
      behind count), including on project load where the runtime resolves the branch itself

## Future improvements
- [ ] Derive the settings sidebar entries and the section blocks from one ordered definition
      instead of two hand-maintained lists (a test currently guards the ordering invariant)
- [ ] Resolve task base refs against `origin/<baseRef>` (or warn) when the local branch is behind
      the remote: a stale local branch silently creates task worktrees on old commits
- [ ] Add a runtime-instance lock so two Kanban processes cannot share `~/.cline/kanban`
- [ ] Prune `~/.cline/kanban/task-worktree-state` records for permanently deleted cards
- [ ] Recover a broken worktree HEAD from `<gitCommonDir>/worktrees/<id>/HEAD` when the
      checkout's `.git` link is gone but the admin entry still exists
- [ ] Split `src/workspace/task-worktree.ts` (~860 lines) into creation, preservation and
      ignored-path mirroring modules
- [ ] Virtualize the Done column instead of incrementally mounting it
- [ ] Push per-project task counts as a small dedicated stream frame instead of rebuilding
      the whole `projects` array
- [ ] Move `detectGitRepositoryInfo` fully async (`spawn`) so it never blocks the loop
- [ ] Instrument render timings behind a debug flag (cards mounted, ms per render)
- [ ] Split `App.tsx` (1200+ lines), `board-card.tsx`, and `runtime-settings-dialog.tsx`
      (1300+ lines, one section block per settings surface) into smaller modules
- [ ] Split `cline-agent-chat-panel.tsx` (~450 lines) into layout + composer wiring pieces
- [ ] Extract the shared task settings cluster out of `task-create-dialog.tsx` and
      `task-inline-create-card.tsx` into one reusable component
- [ ] Let users reorder / hide action-row buttons
- [ ] Per-project (not just global) action prompt overrides — reuse the memory-defaults global
      default + project override mechanism
- [ ] Expose `kanban memory prompts` CLI subcommands for the global memory prompt defaults
- [ ] Prune consumed archive files older than N days — the turn-level feed keeps adding
      `~/.cline/kanban/workspaces/<id>/archive/*.jsonl` for tasks whose consolidation already ran
- [ ] Let the dialog undo a compaction (keep the pre-pass memory as a recoverable revision)
- [ ] Show a composer hint while the agent owns the turn ("Enter steers the running turn")
- [ ] Surface a steered reply in the transcript (a marker on the message the agent picked up
      mid-turn) instead of only showing it as a normal user message
- [ ] Split `src/cline-sdk/cline-task-session-service.ts` (~950 lines) into turn and
      lifecycle modules
- [ ] Split `src/workspace/task-worktree.ts` (~1000 lines): the ignored-path mirroring, the
      patch/state preservation and the staged rebuild are three separate concerns, and the
      linked-checkout hooks made it longer again
- [ ] Split the persisted-message hydration half out of
      `src/cline-sdk/cline-message-repository.ts` (~470 lines) into its own module
- [ ] Path fencing in `requestToolApproval` so a task cannot write outside its own worktree plus its
      granted checkouts (enforcement; the prompts and the contract are persuasion only). The allowed
      set is already computable at session start — `resolveLinkedCheckoutGrants`
- [ ] Give CLI agents the task-worktree contract too, as a prompt prefix — only the native
      Cline session gets a system prompt today
- [ ] Rebuild `lastStartRequestByTaskId` from the persisted session record so a restarted
      runtime can continue a rebound session instead of erroring


## Shipped — task worktree dependency provisioning

- [x] `src/workspace/ignored-paths.ts` discovers ignored roots with **both**
      `--exclude-per-directory=.gitignore` and `--exclude-standard`, so a repo that ignores
      `node_modules` in a global gitignore still mirrors it; it also classifies each root
      (dependency / build-output / file) and dedupes nested roots
- [x] `src/workspace/worktree-materializer.ts` provisions one root at a time:
      symlink → reflink → hardlink → bounded copy, reporting every skip instead of dropping it
- [x] `src/workspace/worktree-dependency-mirror.ts` + `managed-excludes.ts` mirror the base
      checkout into a task worktree, leave build outputs per-worktree, and keep the managed
      `.git/info/exclude` block listing the paths that are *currently* symlinked
- [x] `src/workspace/worktree-build-detection.ts` (renamed from `task-worktree-turbopack.ts`)
      clones Turbopack / Next dependency directories instead of symlinking them
- [x] `src/workspace/worktree-setup-command.ts` + `src/config/project-worktree-config.ts` add the
      opt-in per-project `worktreeSetupCommand`, with a suggestion derived from the base
      checkout's lockfiles when there is nothing to share
- [x] `src/core/runtime-logger.ts` — `reportRuntimeWarning` replaces `console.*` outside
      `src/cli.ts`, and the CLI installs the sink
- [x] `src/server/process-termination.ts` moved to `src/core/process-termination.ts`
- [x] `ensureTaskWorktreeIfDoesntExist` keeps the staging swap and now reports `mirroring` and
      `setup` on the response, so a provisioning failure reaches the composer warning

## Follow-ups — task worktree provisioning

- [ ] `worktree.reprovision` mutation + a "Re-provision dependencies" action on the task that
      re-runs mirroring and the configured setup command
- [ ] Structured dependency status per task (`linked` / `cloned` / `installing` / `missing`)
      instead of only the ensure-time warning
- [ ] Stream setup command output into the task terminal so a long install is observable
      instead of just timing out
- [ ] Offer a one-click "use suggested setup command" action when the warning reports that the
      base checkout has no dependencies (`detectWorktreeSetupCommand` already returns it)
- [ ] Optionally run the agent while provisioning is still in progress, gated by a setting
      (today the ensure waits for the setup command)


## Shipped — sidebar project ordering by name

- [x] `web-ui/src/utils/project-order.ts` — `sortProjectsByName`: alphabetical asc on the displayed
      `project.name` (the repo folder name), with `path` as the tiebreak for a name collision
- [x] `project-navigation-panel.tsx` — the expanded list and the collapsed rail both read the one
      sorted array; the panel no longer sorts by `path`, which grouped projects by parent directory
      and pushed a repo kept outside the usual workspace root to the top
- [x] Tests: `utils/project-order.test.ts` (name vs path order, tiebreak, no mutation) and a
      render-order assertion in `project-navigation-panel.test.tsx`

## Shipped — optimistic send (the user's turn lands before the runtime answers)

- [x] `web-ui/src/hooks/optimistic-user-messages.ts` — pure identity for a pending user bubble: a
      prefixed id, the trimmed text and the image ids the runtime will record, a content matcher
      (image ids for an attachment-only turn), settle-in-send-order, and the confirmed+pending
      composition
- [x] `web-ui/src/hooks/use-optimistic-user-messages.ts` — the React owner of that list
      (`begin` / `cancel` / `settle` / `clear`), so `useClineChatSession` keeps its lifecycle job
- [x] `use-cline-chat-session.ts` — inserts the bubble synchronously before the send callback,
      retires it when the stream or the mutation echoes the runtime's copy, drops it on `ok:false`
      / a throw / a history reload that does not contain it, clears it on a discarded chat, and
      skips `/clear` (`isClineClearSlashCommand` via the new `@runtime-cline-slash-commands` alias
      in `web-ui/tsconfig.json`, `vite.config.ts`, `vitest.config.ts`); new `isDispatching` flag
- [x] `use-cline-chat-panel-controller.ts` — empties the draft + persisted draft in the same tick
      and restores them when the send reached nothing; the thinking indicator now also covers a
      send in flight, because a cold start leaves the summary `idle`
- [x] `cline-agent-chat-panel.tsx` — attachments move with the message (cleared immediately,
      restored on failure)
- [x] Tests: `optimistic-user-messages.test.ts` (12), four session cases, two controller cases and
      a panel case; mutation-checked (removing the insert fails the session + controller + panel
      assertions, removing the instant clear fails three controller tests)
- [x] Docs: `AGENTS.md` (the three rules that keep the bubble honest), `STRUCTURE.md` (streaming
      invariants + the draft bullet)

## Future improvements — chat send path

- [ ] A failed send currently drops the bubble and puts the text back in the composer; consider a
      per-message `failed` affordance with Retry, which needs a transcript message state the
      runtime contract does not have
- [ ] `chatMessage === null` costs a full history reload to decide whether the turn exists; a
      `recordedMessageId` on the send response would make that check free
- [ ] The composer still awaits a pending model-settings save before dispatching, so the first send
      after a model switch is not instant; send the turn and apply the model change in parallel
      only if the runtime can guarantee the launch config it uses

## Shipped — tolerant land reports and a quiet internal retry

A `task_land` call was refused over a 206-character subtitle, the model retried the same line, and the
transcript showed a widget plus a `System / Retrying: 1 tool call(s) failed: [task_land] {json}` note
for a call that did no work. A land payload (including a failed one) could also be written as the
agent's own prose after the widget. All three came from the same rule — "the loop's internals are not
transcript content".

- [x] `task-land-report.ts` — section lengths are **soft**: kept verbatim up to `limit × 1.15`, then
      clamped at a word boundary with `…`. Only missing/empty/placeholder content is refused.
- [x] `src/cline-sdk/task-land-tool-input.ts` (new) — the schema (every limit documented), the parse,
      `resolveTaskLandToolInput` (ok | rejected) and `isTaskLandToolFailureNotice`. `task-land-tool.ts`
      re-exports it as the tool's public face and answers a rejection with
      `{ ok: false, outcome: "invalid_input" }` instead of throwing, so the `afterTool` hook marks it
      `isError` and the turn continues.
- [x] `cline-event-adapter.ts` — no row (`entry.suppressedToolCallIds`, set at `content_start`,
      released at `content_end`) and no "Retrying:" line for a `[task_land]` failure; the activity line
      reads "Retrying a tool call…".
- [x] `src/cline-sdk/cline-text-noise.ts` (new) — `shouldWriteAssistantText` rejects a whole text that
      is a serialized tool call or a `task_land` payload; applied at `assistant-message`,
      `content_end`, `run-finished`/`done` and hydration, with `clearActiveAssistantMessageContent`
      emptying a streamed reply that turns out to be a serialization.
- [x] `cline-message-repository.ts` — hydration makes the same suppression decision for persisted
      `tool_use` blocks, so a reload cannot resurrect the widget.
- [x] Tests: report tolerance/clamping, the invalid-input payload, the adapter's suppression (with a
      valid call and a non-Kanban tool failure as negative cases), the noise predicate, and the three
      hydration cases. Mutation-checked: tolerance 1.0, the `content_start` guard, the notice guard
      and the assistant-text guard each fail their own test when reverted.

## Shipped: turn guard (spend steps + repeated tool calls)

- [x] `src/turn-guard/` — settings (`turn-guard.json`, default on: $4 per step, 5 repeats), pure
      spend rules (next-step confirmation, never `spent + x`), pure repeat detector (window of 12
      tool calls, per-turn history on the entry) and one wording module for the activity line, the
      dialog and the refused-send error.
- [x] `src/core/task-spend.ts` — the one task total, shared with the cost pill through
      `@runtime-task-spend`.
- [x] Runtime — the spend trigger fires where the measured total moves (`handleTaskEvent` after a
      usage patch), the repeat trigger from the adapter's `content_start` callback; one
      `stopTurnForGuard` writes `pendingGuard` before the Pause-style abort and is latched so a turn
      cannot be aborted twice; `sendTaskSessionInput` refuses a new turn while the question is open;
      `confirmTaskGuard` raises the step (or resets the repeat window). `spendGuardStep` /
      `pendingGuard` ride the summary and are carried across a rebuild.
- [x] tRPC + Settings → Turn guard; the modal is mounted once in `App` and resumes with the ordinary
      Continue prompt after confirming; auto-continue skips a guarded task silently.
- [x] Tests: task-spend total, settings (incl. corrupt file), spend rules, repeat detector, and four
      service cases (stop on spend, confirm raises the step, refused send leaves the transcript,
      stop on a repeated call). Web: the dialog's two bodies, its actions and its busy state.
- [ ] Follow-ups: per-project thresholds; a spend-guard chip in the card corner (would extend
      `cornerReserveClass`); guard Kanban's own auxiliary calls (memory/auto-review); a per-task
      "raise limit" control in the composer.

## Shipped: turn guard — the whole call, waiting, and a way back to the confirm

- [x] `src/turn-guard/turn-guard-repeat.ts` — a call's identity is the **whole call** (`toolName` +
      sha256 of the canonical key-sorted input), not the truncated display summary that made five
      edits of one file (`editor` → `command path`) and five heredocs (`run_commands` → first line)
      look like one repeated step. `isWaitToolCall` exempts a `run_commands` poll (`sleep`) from the
      window; `repeatSignatureWindow(threshold)` derives the window (`max(12, 2 × threshold)`).
- [x] `turn-guard-settings.ts` — `repeatThreshold` default 5 → 10; Settings copy explains what
      "identical" now means and that waiting calls are never counted.
- [x] Runtime — one gate, `refuseTurnForGuard`, on **both** dispatch seams: `sendTaskSessionInput`
      and the launch turn in `startTaskSession` (a cold start used to dispatch past a pending guard,
      and the stale `pendingGuard` then disabled both triggers for that turn). Any started turn
      clears `pendingGuard`.
- [x] Web UI — `hooks/use-turn-guard-confirm.ts` (the one confirmation action),
      `components/detail-panels/turn-guard-pending-row.tsx` + `components/shared/turn-guard-sentence.tsx`
      (the same question and answer above the composer for the selected card; it replaces the red
      error row while a guard is pending), `use-pending-guard.ts` clears its dismissal when the
      selected card changes. `turn-guard-message.ts` names the affordance in every sentence.
- [x] Tests — signature identity (whole input, key order, label-only differences, heredocs), wait
      exemption, derived window, threshold default, cold-start refusal + confirm-then-start, adapter
      repeat-guard cases, the row, the dialog, the hook's dismissal reset, the panel's row.
- [ ] Follow-ups: a per-task "raise limit" control in the composer (the row asks the question now,
      but the step is still machine-wide); a Settings toggle for the wait exemption.

## Shipped — turn-end reactions for every project, not just the open one

Auto-review (fire the card's configured git action, then move the card on) and the base-branch
autosync both fired only for the project the browser had open, because the trigger lived in a
client hook: a card that landed in a background project stayed where it was and that project's
checkout stayed behind until someone opened it. Everything either reaction needed already ran
runtime-side (`task-review.ts` inside `task_land`, `workspace.syncBaseBranch`), so only the trigger
moved.

- [x] `src/auto-actions/review-auto-action.ts` (new) — the rule, pure: a landed card moves to Done
      for `commit` mode (the work is already pushed) and asks for its PR once for `pr` mode; a
      review with uncommitted work fires the card's git action once (`armedMode`), and a clean
      worktree after that action finishes the card. Keyed on the turn plus the landing
      (`reviewAutoActionKey`) so a re-emitted summary cannot act twice.
- [x] `src/auto-actions/task-auto-actions.ts` (new) — the service: reads the card from the board,
      probes the task worktree only when neither a land nor a clean report decides it, sends the
      action as one `act` turn (Cline chat, else PTY paste + Enter), and moves the card to Done
      with `trashTaskAndGetReadyLinkedTaskIds`, stopping its session and dropping its worktree.
      A send it cannot deliver is a `reportRuntimeWarning`, never silence.
- [x] `src/prompts/task-git-action-prompt.ts` (new) — the commit/PR prompt from the same Settings
      template the action row uses, with `{{base_ref}}` substitution; the runtime needed its own
      builder because no browser is involved.
- [x] `runtime-state-hub.ts` — subscribes to the hub's `onTaskSessionSummary` seam, called from
      `queueTaskSessionSummaryBroadcast` (the one funnel both session owners pass) behind a
      try/catch so a broken handler can never stop the board from broadcasting.
      `runtime-server.ts` binds the service there and disposes it with the workspace.
- [x] `src/workspace/base-branch-autosync.ts` (new) — `runBaseBranchAutosync`: fast-forward, settle
      Kanban's memory commits, rebase a memory-only divergence, and report in one sentence. A
      memory push Kanban gave up on is reported rather than rebased over.
- [x] `task-land.ts` — the post-push step is the ladder, seeded with `autoRebaseDivergedBranch` /
      `autoRebaseMemoryOnlyDivergence` from the runtime config, and its reconcile sentence rides the
      land's message so a background checkout change is observable.
- [x] `workspace.autosyncBaseBranch` (new endpoint) — the same ladder on demand, which is what the
      open project's hook now calls.
- [x] `useReviewAutoActions` deleted (with its test): a browser copy would double an agent turn.
      `use-base-branch-autosync` reduced to one `autosyncBaseBranch` call per (branch, behind count)
      plus reporting; it no longer reconciles, and the `⇅` control still owns the explicit actions
      and the hand-off dialog.
- [x] The service only acts on a turn this run watched settle: the first summary it sees for a task
      is adopted, so a review hydrated at startup is left for a human (the auto-continue rule).
- [x] Tests: the planner's whole rule table, the service end to end on a real board + worktree
      (landed card moves, disabled card does not, uncommitted review fires the action once even on a
      re-emit, PTY fallback, undeliverable action warns, home/shell ids ignored), the hub funnel
      (handler receives every summary, a throwing handler does not escape), the ladder (fast-forward,
      user divergence left alone, memory-only rebase, setting off, not-checked-out) and a land in a
      project whose checkout only carried memory. Mutation-checked: the landed→Done rule and the
      land's ladder each fail their own tests when reverted.

### Follow-ups

- The runtime move to Done does not start linked Backlog tasks that became ready (the browser path
  does). They stay in Backlog, visible, and can be started from the board.
- Cards in `in_progress` whose turn ends are still moved to Review by the browser
  (`use-board-interactions`). Only auto-review's own move is runtime-side; a background project's
  landed card therefore goes straight to Done when auto-review is on, and otherwise reports
  `awaiting_review` until its board is opened.

## Shipped — transcript edge fades

- [x] `hooks/use-bottom-stick.ts` — `hasMoreAbove` / `hasMoreBelow` share the existing scroll
      listener but read a 2 px `EDGE_EPSILON_PX`, because the 48 px stick threshold would hide the
      fade while a line was still hidden. `refreshEdges()` re-reads the edges only: it runs right
      after an asynchronous `scrollTo`, and re-deriving the pin there would read the old position and
      silently stop a transcript that was following.
- [x] `detail-panels/cline-transcript-edge-fades.tsx` (new) — 28 px gradient strips in the
      scroller's wrapper, `pointer-events-none`, `aria-hidden`, rendered before the jump controls so
      the changes toggle (`z-30`) and the `top-11` button keep their chrome. A gradient rather than a
      `mask-image` on the scroller, which would clip the scroller's own scrollbar.
- [x] The colour is `--transcript-edge-fade` (default `surface-0`); `project-navigation-panel.tsx`
      sets it to `surface-1` for the sidebar agent panel, whose transcript sits on that surface.
- [x] `detail-panels/cline-chat-message-list.tsx` — both branches render the fades and re-measure
      them on every content change, because a virtualized list grows and settles without a scroll
      event.
- [x] Tests: the epsilon split (`atTop` true while `hasMoreAbove` is also true), a transcript
      shorter than its viewport, `refreshEdges` leaving the pin alone, one fade per hidden edge, and
      none while the loading placeholder is up. Checked in Chrome: 28 px strips, `surface-0` /
      `surface-1` ramps resolve, click-through, and the toggle wins `elementFromPoint`.

### Follow-ups

- The fade height/strength (`h-7`, solid-at-edge to transparent) is one class pair and has not been
  tuned against a very dense transcript; shorten it to `h-6` if it ever reads as heavy.
- Horizontal edges stay out of scope: wide markdown tables scroll inside their own container
  (`cline-markdown-content.tsx`), so the transcript's own x-axis never overflows.

