# Kanban project memory

## Working agreements & protocols
- **Plan first:** inspect code, give a concrete plan naming exact files/lines/invariants, then stop for explicit approval. Short directives mean **implement, don't re-plan**.
- **"Inspect only, no write tools" is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns.
- **Report once, then wait.** Silence ≠ approval; treat it as waiting, not a new task. Verbatim re-sends are no-ops: don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, touch files, or tally copy counts. If a nudge is needed: one short line — "Still waiting on approval / go-ahead." Never the body. Plans live in project memory.
- **Never re-emit a delivered plan or report.** A turn with no new instruction = awaiting approval. Assume "another batch of the same" unless content actually differs. Whole batches of duplicates have already arrived (e.g. one batch = 7 verbatim copies of the dangling-`tool_use` follow-up + 2 of the accent report). Fully distilled payloads that must never be reposted:
  - (a) Phantom "Thinking…" completion report ("Done and validated / Root cause (two layers, both fixed)").
  - (b) Land/⇅ memory-divergence diagnosis + P1–P10 / B1–B10 / 7-questions plan.
  - (c) Base-ref display completion report ("base ref was never rendered"); (d) "Locked in — what your seven answers change" plan.
  - (e) Land/memory completion report ("three separate faults, one root cause") + landing-state ask + TODO.md-overwrite / uncommitted-memory flags.
  - (f) Land rewrite landed (`6fd0ab37`, 59 files) with push-rejected design; the "Actual reason" non-fast-forward report (`660ca7be`, base `a9edb5af`, ours `7c2af7fb` + `660ca7be`, theirs `b8533467` + `2e4e5453` = 2 ahead / 2 behind, cherry-pick remedy).
  - (g) Blocked-landing diagnosis for `660ca7be` — resolved, approved, executed; do not re-diagnose or re-offer. (h) Landed report "cherry-pick onto the live tip worked" (`25ec2d26`).
  - (i) Dangling-`tool_use` diagnosis + repair plan (4-part and 5-part variants); "That message is the missing half of the picture" 5-part follow-up — all no-ops.
  - (j) Accent-variant / `Open Feature Branch` button completion report (re-sent; no-op). (k) New-task dialog / prompt-composer sizing plan (awaiting approval; do not repost).
  - **Do not tally exact copy counts** — the number drifts and adds no information.
- Expect design input beyond the literal ask: sketch what else belongs and converge; don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when work ships; move items to Shipped in `TODO.md`.
- **Never commit/push/land without explicit go-ahead.** Landing is the user's call; leave the branch untouched for visual verification if asked. When approved, agents commit in the worktree and stop.
- Hand-run `fetch` / `rebase` / `cherry-pick` / `push` is forbidden unless the user explicitly authorises that specific operation. **No force-push, ever.**
- **Land from this worktree with `kanban task land`** (`--branch <name>` for a feature branch): commits/squashes, integrates, pushes to base, fast-forwards the user checkout. `kanban task land --abort` unwinds a paused integration.
- **Active branch here is `rkc-custom`** (not `main`); `--branch` reflects that.
- **Never move/run git in the user's checkout** at `/Users/rob/dev/projects/kanban` (no pull, fast-forward, reset, or git there). Base sync fast-forwards it, or the user runs `git -C … pull --ff-only` / the top-bar `⇅`. We only report state and the command.
- Never rewrite/rebase user commits in their main checkout. If diverged, report exact state + fix command. In this worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- Before pushing, confirm the commit lands on top of `origin`, not merely that it applied — stale-base commits silently revert newer changes. Since the land rewrite, `land` itself fetches/rebases; don't hand-roll it.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine.
- Don't touch dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in "what's missing from branch" sweeps.
- Ask before validation suites, except where an approved plan already authorised them.
- **Small-file rule:** split rather than grow a file past ~hundreds of lines; extract a shared helper rather than copying a block a third time.
- Mutation-check new tests: confirm each fails without its fix.

## Hard rules (`AGENTS.md`)
- **No monkey-patching `node_modules`.** **No retry loop around SDK `send`.**
- **No silent no-ops** — surface anything dropped/skipped (e.g. a system note in the transcript).
- A resolved send is **not delivered** until the pending queue proves it.
- **Never bypass the pre-commit hook** — no `--no-verify`, never delete the `.git` lock file. Fix the underlying issue.

## Architecture & conventions
- Kanban is a server + web app; runtime changes are server-side unless explicitly UI-only.
- Task-scoped work happens in a git worktree (`git worktree add --detach`, so `branch` is `null`); the user's main checkout is separate and read-only to agents.
- `IMPLEMENT.md` = in-flight plan state (cleared on ship, often landed as an intentionally emptied file); `TODO.md` = backlog with a Shipped section.
- **Known deferred item:** a committed conflict-marker region inside `TODO.md` on `rkc-custom` is unresolved. Until it is its own task, preserve it byte-for-byte (marker count unchanged) when resolving `TODO.md` conflicts — do not "helpfully" clean it up.

## Build, commands & validation
- `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npx vitest run test/runtime`, `npm --prefix web-ui run typecheck`, web-ui vitest (`npx vitest run`), `biome check` on touched files.
- **Server-side changes are only live after** `npm run build` + restarting `kanban`; always include "rebuild + restart" in hand-off notes.
- **Runtime staleness gotcha (bites every time):** the always-on process runs the code loaded at startup, so a `src/**` fix does nothing until rebuild + restart. A stale `web-ui/dist` alone only needs `npm run web:build`; UI appears after that or via `npm run web:dev` from this worktree against the live runtime (`KANBAN_RUNTIME_PORT`).
- Pre-commit hook runs **both** biome lint *and* biome format. `biome lint` passing does not guarantee the commit passes — let the formatter reflow **new/edit files** (especially new test files) before the first commit attempt (cost a round-trip).
- Test suites are per-area; re-run affected suites after formatting fixes.
- Latest green: runtime **1062 passed** (`test:fast`); web-ui **711 passed / 100 files** + `tsc --noEmit` clean; biome clean on all touched files. Superseded counts: 1060/108, 710 web, 700/98, 689/97, 678 pre-base-ref, 1027 runtime. The `rkc-custom` landing task reported 1019 green — branch-specific, not a regression signal.
- Landing a task from this worktree: `kanban task land` (commits, integrates, pushes to base, fast-forwards the user checkout).

## Status
- **All three earlier workstreams landed** via `kanban task land` — commit **`89b59567`** ("Landed", pushed). Worktree clean, `HEAD == origin/rkc-custom`, user checkout fast-forwarded. First attempt paused on three overlapping files (base had moved, sibling landings); the resolution that worked: keep both shipped sections in `IMPLEMENT.md`/`TODO.md` (ours on top), take base's rewritten default-base-ref tests in `card-detail-view.test.tsx`, re-apply the two resurrect tests, `git add`, re-run land → resumed and pushed.
- Precedent fix for a rejected push: scratch cherry-pick `660ca7be` → `25ec2d26` (14 files, 616 insertions), fast-forward `0b062f0a..25ec2d26`, checkout skipped at `51ed6794`.
- A later read-only inspection found the worktree clean at **`2779c0d0`** (before the accent edits).
- **Web-UI accent variant: implemented, validated, NOT committed/landed** — awaits go-ahead for `kanban task land`.
- **Dangling-`tool_use` repair (5-part plan): not approved, no files modified.** Blocked on answers to open questions 1–5.
- **New-task dialog / prompt-composer sizing: plan delivered, not approved, no files modified.** Awaiting answers to its open questions.
- **`TODO.md` was overwritten** (was ~74 KB of backlog, now a task phase checklist); recoverable via `git show 8c597b15:TODO.md` — restore only on request.
- `.kanban/memory.md` in the user's checkout had an uncommitted memory change deliberately left for the user.

## Shipped: phantom "Thinking…" / resurrect fix
Selecting an `in_progress`/`review` card after a runtime restart ran resurrect → `startTaskSession({ resume: true })`. For the native Cline agent this was broken at two layers:
1. **Empty prompt** (`resolveTaskSessionPrompt` leaves empty prompts untouched) → `shouldSendInitialTurn` false → no turn, no model call; the summary was rebuilt from `createDefaultSummary`, dropping `GIT_STATUS`/`KANBAN_STATUS`, final-message line, warning, context figures and turn checkpoints.
2. The SDK still created a real session; `@clinebot/core` upserts every new session row as `status: "running"` and emits `{type:"status"}`, which `cline-event-adapter` promoted to `running` — nothing ever settled it. `showAgentProgressIndicator = state === "running"` left the spinner/"Thinking…" forever, the composer offered Pause, and a reply was **steered** into a nonexistent turn.
- `runtime.sendTaskChatMessage` already cold-starts a persisted session on first send, so the eager resume bought nothing.
- **Fix 1:** `src/cline-sdk/cline-event-adapter.ts` — a session-status event no longer promotes a settled summary to `running`; only real turn activity does. (Alone kills the phantom spinner and phantom steer.)
- **Fix 2:** `web-ui/src/components/card-detail-view.tsx` — `useTaskSessionResurrect` skipped when the native chat owns the card, so a review card waits for the user. A **CLI terminal is still resumed** on selection (a PTY can't be typed
