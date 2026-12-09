# Kanban — project memory

## Working agreements & protocols
- **Plan first:** inspect code; give a concrete plan naming exact files/lines/invariants; stop for explicit approval. A short directive = **implement, don't re-plan**.
- **“Inspect only, no write tools” is absolute:** leave the worktree clean; state “no files have been modified” even on plan turns.
- **Report once, then wait.** Silence ≠ approval; silence = awaiting approval, not a new task. Verbatim re-sends are no-ops: do not re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copy counts. If nudged: one short line only (“still waiting on approval / go-ahead”) — never the body.
- **Never re-emit a delivered plan, report, or completion summary** (including “Implemented and validated…” write-ups). A turn with no new instruction = awaiting approval. Plans live in project memory.
- **Duplicated reports are the biggest noise source.** Copies are pure no-ops; assume “same batch” unless content differs. Copy counters drift and add no information — don't keep or update them.
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but do not implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions

- **"Inspect only, no write tools" is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns.
- **Report once, then wait.** Silence ≠ approval; silence = awaiting approval, not a new task. Verbatim re-sends are no-ops: don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copy counts.
- **Never re-emit a delivered plan, report, or completion summary** (including "Implemented and validated…" write-ups). A turn with no new instruction = awaiting approval. Plans live in project memory. If a nudge is needed: one short line — "Still waiting on approval / go-ahead." Never the body.
- **Duplicated reports are the biggest noise source.** Copies are pure no-ops — no re-validation, re-edit, re-report. Assume "same batch" unless content actually differs. Copy counters drift and add no information — don't keep or update them.
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval:** update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when work ships; move the item to Shipped in `TODO.md`.
- **Docs are part of "done":** `AGENTS.md` (conventions), `STRUCTURE.md` (modules + invariants), `TODO.md` Shipped entry, `IMPLEMENT.md` cleared. Substantial upstream-limitation findings get a `docs/*.md` note.
- **Small-file rule:** split rather than grow a file past ~hundreds of lines; extract a shared helper rather than copy a block a third time.
- **Mutation-check new tests:** each must fail without its fix; restore files afterwards and verify (diff + grep).
- **UX framing:** never tell the user to do something they cannot do (e.g. "retry the tool call"). The app repairs and resumes; the user only types a message.
- Don't touch the dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in "what's missing from branch" sweeps.
- **Uncommitted-by-default for UI tweaks:** "Implemented and validated. Nothing committed — worktree left for your visual check" is an accepted outcome; the user reviews in their checkout.
- Ask before running validation suites unless an approved plan already authorised them.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine.

## Validation & build
- Standard: `npm run typecheck`, `npm run lint`, `npm run test:fast`; also `npx tsc --noEmit`, `npx biome check`.
- **Runtime staleness (bites every time):** the always-on `kanban` process runs *old* code, so a fix in `src/**` only takes effect after `npm run build` in the user's checkout + restarting `kanban`. Land itself was once rejected by this exact staleness.
- **Preview UI:** a task worktree has no `web-ui/dist`; run `npm run web:build`, then reload in the user's checkout. `npm run web:dev` in a task worktree runs against the live runtime on `KANBAN_RUNTIME_PORT`.
- A stale `web-ui/dist` alone only needs `npm run web:build`; server/runtime code needs `npm run build` + a `kanban` restart before it is live.

## Architecture, worktree & git
- Kanban is a server + web app; runtime changes are server-side unless explicitly UI-only.
- Task-scoped work happens in a git worktree (`git worktree add --detach`, so `branch` is `null`); the user's main checkout at `/Users/rob/dev/projects/kanban` is separate and read-only to agents.
- In this worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean. Never rewrite/rebase user commits in their main checkout; if diverged, report exact state + fix command.
- **Never move/run
