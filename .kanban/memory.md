# Kanban project memory

## Working with the user
- **Plan first on feature work:** inspect the codebase, present a concrete plan naming exact files/line refs/invariants, then stop for explicit approval before any write tool or file edit. The user says when to implement.
- Expect design input beyond the literal ask: sketch what else belongs, then converge; do not implement extras unasked.
- End plans with the behaviour changes needing an explicit yes/no, plus numbered questions when there are real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then Phase 1. Answers arrive as short directives — once the user has spoken, implement rather than re-plan.
- **Never commit or push without an explicit go-ahead.** Ask; leave the branch untouched if the user wants to verify visually first.
- Never rewrite/rebase the user's own commits in their main checkout; if diverged, report the exact state and fix command. In this task worktree: forward-only (`git merge --ff-only`), never checkout/switch/reset/stash/clean.
- Before pushing, confirm what the commit lands on top of `origin`, not just that it applied — a stale-base commit can silently revert newer changes.
- When a fix appears to do nothing, verify the running process and asset path before theorising; the user expects evidence from real seams.
- Do not touch the dependency tree/lockfile unasked — offer options and a recommendation.
- **Author filter:** only our-author commits count in a “what's missing from the branch” sweep; upstream contributors' commits (e.g. James Arlen) are not ours.
- Ask before running validation suites (biome/typecheck/tests).
- Harness appends `GIT_STATUS:` / `KANBAN_STATUS:` to some turns — boilerplate reporting, not new work. Never report `committed`/`pushed` for a turn that only planned or investigated.

## Session state — READ THIS FIRST
- **Nothing in flight, nothing approved.** Both dependency merges are **shipped and pushed**: `origin/rkc-custom` = **`b2d2019b`** = merge commit `40c8399e` of `upstream/20261106a-vmp-floor-lifts` on top of `8a1d7004`. Two `chore(memory)` commits that landed mid-flight were folded in, so the push was a clean fast-forward.
- **Replayed noise — do not re-derive or re-litigate.** Replayed verbatim many times: (a) the “Done — merged and pushed / 7 floors / 0 conflicts / js-yaml question / your step: npm install” report, (b) the post-worktree-merge “what landed / 17 conflicts / validation” report, (c) the upstream branch survey, (d) the **restore-feedback plan** (replayed 4×, still only a plan — no files touched, 4 decisions awaiting answers; see below). Older replays (restart plan, “restart moves cards to Done” bug, Option A vs B, pre-approval merge plan) are pre-ship history with stale line refs.
- **Outstanding, all awaiting a user message:**
  1. `npm install` in `/Users/rob/dev/projects/kanban` — lockfiles changed twice now, and `node_modules` is symlinked from that checkout (outside this task). Use `npm install`, **not `npm ci`**: the merged lockfile came from the upstream branch's tree. Typecheck/fast tests pass on the current install.
  2. Offered, unconfirmed: bump `js-yaml` override floor from `>=4.3.1 <5` to `>=4.3.2 <5` in `package.json` + `packages/desktop/package.json` (clears CVE-2026-84375; no `js-yaml` resolved in our lockfile today, so it only bites on next install).
  3. One-line `AGENTS.md` addition: `main` is the fork's PR-staging branch; task work commits belong on `rkc-custom`. Proposed, not written.
  4. Optional: read `feat-scheduling` and write up how it fits our task/auto-continue seams (offered, unconfirmed).
  5. **Restore-feedback plan (proposed, never approved)** — awaiting answers to 4 questions: card-only vs toast vs blocking overlay; extend to `kickoffTaskInProgress`; rename `resumeSessionLoadingById` → `pendingTaskSessionById`; label wording.

## Branch topology / git facts
- **`main` is the fork's PR-staging branch** (upstream base + one-off cherry-picks). **`rkc-custom` is the working branch — task work commits belong there.**
- `main` is an **ancestor** of `rkc-custom` (`git rev-list --left-right --count main...rkc-custom` → `0 101`), so future `git merge main` is a no-op and the drift cannot return. `main` itself untouched (no force-push).
- History on the branch: `9cac2165 [FEAT] provision task worktree dependencies reliably` (ours), `abd4912c` + `98c73738` (upstream security floors: electron `^41.10.7`, nanoid, js-yaml, postcss, dompurify), merge `63313990` + `4403da96` (worktree deps), merge `40c8399e` + `b2d2019b` (VMP floors).
- The worktree-deps feature existed in 3 byte-identical variants (`9cac2165` on `main`, `cf74e50f` `pr/18-worktree-deps`, `e474a83d` `fix/worktree-deps`); `9cac2165` was used — no need to compare again.
- The 17 worktree-merge conflicts all took **our** skeleton (staging swap, lossless rebuild, linked checkouts, session-worktree resolution) with the incoming extraction adopted underneath.
- The task worktree can run a **detached HEAD lagging local `rkc-custom`** because Kanban auto-commits memory in the user's checkout mid-session; `origin/rkc-custom` can lag too. Expect the race again: fold new commits in (`git merge --ff-only`, taking the branch side for `.kanban/memory.md`) rather than re-pointing or force-pushing.
- Push rejected: `git fetch origin && git merge rkc-custom`; if it still can't fast-forward, land from a scratch checkout — never re-point this worktree.
- `git merge` does **not** trigger husky — run `typecheck` + `test:fast` explicitly after a merge.

## Dependency override inventory (ours — must survive every merge)
`nanoid` (both ranges), `js-yaml >=4.3.1 <5`, `postcss`, `dompurify`, `protobufjs`, `simple-git`, `esbuild`, `ws`, plus desktop's `electron ^41.10.7` / `esbuild ^0.28.1`. VMP merge also brought: `undici ^6.29.1`, `zod ^4.6.6`, `fast-uri >=3.1.9 <4`, `ip-address >=10.7.4 <11`, `hono >=4.13.11 <5`, `@hono/node-server >=1.19.18 <2`, `fast-xml-parser >=5.12.0 <6`. Those four files (3 package.jsons + root lockfile, 6-line desktop lock touch) are the only ones a floor merge should change.

## Upstream survey (done — do not re-derive)
- `upstream/main` = `98c73738` and is an **ancestor of our HEAD**: nothing new to take from `main`.
- **`20261106a-vmp-floor-lifts` is merged** (was the newest upstream commit anywhere, 2026-11-13; 0 conflicts). Nothing further to take from the VMP family except the `js-yaml` floor below.
- **`20260921a-kanban-js-yaml-override-floor`**: raises `js-yaml` to `>=4.3.2 <5`, past CVE-2026-84375. We're at `>=4.3.1 <5`. Only known remaining gap vs upstream — offered as a tiny local commit, awaiting the user.
- `pr/desktop-runtime-store` (#440): ~3.7k lines, runtime-store/auto-update + IPC + `KANBAN_CLI_OVERRIDE`, 1.1k lines of tests; 2 mechanical conflicts (based on the older `packages/desktop/package.json` — keep our electron/esbuild + overrides, add `pacote`/`semver`). Only worth it if we ship the desktop app; `KANBAN_CLI_OVERRIDE` alone is the useful piece.
- `feat-scheduling`: 1.8k lines / 21 files, scheduled + recurring task starts, scheduling UI. Stale base, small surface — **mine the idea, don't merge.**
- `max/remote-file-browser-2`: 2.4k / 16 files, remote file browser, git-clone wizard, path autocomplete. Relevant to SSH/tunnel usage; stale.
- `eve_job-queue-and-agents` (15k/69), `feat/cloud-execution-contract` (21.7k/84, John Choi), `hackathon-03-31-2026` (8.3k/70): huge and stale — read for ideas only; hackathon is multi-user/admin, not our direction.
- Remaining `refs/remotes/upstream/*` (`cline/*`, `arafatkatze/*`, older `pr/desktop-*`, older VMP branches) is already in main squashed, merged, or superseded.

## Worktree dependency provisioning (shipped) — architecture
- New modules under `src/workspace/`: `worktree-materializer.ts`, `worktree-setup-command.ts`, `worktree-dependency-mirror.ts`, `managed-excludes.ts`, `ignored-paths.ts`. Our `task-worktree.ts` skeleton kept; ~150 lines of inline mirroring deleted, file 994 → 822 lines.
- **One patch module only:** `src/workspace/worktree-patch.ts`. Incoming `task-worktree-patch.ts` was deleted; the trashed-task patch store moved into `worktree-patch.ts` — don't reintroduce a second home.
- `src/config/project-config-paths.ts` (14 lines) holds `getRuntimeProjectConfigPath`, extracted to break the `runtime-config` ↔ `project-worktree-config` import cycle.
- `src/core/runtime-logger.ts` (`reportRuntimeWarning` / `setRuntimeWarningSink
