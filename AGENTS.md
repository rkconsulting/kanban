This file captures tribal knowledge-the nuanced, non-obvious patterns that make the difference between a quick fix and hours of debugging.
When to add to this file:
- User had to intervene, correct, or hand-hold
- Multiple back-and-forth attempts were needed to get something working
- You discovered something that required reading many files to understand
- A change touched files you wouldn't have guessed
- Something worked differently than you expected
- User explicitly asks to add something
Proactively suggest additions when any of the above happen-don't wait to be asked.
What NOT to add: Stuff you can figure out from reading a few files, obvious patterns, or standard practices. This file should be high-signal, not comprehensive.

---

TypeScript principles
- No any types unless absolutely necessary.
- Check node_modules for external API type definitions instead of guessing.
- Prefer SDK-provided types, schemas, helpers, and model metadata over local redefinitions. For things like Cline SDK reasoning settings, use the SDK's source of truth whenever possible instead of recreating unions, support checks, or shapes in Kanban.
- NEVER use inline imports. No await import("./foo.js"), no import("pkg").Type in type positions, and no dynamic imports for types. Always use standard top-level imports.
- NEVER remove or downgrade code to fix type errors from outdated dependencies. Upgrade the dependency instead.

Code quality
- Write production-quality code, not prototypes
- Break components into small, single-responsibility files. 
- Extract shared logic into hooks and utilities. 
- Prioritize maintainability and clean architecture over speed. 
- Follow DRY principles and maintain clean architecture with clear separation of concerns.
- In `web-ui`, prefer `react-use` hooks (via `@/kanban/utils/react-use`) whenever possible
- Before adding custom utility code, evaluate whether a well-maintained third-party package can reduce complexity and long-term maintenance cost.

Architecture opinions
- Avoid thin shell wrappers that only forward props or relocate JSX for a single call site.
- Prefer extracting domain logic (state, effects, async orchestration) over presentation-only pass-through layers.
- Do not optimize for line count alone. Optimize for codebase navigability and clarity.

Git guardrails
- NEVER commit unless user asks.

GitHub issues
When reading issues:
- Always read all comments on the issue.
- Use this command to get everything in one call:
  gh issue view <number> --json title,body,comments,labels,state

When closing issues via commit:
- Include fixes #<number> or closes #<number> in the commit message. This automatically closes the issue when the commit is merged.

web-ui Stack
- Kanban web-ui uses Tailwind CSS v4 for styling, Radix UI for accessible headless primitives, and Lucide React for icons.
- Custom UI primitives live in `src/components/ui/` (button, dialog, tooltip, kbd, spinner, cn utility).
- Toast notifications use `sonner`. Import `{ toast }` from `"sonner"` or use `showAppToast` from `@/components/app-toaster`.

Styling mental model
- Use Tailwind utility classes as the primary styling system. Prefer `className` over inline `style={{}}`.
- Prefer Tailwind classes over adding custom CSS in `globals.css` when possible. Conditional Tailwind classes via `cn()` are better than CSS overrides for state-driven styling (e.g. selected/active variants). Reserve `globals.css` for things Tailwind can't express: complex selectors (sibling combinators, attribute selectors), app-level layout glue, or styles that genuinely need to cascade.
- Only use inline `style={{}}` for truly dynamic values (colors from props/variables, computed positions from drag-and-drop, runtime-dependent dimensions).
- The design system tokens are defined in `globals.css` inside `@theme { ... }`. Use Tailwind utilities that reference them: `bg-surface-0`, `text-text-primary`, `border-border`, etc.

Design tokens (defined in globals.css @theme)
- Surface hierarchy: `surface-0` (#1F2428, app bg / columns), `surface-1` (#24292E, navbar / project col / raised), `surface-2` (#2D3339, cards/inputs), `surface-3` (#353C43, hover), `surface-4` (#3E464E, pressed/scrollbars)
- Borders: `border` (#30363D, default), `border-bright` (#444C56, more visible), `border-focus` (#0084FF, focus rings)
- Text: `text-primary` (#E6EDF3), `text-secondary` (#8B949E), `text-tertiary` (#6E7681)
- Accent: `accent` (#0084FF), `accent-hover` (#339DFF)
- Status: `status-blue` (#4C9AFF), `status-green` (#3FB950), `status-orange` (#D29922), `status-red` (#F85149), `status-purple` (#A371F7), `status-gold` (#D4A72C)
- Border radius: `rounded-sm` (4px), `rounded-md` (6px), `rounded-lg` (8px), `rounded-xl` (12px)

UI primitives (src/components/ui/)
- `Button` from `@/components/ui/button`: `variant="default"|"primary"|"danger"|"ghost"`, `size="sm"|"md"`, `icon={<LucideIcon />}`, `fill`, children for text content.
- `Dialog`, `DialogHeader`, `DialogBody`, `DialogFooter` from `@/components/ui/dialog`: For modals. `DialogHeader` takes a `title` string.
- `AlertDialog`, `AlertDialogTitle`, `AlertDialogDescription`, `AlertDialogAction`, `AlertDialogCancel` from `@/components/ui/dialog`: For destructive confirmations.
- `Tooltip` from `@/components/ui/tooltip`: `<Tooltip content="text"><trigger/></Tooltip>`.
- `Spinner` from `@/components/ui/spinner`: `size` (number), `className`.
- `Kbd` from `@/components/ui/kbd`: Keyboard shortcut display.
- `cn` from `@/components/ui/cn`: Utility for conditional className joining.

Icons
- Use `lucide-react` for all icons. Import individual icons: `import { Settings, Plus, Play } from "lucide-react"`.
- Standard icon sizes: 14px for small buttons, 16px for default contexts.
- Pass icons as JSX elements to button `icon` prop: `icon={<Settings size={16} />}`.

Radix UI primitives
- Use Radix directly for headless behavior: `@radix-ui/react-popover`, `@radix-ui/react-dropdown-menu`, `@radix-ui/react-checkbox`, `@radix-ui/react-switch`, `@radix-ui/react-collapsible`, `@radix-ui/react-select`.
- Style Radix components with Tailwind classes. Use `data-[state=checked]:` for state-driven styling.

Dark theme
- The app is always in dark theme. Colors are set via CSS custom properties in `globals.css`.
- Surface hierarchy: `bg-surface-0` (app background) -> `bg-surface-1` (raised panels) -> `bg-surface-2` (cards/inputs) -> `bg-surface-3` (hover) -> `bg-surface-4` (pressed).
- Do NOT use Blueprint, Tailwind's light-mode defaults, or any `dark:` prefix. The theme is always dark.

Misc. tribal knowledge
- Kanban's native Cline agent is powered by the installed `@clinebot/core` and `@clinebot/llms` packages plus the local `src/cline-sdk/` boundary layer, so when Cline behavior is unclear, inspect those packages and `src/cline-sdk/` for the real implementation details.
- Kanban is launched from the user's shell and inherits its environment. For agent detection and task-agent startup, prefer direct PATH checks and direct process launches over spawning an interactive shell. Avoid `zsh -i`, shell fallback command discovery, or "launch shell then type command into it" on hot paths. On setups with heavy shell init like `conda` or `nvm`, doing that per task can freeze the runtime and even make new Terminal.app windows feel hung when several tasks start at once. It's fine to use an actual interactive shell for explicit shell terminals, not for normal agent session work.
- If CI hangs on Node 22 after tests seem to finish, suspect a live subprocess or SDK-host startup path before assuming a slow test body. Read `.plan/docs/node22-ci-hanging-tests-investigation.md` before repeating that investigation. `test/runtime/cline-sdk/cline-task-session-service.test.ts` was the big prior culprit because a unit-style suite was still booting the real Cline SDK host.
- When Kanban runs on a headless remote Linux instance (for example over SSH+tunnel), native folder picker commands may be unavailable (`zenity`/`kdialog`). Treat this as a normal remote-runtime limitation and use manual path entry fallback instead of requiring desktop packages.
- Per-project memory is repo-local: `<repo>/.kanban/memory.md` (committed, injected) plus `.kanban/config.json` overrides. Raw history archives to `~/.cline/kanban/workspaces/<id>/archive/*.jsonl` and must NEVER enter git — only distilled memories do. Injection reads the **main repo root**, not the task worktree, by threading `workspacePath` through `StartTaskSessionRequest` → adapters and the Cline start request. Consolidation/compaction LLM calls go through `sdk-provider-boundary.ts` (`runSdkOneShotCompletion`, `@clinebot/llms` `createHandlerAsync`), so `src/memory/*` must never import `@clinebot/*`.
- Auto-generated memory is committed, hand-edited memory is not. `project-memory-commit.ts` commits only `.kanban/memory.md` (`git commit -- <path>`, one commit per automatic consolidation/compaction pass) with `--no-verify`, because project hooks are arbitrary user code — this repo's pre-commit runs a typecheck and a test suite — and a background pass must never pay for or be blocked by them. It skips instead of fighting an in-progress merge/rebase/cherry-pick, a gitignored `.kanban/`, or an unchanged file, and reports the outcome on the job response (the dialog toasts it). Any new automatic writer of `memory.md` must go through the same helper; the project memory dialog and `kanban memory …` writes are deliberately left uncommitted for the user to review.
- Memory settings are split by scope and the UI must stay split the same way: the creation/compaction **prompts** are global defaults (`~/.cline/kanban/memory-defaults.json`, edited in Settings → Memory via `memory.getPrompts` / `memory.savePrompts`, which are plain `t.procedure`s and deliberately not workspace-scoped), while **content, toggles, and the size budget** belong to a single project (`<repo>/.kanban/`, edited from the top-bar brain button → `ProjectMemoryDialog`). `normalizeProjectMemoryOverrides` drops prompt keys, so a stale project config written by an older build cannot pin a prompt that diverges from settings. Do not move the project surface back into the global settings dialog — that is what made it ambiguous which project was being edited.
- Streamed Cline chat messages must NOT be accumulated in the top-level `useRuntimeStateStream` reducer. Doing so re-renders the whole `App` on every token and previously leaked memory for every thread. Chat deltas are coalesced in `runtime-state-hub.ts`, fed into `web-ui/src/stores/chat-message-store.ts`, and retained only for tasks with an active `useTaskChatStream` subscriber. Full history comes from `getTaskChatMessages` on demand.
- The chat transcript is virtualized with `react-virtuoso` only when `ResizeObserver` exists. jsdom lacks `ResizeObserver`, so `ClineChatMessageList` intentionally falls back to a plain `div.overflow-y-auto` that keeps the pinned-to-bottom behaviour the panel tests assert on.
- The virtualized chat transcript must pass `overflow-x-hidden` on the `Virtuoso` scroller (its `className` lands on the scroller element). `react-virtuoso` sets an inline `overflowY: auto` but leaves `overflowX` unset, which the CSS spec computes as `auto` — that yields a phantom couple-pixel horizontal scrollbar from sub-pixel/scrollbar rounding. Wide markdown tables are handled by the `table` component override in `cline-markdown-content.tsx`, which wraps the table in its own `overflow-x-auto` container so they scroll within the message instead of widening the transcript.
- Do not drive the transcript's auto-scroll off `react-virtuoso`. `followOutput` reacts to the data count, so a streamed message that keeps growing never triggers it, and `atBottomStateChange` reports `atBottom: false` with `notAtBottomBecause: "SIZE_INCREASED"` whenever content outgrows its follow-up scroll — reading that as "the user scrolled up" latches auto-scroll off for the rest of the turn, which is exactly the "chat stops following, scroll by hand" bug. `web-ui/src/hooks/use-bottom-stick.ts` instead pins on real `scroll` events only (growth emits none), and the list re-asserts the scroll in a layout effect on every content change plus one rAF later for items measured after the first pass. The footer (thinking indicator, credit-limit notice) renders **below** the scroller: inside it, `followOutput`'s `scrollToIndex(index: "LAST", align: "end")` stops at the last item and leaves the footer — and the true bottom — below the fold.
- `@clinebot/core` publishes one `.d.ts` per module but a single bundled `dist/index.js`. When runtime behavior is not in the types (event payload shape, notice metadata, defaults), grep the bundle: `grep -o '.\{120\}auto_compaction.\{160\}' node_modules/@clinebot/core/dist/index.js`. That is how the compaction notice contract was confirmed.
- Cline context compaction is SDK-owned. Kanban only supplies `CoreSessionConfig.compaction`; do not add token estimation or summarization on the Kanban side. `cline-compaction-settings.ts` owns the preset mapping and its `conservative` preset deliberately equals the SDK defaults (`thresholdRatio` 0.95, `preserveRecentTokens` 20000), so changing it changes what "stock Cline behavior" means.
- The SDK's compaction notice arrives as `type: "notice"` with `noticeType: "status"` and `reason: "auto_compaction"`, and its `metadata` carries `triggerTokens` / `contextWindowTokens`. Match on `reason` only — `noticeType` is always `"status"` for compaction, so a `noticeType === "auto_compaction"` check silently never fires.
- `AgentEvent.usage.inputTokens` is already the full prompt size (cache-read/write portions included), which makes it the context size. Do not add `cacheReadTokens`/`cacheWriteTokens` on top; the SDK's own `getCurrentContextSize()` documents exactly this.
- Provider failures reach Kanban as the provider's *top-level* message ("Provider returned error") because `@clinebot/llms` flattens the AI SDK error before emitting an `error` agent event: its message helper prefers `error.message` over `responseBody` / `data` / `cause`, so the upstream text (OpenRouter puts it in `error.metadata.raw`) is lost. The one place the untouched error object still exists is the SDK logger call `logger.error("[ai-sdk] stream error", { error })`. `cline-runtime-logger.ts` therefore exposes an `onError` observer, `cline-session-runtime.ts` reduces it to one line with `cline-provider-error.ts`, and `cline-task-session-service.ts` stashes it per task (dropped when the next turn starts) and hands it to `applyClineSessionEvent`. Add provider shapes to the extractor instead of string-handling them at call sites, and keep `preferProviderErrorDetail` the only place that decides a detail beats the SDK message (it must not overwrite Kanban's own lifecycle errors like "No active Cline session for task …").
- The backlog inline editor (`task-inline-create-card.tsx`, `mode="edit"`) must mount on exactly one surface at a time. `App.tsx` keeps the home board mounted (`visibility:hidden`) behind the detail view, and both the home board and the detail's `ColumnContextPanel` can render the editor for the same `editingTaskId`. Each copy installs a document-level `pointerdown` handler that saves on outside click, so a second mount makes clicking inside the visible editor count as "outside" for the hidden one and collapses it. Gate ownership with `selectedCard` and suppress the editor while `isEditTaskDialogOpen`, and keep the `[data-kanban-inline-task-editor]` `closest()` guard in the handler as defence in depth.
- The task-detail action row (`web-ui/src/components/detail-panels/task-action-row.tsx`) is shared by the native Cline chat panel and the CLI terminal panel, so any new action button goes there instead of into either panel. Buttons are always rendered and only disabled when their handler is missing or the action is in flight — commit/PR prompts are deliberately never gated on column or `changedFiles`, because a commit can come from the CLI. Prompt buttons must force `act` mode: a plan-mode composer would otherwise silently stop the agent from writing `.kanban/memory.md` or `.clinerules`.
- The action row must stay in sync with the chat composer: the composer button turns into
  Pause when `summary.state` is `running`, so `promptActionsDisabled` greys out Commit /
  Open PR / knowledge prompts then too. Never gate `Move Card To Done` (or the
  automatic-action cancel) on that flag - they are the escape hatches while a turn runs.
- A chat message typed while the agent owns the turn interrupts that turn and is then sent for
  real (`interruptInFlightTurn` in `cline-task-session-service.ts`). Do not put it back on the
  SDK's pending-prompt queue: `PendingPromptsController.enqueue` returns silently while a
  session is `aborting`, and `abort` calls `clearAborted`, so a queued reply after a Pause is
  dropped while Kanban still shows it in the transcript. `CoreSessionConfig`'s `ended` event is
  a *turn* boundary for interactive sessions (`completeInteractiveTurn`), not session death: the
  runtime must keep the task→session binding and the MCP tool bundle across turns, or every
  follow-up message restarts the SDK session from persisted history and the drained turn's
  events can no longer be routed to the task.
- The settings dialog's sidebar entries (`SETTINGS_NAV_ITEMS`) and its `<SettingsSectionHeader>`
  blocks are two separate lists that must stay in the same order. `handleBodyScroll` picks the
  current section from anchor geometry in **document** order and then highlights that id in the
  sidebar, so a section rendered out of sidebar order (Auto-continue once sat after Appearance
  while the nav listed it before Notifications) makes the highlight jump backwards while scrolling
  down. `runtime-settings-dialog.test.tsx` asserts the two orders match — add new sections in both
  places.
- All four agent action prompts (commit, PR, project memory, .clinerules) are editable in
  Settings -> Action Prompts and stored in `~/.cline/kanban/config.json` as
  `<name>PromptTemplate`, with the built-in text shipped as `<name>PromptTemplateDefault` from
  `src/config/runtime-config.ts`. When a prompt needs more variables, declare them next to the
  builder so the settings UI can list and copy the tokens automatically.
- The "Create Project Memory" prompt must be given the **main repo root** (`projectRepoPath` threaded from `workspacePath`), since `<repo>/.kanban/memory.md` lives outside the task worktree. The `.clinerules` prompt intentionally targets the task worktree so the learning can be committed with the task.
- Task worktrees are `git worktree add --detach`, so the base branch is always checked out somewhere else (usually the user's main checkout). An agent that decides it "needs" that branch runs `git checkout <base ref>`, gets git's refusal, and reads it as an invitation to leave the sandbox — that is exactly how a task's work once ended up uncommitted in the user's repo while the card looked idle. The commit prompt is therefore a **push** procedure (`commit` → `git push origin HEAD:refs/heads/<base ref>`, falling back to a throwaway scratch worktree when the push is rejected) and must never mention cherry-picking into another checkout, stashing there, or "find where the base ref is checked out". Never make it rebase. `src/prompts/task-worktree-contract.ts` states the same rule in the system prompt at session start, so it survives turns where nobody mentions git. `src/config/legacy-default-prompt-templates.ts` keeps the retired prompt texts so a user config still holding one is migrated to the current default on load — add to that list whenever the default changes again.
- Committing from a task worktree can fail with `Unable to create .git/worktrees/<id>/index.lock: File exists` even though nothing else is running. `.husky/pre-commit` ends with a `git add` loop over the staged files, and the running Kanban runtime polls `git status` on the same worktree, which rewrites the index. It is a race, not a stale lock: wait a second and retry the commit. Never delete the lock file and never reach for `--no-verify` — the commit prompt tells agents the same thing.
- Fast-forward vs rebase when syncing the user's base-branch checkout are two independent questions, and conflating them is what makes conflict handling look risky. **Only local commits** on the branch block a fast-forward (`git rev-list --left-right --count origin/<ref>...HEAD` ahead count); **uncommitted edits** never require a rebase, because they are a checkout problem — `git merge --ff-only` already refuses without writing anything when they would be overwritten, so the plain attempt is always safe first and often succeeds with the edits untouched. The stash fallback in `src/workspace/base-branch-sync.ts` re-reads the entry by commit SHA (never `stash@{0}`) and, on a conflicting re-apply, resets the tree to the new tip while keeping the stash and reporting its ref. Never `stash pop` from automation — that is what silently loses the entry.
- Boards with hundreds of Done cards are the main performance constraint, in both processes. `buildProjectsPayload` runs after every batched session summary (150 ms) and re-reads + zod-validates every project's `board.json`; every mounted card runs a `ResizeObserver` and canvas-measures its prompt. Anything you add to those paths has to stay O(1) with respect to card count and prompt length.
- `src/state/workspace-state.ts` caches parsed `board.json` / `sessions.json` / `meta.json` keyed by file identity (inode + mtime + size), invalidates on every write and on workspace removal, and hands out **shared** objects. Treat anything it returns as immutable — copy before mutating, or the cache will hand mutated state to the next reader. The cache is deliberately validated by `stat` so changes written by a separate `kanban task …` process are still picked up.
- `detectGitRepositoryInfo` and `resolveWorkspacePath` run `spawnSync("git", …)` (up to five blocking processes) and are called from `loadWorkspaceContext`, i.e. on every state read and save. Both are TTL-cached; call `invalidateGitRepositoryInfo(repoPath)` whenever a code path changes branches (the `workspace-api` checkout does), otherwise the branch picker shows stale refs.
- `@hello-pangea/dnd` makes every card a `Draggable`, so card count is expensive. `BoardCard` is `memo`ized and resolves its own click semantics (backlog → inline editor, everything else → detail view). If you pass it a fresh closure per render the memo silently stops working and large boards regress to full-board re-renders; pass shared `useCallback` handlers (`onCardSelect`, `onEditTask`) instead.
- `ColumnContextPanel` renders one collapsible section per column and mounts a section's cards only while it is open (`{open ? <Droppable…/> : null}`). Rendering closed sections and hiding them with `display:none` mounts every card in Done on every task open. Very large columns additionally render a head slice via `useIncrementalCardList`.
- Workspace hydration in `use-workspace-sync.ts` runs inside `startTransition` on purpose: it is the heaviest update in the app, and a transition keeps it interruptible so the project-switch spinner and sidebar clicks stay responsive. `ProjectSwitchingOverlay` covers only the workspace area for the same reason — the sidebar must remain clickable so picking another project aborts the load, and `handleCancelProjectSwitch` returns to the already-loaded project.
- The project sidebar's dismissible cards (the beta/feedback notice and the shortcuts list) take their visibility from `hooks/use-project-navigation-support-cards.ts`, never from a local `useState` inside the card: `RestoreSupportCardsButton` sits pinned below them and can only turn them back on because the hook owns that state. A new dismissible sidebar card registers in the hook's id list **and** in `SUPPORT_CARD_LABELS` (`components/project-navigation-support-cards.tsx`), which builds the "Show beta notice & shortcuts" wording from what is actually hidden. The "Add Project" row deliberately sits above the scrollable project list in both the expanded and collapsed rail, not as the list's last row.
- `runtime-state-hub.ts` dedupes broadcasts (`projects_updated` by a task-count signature, `workspace_state_updated` by workspace revision plus git state) and re-seeds those signatures on every snapshot send. Removing the dedupe re-introduces full-board frames on every checkpoint change, which shows up as a frozen UI even though no data changed.
- Task worktrees are **disposable, and a rebuild must be lossless**. `deleteTaskWorktree` saves the dirty diff (`~/.cline/kanban/trashed-task-patches/<task>.<head>.patch`) *and* always records the worktree HEAD commit (`~/.cline/kanban/task-worktree-state/<task>.json`); `ensureTaskWorktreeIfDoesntExist` rebuilds at patch commit → saved head → task base ref, in that order. Saving only the dirty diff was how a card whose worktree was clean (work committed but not pushed, or just committed and pushed) came back silently re-pointed at its base commit with its files rewound — the trailing symptom is a worktree HEAD reflog containing a single blank `0000… → <base>` entry, i.e. a fresh `git worktree add --detach`, not a reset.
- `ensureTaskWorktreeIfDoesntExist` may only rebuild when the probe proves the directory is unusable (`isRebuildableWorktreeProbeError`: "not a git repository" / "must be run in a work tree" / unborn HEAD). Every other `rev-parse` failure returns `ok:false` and touches nothing: the old code force-removed and `rm -rf`'d the worktree on any probe error, so one transient git hiccup could destroy a healthy worktree full of uncommitted work. Rebuilds are reported through the response `warning` (surfaced as a toast), never silently.
- Shutdown cleanup deletes the worktrees of running/awaiting-review cards, but only for workspaces this runtime **manages**. Indexed workspaces it never opened belong to another Kanban instance, and there is no single-instance lock, so cleaning those up used to trash another instance's live cards and delete their worktrees. Use `--skip-shutdown-cleanup` for dogfood/second-instance runs.
- The commit/PR prompt defaults must never `git checkout` the base ref inside the task worktree — that re-points the agent's own working copy and reverts its files. They publish via `git push origin HEAD:refs/heads/<base>` or a scratch `git worktree add --detach`, and only fast-forward the base checkout when it is clean. Untouched copies of the old defaults are migrated on load via `src/config/legacy-default-prompt-templates.ts`; customized prompts are left alone.
- Task prompts get a `KANBAN_STATUS` closer in `runtime-api.startTaskSession` via `resolveTaskSessionPrompt` (`src/auto-continue/task-status-marker.ts`). That seam is the only place both the Cline SDK path and the PTY path pick a prompt up, so decorate there — not in the adapters, and not in `parseTaskSessionStartRequest` (validation stays validation). Home sidebar sessions share the handler but must stay verbatim, and `task.prompt` on the card / the derived Cline title keep the user's original text.
- `src/auto-continue/decide-auto-continue.ts` must stay pure (no session access, no LLM, no Kanban state) and must fail closed: no marker, plan mode, a non-Kanban session, or a spent nudge budget all stop. Any LLM opinion goes behind `AutoContinueJudge` and may only downgrade a tier-0 `continue` into a `stop`, never the reverse.
- Auto-continue tier 1 is a **probability decision**, not a chat completion. `openrouter-decisions.ts` posts the documented Decisions envelope to `https://openrouter.ai/api/alpha/decisions` (model `~typesafe/jev-latest`, or pinned `typesafe/jev-1.13`), and `jev-auto-continue-judge.ts` thresholds one `noul` question ("is the task finished?"). Do not swap this for `runSdkOneShotCompletion`: that helper returns prose, which reintroduces the parsing problem Jev exists to remove.
- The Decisions response is a discriminated union on `answers.<key>.type` (`noul` / `choice` / `score` / `box` / **`refusal`**). `refusal` means the provider declined *that question* while other answers in the same response still stand, so treat it as "no opinion" and stop — never as a negative answer. The endpoint is alpha: keep the zod validation and fail closed on any shape we do not recognise rather than defaulting a field.
- Jev reports its own `usage.cost`; `AutoContinueJudgement.costUsd` carries it back. Never recompute judge spend from a pricing table — same rule as the session cost readout.
- A task's total spend is **carried + agent + auxiliary** (`utils/task-cost.ts` `resolveTaskCost`): spend from earlier runs of the same task (`carriedCostUsd`), the provider's `usage.totalCostUsd` for the current run, plus Kanban's own calls, today the auto-continue judgements recorded on `RuntimeTaskSessionSummary.autoContinueCostUsd`. Keep `totalCostUsd: null` when no part is priced — the `$0.00` rule from the session cost readout applies to the task total too. Prefer `sessionSummary.usage.totalCostUsd` over any per-model rate maths. Both auto-continue figures live on the **session summary** (`autoContinueCount`, `autoContinueCostUsd`) and are recorded runtime-side by `recordAutoContinue`, so the card, detail view and composer all read one field instead of threading card props.
- The SDK's `usage` totals are **per runtime process**, not per task. `ClineCore` keeps an in-memory `usageBySession` accumulator that starts at zero when a persisted session is resumed, so after a runtime restart (or a restore from Done, which rebuilds the summary) the first usage event reports only the new run — the persisted `metadata.totalCost` is overwritten with it too. That is why the summary carries the earlier figure as `carriedCostUsd` (`src/cline-sdk/task-spend-carry.ts`, applied at every entry-replacement point in `cline-task-session-service`: `startTaskSession`, `rebindPersistedTaskSession`, `clearTaskSession`). Do not "fix" a missing cost by summing `metadata.totalCost` into `usage`: it double-counts as soon as the live run reports its own totals.
- An auto-continue nudge is Kanban talking, not the user. It travels as a normal session-input turn (the model needs one) but with `origin: "auto_continue"`, and `cline-task-session-service` records a `"system"` note instead of pushing a user message — never make the nudge look like something the user typed. The `origin` field must stay optional so the 2-argument `sendTaskSessionInput` call shape survives in `runtime-api.test.ts`. PTY agents have no transcript, so the paste-then-Enter path ignores it.
