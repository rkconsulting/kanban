# IMPLEMENT

## GOAL

Commits that belong on `rkc-custom` landed on `main` instead. Merge `main` into `rkc-custom` so the
working branch carries both our work and the upstream security floors, then push to `origin`.

## ANALYSIS

- `main` is the fork's PR-staging branch: cloned from upstream at `14e371ff`, then
  `9cac2165 [FEAT] provision task worktree dependencies reliably` was cherry-picked onto it, then
  upstream's security bumps were merged in (`abd4912c`, `98c73738`, merge `b0569b99`).
- `rkc-custom` is 91 commits ahead of that base and does not contain the worktree-provisioning
  feature in any form; the `pr/18-worktree-deps` and `fix/worktree-deps` variants are byte-identical
  code on an upstream base, so `9cac2165` is the variant to take.
- The dependency commits touch only `package.json` / lockfiles, which `rkc-custom` never modified
  since the merge base, so they merge cleanly — every conflict comes from `9cac2165`.
- 17 conflicted files, all ours to resolve: docs, `src/cli.ts`, `src/config/runtime-config.ts`,
  `src/workspace/task-worktree.ts`, and the web-ui runtime-config plumbing plus its test mocks.

## IMPLEMENTATION

Resolve every conflict in favour of `rkc-custom`'s current architecture, then wire the incoming
provisioning seams into it:

- **Docs.** `AGENTS.md`, `STRUCTURE.md`, `TODO.md` are add/add because the incoming commit carries
  an early copy of the fork docs: keep ours, port only the new facts (provisioning traps, the
  `reportRuntimeWarning` invariant, the new modules). Re-check the auto-merged `README.md` /
  `DEVELOPMENT.md` hunks for stale text.
- **`src/workspace/task-worktree.ts`.** Keep our out-of-band rebuild, `task-worktree-swap` staging,
  lossless state carry and linked checkouts; call the incoming `worktree-materializer` /
  `worktree-setup-command` / `worktree-dependency-mirror` / `managed-excludes` / `ignored-paths`
  from that path instead of adopting its rewrite.
- **Module hygiene.** `task-worktree-turbopack.ts` → `worktree-build-detection.ts`,
  `src/server/process-termination.ts` → `src/core/process-termination.ts`, and converge incoming
  `task-worktree-patch.ts` with our `worktree-patch.ts` so one concept has one home.
- **Config.** `worktreeSetupCommand` rides through the `.kanban/config.json` multi-owner merge
  helper; a settings save must never delete the file or a sibling key (`memory`, `linkedProjects`).
- **web-ui.** Keep our dialog/config plumbing, add `ProjectWorktreeSetupSection` where
  `SETTINGS_NAV_ITEMS` order still matches the rendered section order, and update the runtime-config
  mocks in the affected tests.
- **Tests.** Fold the invariants of the deleted `task-worktree-mirroring.test.ts` into the new
  materializer coverage; our swap/linked-checkout/session-worktree suites must still pass.

Validation: `biome check --write`, root and web-ui typecheck, `test:fast`, `test:integration`,
web-ui runtime-config tests. Then one merge commit and a push to `refs/heads/rkc-custom`.
