# Draft: a cancelled tool call poisons the persisted history

Status: local draft, not filed. Keep this file as the reference for the upgrade path.

## Problem

When a run is stopped while a tool is executing — a Pause, an interrupt, a session stop, a killed
process — the assistant message holding the `tool_use` is already persisted, but the matching
`tool_result` never is: it is only written once the tool returns. The session history is left with
a tool call that has no result.

The AI SDK refuses that history outright. `convertToLanguageModelPrompt` collects every
non-provider-executed `tool-call` part and throws `MissingToolResultsError`
(`Tool result is missing for tool call …`) when it reaches the next `user`/`system` message, or the
end of the list, with an id still open. The failure happens before any HTTP request, so it is
deterministic: every later turn on that session fails the same way, and a restored session fails on
its first turn. In Kanban this surfaced as a restored card that could never be used again.

Concretely, a turn that is cancelled mid-tool leaves:

```json
[
  { "role": "assistant", "content": [{ "type": "tool_use", "id": "call-1", "name": "read_file", "input": {} }] },
  { "role": "user", "content": "next message" }
]
```

## Why it matters

There is no recovery available to the caller. `ClineCore` exposes `readMessages` but no write or
repair API, so an application cannot close the dangling call in place; it can only sanitise the copy
it hands back to `start`, and even that leaves the stored session poisoned while it stays live. The
user cannot "retry the tool call" either — tools are issued by the agent — so a single cancelled
tool call can strand a task.

## Proposed fix (either or both)

1. **Close the call when the run ends.** On a cancel/stop, append a synthetic `tool_result` for
   every outstanding `tool_use` (`is_error: true`, "Interrupted before the tool returned a result")
   before the session is persisted. That keeps the history valid for every consumer and is what the
   model should have been told anyway.
2. **Sanitise at the conversion boundary.** Before building the provider prompt, drop an unmatched
   `tool_use` (and an orphan `tool_result`) from the history, so no consumer can be blocked by a
   session that was cancelled mid-tool. Defence in depth for histories already on disk.

## Consumer-side workaround (Kanban, for reference)

`src/cline-sdk/cline-tool-history-repair.ts` performs fix (2) on the copy handed to
`cline-session-runtime.startTaskSession`, and `cline-task-session-service` repairs and re-dispatches
a turn once when the SDK still reports the refusal. That is a mitigation: the stored session stays
poisoned, and a compatible history has to be rebuilt on every later start.

## Affected versions observed

- `ai` 6.0.175 (`MissingToolResultsError` in `convert-to-language-model-prompt.ts`)
- `@clinebot/core` 0.0.x (converts `tool_use`/`tool_result` and passes the persisted history as
  `initialMessages`)
