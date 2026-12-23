# Sandboxing Kanban and its agents

A runbook, not a promise. Read the threat model first — most "sandbox" discussions fail because two
different risks are treated as one.

## Threat model

| Risk | Realistic? | What actually stops it |
| --- | --- | --- |
| An agent deletes or rewrites files outside its worktree (`rm -rf`, a stray `git checkout`) | **Yes, regularly** | Filesystem confinement + the worktree contract |
| An agent reads a credential and leaks it into a commit, a log or a provider request | **Yes** | Secret scoping, redaction, per-task grants (shipped) |
| A malicious `postinstall` script in a dependency runs on the host | **Yes** | Container/VM, or network egress filtering |
| A prompt-injected instruction exfiltrates data over the network | **Yes** | Egress filtering |
| Someone with your OS account wants your secrets | No | Nothing here helps; that is a different problem |

So: the useful boundary is **the agent process**, not the whole app. An agent that cannot see your
`~/.ssh`, cannot read the vault token, and cannot reach arbitrary hosts is the goal.

## Layer 1 — already in Kanban (no infrastructure)

- **Agent sessions are built without the runtime's own credentials.** `OPENROUTER_API_KEY`,
  `TYPESAFE_API_KEY`, `CLINE_API_KEY`, `OCA_API_KEY`, `BWS_ACCESS_TOKEN`, `BW_SESSION`,
  `OP_SERVICE_ACCOUNT_TOKEN` and `KANBAN_INTERNAL_AUTH_TOKEN` are removed before spawn
  (`src/security/secrets/session-secret-env.ts`). Escape hatch: `KANBAN_SESSION_ENV_KEEP_SECRETS=1`.
- **A secret reaches a task only by explicit grant** (`~/.cline/kanban/task-secret-grants/<task>.json`),
  and no CLI verb creates a grant.
- **Credentials are scrubbed from logs and provider errors** (`secret-redaction.ts`): `Bearer …`,
  `sk-…`, `ghp_…`, `api_key=…`, plus every value the resolver has read.
- **The worktree contract** tells every agent where its perimeter is, and that another task's
  checkout is never its business.

Layer 1 is worth having regardless, and it is the only layer that works when you are not using a
container.

## Layer 2 — host process sandbox

Cheapest real confinement on a laptop:

- **macOS**: `sandbox-exec` with a Seatbelt profile (deprecated but functional), or
  [Anthropic's `sandbox-runtime`](https://github.com/anthropic-experimental/sandbox-runtime) (`srt`),
  which wraps a CLI in Seatbelt on macOS and bubblewrap on Linux.
- **Linux**: `bubblewrap` (`bwrap`) with an explicit bind list, or `firejail`.

The profile Kanban needs is small:

```
read        /usr /bin /opt/homebrew /System/Library     # tools
read+write  <task worktree>  <repo>/.git  ~/.cline/kanban
read+write  /tmp
deny        ~/.ssh  ~/.aws  ~/.config/gh  <every other project checkout>
network     allowlist only (model endpoints, github.com, npmjs.org, …)
```

What this buys: an agent can still do its job and `~/.ssh` is unreadable. It does **not** hide the
vault token if that token is in the *agent's own* environment — which is precisely why layer 1 exists.

## Layer 3 — container: can it be made secure?

**Yes, but be precise about what "the container" is.** Docker on macOS is a Linux VM; on a server it is
namespaces and cgroups on the same kernel. Either way:

### Two shapes

1. **Containerise the whole Kanban runtime** (server deployment). Runtime, agent and worktrees live
   inside one container. Simple and reproducible, and the host's `~/.ssh` is simply not mounted. Cost:
   the browser UI needs a published port, and the agent's tools are whatever the image has.
2. **Containerise per task** (stronger, not implemented). The runtime stays on the host and launches
   each agent in a throwaway container with one worktree mounted. Kanban does not do this today:
   worktrees are made by `git worktree add` on the host and the session manager spawns a binary
   directly. It is a feature, not a configuration change.

Shape 1 is the one to do first, and it is a real improvement.

### What makes it insecure (avoid all of these)

- Mounting `/var/run/docker.sock` — that is root on the host.
- `--privileged`, `--cap-add=ALL`, or `network_mode: host`.
- Bind-mounting your home directory "because the agent needs the repo".
- Mounting `~/.ssh`, `~/.aws`, `~/.config/gh`, `~/.git-credentials`, a browser profile.
- Running as root with the host uid, leaving root-owned files in your checkout.
- Passing a provider key with `-e OPENROUTER_API_KEY=…` "for convenience".

### A workable shape (compose)

Illustrative — adjust image and paths. Follows the repo's compose conventions: named volumes,
`COMPOSE_PROJECT` prefixing, local log driver, `unless-stopped`.

```yaml
name: ${COMPOSE_PROJECT:?set in compose.env}

services:
  kanban:
    image: ghcr.io/cline/kanban:latest
    container_name: ${COMPOSE_PROJECT}-kanban
    restart: unless-stopped
    logging: { driver: local }
    networks: [app]
    ports:
      - "127.0.0.1:${KANBAN_PORT:-3484}:3484"    # reach it through your tunnel or reverse proxy
    volumes:
      - kanban-state:/home/node/.cline           # board, sessions, secrets.json, worktrees
      - kanban-projects:/home/node/projects      # projects live IN the container
    environment:
      - KANBAN_RUNTIME_HOST=0.0.0.0
      - BWS_ACCESS_TOKEN=${BWS_ACCESS_TOKEN:?}   # the app's vault access; stripped from agent sessions
    security_opt: ["no-new-privileges:true"]
    cap_drop: ["ALL"]

networks:
  app: { driver: bridge }

volumes:
  kanban-state:
  kanban-projects:
```

Why projects live on a volume instead of a host bind mount: a bind mount puts your *real* checkout
inside the sandbox, and every task worktree is a linked worktree of it. A named volume keeps the
container's git metadata and the host's from ever mixing, and deleting it cannot damage your checkout.
The cost is real — you do not edit those files from the host. If you need that, mount the repo
**read-only** and let `kanban project create`/clone build the working copy inside.

### Egress

Default bridge networking can reach anything. If exfiltration matters (prompt injection), put the
container on an internal network behind an allowlisting proxy:

```yaml
networks:
  app:    { driver: bridge }
  egress: { driver: bridge, internal: true }   # only the proxy is reachable
```

The agent then needs `HTTP(S)_PROXY` pointing at that proxy. Be honest about the cost: GitHub, npm,
PyPI and every model endpoint must be allowed, and a missing host surfaces as a mysterious tool
failure rather than as a security event.

## Recommended order

1. **Ship layer 1** (done). No infrastructure, immediate reduction in blast radius.
2. **Server: layer 3, shape 1.** One container, named volumes, no docker socket, no home mount,
   `BWS_ACCESS_TOKEN` the only secret in the environment, port bound to loopback and reached through
   your tunnel. That is what makes unattended running defensible.
3. **Laptop: layer 2** if you want confinement without a VM — `sandbox-runtime` around the agent
   binary, or a Seatbelt profile generated once.
4. **Shape 2 only if** you need per-task isolation on one host (multi-tenant, or untrusted
   repositories). That is new code in `terminal/session-manager.ts`, not a setting.

## Verification checklist

After any layer, confirm rather than assume:

```bash
env | grep -E 'KEY|TOKEN|SECRET'      # no BWS_ACCESS_TOKEN, no provider key
ls ~/.ssh 2>&1                        # must not exist
curl -sS https://example.com          # must fail when egress is filtered
git rev-parse --show-toplevel         # the task worktree, never another checkout
```

In the runtime log, a granted secret that fails to resolve is reported **by name, never by value**.

## What not to do

- Do not mount the host's `~/.cline/kanban` **and** the host's repo into a container and call it a
  sandbox: the agent can then rewrite the board, the grants and the bindings.
- Do not "solve" egress by disabling the proxy for `github.com`.
- Do not run the container as root to make file permissions go away.
- Do not treat a container as a reason to put provider keys back in the environment. The secret layer
  exists so that layer 3 does not have to carry them.

