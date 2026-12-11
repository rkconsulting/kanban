# The shell tool's 30-second cut-off is an SDK limit Kanban cannot change

A `run_commands` call is killed after 30 seconds, whatever the command is doing. That is the
Cline SDK's own budget, it is not configurable from Kanban, and it is behind the "`kanban task
land` timed out at 30 s but the work finished" report.

## What the SDK does

- `@clinebot/core`'s bash executor defaults to 30 s — `dist/extensions/tools/executors/bash.d.ts`,
  `BashExecutorOptions.timeoutMs`, documented `@default 30000`.
- The tool reads `bashTimeoutMs ?? 30000` and races it, so the message a caller sees is
  `Command timed out after 30000ms`.
- On expiry the executor kills the **whole process group** and rejects:
  `spawn(..., { detached: true })` then `process.kill(-pid, "SIGKILL")`. The caller's output is
  lost with the process.
- `createBuiltinTools` accepts the knob (`executorOptions.bash.timeoutMs`, or a top-level
  `bashTimeoutMs`) — but the session path calls it internally with no executor options, and
  **`CoreSessionConfig` has no `executorOptions` / `bashTimeoutMs` field**. An embedding host has
  no supported way to raise the budget.
- `RunCommandsInputSchema` is `{ commands: string[] }` with `z.core.$strip`, so a per-call
  `timeout` argument is stripped before the runner sees it. This is upstream issue
  [cline/kanban#90](https://github.com/cline/kanban/issues/90) ("run_commands tool ignores timeout
  parameter", labelled `bug` + `sdk`); the analysis above is in a comment there.

**Report it upstream on stock behaviour only.** `kanban task land`, `--status` and the rest of
`src/workspace/task-land*.ts` do not exist in the upstream repository — they are this fork's work
(`upstream/main` has no `src/workspace/task-land.ts`). A report there has to stand on something the
product can reproduce without us, which for this defect is `run_commands` with `sleep 36` plus a
`timeout` argument, and that is how issue #90 is framed. Citing a fork-only command as "Kanban's own"
makes the report look fabricated and buries the real defect.

**Two other timeouts look like this one and are not.** `runtime.runCommand` (the tRPC mutation behind
"Open in \<editor\>", `src/cli.ts` → `runScopedCommand`) kills its child after a flat 60 s, and a
project's `worktreeSetupCommand` gets `timeoutMs ?? 10 min`
(`src/workspace/worktree-setup-command.ts`). Neither is on the agent's shell path, so neither changes
what the model's `run_commands` call is allowed to take — a fix to one of those is not a fix to #90,
and the issue thread already had to say so once.

## Why it lands on Kanban

`kanban task land` is only a client. The land runs inside the runtime
(`workspace.landTask` → `landTaskWork`), so killing the CLI at 30 s kills the *report*, not the
work: the land goes on to commit, integrate, push and fast-forward the checkout. A land can
legitimately take 1–3 minutes — a commit through the repository's pre-commit hook, a fetch, a
rebase, a memory-file merge (a model call, see `src/memory/project-memory-merge.ts`), a push, and
a second fetch for the base checkout.

So the failure is not "the command was too slow"; it is "the caller cannot see the outcome". That
half is Kanban's to fix and is fixed:

- `kanban task land` records its response per task
  (`src/workspace/task-land-result-store.ts`), before returning it.
- `kanban task land --status` (`src/workspace/task-land-status.ts`) reports the worktree, the last
  result and any land still in flight, without taking the repository lock.
- A second land for the same task in the same runtime joins the one already running
  (`withInFlightLand` in `src/workspace/task-land-inflight.ts`) instead of queueing behind the file
  lock for minutes and timing out again.

## What is still upstream

Anything that makes the *command* itself run longer than 30 s, which includes every long test
suite and build, not just landings:

1. an optional bounded `timeoutMs` on `RunCommandsInputSchema`, honoured by the executor, so a model
   can ask for more time on the one command that needs it;
2. `CoreSessionConfig.executorOptions` (or `bashTimeoutMs`), so a host can raise the default or the
   ceiling for all shell commands;
3. the 30 s default staying as it is — it is right for `ls` and `git status`.

Until then: do not patch `node_modules`, and do not add a retry loop that hides the timeout. The
agent-facing prompts and the task worktree contract say the cut-off is not a land failure and point
at `--status`, which is the only honest answer available from inside Kanban.
