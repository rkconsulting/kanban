# Auto-continue

Goal: when an agent ends a turn without finishing the task, Kanban nudges it along instead of
leaving the card parked in `in_progress` until a human types "continue".

## Why a status marker

A finished turn and an out-of-turn turn are indistinguishable from the outside — the session just
stops producing output. Guessing from diffs, hook activity or message heuristics is unreliable and
expensive. So the task prompt asks the agent to close every turn with one line:

```text
KANBAN_STATUS: complete | partial | blocked
```

That marker is the primary signal. Everything else (provenance, plan mode, checkpoints, budget) is
a guard rail around it.

## Pieces

| Module | Role |
| --- | --- |
| `src/auto-continue/task-status-marker.ts` | closer text, idempotent append, tolerant marker parser, `resolveTaskSessionPrompt` (home-session exclusion) |
| `src/auto-continue/decide-auto-continue.ts` | pure tier-0 decision table + nudge prompt |
| `src/auto-continue/decision-request-detector.ts` | pure, conservative detection of a turn that stopped to ask the user for a decision |
| `src/auto-continue/auto-continue-judge.ts` | `AutoContinueJudge` port for the optional second opinion |
| `src/auto-continue/decisions-client.ts` | Decisions/System One API client — zod-validated request/response, shared by both providers |
| `src/auto-continue/decisions-provider.ts` | provider profiles (OpenRouter proxy vs TypeSafe direct), endpoints, env vars, model normalization |
| `src/auto-continue/auto-continue-judge-factory.ts` | builds the provider-appropriate client + judge, null without a key |
| `src/auto-continue/jev-auto-continue-judge.ts` | `AutoContinueJudge` backed by Jev; two `noul` questions, thresholded |
| `src/auto-continue/auto-continue-settings.ts` | settings file (`~/.cline/kanban/auto-continue.json`), defaults, provider-aware key fallbacks |
| `src/auto-continue/auto-continue-service.ts` | joins tier 0 + tier 1 into one decision for a finished turn |

Wiring: `runtime-api.startTaskSession` decorates the prompt through `resolveTaskSessionPrompt`, so
the Cline SDK path and every PTY agent inherit it from one place.

## Why Jev rather than a chat completion

A chat completion would need a prompt, an output format, and a parser, and would still return
prose on a bad day. Jev is a System One decision model: it answers a typed question with a
probability and its own `usage.cost`, so the loop thresholds a number instead of coercing text.
`runSdkOneShotCompletion` is deliberately not used here — it answers in prose.

Verified contract (identical envelope on both providers):

```text
POST https://openrouter.ai/api/alpha/decisions      Authorization: Bearer <OPENROUTER_API_KEY>
POST https://api.typesafe.ai/v1/systemone          Authorization: Bearer <TYPESAFE_API_KEY>
{ model, state, questions }                         questions.<key>.type: noul | choice | score | box
-> { id?, model, provider?, answers, usage }
   answers.<key>: { type:"noul", noul: 0..1, confidence? } | { type:"choice", choice, probabilities? }
                | { type:"score", score, legend?, probabilities? } | { type:"box", box }
                | { type:"refusal" }                     <- provider declined; fail closed
   usage: { input_tokens, output_tokens, cost? }
```

- Model names are provider-specific: OpenRouter addresses `~typesafe/jev-latest` (or a pinned
  `typesafe/jev-1.13`), TypeSafe's direct API uses the bare `jev-latest` / `jev-1.13`.
  `normalizeDecisionsModel` rewrites between the two schemes on every settings save.
- OpenRouter accepts `session_id` and `X-OpenRouter-Title` attribution; the direct API takes
  neither, and its usage has no `cost`. Everything else is shared by `decisions-client.ts`.
- Errors are documented per status (400/401/402/403/404/413/429/5xx); the client raises
  `DecisionsError` with the status and the provider's message.
- API keys come from the settings file, then the provider env var (`OPENROUTER_API_KEY` /
  `TYPESAFE_API_KEY`). OpenRouter additionally reuses the main Cline connection's key when that
  connection is OpenRouter; TypeSafe never does. The browser only sees the `*Configured` flags.

## Tier-0 decision order

1. `enabled` — the feature ships off.
2. `cancelled` — user stop, or a newer turn superseded this one (epoch bump).
3. `provenance` — only `kanban`-owned sessions.
4. `planMode` — plans never converge, so never nudge.
5. `sessionState` — only `idle` / `awaiting_review`.
6. marker — `complete` and `blocked` stop; **missing markers stop** (fail closed).
7. decision request — a `partial` turn whose message reads as a question list or a closing either/or question stops (`awaiting_decision`).
8. stall — `partial` with no new turn checkpoint stops.
9. budget — `DEFAULT_AUTO_CONTINUE_NUDGE_BUDGET` nudges per session, then stop.

The judge runs only on step-9 survivors and can only turn `continue` into `stop`. It asks two
`noul` in the one call — "has the agent finished, or is it stopping mid-task?" and "is the agent
waiting on the user?" — with the task prompt, the final message and the attempt counters as `state`,
and thresholds both probabilities at
`DEFAULT_FINISHED_PROBABILITY_THRESHOLD` (0.7). Refusal, a missing answer, an unexpected answer
type or a transport error all mean "do not nudge".

## Phase status

- [x] Phase A — task-prompt closer + tolerant marker parser, wired at the session start boundary.
- [x] Phase B — `decideAutoContinue` + tier-0 heuristics + `AutoContinueJudge` port, unit-tested.
- [x] Phase D — OpenRouter Decisions client + Jev judge, zod-validated, fail-closed, cost-aware.
- [x] Phase E1 (runtime) — settings file + defaults (off), `getAutoContinueSettings` /
      `saveAutoContinueSettings` / `evaluateAutoContinue` tRPC procedures, and
      `auto-continue-service` joining tier 0 and tier 1. API keys never leave the runtime: the
      browser only learns `openRouterApiKeyConfigured` / `openRouterApiKeyShared` /
      `typeSafeApiKeyConfigured`.
- [x] Phase E2a (web UI plumbing) — `web-ui/src/runtime/auto-continue-query.ts` (settings
      fetch/save + decision request), `web-ui/src/hooks/use-auto-continue.ts` (turn-end trigger with
      the `use-review-auto-actions` guards: one decision per finished turn via a
      `state:updatedAt` key, one in-flight evaluation per task, in_progress-only, silent on both
      decision and send failures), and the optional `autoContinueCount?: number` on `BoardCard`.
      8 hook tests cover the guards.
- [x] Phase E2b (web UI wiring) — the loop is live:
      - `useAutoContinueSettings` (`web-ui/src/hooks/use-auto-continue-settings.ts`) loads the
        settings per project (separate endpoint, so not part of `use-runtime-config`).
      - `App.tsx` builds `evaluateAutoContinue` from `requestAutoContinueDecision` and passes
        `autoContinueEnabled` + `evaluateAutoContinue` into `useBoardInteractions`.
      - `use-board-interactions.ts` mounts `useAutoContinue` with `sessions`, a
        `sendAutoContinuePrompt` transport, and an `onNudgeSent` that increments
        `autoContinueCount` on the card. Transport: a Cline session takes the text as one chat
        turn; a PTY agent gets the paste-then-Enter pair (submitting `\r` to Cline would send a
        second, empty message).
- [x] Phase E2c (surfaces, partial):
      - **Transcript marker**: `runtimeTaskSessionInputOriginSchema` (`user` | `auto_continue`) on
        the session-input request, threaded `use-task-sessions` → `runtime-api` →
        `cline-task-session-service`. A nudge turn is recorded as a `createMessage(taskId,
        "system", AUTO_CONTINUE_NOTE)` line instead of a pushed user message, so the transcript
        reads "Auto-continue: the agent stopped mid-task, so Kanban nudged it to keep going" — the
        prompt still reaches the model. Covered by a service test asserting roles `["user",
        "system"]` and that the nudge text never appears as a message.
      - **Card badge**: `autoContinueCount` renders as an amber `Auto-continue ×N` pill in
        `board-card.tsx`.
- [x] Phase E2d (settings surface): Settings → Auto-continue, a self-contained
      `components/shared/auto-continue-section.tsx` (same shape as `ProjectMemorySection`) mounted
      from `runtime-settings-dialog.tsx` with a nav entry and `data-settings-section` anchor. Covers
      the enable toggle, provider selector (OpenRouter / TypeSafe), the matching write-only key
      (shows "Already set" from `openRouterApiKeyConfigured` / `typeSafeApiKeyConfigured`, and
      notes when OpenRouter is reusing the main connection's key), model, finished threshold and
      nudge budget, with dirty detection and inline validation.
- [x] Phase E2e (task cost tally): a task's total spend is the agent's own reported cost
      (`RuntimeTaskSessionSummary.usage.totalCostUsd`) plus Kanban's auxiliary spend for that task —
      today the auto-continue judgements. `utils/task-cost.ts` (`resolveTaskCost`) owns the sum and
      keeps `totalCostUsd: null` when nothing is priced, so an unpriced task never renders a
      confident `$0.00`. `BoardCard.autoContinueCostUsd` accumulates `AutoContinueJudgement.costUsd`
      on each nudge, and `board-card.tsx` renders a `$x.xx` pill with an agent / auto-continue /
      total tooltip breakdown.
- [x] Phase E2f (single source of truth): `autoContinueCount` / `autoContinueCostUsd` live on
      `RuntimeTaskSessionSummary` and are recorded runtime-side by `recordAutoContinue` (terminal
      session manager and the Cline session service, both emitting the summary) when
      `evaluateAutoContinue` returns `continue`. The card, detail view and composer all read the
      summary they already receive, so there is no per-surface threading and no second copy on
      `BoardCard`. Recorded at decision time rather than on the client's send because the judge call
      is what Kanban actually paid for.
- [~] Phase C — `SdkOneShotJudge` dropped: prose completions are the wrong primitive for a
      probability decision, and Jev gives a threshold plus its own cost.

The loop is complete end to end and switchable from Settings → Auto-continue: a finished turn in
`in_progress` triggers `evaluateAutoContinue`, tier 1 confirms with Jev, and a `continue` decision
is written back into the session as an automatic note. It ships disabled — a wrongly-nudged agent
burns tokens on finished work — so the first-run experience is unchanged until the toggle is on.
