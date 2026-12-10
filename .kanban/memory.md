# Kanban — project memory

## Working agreements
- **Plan first:** inspect code; give a concrete plan naming exact files/lines/invariants; stop for explicit approval. A short directive means **implement, don't re-plan**.
- **"Inspect only, no write tools" is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns.
- **Remote inspection is read-only:** `git log` / `gh api` only; no `git fetch`, remote mutation, or network during inspection.
- **Report once, then wait.** Silence = awaiting approval, not approval. **Never re-emit a delivered plan, report, or completion summary.** Delivered payloads are recorded here; trust the record. A turn with no new instruction is awaiting approval. Verbatim re-sends are no-ops: don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copies. If a nudge is needed: one short line only — "Still waiting on approval / go-ahead." Never the body.
- **Duplicated reports are the biggest noise source.** Assume "same batch, same payload" unless content differs; copies are no-ops. Don't keep copy counters — they drift and add no information. A batch repeating a recorded plan/report gets a one-line status at most.
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval:** update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when shipped; move the item to Shipped in `TODO.md`.
- **Docs are part of "done":** `AGENTS.md` (conventions), `STRUCTURE.md` (modules + invariants), `TODO.md` Shipped entry, `IMPLEMENT.md` cleared. Substantial upstream-limitation findings get a `docs/*.md` note.
- **Small-file rule:** split rather than grow past ~hundreds of lines; extract a shared helper rather than copy a block a third time.
- **Mutation-check new tests:** each must fail without its fix; restore files afterward and verify (diff + grep).
- **UX framing:** never tell the user to do something they cannot do (e.g. "retry the tool call"). The app repairs and resumes; the user only types a message.
- Don't touch the dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in "what's missing from branch" sweeps.
- **Uncommitted-by-default for UI tweaks:** "Implemented and validated. Nothing committed — worktree left for your visual check" is accepted; the user reviews in their checkout.
- Ask before running validation suites unless an approved plan already authorised/named them.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine.
- No `console.*` outside `src/cli.ts` (`grit/no-console.grit`): use `reportRuntimeWarning` from `src/core/runtime-logger.ts`.

## Repo & branch facts
- Integration branch `rkc-custom`; land = integrate task-worktree work onto it, push, fast-forward the user's local checkout.
- `IMPLEMENT.md` = live plan of the current workstream; `TODO.md` = Shipped list (newest on top); `AGENTS.md` = conventions; `STRUCTURE.md` = modules + invariants.
- Coexisting workstream: **cross-project task handoff** — `kanban task handoff` (with `--brief-file`, `--project` alias), `kanban workspace checkouts list`; plan on the base branch had phases 2–3 open, and a roomier new-task dialog shipped alongside.

## Land / conflict resolution
- If the base moved while a task was in flight, land pauses; **resolve conflicts in the worktree and re-run land** — it resumes the integration and pushes.
- Conventions observed in the last land:
  - `IMPLEMENT.md`: keep the **base's** version when it holds another live plan; our "Empty." marker loses nothing (our work lives in TODO/AGENTS/STRUCTURE).
  - `TODO.md`: keep **both** Shipped sections — ours on top, theirs below.
  - `src/commands/task.ts`: merge both — base's `registerTaskHandoffCommand(task)` plus our `--message` option/action; base's `--project` alias stays intact.
  - `src/prompts/task-worktree-contract.ts`: keep the base's handoff bullets, then our commit-yourself / paused-rebase / shared-policy / `stage` bullets; delete the stale `kanban task create --project <path>` line.
- Post-land verification: clean worktree, `HEAD` == `origin/rkc-custom`, base-side features still present, new modules on the branch (`conflict-resolution-policy.ts`, `task-land-message.ts`).

## Delivered (recorded — never re-send / re-summarise)
- Auto-continue diagnosis + B1–B6 report.
- Items 1–7 implementation report.
- Conflict-policy / land-hardening implementation report (4 sections).
- **Land completion report** (title "Landed."): base had moved (the handoff workstream landed first) → land paused on four files, resolved here, re-ran, resumed and pushed. **Commit + push `43632ae703c4a726c2c1a15ce92396d54c815f4f` on `rkc-custom`**; local `rkc-custom` checkout fast-forwarded; follow-up = `npm run build` + restart `kanban` + `npm run web:build` (or `web:dev`). Substance also lives in "Land / conflict resolution" below.
- Runtime env / `CLINE_LOG_ENABLED` inspection report (findings 1–3, options A–D, recommendation B, 3 open questions). Substance under "Runtime env vars & logging". **Option D is still awaiting the user's yes/no.**
- Every later inbound batch (two, then dozens of waves) carried no new content: verbatim duplicates of the three payloads above, mixed together — multiple identical copies per batch (in the most recent wave the land completion report and the env inspection report each appeared four or five times). Pure duplicates, nothing to act on, nothing changed by them. Expected to keep happening. Answer with at most a one-line status, never the body. This repetition is the standing confirmation that all reports are fully delivered.

## Validation, build & runtime
- Standard: `npm run typecheck`, `npm run lint`, `npm run test:fast`; also `npx tsc --noEmit`, `npx biome check`; web-ui `tsc --noEmit` + `vitest`.
- **Green baselines (counts vary by branch state — ranges, not contradictions):**
  - Highest seen / items 1–7 landed: `test:fast` **111 files / 1091 tests**; web-ui vitest **102 files / 719 tests**; lint clean (~650 files); root + web-ui typecheck clean; `npm run web:build` and `npm run build` succeed.
  - Land/prompt workstream: **108 files / 1069 tests**; web-ui **100 files / 710 tests**; lint **650 files**; typechecks clean; both builds succeed.
  - Older for regression spotting: 109/1079, 1062; web-ui 100/711; lint 650–651 files.
- **Runtime staleness bites every time:** the always-on `kanban` process runs *old* code, so a fix in `src/**` only takes effect after `npm run build` in the user's checkout + restarting `kanban`. Land itself was once rejected by this staleness; the land-hardening run/push also went out with the pre-change build still live.
- **Web-UI changes:** need `npm run web:build` + reload in the user's checkout, or `npm run web:dev` from this worktree against the live runtime on `KANBAN_RUNTIME_PORT`. A task worktree has no `web-ui/dist`. A stale `web-ui/dist` alone needs only `web:build`; server/runtime code needs `npm run build` + a `kanban` restart.
- After landing either workstream the follow-up is identical: rebuild + restart, then `npm run web:build` (or `web:dev`).

## Runtime env vars & logging
- **`CLINE_LOG_ENABLED` is Kanban's own runtime logger**, not a Cline CLI setting. Only reader: `src/cline-sdk/cline-runtime-logger.ts` (`CLINE_LOG_ENABLED` ~31; `CLINE_LOG_LEVEL` ~77, default `info`; `CLINE_LOG_PATH` ~26 / `DEFAULT_LOG_PATH` computed at line 15).
  - Truthy = `1` / `true` / `yes` / `on` (case-insensitive); anything else or unset = off.
  - Default path `<clineSdkDataDir>/logs/kanban.log` → `/Users/rob/.cline/data/logs/kanban.log`. Dir exists (`cline.log`, `hub-daemon.log`, `hooks.jsonl`) but **no `kanban.log`** — never enabled on this machine.
- Injected as `localRuntime.logger` in `src/cline-sdk/cline-session-runtime.ts:267`; the Cline SDK runs **inside the Kanban server process**, inheriting its launch env. Changing an env var needs **only a restart, no rebuild**.
- What it logs (from `@clinebot/llms`, verified in `node_modules/@clinebot/llms/dist/index.js`): `[ai-sdk] stream error` / `[ai-sdk] provider error` at `error`, with providerId + error. An AI-SDK `APICallError` keeps enumerable fields, so HTTP-level failures appear as e.g. `{"statusCode":402,"responseBody":…}` — detail the Kanban UI cannot show.
  - `@clinebot/llms` redacts credential-looking keys and `/Users/<name>` paths before writing.
  - **In-stream** provider failures are already flattened upstream (see `docs/provider-stream-error-detail-upstream.md`); the value may be a bare `{"message":"Provider returned error"}`. The log genuinely solves HTTP-level failures (401/402/429/5xx) only.
  - Covers the **native Cline agent only**; PTY CLI agents (Claude/Codex/Gemini) never pass through it.
- **There is no `.env` file Kanban reads.** No `dotenv`, `process.loadEnvFile`, or `--env-file` in `src/`, `scripts/`, `packages/desktop/`, `docs/`, `*.md`. Only `web-ui/.env.example` → `.env.local` (Vite build-time `POSTHOG_*`). Root `.env` in `.gitignore` is just a safety net.
  - `NODE_OPTIONS="--env-file=…"` is rejected by Node v22.15.0.
- How the runtime gets env today: launched as `kanban` from an interactive `zsh` (ppid is `-zsh`), inheriting that shell's env (`~/.zshrc` / `~/.zprofile` / per-command prefix). Task agent children inherit the same env.
- **Working options (no code change):**
  - A: one-off `CLINE_LOG_ENABLED=1 kanban` after quitting the running instance; then `tail -f /Users/rob/.cline/data/logs/kanban.log` (optionally `grep '"level":"error"'` / pipe through `jq -c .` if `jq` exists).
  - B (**recommended**): `export CLINE_LOG_ENABLED=1` (+ `CLINE_LOG_LEVEL=info`) in `~/.zshrc`, new terminal/source, restart Kanban; covers `kanban`, `npm run dogfood`, `--port` launches. Machine-wide for the user.
  - C: `node --env-file="$HOME/.cline/kanban/env" "$(command -v kanban)"` — manual launches only; bypasses aliases/dogfood/desktop; errors if file missing (not `--env-file-if-exists`).
- **Option D (Kanban reading its own env file) is planned only, not implemented — awaiting the user's yes/no.** Sketch if approved:
  - `resolveKanbanEnvFilePath()`: `KANBAN_ENV_FILE` override, else `~/.cline/kanban/env` (machine-local, next to `config.json` / `global-memory.md`, independent of `process.cwd()` — dogfood runs from `tmpdir()`). Never a repo-root `.env` (server runs from the checkout, tasks from worktrees).
  - New `src/config/kanban-env-file.ts` (~40 lines) using Node 22 `process.loadEnvFile` with `existsSync` guard + `try/catch` → `reportRuntimeWarning`. No hand-rolled parser, no new dependency. Shell-set `process.env` must win (pin with a test).
  - **Ordering is the real constraint:** `src/cli.ts` must load it before modules reading env at import time — `cline-runtime-logger.ts:15` (`DEFAULT_LOG_PATH`) and `src/core/runtime-endpoint.ts:10/32/51/58` (caches `KANBAN_RUNTIME_HOST/PORT/HTTPS/TLS_CA`). ESM evaluates static imports first, so loading inside `main()` is too late.
  - Preferred fix: a builtins-only `src/config/kanban-env-bootstrap.js` imported **first** in `src/cli.ts`, pinned by a test asserting that first import; additionally make `DEFAULT_LOG_PATH` lazy so `CLINE_LOG_PATH` from the file behaves predictably. (Alternative: lazy reads in both modules — bigger diff, no ordering trap.)
  - Tests: `test/runtime/config/kanban-env-file.test.ts` (missing file → no-op; values loaded; pre-set env wins; malformed line → warning, no throw; `KANBAN_ENV_FILE` override). Docs: "Environment variables" block in `docs/architecture.md`/`DEVELOPMENT.md` + one line in `AGENTS.md` about the bootstrap file.
  - Open questions if approved: (1) implicit default path vs `KANBAN_ENV_FILE` only; (2) any env var vs `CLINE_LOG_*`/`KANBAN_*` allowlist; (3) shell wins over file — confirm.
  - Follow-up regardless of option: restart Kanban; Electron desktop spawns the runtime as a child and forwards `process.env`.
