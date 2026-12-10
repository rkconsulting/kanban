# Kanban — project memory

## Working agreements
- **Plan first:** inspect code; give a concrete plan naming exact files/lines/invariants; stop for explicit approval. A short directive means **implement, don't re-plan**.
- **“Inspect only, no write tools” is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns.
- **Remote inspection is read-only:** `git log` / `gh api` only; no `git fetch`, remote mutation, or network during inspection.
- **Report once, then wait.** Silence = awaiting approval, not approval. **Never re-emit a delivered plan, report, or completion summary** (see *Recorded deliveries*); trust the record. Verbatim re-sends are no-ops — don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copies. If a nudge is needed: one short line only — "Still waiting on approval / go-ahead." Never the body.
- **Duplicated reports are the biggest noise source** — dozens of byte-identical copies can arrive in one batch. Assume "same batch, same payload" unless content differs; any repeat is zero-work. Don't keep copy counters — they drift and add no information.

## Recorded deliveries
- **Stale-build diagnosis + fix plan (options A–E)** delivered in full; awaiting the user's scope choice. Do **not** re-emit, re-plan, or re-inspect. Worktree was clean; no files modified.

## Build & runtime model
- `npm run build` emits `dist/cli.js`, `dist/index.js`, `web-ui/dist/**`, `dist/web-ui/**`.
- `npm run link` makes the global `kanban` (under the nvm node_modules) a **symlink** to the user's checkout (`/Users/rob/dev/projects/kanban`). `npm run dogfood -- --skip-build` relaunches the runtime.
- **Task worktrees have no `dist/` and no `node_modules/.bin/kanban`** — every task agent everywhere executes the *user's checkout* last build, never its own HEAD.
- Browser reload only re-fetches the SPA from the **already-running process**; CLI and server code are `dist/*.js`, so a new flag does not exist until **rebuild + restart**.
- The agent-facing `AGENTS.md` comes from the worktree HEAD, while the generated task-worktree contract comes from the running bundle (`src/prompts/task-worktree-contract.ts`). They can disagree.
- `kanban --version` reports the same value (seen: `0.1.70`) on old and new builds — version cannot reveal drift.

## Known defect: silent build/doc drift
- Symptom: commander prints `error: unknown option '--message'` because the running bundle predates the flag.
- Quick check: `grep -c -- '--message' dist/cli.js` → 0 means stale; `kanban task land --help` should list `--message`.
- History tell: commit subject `Kanban task <id>: land work` is the pre-`--message` fallback (removed by `43632ae7`).
- `--message` for `task land` was added in `43632ae7` at `src/commands/task.ts` (~1245-1281).
- Root cause is no handshake between "what the agent reads" and "what the agent executes"; `unknown option` is the only signal.

## Pending plan (approved? no — awaiting scope)
- **A (unblock, user-only):** `npm run build` in the checkout, restart runtime, verify with the grep + `--help` checks above. Not possible from a task worktree.
- **B (recommended, make drift visible):** `scripts/build.mjs` writes `dist/build-info.json` `{version,commit,commitTime,builtAt,dirty}`; new `src/core/build-info.ts` reads it next to the bundle (`null` in tsx source mode); `src/cli.ts` (~714-735) adds the stamp to `--version` and one hint on `unknown option`; new `runtime.getBuildInfo` in `src/trpc/app-router.ts` beside `getUpdateStatus` + `src/core/api-contract.ts`; task/workspace commands warn once per process on stderr on mismatch (stdout JSON untouched). No git spawns on hot paths.
- **C:** running-build line in `src/prompts/task-worktree-contract.ts` + call site; if a `kanban` command rejects a flag, report `blocked` with the exact message instead of improvising.
- **D:** `DEVELOPMENT.md` (~170) and `AGENTS.md` — rebuild **and** restart required; the agent's `kanban` is always the checkout build.
- **E:** `man/kanban.1` documents `task list|create|start` but has no `land` section, so `--message` is undocumented there.
- Verified: nothing parses `kanban --version` output, so a suffix is safe. Land semantics, git behaviour, board state, and status protocol are unchanged.

## Open questions (awaiting user)
1. Scope: A only, A+B, or A+B+C?
2. Stamp source: `dist/build-info.json` (recommended) vs esbuild `define` constants.
3. Mismatch: warn only (recommended) or fail closed on `task` commands?
4. Agent rule when a flag is rejected: report `blocked` and stop, or improvising is acceptable?
5. Linked-CLI resolution: keep documenting "re-run `npm run link` per worktree" (recommended) or auto-warn on newer HEAD?

- **"Inspect only, no write tools" is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns.
- **Remote inspection is read-only:** `git log` / `gh api` only; no `git fetch`, remote mutation, or network.
- **Report once, then wait.** Silence = awaiting approval, not approval. A turn with no new instruction is awaiting approval. **Never re-emit a delivered plan, report, or completion summary** (see *Recorded deliveries*); trust the record. Verbatim re-sends are no-ops — don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copies. If a nudge is needed: one short line only — "Still waiting on approval / go-ahead." Never the body.
- **Duplicated reports are the biggest noise source** — dozens of byte-identical copies can arrive in one batch. Assume "same batch, same payload" unless content differs; any repeat is zero-work. Don't keep copy counters — they drift and add no information. A batch repeating a recorded plan/report gets a one-line status at most.
- Report landings as **one short line per item** (commit, pushed, local checkout, follow-up), not an essay.
- **Task status protocol:** as the **very last lines** of the final message each turn, write exactly one word per marker:
  `GIT_STATUS: <uncommitted|committed|pushed>` and `KANBAN_STATUS: <complete|partial|blocked>`.
  `uncommitted` unless *this very turn* committed or pushed; `partial` when work remains and the next step is known — keep working, don't ask permission. Never echo the placeholder lines.
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval:** update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when shipped; move the item to Shipped in `TODO.md`.
- **`IMPLEMENT.md` may hold another workstream's live plan** (currently cross-project handoff, phases 2–3 open). If yours doesn't own it, do **not** overwrite it with "Empty."/notes — record the work in `TODO.md` Shipped instead.
- **Docs are part of "done":** `AGENTS.md` (conventions/tribal facts), `STRUCTURE.md` (modules + invariants), `TODO.md` Shipped entry (newest on top), `IMPLEMENT.md` cleared; substantial upstream-limitation findings get a `docs/*.md` note.
- **Small-file rule:** split rather than grow past ~hundreds of lines; extract a shared helper rather than copy a block a third time.
- **Mutation-check new tests/guards** when practical: each must fail without its fix; restore files afterward and verify (diff + grep). Preferred proof for a bug fix: revert the guard → new test fails → restore.
- **UX framing:** never tell the user to do something they cannot do (e.g. "retry the tool call"). The app repairs and resumes; the user only types a message.
- Don't touch the dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in "what's missing from branch" sweeps.
- **Uncommitted-by-default for UI tweaks:** "Implemented and validated. Nothing committed — worktree left for your visual check" is accepted; the user reviews in their checkout. Landing is a separate, explicit go-ahead.
- Ask before running validation suites unless an approved plan already authorised/named them.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine.
- No `console.*` outside `src/cli.ts` (`grit/no-console.grit`): use `reportRuntimeWarning` from `src/core/runtime-logger.ts`.

## Recorded deliveries (do not re-emit — any repeat is a no-op)
- **Accent-outline button polish — SHIPPED.** `Open PR` uses the same `accent` outline as `Open Feature Branch` (`bg-accent/10`, `border-accent/30`, `text-accent`); `Commit + Push` remains the only solid `primary`. Commit `ece962a5` `[FEAT] Open PR button wears the accent outline like Open Feature Branch`, pushed as `68320561` on `rkc-custom` (web-ui only). `TODO.md` conflict resolved keeping both Shipped entries (ours on top).
- **Provider stream-error detail + context-meter workstream — SHIPPED.** 20 files (~+518/−44); landed `29b0f40f` on `rkc-custom` (land pause point `43632ae7`). Report covered failure shape/root cause, meter fixes (`contextTokensAt`, `contextLimitHit`, output-token reservation), validation table, resolved-send shape, `hooks.jsonl` clearing advice. Durable content in `AGENTS.md` (three tribal facts), `TODO.md` Shipped, `STRUCTURE.md`, `docs/provider-stream-error-detail-upstream.md`.
- **Landing conflict resolution for `43632ae7` — SHIPPED.** Base had moved (cross-project handoff workstream landed); four files (`IMPLEMENT.md`, `TODO.md`, `src/commands/task.ts`, `src/prompts/task-worktree-contract.ts`) resolved in the worktree, `git add`, re-ran `kanban task land` → resumed + pushed; local checkout fast-forwarded. Added `conflict-resolution-policy.ts` and `task-land-message.ts`; kept base's handoff command and prompt bullets. Notes: Biome pre-commit rejection, `.kanban/memory.md` conflict, `--message` missing from the installed build.
- **`hooks.jsonl` cleanup guidance** delivered (truncate/delete, no restart needed); `hub-daemon.log` noted as the second place raw provider errors land.
- **Stale-build drift investigation + plan — DELIVERED (inspection-only, nothing written), awaiting scope choice.** Sent once, then re-delivered many times byte-identically in one batch (zero-work). Contents captured in *Stale-build drift* below — do **not** re-derive, re-paste evidence, or re-send; a nudge is one line only.

## Stale-build drift (root cause facts + delivered plan)
- **Symptom seen:** `kanban task land --message …` → commander's `error: unknown option '--message'`, then the agent improvised (committed itself, let land push). Root cause was a stale bundle, not a code bug.
- **Topology that causes it:** `bin/kanban` → npm global (`~/.nvm/.../lib/node_modules/kanban`) → symlink → the user's checkout `/Users/rob/dev/projects/kanban` (wired by `npm run link`). A task worktree has **no `dist/` and no `node_modules/.bin/kanban`**, so every task agent everywhere executes the **user's checkout's last build** (`dist/cli.js`).
- **A browser reload never fixes a CLI/runtime problem** — it only re-fetches the SPA (`web-ui/dist`) from the already-running node process; it never rebuilds `dist/*.js` nor restarts node. The CLI **and** server runtime are `dist/*.js` → a new `kanban` flag does not exist until **rebuild + restart** (quit/relaunch, or `npm run dogfood -- --skip-build`).
- **Order matters:** the build must postdate the commit that added the flag. In the incident, `dist/cli.js` mtime was 17:28 vs `43632ae7` committer time 17:31 — ~3 minutes stale (code at `src/commands/task.ts:1245-1281`); the old bundle still had the `Kanban task <id>: land work` fallback (visible in the `29b0f40f` commit title, created 19:25 — proof the *runtime* was stale too). `grep -c -- '--message' dist/cli.js` → 0; live `--help` lacked `--message`; the running PID used the same stale `dist/cli.js`.
- **Version cannot reveal drift:** `kanban --version` reports `0.1.70` on both old and new builds. Nothing in the repo parses `--version` output, so adding a build stamp to it is safe.
- **Cheap detection:** `grep -c -- '--message' <checkout>/dist/cli.js` (expect ≥1) and `kanban task land --help | grep -- --message`; compare `dist/cli.js` mtime with `git log -1 --format=%cI`.
- **Unblock (no code; user's checkout, not possible from a task worktree):** `npm run build`, then restart the runtime (quit/relaunch or `npm run dogfood -- --skip-build`).
- **Delivered plan options (independent, nothing implemented):**
  - **A** unblock (build + restart).
  - **B1** `scripts/build.mjs` writes `dist/build-info.json` `{version, commit, commitTime, builtAt, dirty}` (one `git log -1` + `git status --porcelain`).
  - **B2** new `src/core/build-info.ts` (~40 lines) reads it next to the bundle via `import.meta.url`; `null` under `tsx`; formats `0.1.70 (<sha>, built <time>)`.
  - **B3** `src/cli.ts:714-735`: `--version` prints the stamp; `configureOutput({ outputError })` appends one hint on `unknown option` naming the bundle path + `npm run build`.
  - **B4** new `runtime.getBuildInfo` beside `getUpdateStatus` in `src/trpc/app-router.ts` + `src/core/api-contract.ts`; `task`/`workspace` commands warn once per process on stderr on CLI↔runtime mismatch (stdout JSON untouched). No git spawn on hot paths; catches both directions.
  - **C** `src/prompts/task-worktree-contract.ts` + call site: one line naming the running build, with "docs may be newer; if a `kanban` command rejects a flag, report `blocked` with the exact message instead of improvising."
  - **D** `DEVELOPMENT.md:170` + one `AGENTS.md` bullet: reload ≠ rebuild+restart; the agent-facing `kanban` is always the user's checkout build.
  - **E** optional: `man/kanban.1` has no `land` section at all (`--message` undocumented).
- **Behaviour-change list already delivered:** build suffix on `--version` YES; once-per-process mismatch warning YES; `unknown option` hint YES; "running build" contract line YES (update contract tests); new `dist/build-info.json` YES (additive; `files: ["dist"]` ships it); land semantics / git / board / status protocol NO.
- **Open questions still unanswered:** (1) scope A vs A+B vs A+B+C; (2) stamp via `dist/build-info.json` (recommended) vs esbuild `define`; (3) mismatch warn-only (recommended) vs fail-closed on `task`; (4) is "flag rejected" ⇒ report blocked, or is improvising acceptable; (5) document `npm run link` per worktree vs auto-warn on newer-HEAD cwd (document; auto-switch is a bigger fork).
- **Recommended if resumed:** A+B, JSON file, warn-only, blocked-and-report, document.
- **Standing rule regardless of plan outcome:** a newly added `kanban` CLI flag/flag-dependent doc is unusable until the user rebuilds **and** restarts; say so instead of pointing at the flag.
- On approval: write it into `IMPLEMENT.md`/`TODO.md` first, then implement.

## Repo, worktree, branches & git
- Kanban is a server + web app; runtime changes are server-side unless explicitly web-ui/UI-only. CLI entry `src/cli.ts`, tRPC router `src/trpc/app-router.ts`, contracts `src/core/api-contract.ts`; web UI source under `web-ui/`, built into `dist/` at repo root.
- Base is `origin/main` (`b0569b99`, Dec 2). Active development branch is `rkc-custom`, ~**312 ahead / 0 behind** as of `43632ae7` (was 311 before). Development/feature work happens here. Integration branch `rkc-custom`; land = integrate task-worktree work onto it, push, fast-forward the user's local checkout.
- Task-scoped work happens in a git worktree (`git worktree add --detach`, so `branch` is `null`); the user's main checkout at `/Users/rob/dev/projects/kanban` is separate and read-only to agents.
- In this worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- **Never commit/push/land without explicit go-ahead.** Landing is the user's call; leave the branch untouched for visual verification if asked.
- Hand-run `fetch`/`rebase`/`cherry-pick`/`push` is forbidden unless the user explicitly authorises that specific operation. No force-push, ever.
- **Never move/run git in the user's checkout** (no pull, fast-forward, reset, or git there

[memory truncated]
