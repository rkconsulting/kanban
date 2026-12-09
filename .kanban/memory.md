# Kanban — project memory

## Working agreements & protocols
- **Plan first:** inspect code; give a concrete plan naming exact files/lines/invariants; stop for explicit approval. A short directive = **implement, don't re-plan**.
- **“Inspect only, no write tools” is absolute:** leave the worktree clean; state “no files have been modified” even on plan turns.
- **Report once, then wait.** Silence ≠ approval; silence = awaiting approval, not a new task. Verbatim re-sends are no-ops: don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copy counts. If nudged: one short line only (“still waiting on approval / go-ahead”) — never the body.
- **Never re-emit a delivered plan, report, or completion summary** (including “Implemented and validated…” write-ups). A turn with no new instruction = awaiting approval. Plans live in project memory.
- **Duplicated reports are the biggest noise source.** Copies are pure no-ops: no re-validation, re-edit, re-report, or tally. Assume “same batch” unless content actually differs. Copy counters drift and add no information — don't keep or update them. Known fully distilled payloads, none to repost:
  - Phantom “Thinking…” completion report.
  - Land/⇅ memory-divergence diagnosis + P1–P10 / B1–B10 / 7-questions plan.
  - Base-ref display completion report; “Locked in — what your seven answers change” plan.
  - Land/memory completion report; land rewrite landed / push-rejected / non-fast-forward reports.
  - Blocked landing for `660ca7be` and its resolution; “Cherry-pick onto the live tip worked” landed report.
  - Dangling-`tool_use` diagnosis + repair plan (original 4-part and 5-part variants; the 5-part version has arrived verbatim 7× in one batch and again in later batches — all no-ops).
  - “That message is the missing half of the picture” 5-part follow-up (same batch, 7× verbatim, plus repeats later; no-op).
  - Accent-variant / `Open Feature Branch` button completion report (re-sent; no-op).
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval:** update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when work ships; move the item to Shipped in `TODO.md`.
- **Docs are part of “done”:** `AGENTS.md
