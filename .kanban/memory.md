# Project Memory

## What this repo is

- Kanban (research preview, Apache-2.0, `cline/kanban`) — a local long-lived Node runtime plus a
  browser control client for running many CLI coding agents in parallel. Each task card gets its
  own git worktree + agent session; state streams to the web UI over a websocket (no polling).
- Top level: `src/` (runtime: CLI, tRPC, git, terminals, Cline SDK boundary), `web-ui/` (React +
  Vite), `packages/desktop/`, `test/` (vitest), `docs/`, `.plan/` (active plans + change context),
  `scripts/` (build/dev/dogfood).
- Key docs to read before nontrivial work: `STRUCTURE.md` (architecture, Cline SDK boundary,
  shutdown invariants), `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md`, `TODO.md`. The first,
  third and fifth exist **only in this fork** — upstream tracks `AGENTS.md`, `DEVELOPMENT.md`,
  `CONTRIBUTING.md` and its own `.plan/`.
- `src/cline-sdk/` is the only area allowed to import `@clinebot/*`, and only via
  `sdk-provider-boundary.ts` / `sdk-runtime-boundary.ts`.

## Dev commands

- `npm run dev` (backend watch), `npm run web:dev` (Vite, separate terminal).
- `npm run check` = lint + typecheck + tests; `npm run build` = full production build. Both must
  pass before a PR. `npm run test:fast` also runs in the husky pre-commit hook.
- Worktrees are created under `~/.cline/worktrees/<shortid>/kanban` with `node_modules` and `dist`
  symlinked to main checkout (`/Users/rob/dev/projects/kanban/...`), so no per-task installs.

## Session usage & cost

- The Cline SDK's `usage` agent event is scoped to **one agent run**, not the session: the core
  builds a fresh agent runtime for every turn, so `totalCost` / `totalInputTokens` restart at zero
  on the next turn while `cost` / `inputTokens` / `outputTokens` / cache fields are per-call
  deltas. The real session total only exists in the core's `usageBySession` (persisted as
  `metadata.totalCost`) and is never emitted. `buildUsageSummaryPatch` in
  `src/cline-sdk/cline-event-adapter.ts` therefore accumulates the deltas; context size stays the
  per-call `inputTokens`.
- Kanban never computes cost from a pricing table. `usage.totalCostUsd` stays `null` when the
  provider reports none, and `components/shared/task-cost-pill.tsx` hides entirely rather than
  showing `$0.00` (sub-cent spend renders as `<$0.01`). Every surface that shows spend — board
  card, detail sidebar, chat composer — renders that one pill from `resolveTaskCostDisplay`
  (`web-ui/src/utils/task-cost.ts`) so they all quote the same carried + session + auto-continue
  task total.

## web-ui styling

- `web-ui/src/components/ui/cn.ts` is a plain `join`, **not** `tailwind-merge`: conflicting
  utilities resolve by stylesheet order, not class order. Never override a `Button` `size` preset
  with same-property classes (e.g. `px-*`); omit the conflicting class or pass no preset instead.

## Remotes, forks & PR publication

- `origin` = `https://github.com/rkconsulting/kanban.git`. Auth is a **repo-local** helper,
  `credential.https://github.com.helper = !gh auth git-credential`, so `gh` must be on `PATH` and
  its token must stay valid (`repo` + `workflow` scopes).
- SSH on this machine authenticates as **casadomusdev** and cannot push the rkconsulting fork
  (`git push git@github.com:rkconsulting/kanban.git` → "Could not read from remote repository").
  Keep `origin` on HTTPS; never switch it to an SSH URL.
- `upstream` = `git@github.com:cline/kanban.git`, read-only via SSH. It deliberately does **not**
  use the token helper — that helper breaks anonymous HTTPS fetches of public repos.
- The `casadomusdev` fork is retired; do not add it back as a remote.
- The `gh` CLI **is** installed and authenticated as `rkconsulting`; PRs, issues and API calls
  go through it. (Older notes claiming it was missing are obsolete.)
- Working branch: `rkc-custom`. Local `main` = the old fork commit plus upstream's dependency
  security commits merged in, and is the fork's default branch.
- Pull requests must head from the fork the **authenticated** account owns. `gh pr create --head
  casadomusdev:<branch>` fails with `must be a collaborator`; use `--head rkconsulting:<branch>`.
- Open against upstream: #688 (`perf/chat-stream`), #689 (`feat/shutdown-budget`), #690
  (`feat/sidebar-cards`, dismiss *and* restore), #691 (`fix/worktree-deps`), and the cumulative
  overview issue #692.

## Upstream publication queue

- `.pr-build/` rebuilds every publishable branch from `rkc-custom` **without checking anything
  out** (`merge-tree` + `commit-tree` only, because a task worktree's HEAD must not move):
  `spine.sh` (linear rewrite of the fork on top of `upstream/main`), `cut.sh` (18 stacked
  chapters), `solo.sh` (independently mergeable branches), `series.sh` (thematic branch series
  driven by `lib.sh`), `verify.sh` (invariants), `check.sh <branch>` (typechecks a tip from a
  scratch extraction).
- `lib.sh` primitives: `clean_tree` (strips fork-only paths `STRUCTURE.md`, `TODO.md`,
  `IMPLEMENT.md`, `.kanban/`, `.plan/`), `replay_one` (merge-tree cherry-pick onto a base),
  `resolve_theirs` (auto-resolve conflicts), `build_pr <name> <base> <msg> <commits…>`. Auto
  resolutions are logged to `.pr-build/conflicts.log`.
- Chapters are chronological slices of the fork history because only three commits replay onto
  `upstream/main` on their own. Publish one chapter at a time: **GitHub cannot stack PRs across a
  fork** — a PR base must be a branch in the target repo.
- Chapter 18 (`interrupted-turn`) must ship in the same review round as chapter 10: it repairs a
  regression the interrupt feature introduced, so upstream has no bug to fix until chapter 10
  lands. It cannot be folded into chapter 10 — its hunks were written against code that later
  chapters rewrote, and its tests assert `reportedGitStatus`, which chapter 10 does not have yet.
- A branch built from a fork tree silently **downgrades** dependency pins (the fork's `main`
  predates upstream's security commits: esbuild, dropped js-yaml/postcss overrides, nanoid floor).
  Always restore the six `package*.json` manifests from `upstream/main` unless the change
  genuinely adds a dependency.
- Series conflicts come from replaying commits out of chronological order: a group's commit whose
  original parent carried another group's edits to the same file will conflict (e.g. the biome
  formatting commit `a02ee3c` vs `card-detail-view.test.tsx` touched by `9714638`). Don't just
  drop formatting commits — upstream CI runs `biome check .` on the branch, so an unformatted
  intermediate tree fails.
- Global invariant to verify after building the series: the last branch's tree, minus fork-only
  paths, must equal `rkc-custom`'s tree. Any difference means a `resolve_theirs` auto-resolution
  silently dropped a hunk.

## Upstream contribution rules

- Upstream is **not accepting feature PRs** — only cross-platform fixes, agent compatibility,
  bug fixes, and test coverage. Keep each PR small and focused; split multi-area work.
- Feature ideas belong in a **Discussion**, but creating one in `cline/kanban` needs collaborator
  permissions (`createDiscussion` returns FORBIDDEN). `blank_issues_enabled: false` and the only
  issue template is a Bug Report, so a feature overview has to be filed as a plain issue (that is
  what #692 is, with a note explaining why).
- Upstream code rules: no `any`, no inline/dynamic imports (top-level only), production-quality
  code, tests included.
- Upstream commit style is **conventional commits** (`fix(terminal):`, `feat(agents):`, `test:`)
  with `fixes #123` / `closes #123`. This conflicts with the local fork's `[FEAT] …` / `[FIX] …`
  prefixes — reformat subjects when preparing upstream commits.
- CI on our PRs sits at `action_required` until a Cline maintainer approves the workflow run
  (first-time contributor rule), and `greptile-apps` declines to review non-allowlisted authors.
  A local `npm run typecheck` / `web:typecheck` (or `check.sh`) is the only signal available, so
  never claim CI validated something.

## History hygiene

- Kanban writes `kanban checkpoint task:<id> turn:<n>` commits into the branch alongside real
  work. They are noise for review/PRs and must be excluded or squashed out when curating history.
- Local feature commits are out of chronological order relative to each other (parallel task
  worktrees), and the fork's history contains a side branch merged back by `95e4d6c`. Linearise
  with a DAG post-order that visits a merge's parents in reverse and keeps the merge commit.

## Git identity & authorship

- Local git identity is `rkconsulting <rkirscht242@gmail.com>` (GitHub account `rkconsulting`,
  id 37207800). Do not use the retired `rkirscht <admin@rkc-tech.de>` identity — it maps to no
  GitHub account.
- Published branches are authored *and* committed as
  `Robert Kirscht <37207800+rkconsulting@users.noreply.github.com>` (see `.pr-build/author.env`),
  which links the commit to the account without publishing the gmail address.

## Git & tooling gotchas

- `git rebase --continue` / cherry-pick continuation hangs waiting on an editor for the commit
  message. Always run `GIT_EDITOR=true git rebase --continue`. Plain `git commit -m` is unaffected.
- The husky pre-commit hook runs `npm run test:fast` and can fail with a spurious
  `.git/worktrees/<name>/index.lock` created by its own subprocesses. Verify no git process is
  live, then simply retry — the lock is transient, not stale.
- `git push --force-with-lease` against a **URL** remote fails with `stale info` because there is
  no remote-tracking ref to compare against. Pass the expected value explicitly:
  `--force-with-lease=<branch>:<old-sha>`.
- `git merge-tree --write-tree` is the way to merge or cherry-pick inside a task worktree without
  moving HEAD; `--merge-base=<commit>` turns it into a cherry-pick. `git apply --cached --3way`
  needs `git diff --full-index` or it silently falls back to a plain apply and fails.
- On conflict, `git merge-tree --write-tree` still prints a tree oid — but that tree contains
  **inline conflict markers** in the affected files (not stage entries), and the following lines
  are `"<mode> <oid> <stage>\t<path>"` conflict info. Resolving without a worktree: `read-tree`
  that tree into a temp `GIT_INDEX_FILE`, then for each conflicted path
  `git update-index --cacheinfo <mode>,<blob>,<path>` with the chosen stage blob, then
  `git write-tree`. A commit sha cannot be used as if it were a branch in the `series.sh` chain:
  in `DRY=1` mode no refs are written, so every later branch fails with
  `could not parse as tree '<prev-branch>'` — dry-run only the first link, or write refs
  incrementally.
- Piping a `while read` loop into a pipeline runs it in a subshell, so `exit 1` inside does not
  abort the caller; check results explicitly.
