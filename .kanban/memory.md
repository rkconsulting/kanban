# Kanban — project memory

## Working agreements
- **Plan first:** inspect code; give a concrete plan naming exact files/lines/invariants; stop for explicit approval. A short directive means **implement, don't re-plan**.
- **“Inspect only, no write tools” is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns.
- **Remote inspection is read-only:** `git log` / `gh api` only; no `git fetch`, remote mutation, or network during inspection.
- **Report once, then wait.** Silence = awaiting approval, not approval. **Never re-emit a delivered plan, report, or completion summary.** Delivered payloads are recorded here; trust the record. A turn with no new instruction is awaiting approval. Verbatim re-sends are no-ops: don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copies. If a nudge is needed: one short line only — "Still waiting on approval / go-ahead." Never the body.
- **Duplicated reports are the biggest noise source.** Assume "same batch, same payload" unless content differs; copies are no-ops. Don't keep copy counters — they drift and add no information. A batch repeating a recorded plan/report gets a one-line status at most.
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval:** update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when shipped; move the item to Shipped in `TODO.md`.
- **Docs are part of “done”:** `AGENTS.md` (conventions), `STRUCTURE.md` (modules + invariants), `TODO.md` Shipped entry, `IMPLEMENT.md` cleared. Substantial upstream-limitation findings get a `docs/*.md` note.
- **Small-file rule:** split rather than grow past ~hundreds of lines; extract a shared helper rather than copy a block a third time.
- **Mutation-check new tests:** each must fail without its fix; restore files afterward and verify (diff + grep).
- **UX framing:** never tell the user to do something they cannot do (e.g. "retry the tool call"). The app repairs and resumes; the user only types a message.
- Don't touch the dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in "what's missing from branch" sweeps.
- **Uncommitted-by-default for UI tweaks:** "Implemented and validated. Nothing committed — worktree left for your visual check" is accepted; the user reviews in their checkout.
- Ask before running validation suites unless an approved plan already authorised/named them.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine.
- No `console.*` outside `src/cli.ts` (`grit/no-console.grit`): use `reportRuntimeWarning` from `src/core/runtime-logger.ts`.

## Repo, worktree, branches & git
- Kanban is a server + web app; runtime changes are server-side unless explicitly UI-only.
- Base is `origin/main` (`b0569b99`, Dec 2). Active development branch is `rkc-custom`, ~**312 ahead / 0 behind** as of `43632ae7` (was 311 before). Development happens here.
- Integration branch `rkc-custom`; land = integrate task-worktree work onto it, push, fast-forward the user's local checkout.
- Task-scoped work happens in a git worktree (`git worktree add --detach`, so `branch` is `null`); the user's main checkout at `/Users/rob/dev/projects/kanban` is separate and read-only to agents.
- In this worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- **Never commit/push/land without explicit go-ahead.** Landing is the user's call; leave the branch untouched for visual verification if asked.
- Hand-run `fetch`/`rebase`/`cherry-pick`/`push` is forbidden unless the user explicitly authorises that specific operation. No force-push, ever.
- **Never move/run git in the user's checkout** (no pull, fast-forward, reset, or git there). Base sync fast-forwards it, or the user runs `git -C /Users/rob/dev/projects/kanban pull --ff-only` / the top-bar `⇅`. We only report state and the command.
- Never rewrite/rebase user commits in their main checkout. If diverged, report exact state + fix command.
- **Land from this worktree with `kanban task land`** (the supported path). It commits + pushes itself and can pause on conflicts — resolve per the procedure below.
- File meanings: `IMPLEMENT.md` = live plan of the current workstream; `TODO.md` = Shipped list (newest on top); `AGENTS.md` = conventions; `STRUCTURE.md` = modules + invariants.
- Coexisting workstream: **cross-project task handoff** — `kanban task handoff` (`--brief-file`, `--project` alias), `kanban workspace checkouts list`; its plan occupies `IMPLEMENT.md` (phases 2–3 open). A roomier new-task dialog shipped alongside.

## Validation, build & runtime
- Standard: `npm run typecheck`, `npm run lint`, `npm run test:fast`; also `npx tsc --noEmit`, `npx biome check`; web-ui `tsc --noEmit` + `vitest`.
- **Green baselines (counts vary by branch state — ranges, not contradictions):**
  - Highest seen / items 1–7 landed: `test:fast` **111 files / 1091 tests**; web-ui vitest **102 files / 719 tests**; lint clean (~650 files); root + web-ui typecheck clean; `npm run web:build` and `npm run build` succeed.
  - Land/prompt workstream: **108 files / 1069 tests**; web-ui **100 files / 710 tests**; lint **650 files**; typechecks clean; both builds succeed.
  - Older for regression spotting: 109/1079, 1062; web-ui 100/711; lint 650–651 files.
- **Runtime staleness bites every time:** the always-on `kanban` process runs *old* code, so a fix in `src/**` only takes effect after `npm run build` in the user's checkout + restarting `kanban`. Land itself was once rejected by this staleness; the land-hardening run/push also went out with the pre-change build still live.
- **Web-UI changes:** need `npm run web:build` + reload in the user's checkout, or `npm run web:dev` from this worktree against the live runtime on `KANBAN_RUNTIME_PORT`. A task worktree has no `web-ui/dist`. A stale `web-ui/dist` alone needs only `web:build`; server/runtime code needs `npm run build` + a `kanban` restart.
- After landing either workstream the follow-up is identical: rebuild + restart, then `npm run web:build` (or `web:dev`).

## Land / conflict resolution
- If the base moved while a task was in flight, land pauses; **resolve conflicts in the worktree, `git add`, re-run `kanban task land`** — it resumes integration and pushes. **Never `git rebase --abort`.**
- Conventions observed / required:
  - `.kanban/memory.md` / `TODO.md`: keep the newer base memory plus the older tail, and **both** Shipped sections, ours on top.
  - `IMPLEMENT.md`: keep the **base's** version when it holds another workstream's live plan (currently the cross-project handoff brief, phases 2–3 open) — do not clobber it with "Empty."; our work belongs in `TODO.md
