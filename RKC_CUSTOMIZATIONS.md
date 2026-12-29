# RKC customizations

This repository is `cline/kanban` plus a maintained local fork. The running app is built from
`rkc-custom`; `upstream/main` is the reference we pull from and never push to. `AGENTS.md` holds the
rules, `STRUCTURE.md` the module map, and this file the fork's own inventory: what we added, where it
lives, what an agent is told, which state it writes, and where the upstream seams are.

Regenerate the block below with `npm run fork:map -- --write` after adding, renaming or deleting a file,
or after fetching upstream. `--check` fails when it is stale, `--added` / `--seams` print the raw lists,
and `KANBAN_FORK_BASE` maps against another ref. It carries file inventories only, never commit counts
or diff sizes, so ordinary work does not make it stale.

<!-- BEGIN FORK MAP -->

Base `upstream/main` (`98c73738`). Set `KANBAN_FORK_BASE` to map against another ref.

- **Added by the fork:** 610 files, 2 of them not committed yet.
- **Upstream files the fork touches:** 153 (3 renamed, 4 deleted).

### Added by the fork

| Area | Files |
| --- | --- |
| `test/runtime` | 130 |
| `web-ui/src/components` | 117 |
| `web-ui/src/hooks` | 48 |
| `src/workspace` | 42 |
| `src/memory` | 32 |
| `src/cline-sdk` | 31 |
| `web-ui/src/utils` | 24 |
| `src/time-tracking` | 21 |
| `src/auto-continue` | 17 |
| `web-ui/src/runtime` | 15 |
| `web-ui/src/stores` | 15 |
| `src/commands` | 12 |
| `src/security` | 12 |
| `src/core` | 9 |
| `src/trpc` | 7 |
| `docs` | 6 |
| `src/skills` | 6 |
| `src/usage` | 6 |
| `(repo root)` | 5 |
| `src/config` | 5 |
| `src/prompts` | 5 |
| `src/state` | 5 |
| `web-ui/src/agent-actions` | 5 |
| `src/auto-actions` | 4 |
| `src/turn-guard` | 4 |
| `src/server` | 3 |
| `.plan` | 2 |
| `src/fs` | 2 |
| `src/projects` | 2 |
| `src/queued-turn` | 2 |
| `src/terminal` | 2 |
| `test/integration` | 2 |
| `test/utilities` | 2 |
| `web-ui/src/state` | 2 |
| `web-ui/src/storage` | 2 |
| `.kanban` | 1 |
| `scripts` | 1 |
| `src/review` | 1 |
| `web-ui/src/git-actions` | 1 |
| `web-ui/src/prompts` | 1 |
| `web-ui/src/resize` | 1 |

### Upstream files the fork modifies (merge seams)

| Area | Files |
| --- | --- |
| `web-ui/src/components` | 29 |
| `web-ui/src/hooks` | 27 |
| `test/runtime` | 17 |
| `src/cline-sdk` | 11 |
| `web-ui/src/runtime` | 10 |
| `(repo root)` | 6 |
| `src/terminal` | 5 |
| `src/workspace` | 5 |
| `src/core` | 4 |
| `src/server` | 4 |
| `src/trpc` | 4 |
| `test/integration` | 4 |
| `web-ui/(root)` | 4 |
| `packages/desktop` | 3 |
| `docs` | 2 |
| `web-ui/src/(root)` | 2 |
| `web-ui/src/git-actions` | 2 |
| `man` | 1 |
| `scripts` | 1 |
| `src/(root)` | 1 |
| `src/commands` | 1 |
| `src/config` | 1 |
| `src/fs` | 1 |
| `src/prompts` | 1 |
| `src/state` | 1 |
| `web-ui/src/resize` | 1 |
| `web-ui/src/state` | 1 |
| `web-ui/src/storage` | 1 |
| `web-ui/src/terminal` | 1 |
| `web-ui/src/types` | 1 |
| `web-ui/src/utils` | 1 |

<details>
<summary>All 153 upstream files the fork touches</summary>

- `(repo root)`: `AGENTS.md`, `CHANGELOG.md`, `DEVELOPMENT.md`, `package-lock.json`, `package.json`, `README.md`
- `docs`: `docs/architecture.md`, `docs/README.md`
- `man`: `man/kanban.1`
- `packages/desktop`: `packages/desktop/package-lock.json`, `packages/desktop/package.json`, `packages/desktop/src/runtime-orchestrator.ts`
- `scripts`: `scripts/dogfood.mjs`
- `src/(root)`: `src/cli.ts`
- `src/cline-sdk`: `src/cline-sdk/cline-context-overflow-compaction.ts`, `src/cline-sdk/cline-event-adapter.ts`, `src/cline-sdk/cline-message-repository.ts`, `src/cline-sdk/cline-provider-service.ts`, `src/cline-sdk/cline-runtime-logger.ts`, `src/cline-sdk/cline-session-runtime.ts`, `src/cline-sdk/cline-session-state.ts`, `src/cline-sdk/cline-task-session-service.ts`, `src/cline-sdk/cline-tool-call-display.ts`, `src/cline-sdk/sdk-provider-boundary.ts`, `src/cline-sdk/sdk-runtime-boundary.ts`
- `src/commands`: `src/commands/task.ts`
- `src/config`: `src/config/runtime-config.ts`
- `src/core`: `src/core/api-contract.ts`, `src/core/api-validation.ts`, `src/core/process-termination.ts`, `src/core/task-board-mutations.ts`
- `src/fs`: `src/fs/locked-file-system.ts`
- `src/prompts`: `src/prompts/append-system-prompt.ts`
- `src/server`: `src/server/runtime-server.ts`, `src/server/runtime-state-hub.ts`, `src/server/shutdown-coordinator.ts`, `src/server/workspace-registry.ts`
- `src/state`: `src/state/workspace-state.ts`
- `src/terminal`: `src/terminal/agent-registry.ts`, `src/terminal/agent-session-adapters.ts`, `src/terminal/claude-workspace-trust.ts`, `src/terminal/session-manager.ts`, `src/terminal/task-image-prompt.ts`
- `src/trpc`: `src/trpc/app-router.ts`, `src/trpc/projects-api.ts`, `src/trpc/runtime-api.ts`, `src/trpc/workspace-api.ts`
- `src/workspace`: `src/workspace/git-sync.ts`, `src/workspace/git-utils.ts`, `src/workspace/task-worktree.ts`, `src/workspace/turn-checkpoints.ts`, `src/workspace/worktree-build-detection.ts`
- `test/integration`: `test/integration/runtime-state-stream.integration.test.ts`, `test/integration/shutdown-coordinator.integration.test.ts`, `test/integration/task-worktree.integration.test.ts`, `test/integration/workspace-state.integration.test.ts`
- `test/runtime`: `test/runtime/api-validation.test.ts`, `test/runtime/cline-sdk/cline-event-adapter.test.ts`, `test/runtime/cline-sdk/cline-message-repository.test.ts`, `test/runtime/cline-sdk/cline-session-runtime.test.ts`, `test/runtime/cline-sdk/cline-task-session-service.test.ts`, `test/runtime/config/runtime-config.test.ts`, `test/runtime/graceful-shutdown.test.ts`, `test/runtime/locked-file-system.test.ts`, `test/runtime/process-termination.test.ts`, `test/runtime/task-worktree-mirroring.test.ts`, `test/runtime/task-worktree.test.ts`, `test/runtime/terminal/agent-registry.test.ts`, `test/runtime/terminal/agent-session-adapters.test.ts`, `test/runtime/terminal/session-manager.test.ts`, `test/runtime/trpc/projects-api.test.ts`, `test/runtime/trpc/runtime-api.test.ts`, `test/runtime/worktree-build-detection.test.ts`
- `web-ui/(root)`: `web-ui/tsconfig.json`, `web-ui/vite.config.ts`, `web-ui/vitest.config.ts`, `web-ui/vitest.setup.ts`
- `web-ui/src/(root)`: `web-ui/src/App.tsx`, `web-ui/src/main.tsx`
- `web-ui/src/components`: `web-ui/src/components/app-toaster.ts`, `web-ui/src/components/board-card.test.tsx`, `web-ui/src/components/board-card.tsx`, `web-ui/src/components/board-column.tsx`, `web-ui/src/components/card-detail-view.test.tsx`, `web-ui/src/components/card-detail-view.tsx`, `web-ui/src/components/detail-panels/agent-terminal-panel.tsx`, `web-ui/src/components/detail-panels/cline-agent-chat-panel.test.tsx`, `web-ui/src/components/detail-panels/cline-agent-chat-panel.tsx`, `web-ui/src/components/detail-panels/cline-chat-composer.tsx`, `web-ui/src/components/detail-panels/cline-chat-message-item.tsx`, `web-ui/src/components/detail-panels/cline-chat-model-selector.test.tsx`, `web-ui/src/components/detail-panels/cline-chat-model-selector.tsx`, `web-ui/src/components/detail-panels/cline-markdown-content.tsx`, `web-ui/src/components/detail-panels/cline-thinking-indicator.tsx`, `web-ui/src/components/detail-panels/column-context-panel.test.tsx`, `web-ui/src/components/detail-panels/column-context-panel.tsx`, `web-ui/src/components/kanban-board.tsx`, `web-ui/src/components/project-navigation-panel.test.tsx`, `web-ui/src/components/project-navigation-panel.tsx`, `web-ui/src/components/runtime-settings-dialog.test.tsx`, `web-ui/src/components/runtime-settings-dialog.tsx`, `web-ui/src/components/task-create-dialog.tsx`, `web-ui/src/components/task-image-strip.tsx`, `web-ui/src/components/task-inline-create-card.tsx`, `web-ui/src/components/task-prompt-composer.tsx`, `web-ui/src/components/top-bar.test.tsx`, `web-ui/src/components/top-bar.tsx`, `web-ui/src/components/ui/button.tsx`
- `web-ui/src/git-actions`: `web-ui/src/git-actions/build-task-git-action-prompt.test.ts`, `web-ui/src/git-actions/build-task-git-action-prompt.ts`
- `web-ui/src/hooks`: `web-ui/src/hooks/app-utils.tsx`, `web-ui/src/hooks/use-board-interactions.test.tsx`, `web-ui/src/hooks/use-board-interactions.ts`, `web-ui/src/hooks/use-cline-chat-panel-controller.test.tsx`, `web-ui/src/hooks/use-cline-chat-panel-controller.ts`, `web-ui/src/hooks/use-cline-chat-runtime-actions.ts`, `web-ui/src/hooks/use-cline-chat-session.test.tsx`, `web-ui/src/hooks/use-cline-chat-session.ts`, `web-ui/src/hooks/use-git-actions.test.tsx`, `web-ui/src/hooks/use-git-actions.ts`, `web-ui/src/hooks/use-home-agent-session.test.tsx`, `web-ui/src/hooks/use-home-sidebar-agent-panel.tsx`, `web-ui/src/hooks/use-linked-backlog-task-actions.test.tsx`, `web-ui/src/hooks/use-linked-backlog-task-actions.ts`, `web-ui/src/hooks/use-project-navigation.ts`, `web-ui/src/hooks/use-project-ui-state.test.tsx`, `web-ui/src/hooks/use-review-auto-actions.test.tsx`, `web-ui/src/hooks/use-review-auto-actions.ts`, `web-ui/src/hooks/use-runtime-settings-cline-controller.test.tsx`, `web-ui/src/hooks/use-startup-onboarding.test.tsx`, `web-ui/src/hooks/use-task-branch-options.ts`, `web-ui/src/hooks/use-task-editor.test.tsx`, `web-ui/src/hooks/use-task-editor.ts`, `web-ui/src/hooks/use-task-sessions.ts`, `web-ui/src/hooks/use-terminal-panels.ts`, `web-ui/src/hooks/use-workspace-sync.test.tsx`, `web-ui/src/hooks/use-workspace-sync.ts`
- `web-ui/src/resize`: `web-ui/src/resize/use-card-detail-layout.ts`
- `web-ui/src/runtime`: `web-ui/src/runtime/native-agent.test.ts`, `web-ui/src/runtime/native-agent.ts`, `web-ui/src/runtime/runtime-config-query.ts`, `web-ui/src/runtime/use-runtime-config.test.tsx`, `web-ui/src/runtime/use-runtime-config.ts`, `web-ui/src/runtime/use-runtime-project-config.test.tsx`, `web-ui/src/runtime/use-runtime-project-config.ts`, `web-ui/src/runtime/use-runtime-state-stream.ts`, `web-ui/src/runtime/use-runtime-workspace-changes.test.tsx`, `web-ui/src/runtime/use-runtime-workspace-changes.ts`
- `web-ui/src/state`: `web-ui/src/state/board-state.ts`
- `web-ui/src/storage`: `web-ui/src/storage/local-storage-store.ts`
- `web-ui/src/terminal`: `web-ui/src/terminal/terminal-input.ts`
- `web-ui/src/types`: `web-ui/src/types/board.ts`
- `web-ui/src/utils`: `web-ui/src/utils/task-prompt.ts`

</details>

<!-- END FORK MAP -->

## How to read the fork

- Fork-only code is ordinary modules inside the existing area folders (`src/memory/`, `src/workspace/`,
  `web-ui/src/…`). There is no `src/rkc/` namespace and no fork-only build step: the fork *is* the
  repository, so `npm run build` / `npm run web:build` produce the same artifacts as upstream.
- A **seam** is fork code that lives in an upstream-owned file — `src/core/api-contract.ts`,
  `src/trpc/app-router.ts`, `src/cline-sdk/cline-event-adapter.ts`,
  `src/cline-sdk/cline-task-session-service.ts`, `src/config/runtime-config.ts`,
  `web-ui/src/components/runtime-settings-dialog.tsx`. Seams are where an upstream pull conflicts;
  the full list is the generated block above.
- Every change prepends an entry to `CHANGELOG-RKC.md`. A new file or area also updates `STRUCTURE.md`
  and, when it is a durable fact, this file.

## Feature areas

| Area | What it adds | Where it lives | Entry points | Notes / defaults |
| --- | --- | --- | --- | --- |
| Task status protocol + auto-continue | `GIT_STATUS:` / `KANBAN_STATUS:` trailer parsed once per turn; a `partial` turn can be nudged | `src/auto-continue/`, `src/cline-sdk/cline-event-adapter.ts` | prompt block in `runtime.startTaskSession`; `runtime.evaluateAutoContinue`; badge on card + composer | auto-continue **off**; judge on when enabled; nudge budget 3; per-task veto on the summary |
| Turn guard | stops a turn when the task's spend reaches a step, or when the agent repeats the same tool call, then asks before continuing | `src/turn-guard/`, `web-ui/src/components/turn-guard-dialog.tsx`, `web-ui/src/components/detail-panels/turn-guard-pending-row.tsx` | `runtime.getTurnGuardSettings` / `saveTurnGuardSettings` / `confirmTaskGuard`; Settings → Turn guard; dialog + row above the composer | spend guard on, $4 step; repeat threshold 10 (`sleep` polls never count; identity is the whole call); the question is gated on sends *and* cold starts; auto-continue skips a guarded task |
| Queued turn | one composer message armed for the end of the agent's turn, whichever card is open | `src/queued-turn/`, `web-ui/src/hooks/use-queued-turn.ts` | `runtime.setQueuedTurn`; Queue/Unqueue button in the composer | the arm lives on the runtime and is never persisted (only `summary.queuedTurnAt`); Pause, abort, stop, `/clear` and a restart drop it |
| Land pipeline | commits the worktree, integrates `origin/<base>`, pushes, fast-forwards the checkout; a conflicted rebase stays paused and resumable | `src/workspace/task-land*.ts` (12 modules), `src/cline-sdk/task-land-tool.ts`, `task-land-completion.ts` | `task_land` tool; `kanban task land [--status\|--abort\|--branch\|--message]`; `runtime.landTask`; transcript widget | task worktree is rebased, the user's checkout never is; per-repo queue + `kanban-task-land.lock`; commits run repo hooks (no `--no-verify`) |
| Auto-review (card action) | a finished card finishes itself: the card's configured git action runs once, then the card moves to Done | `src/auto-actions/`, `src/prompts/task-git-action-prompt.ts` | session-summary seam in `runtime-state-hub.ts`; no Settings toggle; policy per card (`autoReviewEnabled` / `autoReviewMode`) | off per card; a successful land is the arming fact; a turn nobody watched run is adopted, never acted on |
| Auto-review | deterministic, model-free review of a landed commit | `src/review/task-review.ts` | card pill for a non-`ok` verdict | runs on every land; `.only` is the only `fail` |
| Task worktrees | lossless rebuild (staging swap + patch/HEAD restore), ignored-path provisioning, turn checkpoints | `src/workspace/task-worktree*.ts`, `worktree-*.ts`, `ignored-paths.ts`, `turn-checkpoints.ts` | `workspace.ensureWorktree`; session start/resume | rebuild only when the probe proves the directory unusable; the notice is toasted |
| Linked projects + granted checkouts | a project relation, per-task checkout grants, publishing a checkout's work | `src/workspace/linked-*.ts`, `project-links/`, `task-linked-checkouts/` | Linked projects dialog; `kanban workspace links\|link\|checkouts`; `workspace.getLinkedCheckouts` | nothing is linked or granted by default; the CLI demands `--user-approved` |
| Handoffs | a follow-up task in another project, linked back, optionally auto-started | `src/workspace/task-handoffs.ts`, `task-handoff-status.ts`, `src/cline-sdk/task-handoff-tool.ts`, `src/commands/task-handoff.ts` | `task_handoff` tool; `kanban task handoff`; transcript widget | auto-start **on**, max 4 per call; brief must fill six sections or nothing is created |
| Project creation | `kanban project create` under one configured location | `src/projects/`, `projects.add` with `createIfMissing` | `kanban project create`; Settings → General → New projects | refuses nesting, Kanban worktrees and the state dir; bare name resolves under the location |
| Project memory | `.kanban/memory.md` injected into sessions, consolidated from the raw archive, committed automatically | `src/memory/project-memory-*`, `session-memory-injection.ts` | brain button → Project memory dialog; `kanban memory …`; `memory.*` | enabled; 16 KB budget; commits tagged `[UPD]` and squashed while unpushed |
| Global memory | machine-wide project table, notes, shorthands, and a distill-to-`.clinerules` proposal | `src/memory/global-memory-*` | Settings → Memory; `kanban memory global\|alias` | enabled; 8 KB budget; the rules write is an explicit UI action |
| Archive housekeeping | append-only raw history, sealed per-task files, digest, age prune | `src/memory/project-memory-archive*` | Settings → Memory; `kanban memory archive` | only whole sealed files are deleted; watermarks are dropped when a file is digested |
| Time tracking | agent, focused-user, inferred between-turn and estimated pre/post time per task; invoice-style report | `src/time-tracking/`, `src/trpc/time-tracking-api.ts`, `web-ui/src/components/shared/task-time-section.tsx` | card time dialog; `timeTracking.*`; `time_tracking_report` tool | records are machine-local evidence; buckets are never summed into one figure |
| Base-branch sync + reconcile | fetch and fast-forward the checkout, memory-only reconcile, agent-assisted divergence reconcile | `src/workspace/base-branch-*.ts`, `memory-safe-checkout.ts`, `memory-only-push.ts` | top-bar `⇅` control; `workspace.syncBaseBranch` / `reconcileBaseBranch` / `prepare…` / `land…` | autosync on; moving local commits is always an explicit user action |
| Context compaction | SDK presets plus Kanban's measured pre-flight guard, and a manual Compact with honest outcomes | `src/cline-sdk/cline-compaction-*.ts`, `cline-history-compaction.ts`, `compaction-tuning.ts` | Settings → Context; composer Compact button; `runtime.compactTaskSession` | prompt budget = window − `min(maxTokens, 32 000)`; a compaction is never decided by an estimate alone |
| Native chat transcript | coalesced streamed deltas, virtualized list, stick-to-bottom, copy, jump controls, loading placeholder, per-task drafts, reconnect grace, byte-bounded transcript cache | `web-ui/src/hooks/use-cline-chat-*`, `stores/chat-message-store.ts`, `stores/transcript-cache-store.ts`, `hooks/use-bottom-stick.ts`, `storage/composer-draft-store.ts` | chat panel; `Settings → Appearance` (cache budget, `kanban.transcript-cache-budget-mb`) | full history comes from `getTaskChatMessages` on demand; the cache only shortcuts that read and is invalidated by a cleared chat, a reload and a project switch |
| Conversation prongs | fork a transcript at any user turn, switch between prongs, prune a turn and its tail | `src/cline-sdk/task-prongs.ts`, `cline-chat-fork.ts` | `runtime.forkTaskChatSession` / `switchTaskChatProng` / `pruneTaskChatSession`; the user bubble's pencil/scissors; the `‹ 2 / 3 ›` switcher | a prong replays into a fresh SDK session; nothing in the SDK's own history is rewritten |
| Usage accounting | machine-wide per-request ledger: spend today/this week, weighted tok/s per provider × model, per project | `src/usage/`, `web-ui/src/components/usage-dialog.tsx` | `usage.getOverview`; top-bar spend pill; Usage dialog | `~/.cline/kanban/usage/<YYYY-MM>.json`; an unpriced request is counted, never shown as `$0.00` |
| Composer telemetry | task cost pill, context meter, measured tok/s (and task average), model picker, nudge badge | `web-ui/src/components/detail-panels/cline-meter-box.tsx`, `web-ui/src/utils/task-cost.ts`, `src/cline-sdk/cline-generation-rate.ts` | composer footer | tok/s is opt-in and off by default; every surface reads the session summary |
| Sidebar + board | live per-project running counts, dismissible support cards, alphabetical project order, lazily mounted card sections | `src/server/running-task-tracker.ts`, `src/core/running-task-session.ts`, `web-ui/src/components/project-navigation-panel.tsx` | sidebar + header | counts are stamped runtime-side onto the global `projects_updated` frame |
| Workspace state size | settled session summaries are persisted projected, dead entries are pruned, card images live in a content-addressed store instead of `board.json` | `src/state/session-summary-projection.ts`, `session-prune.ts`, `card-image-store.ts`, `card-image-migration.ts`, `src/core/task-image.ts` | `maintainWorkspaceState` / `runWorkspaceStateMaintenance` at registry startup; `GET /api/card-images/<ref>` | settled prose bounded to 160 chars; dead entries pruned after 14 days (`KANBAN_SESSION_PRUNE_RETENTION_DAYS`); store at `~/.cline/kanban/card-images` (`KANBAN_CARD_IMAGE_STORE_DIR`) |
| Provider failures | unwraps the provider's real message instead of echoing the wrapper, and never writes it as assistant prose | `src/cline-sdk/cline-provider-error.ts`, `cline-provider-failure-message.ts` | chat error row; `summary.warningMessage` | detail bounded to 2 000 characters |
| Secrets | logical secret names resolved through an external store (Bitwarden Secrets Manager, OS keychain, 1Password, env); agent sessions scoped; credentials redacted from logs | `src/security/secrets/` (12 modules), `src/trpc/secrets-api.ts`, `web-ui/src/components/shared/secrets-section.tsx` | Settings → Secrets; `secrets.*`; `resolveSecret` / `readCachedSecret` for call sites | bindings only in `secrets.json` (0600); binding → env fallback; cache 5 min values / 30 s misses; deny list on agent sessions, `KANBAN_SESSION_ENV_KEEP_SECRETS=1` to disable |
| CLI additions | `task land\|status\|start\|handoff\|link`, `project create`, `workspace links\|link\|checkouts`, `memory` | `src/commands/memory*.ts`, `project.ts`, `workspace*.ts`, `task-handoff.ts`, `task.ts` | `kanban …` | `man/kanban.1` documents upstream commands only |

## Prompt surfaces

Everything below reaches an agent automatically. Change the text where it is owned, not at a call site.

| Surface | Rendered by | Injected when |
| --- | --- | --- |
| Task status protocol block (`GIT_STATUS:` / `KANBAN_STATUS:`, placeholders only) | `src/auto-continue/task-status-marker.ts` | prepended to the task prompt in `runtime.startTaskSession` |
| Worktree contract (git rules by effect, perimeter, handoff/link commands) | `src/prompts/task-worktree-contract.ts` | system prompt at task-session start |
| Plan-mode preamble | `src/prompts/plan-mode-prompt.ts` | native Cline and Kiro sessions started in plan mode |
| Project memory block | `src/memory/project-memory-injection.ts` | session start, ≤ 16 KB, from `<repo>/.kanban/memory.md` |
| Global memory block | `src/memory/global-memory-injection.ts` | session start, ≤ 8 KB, from `~/.cline/kanban/global-memory.md` |
| Action prompts (commit, PR, project memory, `.clinerules`, feature branch) | defaults in `src/config/runtime-config.ts`, editable in Settings → Action Prompts | when the user presses the action |
| Time-tracking report prompt | `src/time-tracking/time-tracking-prompt.ts` | `timeTracking.finalize` |

## Machine-local state

Everything here lives outside any repository except the two committed memory files. None of these
files carries a `schemaVersion`; a shape change has to keep reading older files.

| Path | Holds | Module |
| --- | --- | --- |
| `~/.cline/kanban/workspaces/index.json` | registered projects (id, path) | `src/state/workspace-state.ts` |
| `<repo>/.kanban/board.json`, `sessions.json`, `meta.json` | board, session summaries | `src/state/workspace-state.ts` |
| `<repo>/.kanban/config.json`, `memory.md` | per-project overrides and memory — **committed** | `src/memory/project-memory-*` |
| `~/.cline/kanban/config.json` | runtime config (providers, defaults, action prompts) | `src/config/runtime-config.ts` |
| `~/.cline/kanban/compaction.json` | hand-edited compaction tuning (no UI) | `src/cline-sdk/compaction-tuning.ts` |
| `~/.cline/kanban/auto-continue.json` | auto-continue settings + keys | `src/auto-continue/auto-continue-settings.ts` |
| `~/.cline/kanban/turn-guard.json` | turn-guard spend step and repeat threshold | `src/turn-guard/turn-guard-settings.ts` |
| `~/.cline/kanban/usage/<YYYY-MM>.json` | per-request spend, tokens and rate ledger (one file per month) | `src/usage/usage-store.ts` |
| `~/.cline/kanban/time-tracking.json`, `time-tracking/<project>-<hash>.json` | settings; per-project records, reports and publish receipts | `src/time-tracking/` |
| `~/.cline/kanban/zoho-sprints.json` | Zoho OAuth client id/secret, tokens, team and Sprints user (chmod 600) | `src/time-tracking/zoho-sprints/zoho-sprints-settings.ts` |
| `~/.cline/kanban/zoho-sprints-mappings.json` | Kanban project → Zoho project, task → Zoho item | `src/time-tracking/zoho-sprints/zoho-sprints-mappings.ts` |
| `~/.cline/kanban/global-memory.md`, `global-memory.json`, `global-memory-state.json` | machine notes; settings; consolidation watermarks | `src/memory/global-memory-*` |
| `~/.cline/kanban/memory-defaults.json`, `archive-policy.json` | global prompt defaults; archive retention | `src/memory/project-memory-settings.ts`, `project-memory-archive-policy.ts` |
| `~/.cline/kanban/workspaces/<id>/archive/*.jsonl`, `archive-state.json` | raw history (a pass never deletes its input) and per-task read watermarks | `src/memory/project-memory-archive*` |
| `~/.cline/kanban/project-links/<workspaceId>.json` | linked project ids + handoff policy | `src/workspace/linked-project-links.ts`, `linked-project-handoff-settings.ts` |
| `~/.cline/kanban/task-linked-checkouts/<task>.json` | per-task checkout grants | `src/workspace/linked-checkout-optins.ts` |
| `~/.cline/kanban/new-projects.json` | where `project create` may write | `src/projects/new-project-settings.ts` |
| `~/.cline/kanban/task-worktree-state/`, `trashed-task-patches/`, `linked-checkout-patches/` | what a worktree rebuild restores | `src/workspace/task-worktree-state.ts`, `worktree-patch.ts` |
| `~/.cline/kanban/task-land-results/` | last land result per task (`--status`) | `src/workspace/task-land-result-store.ts` |
| `~/.cline/kanban/card-images/<sha256>.<ext>` | card image bytes, content-addressed and machine-wide (a board stores only the key) | `src/state/card-image-store.ts` |
| `~/.cline/kanban/reconcile-worktrees/`, `task-handoffs/` | divergence reconcile scratch space; cross-project edges | `src/workspace/base-branch-reconcile-worktree.ts`, `task-handoffs.ts` |
| `~/.cline/kanban/secrets.json` | credential **bindings** only (provider + reference, mode `0600`, `schemaVersion`) | `src/security/secrets/secret-settings.ts` |
| `~/.cline/kanban/task-secret-grants/<task>.json` | which secrets one task's agent may redeem | `src/security/secrets/task-secret-grants.ts` |

## Security posture

How the fork is reachable and what it can do — read before widening any surface.

- **The passcode gate is remote-mode only.** `src/server/runtime-server.ts` protects `/api/*` when
  `isRemoteMode && isPasscodeEnabled()`; in local mode the HTTP API is unauthenticated, so anything the
  runtime can do is reachable by any local process — including a shell inside a task worktree.
- **The agent's filesystem perimeter is instruction, not enforcement; its credential perimeter is
  enforced.** The worktree perimeter in `src/prompts/task-worktree-contract.ts` is a rule the agent is
  asked to follow — no OS or process boundary backs it (`docs/fork/sandbox-runbook.md` is the plan for
  that). What *is* enforced is what the process can read: an agent session is built without Kanban's
  own credentials and with only the task's granted secrets (`src/security/secrets/session-secret-env.ts`).
  The fork widened what the file rule protects: 53 of the router's 110 procedures are fork additions,
  covering land/push, branch reconcile, project creation, `.clinerules` writes and worktree deletion.
- **Credentials are bindings, not values.** `settings.json`-style files never hold a key: the one
  secret-bearing surface the fork still accepts is `auto-continue.json`'s legacy
  `openRouterApiKey` / `typeSafeApiKey`, kept for installs that predate bindings. Redaction runs over
  every log payload (`secret-redaction.ts` inside `cline-log-serializer.ts`), so a provider error body
  cannot print a key. The runtime holds exactly one vault credential of its own — the `bws` access
  token — and it is on the session deny list.
- **`--user-approved` records intent, it does not verify it.** `kanban workspace link` and
  `kanban workspace checkouts grant` accept the flag from any caller.
- **Tools run inside the runtime with real consequences.** `task_land` commits, integrates, pushes and
  fast-forwards a checkout; `task_handoff` creates tasks and can auto-start up to four agent sessions;
  `time_tracking_report` writes a stored report. A landing also runs the repository's own git hooks
  from the task branch, under the user's account.
- **Memory is model-written text that becomes system prompt.** Archive → consolidation →
  `.kanban/memory.md` / `global-memory.md` → session start, with no "data, not instructions" framing.
  `appendRulesToClineRules` writes a committed `.clinerules` and is reachable only from the UI.
- **Global memory advertises every registered project path** to every session, in every repository.

## Adding to the fork

1. **Contract** — request/response schemas live in `src/core/api-contract.ts` (the largest seam).
2. **Runtime module** — new behaviour gets its own module in the area folder, with pure helpers split
   out; nothing outside `src/cline-sdk/sdk-*-boundary.ts` may import `@clinebot/*`.
3. **tRPC** — a `workspaceProcedure` for anything board- or worktree-scoped; a plain `t.procedure` only
   for machine-wide settings.
4. **Web UI** — a query module in `web-ui/src/runtime/`, then a hook, then components. Runtime values
   are imported only through aliases declared in `web-ui/tsconfig.json`, `vite.config.ts` **and**
   `vitest.config.ts`.
5. **CLI** — only when an agent has to drive it; add the verb and the guard test that names it in the
   worktree contract.
6. **Docs** — `CHANGELOG-RKC.md` under `## Unreleased`, `STRUCTURE.md` for a new file or area, this file
   for a new area / state file / prompt surface. Then `npm run fork:map -- --write`.

## Reading the history

The branch carries roughly twice as many automatic memory commits as real changes, so the raw log is
unreadable. The real changes:

```bash
git log --oneline --no-merges --invert-grep --grep='update project memory' upstream/main..HEAD
```

`[UPD] update project memory` commits are Kanban's own bookkeeping: generated, squashed while unpushed,
and never a description of the work.

## See also

- [`AGENTS.md`](./AGENTS.md) — the rules that keep the fork working.
- [`STRUCTURE.md`](./STRUCTURE.md) — module-by-module map of the runtime and web UI.
- [`CHANGELOG-RKC.md`](./CHANGELOG-RKC.md) — what changed, newest first.
- [`TODO.md`](./TODO.md) — open work and known follow-ups.
- [`docs/README.md`](./docs/README.md) — engineering docs index, including the upstream limitations.
