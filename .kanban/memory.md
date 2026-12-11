# Kanban — project memory

## Working agreements
- **Plan first:** inspect code, then a concrete plan naming exact files/lines/invariants; stop for explicit approval. A short directive means **implement, don't re-plan**.
- **"Inspect only, no write tools" is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns.
- **Remote inspection is read-only:** `git log` / `git cat-file -e` / `gh api` / `gh pr list` only; no `git fetch`, remote-mutating commands, or network during inspection.
- **Landing workflow:** commit on the feature branch, integrate, push, then fast-forward the local checkout. Report the resulting commit hash. Report landings as **one short line per item** (commit, pushed, local checkout, follow-up), not an essay.
- **Report once, then wait.** Silence = awaiting approval, not approval. **Never re-emit a delivered plan/report/completion summary** (see *Recorded deliveries*); trust the record. Verbatim re-sends are no-ops — don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copies. If nudged: one short line only — "Still waiting on approval / go-ahead." Never the body.
- **Duplicated reports are the biggest noise source** — dozens of byte-identical copies can arrive in one batch. Historically every batch between `72b0d474` and a later stretch was *entirely* verbatim repeats of the **chat-transcript copy-buttons completion report**; nothing newer than `72b0d474` landed in that stretch. **Newest repeat payload is the auto-continue badge plan (A–D)** — 4+ identical copies in one batch; verify novelty before assuming a repeat. Historical counts (they drift): copy-buttons latest ~16 (one concurrent reading ~6+; earlier ~12–14); badge plan 4+; fork-only-citation correction ~15/batch; `432da28` assessment ~3×; shell-timeout completion report ~8–10×. Typical batches: 5× shell-timeout plan + 1× copy-buttons report; also 4× plan + 1× report; 5× plan with no report; ~5× and ~10× validated shell-timeout completion batches. Assume "same batch, same payload" unless content differs. Any repeat is zero-work, answered at most with one-line status (plan: one line; report: nothing). **Don't count, maintain, or re-derive copy counters.**
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval / docs are part of "done":** follow *Delivery / docs checklist for "done"*.
- **`IMPLEMENT.md` may hold another workstream's live plan** (cross-project handoff, phases 2–3 open). If not yours, do **not** edit, overwrite, or clobber it — record in `TODO.md` Shipped instead; never replace it with "Empty."/notes.
- **Small-file rule:** split rather than grow past a hard line cap (see *Web UI conventions*, ≈199 lines; some files have explicit caps, e.g. `cline-markdown-content.tsx` was 199 lines, now 127); extract a shared helper rather than copy a block a third time.
- **Mutation-check new tests/guards** when practical: each must fail without its fix; restore files and verify (diff + grep). Preferred bug-fix proof: revert the fix, watch the test fail, restore, re-verify. When adding a test guard, mutation-check it before shipping.
- Verify changes before reporting done — see *Verification baseline*.

## Task status protocol
- As the **very last lines** of the final message each turn, write exactly one word per marker:
  `GIT_STATUS: <uncommitted|committed|pushed>` and `KANBAN_STATUS: <complete|partial|blocked>`.
- `uncommitted` unless *this very turn* committed or pushed; `partial` when work remains and next step known — keep working, don't ask permission. Never echo the placeholder lines.

## Verification baseline
- `npx tsc --noEmit` clean.
- `npm run lint` (`biome check`, ~673 files) / `biome check src test web-ui/src` clean on touched files.
- Runtime suite green: 114 unit files + 8 integration files.
- Web-ui work: `vitest run` green + `tsc --noEmit` + `biome check` on touched web-ui files. Baseline after copy-buttons: **105 test files / 739 tests** green.
- Web-ui package also exposes `npm --prefix web-ui run typecheck` (same gate as `tsc --noEmit`).

## Web UI conventions
- **File length cap ≈ 199 lines.** When a component nears it, extract a focused subcomponent + helper module (e.g. markdown block rendering split into `cline-code-block.tsx` and `cline-code-highlight.ts`; `cline-markdown-content.tsx` 199 → 127).
- **Never use `ui/tooltip` in virtualized rows or single-component tests** — no `TooltipProvider` there. Use native `title` + `aria-label` (same convention as `base-ref-label`).
- **Scroll containers:** never place overlay controls (copy buttons, actions) inside an `overflow-x-auto`/scrolling element — they scroll away. Anchor them to the non-scrolling wrapper `div`.
- **Markdown rendering:** react-markdown emits `pre > code`. Block-vs-inline ownership belongs in the **`pre` override**, which reads the child `<code>`'s language and raw source. A `code` override produces nested scrollers and misclassifies untagged fences as inline.
- Chat transcripts strip the `GIT_STATUS` / `KANBAN_STATUS` trailer before display; copy affordances copy the markdown **as shown** (trailer already removed).
- **Pill geometry:** canonical box is the cost pill's `px-1.5 py-0.5 text-xs` (≈22 px tall, `shared/cost-pill.tsx:18`). The composer auto-continue trigger used `h-7` (28 px) — that `h-7` is the known sizing bug. Plan: one `web-ui/src/components/ui/pill.tsx` exporting `PILL_BASE_CLASS`, `PillTone = neutral|warning|error`, `pillClassName(tone, className?)`, `<Pill>`; consumed by `cost-pill` (neutral, appearance unchanged) and `auto-continue-pill` (warning/error, `TriangleAlert` replacing `ShieldAlert`).

## Shared UI primitives
- `web-ui/src/utils/clipboard.ts` — `copyTextToClipboard()` prefers `navigator.clipboard.writeText`, falls back to hidden textarea + `execCommand` (only API available outside a secure context, e.g. plain-http LAN/tunnel). Returns `false` instead of throwing.
- `web-ui/src/components/ui/copy-button.tsx` — icon-only `Button`, `Copy` → `Check` for 1.6 s, timer cleared on unmount, disabled when nothing to copy.
- `cline-chat-message-item.tsx` — assistant messages get a hover/focus-revealed "Copy response" button, always visible below `md`, with `pr-8` reserving the corner. User/tool/reasoning/system messages untouched.
- `shared/cost-pill.tsx`, `shared/auto-continue-pill.tsx`, `detail-panels/auto-continue-diagnostics.tsx` — pills/readouts; `auto-continue-diagnostics.tsx` has **no test** today (how `h-7` slipped in). Card pill already matches cost-pill geometry; only the composer is oversized.

## Build / run gotchas
- The running runtime serves the **built** bundle: dogfooding a web-ui change needs `npm run web:build` + page reload. A task worktree has no `web-ui/dist` of its own, so the dev loop must build from the main checkout.
- **Runtime changes need a rebuild:** code under `src/workspace`,
