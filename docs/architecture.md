# Architecture Overview

Kanban is a local Node runtime plus a React app for running many coding-agent tasks in parallel.

There are three big ideas to hold in your head:

1. The browser is mostly a control surface. It renders state, sends commands, and reacts to live updates.
2. The local runtime is the source of truth for projects, worktrees, sessions, git operations, and streaming state.
3. There are two different agent execution paths:
   - most agents run as PTY-backed CLI processes
   - Cline runs through a native SDK-backed chat runtime

If you remember nothing else, remember this:

- PTY-backed agents are process-oriented
- Cline is session-oriented
- the backend coordinates both through one runtime API and one state stream

## System Diagram

```text
+----------------------------------------------------------------------------------+
| Browser UI                                                                       |
| web-ui/src                                                                       |
|                                                                                  |
| App.tsx, hooks/, components/, runtime/, terminal/                               |
+---------------------------------------+------------------------------------------+
                                        |
                                        | TRPC requests and websocket updates
                                        v
+----------------------------------------------------------------------------------+
| Local Runtime                                                                    |
| src/                                                                             |
|                                                                                  |
| trpc/app-router.ts, trpc/runtime-api.ts, server/runtime-state-hub.ts             |
+-------------------------------+--------------------------------+------------------+
                                |                                |
                                |                                |
                                v                                v
+-------------------------------+--+          +------------------+-------------------+
| PTY Runtime                      |          | Native Cline Integration             |
| src/terminal/                    |          | src/cline-sdk/                       |
|                                  |          |                                      |
| agent-registry.ts                |          | cline-provider-service.ts            |
| session-manager.ts               |          | cline-task-session-service.ts        |
| pty-session.ts                   |          | cline-session-runtime.ts             |
+-------------------------------+--+          | cline-message-repository.ts         |
                                |             | cline-event-adapter.ts              |
                                |             +------------------+-------------------+
                                |                                |
                                v                                v
+-------------------------------+--+          +------------------+-------------------+
| Worktrees and shell processes    |          | Published Cline SDK packages        |
| per-task cwd, CLI agents, shell  |          | `@clinebot/core`, `@clinebot/agents`, `@clinebot/llms` |
+----------------------------------+          | provider store, session host,       |
                                              | session artifact persistence         |
                                              +--------------------------------------+
```

## Request and Stream Diagram

```text
User action in UI
    |
    v
component
    |
    v
hook or runtime query helper
    |
    v
TRPC client
    |
    v
app-router.ts
    |
    v
runtime-api.ts
    |
    +--> terminal/session-manager.ts for CLI-backed agents
    |
    +--> cline-task-session-service.ts for native Cline


Live runtime output
    |
    +--> terminal session summaries
    |
    +--> Cline summaries and chat messages
    |
    v
runtime-state-hub.ts
    |
    v
websocket stream
    |
    v
browser runtime state hooks
    |
    v
board, detail view, sidebar, and terminal panels
```

## The Mental Model

Kanban is easiest to understand if you separate it into three layers of responsibility.

The browser layer is the presentation and orchestration layer. It renders the board, detail view, settings, and terminal or chat surfaces. It also owns short-lived UI state such as panel visibility, form drafts, and optimistic message rendering.

The runtime layer is the control layer. It decides what session to start, where it should run, what worktree or workspace it belongs to, what command or SDK session should be used, and what state should be streamed back to the browser.

The execution layer is the actual agent implementation. For most agents that means a CLI process attached to a PTY. For Cline that means the published SDK packages with their own provider store, session host, and persisted session artifacts.

That split explains a lot of the architecture:

- the browser should not be the source of truth for session lifecycle
- the runtime should coordinate work, not render UI
- the Cline integration should adapt the SDK instead of copying SDK responsibilities into Kanban

## Runtime Modes

Kanban currently supports three runtime modes.

| Runtime mode | Used for | Scope | Backing implementation | Why it exists |
| --- | --- | --- | --- | --- |
| Native Cline chat | Cline | task-scoped, plus a project-scoped sidebar surface | Cline SDK session host | Cline exposes richer chat semantics, provider settings, OAuth, and persisted session history |
| CLI-backed task terminal | Claude Code, Codex, Gemini, OpenCode, Droid, and similar agents | task-scoped | PTY-backed process runtime | these agents are command-driven CLIs and already fit the terminal model well |
| Workspace shell terminal | the bottom shell panel | workspace-scoped | PTY-backed shell process | this is for manual commands in the repo, not task execution |

The crucial point is that Cline is not just "another agent command". It is a native runtime path. Treating it like a terminal process would throw away useful structure that the SDK already gives us.

## Why Cline Is Different

The codebase draws a hard line between Cline and the rest of the agent catalog.

Most agents are binaries. We launch them, stream their terminal output, watch for transitions, and kill the process when the session ends.

Cline is different because the SDK already owns several concerns that a CLI runtime does not:

- provider settings
- OAuth login and refresh
- session hosting
- persisted session history

Because of that, the architecture is intentionally split:

- Cline uses a native chat path
- other agents stay on the PTY path
- the UI still sees a shared runtime surface, but the implementation behind it differs

This is one of the most important architecture choices in the repo. If someone accidentally starts pushing Cline back toward "just another CLI", the system gets worse, not simpler.

## Core Concepts

These terms come up everywhere in the codebase.

| Concept | Meaning | Why it matters |
| --- | --- | --- |
| Workspace | an indexed git repository that Kanban has opened | most browser and runtime state is scoped to a workspace |
| Task card | a board item with a prompt, base ref, and review settings | a task is the unit of work the board cares about |
| Worktree | a per-task git worktree | most task agents run inside one |
| Task session | the live runtime attached to a task card | this may be a PTY process or a native Cline session |
| Home agent session | a synthetic, project-scoped session used by the sidebar agent surface | this lets the sidebar reuse existing runtime primitives without creating a real task card |
| Runtime summary | the small state object the board uses to know whether a session is idle, running, awaiting review, interrupted, or failed | this is the bridge between long-running agent work and the UI |

## Who Owns What

One of the biggest cleanup themes was making ownership clearer. The system is much easier to work on if every concern has one obvious owner.

| Concern | Primary owner | Notes |
| --- | --- | --- |
| board state, workspace state, review state | Kanban | this is product state, not SDK state |
| worktree lifecycle | Kanban | task worktrees are a Kanban concept |
| non-Cline process lifecycle | Kanban | the terminal runtime owns process start, resize, output, and stop |
| Cline provider settings and secrets | Cline SDK | Kanban should not mirror these back into its own runtime config |
| Cline OAuth state and refresh | Cline SDK | Kanban delegates through a provider service |
| Cline session persistence and history | Cline SDK | Kanban hydrates from SDK artifacts instead of reinventing persistence |
| mapping SDK sessions into Kanban task semantics | Kanban integration layer | this is what `src/cline-sdk/` exists to do |
| UI rendering state for detail view and sidebar | browser hooks and components | local UI state belongs in the frontend |
| live state fanout to the browser | `runtime-state-hub.ts` | the browser should react to streamed state, not poll |

If a change feels awkward, it is often because ownership is being blurred.

## Backend Architecture

The backend has a few important subsystems, each with a different job.

### TRPC layer

`app-router.ts` defines the typed contract between the browser and the runtime.

`runtime-api.ts` is the coordinator behind that contract. It should be the front door for runtime procedures, but not the place where deep session logic accumulates. A good rule of thumb is that `runtime-api.ts` should route and validate, then hand off to the terminal runtime, the Cline integration, workspace logic, config helpers, or git helpers.

### Terminal runtime

The `src/terminal/` area owns everything process-oriented:

- choosing what binary to run
- launching PTY sessions
- resizing and streaming terminal output
- translating process lifecycle into Kanban runtime summaries
- handling the workspace shell terminal

This is the path for Claude Code, Codex, Gemini, OpenCode, Droid, and any other command-driven agent.

### Native Cline integration

The `src/cline-sdk/` area is an integration layer, not just a dump of SDK calls.

Its job is to translate between Kanban concepts and SDK concepts:

- Kanban thinks in task ids, runtime summaries, and browser-facing chat messages
- the SDK thinks in provider settings, session ids, raw session events, and persisted artifacts

The integration layer exists so the rest of Kanban does not need to understand the SDK package layout or the details of provider auth and session hosting.

### Workspace and config

`src/workspace/` owns worktree creation, lookup, cleanup, and turn checkpoints.

Task worktrees are created with `git worktree add --detach`, so a task agent always
runs on a detached HEAD based on its card's base ref. The base branch itself stays
checked out in the user's main checkout, which is why `git checkout <base ref>`
fails inside a task worktree. That failure is expected, and every task agent is told
so at session start by the worktree contract block appended to its system prompt
(`src/prompts/task-worktree-contract.ts`).

Landing the work is therefore a push, not a cherry-pick: the agent commits in its own
worktree and pushes that commit to `refs/heads/<base ref>`. If the push is rejected
as non-fast-forward it lands the commit from a temporary scratch checkout instead of
re-pointing the live worktree, because moving a task worktree's HEAD rewinds its files
and destroys in-progress work. Kanban never needs the agent to touch the user's
checkout. Configs still holding the retired "check out the base ref inside the
worktree" prompt text are migrated to the current default on load
(`src/config/legacy-default-prompt-templates.ts`).

Kanban-owned worktrees are never projects. `~/.cline/worktrees/<taskId>/<repo>` and the
conflict-resolution scratch area under `~/.cline/kanban/reconcile-worktrees/` are
disposable: Kanban rebuilds them on demand and deletes them when the task is done.
`src/workspace/kanban-worktree-roots.ts` owns both roots and the `git worktree list`
lookup that finds the checkout a worktree belongs to, so `loadWorkspaceContext` resolves a
cwd inside one of them to that owning repository. That keeps a CLI command an agent runs
from its worktree (`kanban task …`, `kanban memory append …`) acting on the real project
and the real `.kanban/memory.md`, and it keeps the project list free of entries that keep
reappearing as worktrees are recreated. `listWorkspaceIndexEntries` filters such entries,
the registry prunes leftovers from older builds at startup, and `projects.add` refuses one
with the owning repository named in the error.

A task can legitimately need a second, related repository. Rather than an absolute "stay in
one directory" rule, the perimeter is data: the task worktree plus any checkouts Kanban
*granted* this task. A **link** records that two registered projects belong together
(`~/.cline/kanban/project-links/<workspaceId>.json`, machine-local, ids only — never paths, so
a moved repository keeps its links and an unregistered one shows up as missing), and a single
task opts in by label (`~/.cline/kanban/task-linked-checkouts/<task>.json`). The relation is
deliberately not stored in the repository: it describes this Kanban install, and a dirty
config file in the checkout would block base-branch fast-forwards. Only the user widens the
perimeter — links from the top bar's **Linked projects** dialog, grants from the task detail
section; an agent may create either only when the user explicitly asked
(`--user-approved`), and nothing but the UI removes one. There is no auto-grant. Kanban then materialises a linked worktree of the
other repository at `<task worktree>/.kanban/checkouts/<label>`: inside the worktree, so the
contract stays literally true, and inside a self-ignoring container, so the task's own
`git status` / Changes view never show it. Publishing is Kanban's job as well
(`kanban workspace checkouts publish` commits, pushes to the linked repo's branch and
fast-forwards its checkout), which is why an agent is never told to run git there by hand and
cannot claim a published state it did not publish. The checkouts are restored with the
worktree they live in (head commit + dirty patch in `task-worktree-state`).

Keeping the user's checkout current is Kanban's job.
`src/workspace/base-branch-sync.ts` finds the worktree that has the base ref
checked out, fetches it, and decides what is safe from two independent signals:

- local commits on the branch (`git rev-list --left-right --count`) decide whether a
  fast-forward is even possible; local commits mean `diverged`, and Kanban leaves the
  branch alone rather than rewriting user history.
- uncommitted edits decide how to move the working tree. Git's own pre-flight refuses
  a fast-forward that would overwrite them, so the plain attempt runs first (it either
  succeeds and keeps them, or aborts without touching anything). Only a real collision
  falls back to a stash ladder that re-reads the stash by commit SHA, and a conflicting
  re-apply rolls the tree back to the new tip while keeping the stash entry and
  reporting its ref.

`use-base-branch-autosync` in the web UI triggers this once per (branch, behind count)
signature — including on project load, where it sends no branch and lets the runtime
resolve the workspace's current branch, because the home git summary only exists after
a manual fetch. "Up to date", "not checked out" and "diverged" stay silent: the first
two because nothing happened, the last because a divergence is a state that lasts until
somebody acts, and a toast that re-appears on every load is not how you report a state.

This sync holds a `proper-lockfile` lock across its network `git fetch`. A compromise — the
machine sleeping past the stale window, or two syncs racing — must never crash the runtime, so
`src/fs/locked-file-system.ts` always installs a non-throwing `onCompromised` (log + finish, which
self-heals because every locked operation is idempotent or atomic) and the sync lock uses a 30 s
stale window. `src/core/process-safety-net.ts` keeps the whole process alive against any stray
`uncaughtException` / `unhandledRejection`, escalating to a graceful shutdown only on a crash loop.

Landing a task's work is also Kanban's job: `kanban task land` (`workspace.landTask` →
`src/workspace/task-land.ts`) commits the task worktree, integrates `origin/<base>` into it, pushes,
and runs the sync above. The task worktree *is* rebased (`task-land-integration.ts`) because a
worktree created detached from the base branch cannot push once that branch has moved; the user's
checkout never is. A rebase that conflicts is left paused in the worktree and resumed by the next
land, and conflicts confined to Kanban's own `.kanban/` files are merged rather than handed back.
The worktree contract and the commit prompt default point agents at it and forbid hand-run git
against a base checkout, so base-ref changes stay conflict-free.

Project memory is the one file that reliably lands on a branch twice, so it has its own layer:
`src/memory/memory-path-scope.ts` (which changes are Kanban's, read from the commit range rather
than a tree diff so a checkout that is behind still reads as memory-only),
`project-memory-merge.ts` (a model-backed merge of two memory versions, union as fallback,
compaction past the budget), `memory-only-push.ts` + `memory-push-settle.ts` (push Kanban's own
commits: fast-forward, squash into a memory-only origin tip under a lease, or settle a
behind-and-ahead checkout by putting it on origin and committing the merged memory on top) and
`src/workspace/memory-safe-checkout.ts` (carry a pending memory file through a branch move). The
branch sync runs that push whenever the ahead set is memory-only and reports `memory-settled`, and
the memory pass pushes on every tick, so a push that lost a race with a land is retried instead of
stranding a commit that blocks every later fast-forward. Without that layer the checkout's own
unpushed memory commit turned every later remote push into a divergence whose rebase conflicted in
the same file.

`kanban task land --branch <name>` is the same commit-and-push aimed at a **new branch instead of
the base ref**: the work goes to `refs/heads/<name>` and the base-branch sync is skipped, so the
base ref and the user's checkout are left exactly as they were. The action row's `Open Feature
Branch` prompt sends an agent down that path, which is how a change can arrive as a reviewable
feature branch without its base ref ever moving.

A diverged checkout is the one case where local commits have to move, so it gets its own
explicit entry point: `src/workspace/base-branch-reconcile.ts`, reachable only through
`workspace.reconcileBaseBranch`. Rebase is the default (a merge commit is available but
never automatic), a conflicting rebase or merge is aborted before the stash is re-applied,
and a reconcile that only moved Kanban's own memory commits pushes them afterwards. The top bar
shows the state as a single `⇅` control next
to the branch button; its popover holds the actions. Settings → General adds two opt-ins:
rebasing automatically when the sync sees a divergence, and offering an agent-assisted
hand-off. The hand-off starts the rebase in a scratch worktree under
`~/.cline/kanban/reconcile-worktrees/` and gives the agent a prompt that is confined to
that path; landing the result is a separate, verified step, so no agent ever writes to the
user's checkout.

`src/config/runtime-config.ts` owns Kanban preferences such as selected agents, shortcuts, and prompt templates. It should not become a second source of truth for Cline secrets, OAuth tokens, or SDK provider state.

### State streaming

`runtime-state-hub.ts` is the central fanout point for live updates. It listens to terminal summaries, Cline summaries, Cline messages, workspace metadata, and workspace state changes, then broadcasts websocket messages that keep the browser in sync.

This is important because Kanban is not designed around browser polling. The runtime is long-lived and streams state outward.

Chat messages are different from session summaries: while a message is streaming, the same message id is updated repeatedly. The hub therefore coalesces `task_chat_message` frames on a short timer and the browser batches incoming deltas before notifying React. Keeping streamed chat out of the top-level runtime-state reducer also means chat deltas do not re-render the whole application.

## Frontend Architecture

The frontend is also easier to navigate if you think in responsibilities instead of folders.

`App.tsx` is the composition root. It wires together the major hooks, determines which high-level surfaces are visible, and hands state down into the board, detail view, dialogs, and terminal areas. It should not become a second runtime orchestrator.

Hooks in `web-ui/src/hooks/` are where most domain logic lives. This includes project navigation, workspace synchronization, task-session actions, review behavior, Cline chat state, and the home sidebar agent lifecycle. If you are looking for "how does this behavior actually work?", the answer is usually in a hook, not a component.

Components in `web-ui/src/components/` are mostly rendering and composition. Good frontend changes often mean moving runtime-aware logic into hooks and leaving the component to render a view model.

`web-ui/src/runtime/` holds client-side query helpers and persistence glue. One of the guardrails we now enforce is that raw workspace TRPC client creation should stay concentrated in the runtime query helpers rather than spread through arbitrary components.

## Native Cline Architecture

The native Cline stack is split into small modules because this part of the system has more moving pieces than the PTY runtime.

```text
runtime-api.ts
    |
    +--> cline-provider-service.ts
    |        |
    |        v
    |    sdk-provider-boundary.ts
    |        |
    |        v
    |    @clinebot/core and @clinebot/llms provider store, catalog, OAuth helpers
    |
    v
cline-task-session-service.ts
    |
    +--> cline-session-runtime.ts
    |        |
    |        v
    |    sdk-runtime-boundary.ts
    |        |
    |        v
    |    @clinebot/core session host and persisted session records, plus @clinebot/agents prompt helpers
    |
    +--> cline-message-repository.ts
    |        |
    |        v
    |    live in-memory messages plus hydrated SDK history
    |
    +--> cline-event-adapter.ts
             |
             v
         cline-session-state.ts
```

The useful way to think about each module is:

| Module | Role | Why it exists |
| --- | --- | --- |
| `sdk-provider-boundary.ts` | the only place that should import SDK provider and OAuth APIs directly | protects the rest of Kanban from SDK package layout details |
| `sdk-runtime-boundary.ts` | the only place that should import SDK session-host and persisted-session APIs directly | same reason, but for runtime behavior |
| `cline-provider-service.ts` | Kanban-facing service for provider settings, model catalog loading, OAuth login, and launch config resolution | keeps auth and provider policy out of `runtime-api.ts` and the UI |
| `cline-session-runtime.ts` | owns the live SDK session host plus task id to session id bindings | maps Kanban tasks onto SDK sessions |
| `cline-message-repository.ts` | disposable in-memory chat cache that hydrates history from SDK persistence and bounds retention (LRU hydrated tasks, trimmed idle entries) | gives the rest of the backend one consistent chat repository shape without unbounded memory growth |
| `cline-event-adapter.ts` | translates raw SDK events into Kanban mutations | isolates protocol-specific event handling |
| `cline-session-state.ts` | pure state helpers for messages and summaries | keeps low-level mutation logic reusable and testable |
| `cline-compaction-settings.ts` | maps the aggressiveness knob onto the SDK's compaction config | keeps preset tuning in one testable place |
| `cline-compaction-resolver.ts` | combines runtime config with the model's catalog context window | keeps per-start resolution out of the tRPC layer |
| `cline-task-session-service.ts` | the task-oriented facade used by the rest of the backend | gives runtime-api.ts one place to talk to for Cline session work |

This split matters because the biggest failure mode in this area is accidental duplication:

- duplicating SDK-owned settings in Kanban config
- duplicating SDK event logic in multiple places
- duplicating chat behavior between detail view and sidebar
- duplicating direct SDK imports throughout the codebase

### Context management and compaction

Long-running Cline tasks eventually exceed the model's context window. Kanban delegates the actual work to the SDK's own compaction pipeline rather than reimplementing it.

```text
runtime-config.ts (one aggressiveness knob + overrides)
    |
    v
cline-compaction-resolver.ts  ---> cline-compaction-settings.ts
    |                                    (aggressiveness presets)
    v
sdk-provider-boundary.ts
    |  resolveSdkModelContextWindow() reads the catalog's knownModels[].contextWindow
    v
cline-compaction-settings.ts -> CoreSessionConfig.compaction on the SDK session
```

- `cline-compaction-settings.ts` maps Kanban's single "aggressiveness" knob (`conservative` / `balanced` / `aggressive`) onto a serializable subset of the SDK's `CoreCompactionConfig`. `conservative` matches the SDK's own defaults; the other presets compact earlier to leave headroom before a provider rejects the request. An explicit strategy or context-window override wins over the preset.
- `cline-compaction-resolver.ts` combines runtime config with the model's catalog context window (memoized per provider/model, because task start is a hot path).
- `cline-session-runtime.ts` spreads the result into `config.compaction` when starting a session, and keeps it in the last-start request so restarts inherit it.
- `cline-event-adapter.ts` observes the result: `usage` events update `summary.contextTokens`, and the SDK's `auto_compaction` status notice becomes a chat status message plus `summary.contextWindowTokens`.
- `cline-context-overflow-compaction.ts` remains the *reactive* fallback for providers that reject a request anyway. It also owns the user-facing overflow copy, which distinguishes a retry-in-flight message from a terminal one.

The UI surfaces this in two places: a "Context" section in Settings (the knob and overrides) and a usage meter above the chat composer.

### Per-project memory

Kanban keeps a durable memory per project so knowledge survives across tasks and worktrees.

```text
<repoRoot>/.kanban/memory.md          # distilled memories (committed, injected)
<repoRoot>/.kanban/config.json        # per-project memory overrides
~/.cline/kanban/workspaces/<id>/archive/*.jsonl   # raw history (LOCAL, never git)
~/.cline/kanban/memory-defaults.json  # global defaults (prompts, size, toggles)
```

- Session start reads the **main repo root** memory and appends a `# Project Memory` block to the agent's system prompt (or prompt-prefix fallback for agents without an append channel). Worktrees therefore always see current memory.
- The local archive has two feeds. `InMemoryClineMessageRepository.onTurnFinished` appends one short entry per finished agent turn (the adapter's `agent_end` stamp, deduped across the SDK's double `run-finished` / `done` report) with the task-status trailer stripped; `onDiscard` forwards messages trimmed from the in-memory window. The turn feed is what a normal task actually produces, and without it the archive stays empty. Full messages never enter git.
- The archive is **append-only and permanent**. The active file seals at 4 MB into `<taskId>~<n>.jsonl` and is never rewritten, and a consolidation pass records how far it read (`archive-state.json`, `{ file, entries }` per task) instead of deleting what it consumed. Rotation is what makes such a watermark sound: truncating a file would shift every entry index. A watermark pointing into a file that no longer exists (an explicit prune) resets to the oldest surviving file, and the merge prompt dedupes.
- `project-memory-consolidation` turns archived history into memory through a single-shot LLM call via `sdk-provider-boundary.ts` (default model), then condenses it when it exceeds `maxBytes`.
- Compaction is size-gated only for **automatic** passes. The dialog's "Compact now" runs it with `{ force: true }`, because a click asks for a condensation; a forced pass still refuses an empty memory or one below `MANUAL_COMPACTION_MIN_BYTES`.
- A pass that did no work returns `skipped` (`consolidation_disabled`, `compaction_disabled`, `no_archived_history`, `memory_empty`, `within_size_limit`, `memory_too_small`, `empty_result`) so the dialog can say why nothing happened instead of looking inert.
- A best-effort, unref'd scheduler drains archives periodically; the project memory dialog also exposes manual consolidate/compact, a live size indicator, and the current background job state.
- `project-memory-commit` commits the rewritten `memory.md` once per automatic pass, tagged `[UPD] update project memory`. The commit is path-limited to that one file, so unrelated staged or unstaged work in the user's checkout is untouched, and it uses `--no-verify` because a background pass must never trigger project hooks (test suites, linters). Because the scheduler fires every few minutes, a run of passes would otherwise stack many commits, so consecutive memory commits are folded into one: when HEAD is itself an unpublished memory commit (its only changed file is the memory file) and that commit is not already on the upstream branch, the new memory is amended in with a partial `git commit --amend -- <path>`, leaving any other staged work staged. An already-pushed memory commit is never amended, so published history is never rewritten. It skips while git is mid operation, when `.kanban/` is gitignored, and when nothing changed; a failure is reported on the job response rather than failing the pass. Hand-edited memory stays a normal working-tree change.

Key rule: `src/memory/*` never imports `@clinebot/*`. The LLM pass goes through the SDK boundary so provider settings and auth stay SDK-owned.

### Global memory

Project memory answers "what is true in this repository". **Global memory** answers "what is true on this machine" — where the projects are, what your shorthand for each one is, how they relate, and how this Kanban install works. It lives at `~/.cline/kanban/global-memory.md` and is never committed, because no repository owns the whole machine.

Two halves, deliberately split:

- **Identity is derived.** A project's id, folder name and path come from `~/.cline/kanban/workspaces/index.json` on every render, so a path stored nowhere cannot go stale. Only shorthands (`CBM`, `CBP`) are curated, in a `## Project shorthands` table — a shorthand cannot be derived from a folder name, so it is learned from the user.
- **Knowledge is curated prose.** Everything outside that table is the block's notes: cross-project relations, this-machine facts, and the Kanban conventions that apply everywhere.

`resolveSessionMemoryInjection` composes the two layers into one block (global first, then the repo's own memory) and is the only function either session path calls. The block is injected into the system prompt once per session start, so it costs nothing per turn and never becomes part of the transcript. It is bounded by `maxBytes` (default 8 KB, `global-memory.json`): the project table is measured first and may take at most 60 % of the budget, and the notes get — and lose — the rest.

The background pass reads **project memories, not the archives**: they are already distilled, the project pass owns the archive, and a `{ mtime, bytes }` watermark per project keeps the pass incremental — a tick with nothing new is one `stat` per project and no model call. Neither the pass nor its compaction may delete a shorthand row; such a rewrite is refused. Promoting machine-local notes into a committed `.clinerules` is deliberately not part of that automation: the runtime only produces a proposal, and writing it is an explicit user action, because a committed rule changes how every agent behaves in a published repository.

A shorthand is honoured only when the live index confirms it. A row naming an unregistered project is dropped and a shorthand claimed by two projects is dropped from both, because an ambiguous shorthand would silently point an agent at the wrong repository. A registered project whose directory is missing is marked `[missing]` rather than dropped, so an unmounted volume does not read as "no such project".

## Configuration and Persistence

Different state lives in different places on purpose.

| State | Where it lives | Why |
| --- | --- | --- |
| selected agent, shortcuts, Kanban prompt templates | Kanban runtime config | these are Kanban preferences |
| per-project UI or workflow state | workspace state or project config | this is workspace-scoped product state |
| per-project memory | `<repo>/.kanban/memory.md` + `.kanban/config.json` | memories are versioned with the project; config carries project overrides |
| related repositories a project links | `~/.cline/kanban/project-links/<workspaceId>.json` | the relation describes this Kanban install; `{ label, projectId }` keeps identity derived |
| which of them a task may use | `~/.cline/kanban/task-linked-checkouts/<task>.json` | granting is per task, and only the user grants |
| global memory | `~/.cline/kanban/global-memory.md` + `global-memory.json` | it describes this machine, so there is no repository to version it with |
| raw memory history archive | local runtime home (`~/.cline/kanban/workspaces/<id>/archive`) | full messages must never enter git; only distilled memories do |
| Cline provider settings, API keys, OAuth tokens | SDK-backed provider store | the SDK already owns auth and provider persistence |
| Cline session history | SDK persisted session artifacts | this allows recovery without rebuilding another persistence layer |
| task runtime summaries | Kanban runtime memory and state stream | the board needs a lightweight product-shaped summary of current work |

One very important rule falls out of that table:

Do not put Cline provider secrets or OAuth tokens back into `runtime-config.ts`.

## The Home Sidebar Agent Surface

The home sidebar agent surface is one of the less obvious parts of the architecture.

It looks like a task panel, but it is not backed by a real task card and it does not create a task worktree. Instead, the system creates a synthetic home agent session id and runs a project-scoped session behind that identity.

That design is a deliberate compromise.

It lets the sidebar reuse the same runtime primitives that already exist for task-scoped chat and terminal panels, but without pretending the sidebar is a normal task with a prompt card and a worktree-backed lifecycle.

The current behavior is:

- when the selected sidebar agent is Cline, the sidebar renders native chat
- when the selected sidebar agent is another provider, the sidebar renders a terminal panel
- the home session is keyed to the current workspace and relevant agent descriptor
- switching between Projects and Agent in the sidebar should not restart the session
- switching to a different project or materially different agent configuration should rotate the session

This is one of the places where the architecture still has a little intentional weirdness. It is not a first-class workspace-native session type yet, but it is now documented and contained.

## Main Flows

### Starting a CLI-backed task session

When the user starts a normal non-Cline task, the browser asks the runtime to start a task session. The runtime resolves the task cwd, chooses the right command, and starts a PTY-backed process inside the task worktree. As the process runs, the terminal runtime emits summary updates and terminal output. The runtime state hub then streams those updates back to the browser so the board and detail view stay live.

This is the "classic Kanban" path.

### Sending a Cline chat message

When the user sends a Cline message from the detail view or the home sidebar, the browser goes through shared Cline runtime actions instead of inventing two separate flows. The request reaches `runtime-api.ts`, which delegates to the task-oriented Cline session service. That service makes sure the right native session exists, applies chat turns to it, listens to SDK events, updates the message repository and summary state, and lets the runtime state hub stream those updates back to the browser.

The important architectural point is that detail view and sidebar are two surfaces over the same underlying Cline runtime model.

### Opening settings and changing Cline provider state

The settings dialog is split between generic Kanban settings and the Cline-specific provider flow. The browser loads provider catalog data, available models, saved provider settings, and OAuth state through a dedicated Cline controller path. The backend answers those requests through the Cline provider service, which is the layer that talks to the SDK-backed provider store.

This means the UI can stay focused on rendering and local form state while the provider service owns auth and launch configuration policy.

## Design Rules

These are the architectural rules that are most important to preserve.

- one concern should have one clear source of truth
- keep the SDK behind the Cline boundary modules
- keep `runtime-api.ts` as a coordinator, not a god file
- do not store Cline auth or provider secrets in Kanban runtime config
- prefer sharing runtime-aware hooks between detail view and sidebar instead of letting the two diverge
- treat the browser as a client of streamed runtime state, not the source of truth for long-running sessions
- when adding new agent behavior, prefer capability-oriented reasoning over sprinkling more `selectedAgentId === "cline"` checks
- because this feature area currently has zero users to migrate, prefer clean replacement over backward-compatibility scaffolding

## Enforced Boundaries

Some of the highest-value rules are enforced automatically by lint.

- only the two SDK boundary modules may import directly from `@clinebot/*`
- in the browser app, `createWorkspaceTrpcClient` is reserved for the runtime query helpers
- the raw home agent session prefix should not be duplicated in app code

These rules are intentionally narrow. They exist to protect the seams that are easiest to accidentally erode.

## Deliberate Tradeoffs

Not everything is perfectly generalized, and that is okay. Some current tradeoffs are intentional.

- the home sidebar uses a synthetic session identity instead of a first-class workspace-native session type
- some agent-selection code still branches on `"cline"` directly, even though the long-term direction is more capability-based routing
- the published SDK packages are still a real dependency boundary, so the local boundary modules matter a lot
- Cline is native chat while the rest of the catalog is still command-driven, which means some parallel abstractions are similar but not identical

The important thing is that these tradeoffs are now explicit. They are not random accidents spread through the codebase.

## Common Change Guide

When you are making a change, this table is often more useful than a file list.

| If you are changing... | Think about this first | Common mistake to avoid |
| --- | --- | --- |
| task startup for Claude Code, Codex, Gemini, OpenCode, or Droid | the PTY runtime and agent launch path | accidentally adding special logic to the Cline path |
| Cline provider settings, models, or OAuth | the Cline provider service and SDK provider boundary | storing secrets in Kanban config or duplicating OAuth policy |
| Cline message rendering or send/cancel behavior | the shared Cline hooks and task-session service | making detail view and sidebar behave differently |
| context limits, compaction, or token usage | `cline-compaction-*`, runtime config, and the SDK's own compaction pipeline | reimplementing summarization or token estimation inside Kanban |
| per-project memory, consolidation, or memory prompts | `src/memory/*`, `sdk-provider-boundary.ts` for the LLM call, and the session start path | committing raw messages or importing `@clinebot/*` outside the boundary |
| live board updates | the runtime state hub and browser stream consumers | falling back to polling or duplicating summary logic |
| home sidebar agent behavior | the synthetic home session lifecycle | treating the sidebar like a normal task with a real worktree |
| a task that needs a second repository | granted checkouts: project links (`Kanban → Linked projects`) + the per-task grant, and `kanban workspace checkouts …` | letting an agent clone a repo into the worktree, or create a link/grant without an explicit user request |
| new architectural boundaries | the existing lint rules and ownership model | adding a rule that is too broad and becomes a nuisance |

## What A New Engineer Should Expect

A new engineer opening this repo will probably notice a few things quickly:

- the backend is long-lived and stateful, not a thin stateless API server
- the browser is closer to a local control client than a traditional web app
- the task system, review system, and runtime system are tightly connected
- Cline has a richer integration path than the rest of the agent catalog
- the architecture now favors clean ownership over compatibility glue because this area did not have legacy users to preserve

If you approach the code with those assumptions, the rest of the system starts to make sense much faster.
