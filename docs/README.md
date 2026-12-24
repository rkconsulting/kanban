# Engineering Docs

This folder is the starting point for engineers working on Kanban itself.

This follows the usual split a small engineering team would want:

- `README.md` explains the product, local setup, and everyday usage.
- `docs/` holds stable onboarding and architecture references for humans.
- `.plan/docs/` holds active plans, handoffs, and deeper change-history context for larger refactors.

If you are new to the codebase, read these in order:

1. [`../README.md`](../README.md) for the product overview and local setup.
2. [`../RKC_CUSTOMIZATIONS.md`](../RKC_CUSTOMIZATIONS.md) for what this fork adds on top of upstream,
   where each addition lives, and where the upstream seams are.
3. [`architecture.md`](./architecture.md) for the system map, runtime model, and key file guide.

This `docs/` folder should stand on its own for normal onboarding. Active plans and handoffs may still exist in `.plan/docs`, but a new engineer should not need those to understand the current architecture.

When adding new engineering docs, prefer putting stable explanations here and linking them from this index.

## Fork guides

- [`fork/secrets-bitwarden.md`](./fork/secrets-bitwarden.md) — how credentials are stored (bindings,
  never values), Bitwarden Secrets Manager setup with a machine account, the provider reference, and
  troubleshooting.
- [`fork/sandbox-runbook.md`](./fork/sandbox-runbook.md) — confining Kanban and its agents: threat
  model, what the shipped secret scoping already enforces, host sandboxing, and an honest assessment
  of containerising it.

## Integrations

- [`zoho-sprints-api.md`](./zoho-sprints-api.md) — publishing a task's finalized time report into
  Zoho Sprints: hosts and data centres, the grant-code OAuth flow, the exact endpoints, the traps that
  fail silently, and the curl probes for a live account.

## Upstream limitations

Places where Kanban is constrained by the Cline SDK or the AI SDK provider layer, with what Kanban
does about it on its own side:

- [`shell-tool-timeout-upstream.md`](./shell-tool-timeout-upstream.md) — the shell tool's fixed
  30-second budget, why a land outlives its caller, and what is still upstream.
- [`provider-stream-error-detail-upstream.md`](./provider-stream-error-detail-upstream.md) — an
  in-stream provider failure loses its detail before Kanban sees it.
- [`dangling-tool-call-upstream.md`](./dangling-tool-call-upstream.md) — a turn stopped mid-tool
  leaves history the AI SDK refuses, and the SDK exposes no way to rewrite it.
