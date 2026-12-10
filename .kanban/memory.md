# Kanban — project memory

## Working agreements
- **Plan first:** inspect code; give concrete plan naming exact files/lines/invariants; stop for explicit approval. A short directive means **implement, don’t re-plan**.
- **“Inspect only, no write tools” is absolute:** leave worktree clean; state “no files have been modified” even on plan turns.
- **Remote inspection is read-only:** `git log` / `gh api` only; no `git fetch`, remote mutation, or network during inspection.
- **Report once, then wait.** Silence = awaiting approval, not approval. **Never re-emit a delivered plan/report/completion summary.** Duplicates are zero-work; assume same batch/same payload unless content differs. Don’t track copy counters. If a nudge is needed, one short line only: “Still waiting on approval / go-ahead.” Never re-send the body.
- Report landings as **one short line per item** (commit, pushed, local checkout, follow-up).
- **Task status protocol:** final lines of each turn must be exactly:
  `GIT_STATUS: <uncommitted|committed|pushed>`
  `KANBAN_STATUS: <complete|partial|blocked>`
  `uncommitted` unless *this turn* committed/pushed; `partial` when work remains and next step is known—keep working, don’t ask permission. Never echo placeholders.
- **New plans:** expect design input beyond literal ask; sketch what else belongs and converge, but don’t implement unasked extras. End **new** plans with explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval:** update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when shipped; move item to Shipped in `TODO.md`.
- **`IMPLEMENT.md` may hold another workstream’s live plan** (currently cross-project handoff, phases 2–3 open). If yours doesn’t own it, do **not** overwrite it with “Empty.”/notes; record work in `TODO.md` Shipped.
- **Docs are part of “done”:** `AGENTS.md` (conventions/tribal facts), `STRUCTURE.md` (modules + invariants), `TODO.md` Shipped entry (newest on top), `IMPLEMENT.md` cleared; substantial upstream-limitation findings get a `docs/*.md` note.
- **Small-file rule:** split rather than grow past ~hundreds of lines; extract shared helper rather than copy a block a third time.
- **Mutation-check new tests/guards** when practical: each must fail without its fix; restore files afterward and verify (diff + grep). Preferred bug-fix proof: revert guard → new test fails → restore.
- **UX framing:** never tell the user to do something they cannot do (e.g. “retry the tool call”). The app repairs/resumes; user only types a message.
- Don’t touch dependency tree/lockfile unasked—offer options + recommendation.
- **Author filter:** only our-author commits count in “what’s missing from branch” sweeps.
- **Uncommitted-by-default for UI tweaks:** “Implemented and validated. Nothing committed—worktree left for your visual check” is accepted; user reviews in their checkout. Landing is separate, explicit go-ahead.
- Ask before running validation suites unless an approved plan already authorised/named them.
- When a fix appears to do nothing, verify running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine.
- No `console.*` outside `src/cli.ts` (`grit/no-console.grit`): use `reportRuntimeWarning` from `src/core/runtime-logger.ts`.
- **Reporting format:** verdict → evidence table → plan tables keyed to file paths → behaviour changes (yes/no) → open questions.

## Repo, worktree, branches & git
- Kanban is a server + web app; runtime changes are server-side unless explicitly web-ui/UI-only. CLI entry `src/cli.ts`, tRPC router `src/trpc/app-router.ts`, contracts `src/core/api-contract.ts`; web UI source under `web-ui/`, built into `dist/` at repo root.
- Base is `origin/main` (`b0569b99`, Dec 2). Active development branch is `rkc-custom`, ~**312 ahead / 0 behind** as of `43632ae7` (was 311). Development/feature work happens here. Integration branch `rkc-custom`; land = integrate task-worktree work onto it, push, fast-forward user’s local checkout.
- Task-scoped work happens in a git worktree (`git worktree add --detach`, so `branch` is `null`); user’s main checkout at `/Users/rob/dev/projects/kanban` is separate and read-only to agents.
- In this worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- **Never commit/push/land without explicit go-ahead.** Landing is user’s call; leave branch untouched for visual verification if asked.
- Hand-run `fetch`/`rebase`/`cherry-pick`/`push` is forbidden unless user explicitly authorises that specific operation. No force-push, ever.
- **Never move/run git in user’s checkout** (no pull, fast-forward, reset, or git there). Base sync fast-forwards it, or user runs `git -C /Users/rob/dev/projects/kanban pull --ff-only` / top-bar `⇅`. Report state + command only.
- Never rewrite/rebase user commits in their main checkout. If diverged, report exact state + fix command.
- **Land from this worktree with `kanban task land`** (supported path; resumable after conflicts; `--message` for commit subject). It commits + pushes itself and fast-forwards local checkout; resolve conflicts in worktree + `git add`, then re-run land—do not hand-push.
- Land machinery: concurrency/conflict handling in `conflict-resolution-policy.ts`, land messaging in `task-land-message.ts`.
- File meanings: `IMPLEMENT.md` = live plan of current workstream; `TODO.md` = Shipped list (newest on top); `AGENTS.md` = conventions/tribal facts; `STRUCTURE.md` = modules + invariants.
- Coexisting workstream: **cross-project task handoff** — `kanban task handoff` (`--brief-file`, `--project` alias), `kanban workspace checkouts list`; its plan occupies `IMPLEMENT.md` (phases 2–3 open). A roomier new-task dialog shipped alongside.
- `.kanban/` holds runtime state (`memory.md`, `hooks.jsonl`, `hub-daemon.log`)—conflicts and stale edits happen there; `.kanban/memory.md` can conflict during land, keep both sides rather than discarding.
- Pre-commit runs Biome; a lint/format rejection blocks commit until fixed and re-run (expect formatting rejections on large resolutions).
- Proposed new runtime endpoints go beside existing ones (`getUpdateStatus`) and are mirrored in `src/core/api-contract.ts`.

## Build / runtime topology
- `kanban` on PATH resolves through nvm global (`~/.nvm/versions/node/*/lib/node_modules/kanban`) as a **symlink to the user’s checkout** (`/Users/rob/dev/projects/kanban`, installed via `npm run link`).
- Everything the CLI runs is that checkout’s last build: `dist/cli.js`, `dist/index.js`, `web-ui/dist/`, `dist/web-ui`. All CLI **and** server runtime code lives there; source-mode (`tsx`) runs bypass it.
- A task worktree has **no `dist/`, no `web-ui/dist`, and no `node_modules/.bin/kanban`**—every task agent, in every worktree, executes the user’s checkout build, never its own branch’s code.
- **A browser reload is not a rebuild.** It re-fetches the SPA from the already-running process; it does not rebuild `dist/*.js` and does not restart node.
- New CLI flags exist only after **`npm run build` + runtime restart** (`npm run dogfood -- --skip-build`). `DEVELOPMENT.md` (~line 170) says rebuild before using linked command; extend that to mention restart, not reload.
- `kanban --version` reports same version (e.g. `0.1.70`) on stale/fresh builds, so it cannot reveal drift. Nothing parses `--version` output, so adding a build stamp is safe.
- **Standing rule:** a newly added `kanban` CLI flag/flag-dependent doc is unusable until user rebuilds **and** restarts; say so instead of pointing at the flag.

## Stale-build drift (observed failure mode)
- **Symptom:** `kanban task land --message …` → commander’s `error: unknown option '--message'`, even though user “just built”; agent then improvised (committed itself, let land push). Root cause was stale bundle, not code bug.
- **Order matters:** build must postdate commit adding flag. Incident: `dist/cli.js` mtime 17:28 vs `43632ae7` committer time 17:31 (~3 min stale; code at `src/commands/task.ts:1245-1281`). Old bundle still had `Kanban task <id>: land work` fallback; `29b0f40f` commit title (created 19:25) proves runtime was stale too.
- **Cheap detection:** `grep -c -- '--message' <checkout>/dist/cli.js` (0 = stale, expect ≥1); `kanban task land --help | grep -- --message`; compare `dist/cli.js` mtime with `git log -1 --format=%cI`; check for absence of `buildTaskLandCommitSubject`.
- **Root defect:** silent drift between checkout build and branch docs/flags. HEAD `AGENTS.md` / generated task contract advertise `kanban task land --message` while running runtime’s contract says plain `kanban task land`; `runtimeTaskLandRequestSchema` has `message` but no build/version handshake. Only symptom is `unknown option`.
- When a `kanban` flag is rejected, safe behaviour is surface it (report `blocked` with exact message) rather than improvise underlying git/land steps.
- **Unblock (user-side only, not possible from task worktree):** `npm run build` in checkout, restart runtime; verify `grep -c -- '--message' dist/cli.js` → 1 and `kanban task land --help`.

## Drafted fix options (delivered, NOT implemented—awaiting scope approval)
- **A** unblock: build + restart (as above).
- **B1** `scripts/build.mjs` writes `dist/build-info.json` `{version, commit, commitTime, builtAt, dirty}` (one `git log -1` + `git status --porcelain`).
- **B2** new `src/core/build-info.ts` (~40 lines) reads it beside bundle via `import.meta.url`; `null` under `tsx`; formats `0.1.70 (<sha>, built <time>)`.
- **B3** `src/cli.ts:714-735`: `--version` prints stamp; `configureOutput({ outputError })` appends one hint on `unknown option` naming bundle path + `npm run build`.
- **B4** new `runtime.getBuildInfo` beside `getUpdateStatus` in `src/trpc/app-router.ts` + `src/core/api-contract.ts`; `task`/`workspace` commands warn once per process on stderr on CLI↔runtime mismatch (stdout JSON untouched). No git spawn on hot paths; catches both directions.
- **C** `src/prompts/task-worktree-contract.ts` + call site: one line naming running build `<sha>/<time>`, with “docs may be newer; if a `kanban` command rejects a flag, report `blocked` with exact message instead of improvising.”
- **D** `DEVELOPMENT.md:170` + one `AGENTS.md` bullet: reload ≠ rebuild+restart; agent-facing `kanban` is always user’s checkout build.
- **E** `man/kanban.1` has no `task land` section at all, so `--message` is undocumented there.
- **Explicit non-changes:** land semantics, git behaviour, board state, status protocol.
- **Behaviour-change list delivered:** build suffix on `--version` YES; once-per-process mismatch warning YES; `unknown option` hint YES; “running build” contract line YES (update contract tests); new `dist/build-info.json` YES (additive; `files: ["dist"]` ships it); land semantics / git / board / status protocol NO.
- **Open questions still unanswered:** (1) scope A vs A+B vs A+B+C; (2) stamp via `dist/build-info.json` (recommended) vs esbuild `define`; (3) mismatch warn-only (recommended) vs fail-closed on `task`; (4) is “flag rejected” ⇒ report `blocked`, or is improvising acceptable; (5) document `npm run link` per worktree vs auto-warn on newer-HEAD cwd (document; auto-switch is a bigger fork).
- **Recommended if resumed:** A+B, JSON file, warn-only, blocked-and-report, document.

## Validation, build & runtime
- Standard: `npm run typecheck`, `npm run lint`, `npm run test:fast`; also `npx tsc --noEmit`, `npx biome check`; web-ui `tsc --noEmit` + `vitest`.
- **Green baselines (counts vary by branch state—ranges, not contradictions):**
  - Highest seen / items 1–7 landed: `test:fast` **111 files / 1091 tests**; web-ui vitest **102 files / 719 tests**; lint clean (~650 files); root + web-ui typecheck clean; `npm run web:build` and `npm run build` succeed.
  - Land/prompt workstream: **108 files / 1069 tests**; web-ui **100 files / 710 tests**; lint **650 files**; typechecks clean; both builds succeed.
  - Older for regression spotting: 109/1079, 1062; web-ui 100/711; lint 650–651 files.
- **Runtime staleness bites every time:** always-on `kanban` process runs *old* code, so a fix in `src/**` only takes effect after `npm run build` in user’s checkout + restarting `kanban`. Land itself was once rejected by this staleness; the land-hardening run/push also went out with pre-change build still live.
- `npm run link` wires global `kanban` to checkout; `npm run dogfood -- --skip-build` relaunches against existing build.
- **Web-UI changes:** need `npm run web:build` + reload in user’s checkout, or `npm run web:dev` from this worktree against live runtime on `KANBAN_RUNTIME_PORT`. A task worktree has no `web-ui/dist`. A stale `web-ui/dist` alone needs only `web:build`; server/runtime code needs `npm run build` + `kanban` restart.
- After landing either workstream follow-up is identical: rebuild + restart, then `npm run web:build` (or `web:dev`).
- Logs: `.kanban/hooks.jsonl` and `hub-daemon.log` (raw provider errors land in both).

## Land / conflict resolution
- If base moved while task was in flight, land pauses; **resolve conflicts in worktree, `git add`, re-run `kanban task land`**—it resumes integration and pushes. **Never `git rebase --abort`.**
- Conventions required:
  - `.kan
