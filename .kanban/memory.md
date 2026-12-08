# Kanban project memory

## Working agreements
- **Plan first:** inspect code, give a concrete plan with exact files/lines/invariants, then stop for explicit approval. Short directives mean *implement, not re-plan*.
- **“Inspect only, no write tools” is absolute:** leave the worktree clean; state “no files have been modified” even on plan turns.
- **Report once, then wait.** Silence ≠ approval; treat silence as waiting, not a new task. Verbatim re-sends are no-ops: don’t re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, touch files, or tally copy counts.
- **Never re-emit a delivered plan/report.** A turn with no new instruction = awaiting approval. If a nudge is needed: one short line — “Still waiting on approval / go-ahead.” Never the body. Plans live in project memory.
- **Duplicated reports are the biggest noise source.** Any copy is a pure no-op: no re-validation, re-edit, re-report, or tally. Assume “another batch of the same” unless content actually differs. Known fully distilled payloads, none to repost:
  - Phantom “Thinking…” completion report.
  - Land/⇅ memory-divergence diagnosis + P1–P10 / B1–B10 / 7-questions plan.
  - Base-ref display completion report.
  - “Locked in — what your seven answers change” plan.
  - Land/memory completion report.
  - Land rewrite landed / push-rejected / non-fast-forward reports.
  - Blocked landing for `660ca7be` and its resolution.
  - “Cherry-pick onto the live tip worked” landed report.
  - Dangling-`tool_use` diagnosis + repair plan (original 4-part and 5-part variants).
  - “Missing half of the picture” follow-up.
- Expect design input beyond the literal ask: sketch what else belongs, converge; don’t implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when work ships; move items to Shipped in `TODO.md`.
- **Never commit/push/land without explicit go-ahead.** Landing is the user’s call; leave the branch untouched for visual verification if asked. When approved, agents commit in the worktree and stop.
- Hand-run `fetch`/`rebase`/`cherry-pick`/`push` is forbidden unless the user explicitly authorises that specific operation. No force-push, ever.
- **Land from this worktree with `kanban task land`** (`--branch <name>` for a feature branch): commits/squashes, integrates, pushes to base, and fast-forwards the user checkout. `kanban task land --abort` unwinds a paused integration.
- **Active branch here is `rkc-custom`** (not `main`); `--branch` reflects that.
- **Never move/run git in the user’s checkout** at `/Users/rob/dev/projects/kanban` (no pull, fast-forward, reset, or git there). Base sync fast-forwards it, or the user runs `git -C … pull --ff-only` / the top-bar `⇅`. We only report state and the command.
- Never rewrite/rebase user commits in their main checkout. If diverged, report exact state + fix command. In this worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- Before pushing, confirm the commit lands on top of `origin`, not merely that it applied — stale-base commits silently revert newer changes. Since the land rewrite, `land` itself fetches/rebases; don’t hand-roll it.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine.
- **Runtime staleness gotcha (bites every time):** the always-on `kanban` process runs the *old* code, so a fix in `src/**` only takes effect after `npm run build` in the user’s checkout + restarting `kanban`. A `web-ui`-only change needs `npm run web:build` (or `npm run web:dev` from this worktree against the live runtime). Land itself was once rejected by this exact staleness.
- Don’t touch dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in “what’s missing from branch” sweeps.
- Ask before validation suites, except where an approved plan already authorised them.
- **Small-file rule:** split rather than grow a file past ~hundreds of lines; extract a shared helper rather than copying a block a third time.
- Mutation-check new tests: confirm each fails without its fix.

## Status: all three workstreams landed
Landed via `kanban task land`, commit **`89b59567`** (“Landed”, pushed). Worktree clean, `HEAD == origin/rkc-custom`, local `rkc-custom` checkout fast-forwarded. First attempt paused on three overlapping files because base had moved (`0f376f8b`…, sibling landings `0f376f8b`/`7a28624e`); resolution pattern that worked:
- `IMPLEMENT.md` / `TODO.md`: kept **both** shipped sections (ours on top, theirs below).
- `card-detail-view.test.tsx`: took base branch’s rewritten default-base-ref tests, then re-applied the two resurrect tests on top.
- `git add` each, re-ran land → resumed integration and pushed.
- Post-resolution validation: `npm run test:fast` **1062 passed**, web suite **710 passed**, web-ui typecheck clean, no conflict markers.

## Phantom “Thinking…” / resurrect fix — shipped
Selecting an `in_progress`/`review` card after a runtime restart ran resurrect → `startTaskSession({ resume: true })`. For the native Cline agent that resume was broken at two layers:
1. **Empty prompt** (`resolveTaskSessionPrompt` leaves empty prompts untouched) → `shouldSendInitialTurn` false → no turn, no model call; the summary was rebuilt from `createDefaultSummary`, dropping `GIT_STATUS`/`KANBAN_STATUS`, final-message line, warning, context figures and turn checkpoints.
2. The SDK still created a real session; `@clinebot/core` upserts every new session row as `status: "running"` and emits `{type:"status"}`, which `cline-event-adapter` promoted to `running` — nothing ever settled it. `showAgentProgressIndicator = state === "running"` left the spinner/“Thinking…” forever, the composer offered Pause, and a reply was **steered** into a nonexistent turn.
- `runtime.sendTaskChatMessage` already cold-starts a persisted session on first send, so the eager resume bought nothing.
- **Fix 1:** `src/cline-sdk/cline-event-adapter.ts` — a session-status event no longer promotes a settled summary to `running`; only real turn activity does. Alone kills the phantom spinner and phantom steer.
- **Fix 2:** `web-ui/src/components/card-detail-view.tsx` — `useTaskSessionResurrect` skipped when the native chat owns the card, so a review card waits for the user. A **CLI terminal is still resumed** on selection, because a PTY can’t be typed into without a live process.
- **Fix 3:** new `src/cline-sdk/session-summary-carry.ts` + `startTaskSession` — a rebuilt summary keeps the agent’s last report, activity line, warning, context figures and turn checkpoints on **both** rebuild paths. Spend travels separately as `carriedCostUs
