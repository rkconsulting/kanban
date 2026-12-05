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
- **Replayed noise — do not re-derive or re-litigate.** Replayed verbatim many times: (a) the “Done — merged and pushed / 7 floors / 0 conflicts / js-yaml question / your step: npm install” report, (b) the post-worktree-merge “what landed / 17 conflicts / validation” report, (c) the upstream branch survey, (d) the **restore-feedback plan** (replayed 5×, still only a plan — no files touched, 4 decisions awaiting answers; see below). Older replays (restart plan, “restart moves cards to Done” bug, Option A vs B, pre-approval merge plan) are pre-ship history with stale line refs.
- **Outstanding, all awaiting a user message:**
  1. `npm install` in `/Users/rob/dev/projects/kanban` — lockfiles changed twice now, and `node_modules` is symlinked from that checkout (outside this task). Use `npm install`, **not `npm ci`**: the merged lockfile came from the upstream branch's tree. Typecheck/fast tests pass on the current install.
  2. Offered, unconfirmed: bump `js-yaml` override floor from `>=4.3.1 <5
