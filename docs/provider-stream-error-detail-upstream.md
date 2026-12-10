# Draft: in-stream provider error detail is dropped before callers see it

Status: local draft, not filed. Keep this file as the reference for the upgrade path.

## Problem

When an OpenAI-compatible provider fails *mid-stream* (HTTP 200 + an SSE
`data: {"error": ...}` chunk, which is how OpenRouter/Cline report an upstream
provider failure), the detail that explains the failure never reaches the
caller. Every layer above the HTTP client sees only the wrapper phrase
`Provider returned error`.

Concretely, for a chunk shaped like:

```json
{"error":{"message":"Provider returned error","code":400,"metadata":{"provider_name":"Anthropic","raw":"{\"error\":{\"type\":\"invalid_request_error\",\"message\":\"max_tokens must be less than 8192\"}}"}}}
```

`@ai-sdk/openai-compatible` parses it with `openaiCompatibleErrorDataSchema`
(`z.object({ error: z.object({ message, type, param, code }) })`). Zod strips
`error.metadata`, and `doStream` then enqueues only
`{ type: "error", error: chunk.value.error.message }` — the literal string
`"Provider returned error"`. `ai@6` forwards that value to
`streamText.onError({ error })`, and `@clinebot/llms` reduces it to
`wn(error)` for both its log line and the `run-failed` report.

The same payload delivered as a **non-2xx HTTP response** is fine: the
failed-response handler keeps the raw body on `APICallError.responseBody`, so
`error.metadata.raw` can be unwrapped. Only the in-stream path loses it.

## Why it matters

The wrapper says nothing actionable. A user cannot tell a provider outage from
a bad parameter, a model-id typo, or a context overflow, and the only remaining
diagnostic is the raw SSE body, which no consumer can reach.

Note that `errorStructure.errorToMessage` is not consulted for stream errors:
`doStream` hardcodes `chunk.value.error.message`. So supplying a custom
`errorStructure` alone does not fix this unless the stream path is changed too,
or the schema is extended to keep the upstream detail.

## Proposed fix (either)

1. Preserve the upstream payload in the stream error, e.g. enqueue the whole
   `chunk.value.error` object (or at least `metadata.raw`) instead of just
   `.message`, and/or accept an `errorStructure`-style transform for stream
   errors as well as failed responses. Consumers can then unwrap it the same way
   they already unwrap `responseBody`.
2. Expose the raw SSE chunk to consumers via `includeRawChunks` (already
   supported for `raw` stream parts) and document that in-stream provider errors
   arrive there, so a caller that wants detail can opt in.

A schema with `.passthrough()` for `error` would also preserve `metadata`, but
the stream path still has to forward more than `.message` for that to help.

## Consumer-side workaround (Kanban, for reference)

Kanban's `src/cline-sdk/cline-provider-error.ts` unwraps every payload shape it
actually receives (including an `error` string with a sibling `metadata.raw`)
and `src/cline-sdk/cline-provider-failure-message.ts` names the provider and
model when only a generic wrapper is reachable. That is a mitigation, not the
real detail: the raw body still cannot be recovered above this provider layer.

Two things follow from that boundary, and they are worth keeping straight:

- A **non-2xx** response is not this bug. The failed-response handler keeps the
  body on `APICallError.responseBody`, so `metadata.raw` is recoverable and the
  session summary shows the upstream sentence (`context_length_exceeded`
  included). Only the in-stream path loses it.
- A run failure can arrive as a **resolved** send whose result text is the
  wrapper, not only as a rejected promise. Both shapes now funnel through one
  failure recorder (`applyTaskFailure` in `cline-task-session-service.ts`), so
  the wrapper is never written to the transcript as assistant prose and the
  captured detail survives either way.

## Affected versions observed

- `@ai-sdk/openai-compatible` 2.0.46
- `ai` 6.0.175
- `@clinebot/llms` 0.0.38 (`createOpenAICompatible` → `streamText`)
