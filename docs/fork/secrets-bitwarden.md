# Bitwarden Secrets Manager

Kanban never stores a credential value. A **binding** records *where* a secret lives, and the runtime
redeems it at the moment it needs it.

- Bindings: `~/.cline/kanban/secrets.json` (mode `0600`, override `KANBAN_SECRETS_SETTINGS_PATH`).
- Code: `src/security/secrets/` (see "Layout" below).
- UI: **Settings → Secrets**.

Two products, two jobs:

| Product | Use |
| --- | --- |
| **Secrets Manager** (`bws`) | machine credentials — API keys Kanban and its agents use. |
| **Password Manager** (`bw`) | humans, unchanged. Nothing in Kanban reads your personal vault. |

## What is needed from you (checklist)

1. A Bitwarden **organization with Secrets Manager** enabled (Free includes a shared vault;
   Teams/Enterprise add members and audit features).
2. One **machine account** limited to a single project.
3. One **access token** for that machine account.
4. The **`bws` CLI** on the machine that runs Kanban.
5. The secrets themselves, in that project (for Kanban's own keys: `openrouter.apiKey`,
   `typesafe.apiKey`, `zoho.clientSecret`).
6. The **region** of your Bitwarden server (`com`, `eu`, or a self-hosted base URL).

Nothing else. Kanban holds no Bitwarden credential beyond the access token, and it never writes to
the vault.

## 1. Install the CLI

```bash
curl https://bws.bitwarden.com/install | sh     # Linux/macOS
```

Native binaries are also published at <https://github.com/bitwarden/sdk/releases>. Point Kanban at a
non-standard binary with `KANBAN_BWS_BINARY=/path/to/bws`.

## 2. Create the machine account, project and token

In the Bitwarden web app → **Secrets Manager**:

1. Create a **project**, e.g. `kanban`.
2. **Machine accounts → New**: name it `kanban-local`, grant it **read-only** access to that project.
3. Create the **access token** for that machine account and copy it once — it is shown only once.

Read-only is enough for everything Kanban does. Do not grant organization-wide access: the point of a
machine account is that it can decrypt only what it was given.

## 3. Store the access token

Kanban reads `BWS_ACCESS_TOKEN` from its own process environment. Pick one:

```bash
# a) shell profile — simplest, visible to anything running as you
export BWS_ACCESS_TOKEN="0.48c78342-….…==…"

# b) macOS Keychain — not in any file, not in `env`
security add-generic-password -s kanban -a bws -w "$TOKEN"
# then, in the shell that launches Kanban:
export BWS_ACCESS_TOKEN="$(security find-generic-password -s kanban -a bws -w)"
```

The token is *the app's* means of reading the vault. Agent sessions never inherit it — it is on the
session deny list (`src/security/secrets/session-secret-env.ts`), so an agent cannot read the vault
just because it runs on the same machine.

### Self-hosted / EU / other regions

```bash
bws config server-base https://vault.bitwarden.eu     # or https://bitwarden.example.com
```

`bws config` writes `~/.config/bws/config`; profiles (`--profile`) and alternate config files
(`--config-file`) are supported for more than one server. The unofficial Vaultwarden server
implements Password Manager only — Secrets Manager needs the official Bitwarden server.

## 4. Put the secrets in the project

```bash
bws secret create OPENROUTER_API_KEY 'sk-or-…' <project-id>
bws secret create TYPESAFE_API_KEY   'ts-…'    <project-id>
bws secret list --output table                 # shows id, key, project
```

## 5. Create the bindings

**Settings → Secrets** in Kanban: pick the provider, paste the **secret UUID** (not the key name),
**Save bindings**, then **Test**. A successful test reads "Resolved in N ms".

The same thing by hand, if you prefer to see the file:

```json
{
  "schemaVersion": 1,
  "defaultProvider": "bitwarden",
  "bindings": {
    "openrouter.apiKey": { "provider": "bitwarden", "ref": "<secret-uuid>" },
    "typesafe.apiKey":   { "provider": "bitwarden", "ref": "<secret-uuid>" }
  }
}
```

Resolution order for one name is **binding → environment variable**. An existing
`OPENROUTER_API_KEY` in your shell keeps working until a binding exists, and a Bitwarden outage never
stops Kanban from starting.

## 6. Providers

| Provider | `ref` shape | Requirements |
| --- | --- | --- |
| `bitwarden` | secret UUID | `bws` on PATH, `BWS_ACCESS_TOKEN` |
| `keychain` | `service:account` | macOS `security`, or Linux `secret-tool` |
| `env` | variable name | always available |
| `onepassword` | `op://vault/item/field` | `op` + `OP_SERVICE_ACCOUNT_TOKEN` |

## 7. Agent access is a separate decision

A binding makes a secret available to **Kanban**. A task's agent gets nothing by default: agent
sessions are built without the runtime's own credentials, and receive only what is explicitly granted
per task (`~/.cline/kanban/task-secret-grants/<task>.json`, written from the UI — never by an agent).
Grant sparingly, and prefer a scoped key over the one used for billing.

## Layout

```
src/security/secrets/
  secret-names.ts              logical names + env fallback + label
  secret-provider.ts           the interface and the typed failure
  secret-command.ts            one spawn seam (no shell, token via env)
  env-secret-provider.ts
  keychain-secret-provider.ts
  bitwarden-secret-provider.ts
  onepassword-secret-provider.ts
  secret-resolver.ts           cache, fallback order, describe/test
  secret-settings.ts           bindings file (0600, values never)
  secret-redaction.ts          log/error scrubbing
  task-secret-grants.ts        per-task grants
  session-secret-env.ts        what an agent process may see
```

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| `Unavailable — Set BWS_ACCESS_TOKEN …` | Not in the runtime's environment. A terminal already running Kanban will not see a new `export`; restart it. |
| `Unavailable — bws is not on PATH …` | Installed somewhere a GUI-launched Kanban does not search. Use `KANBAN_BWS_BINARY`. |
| `denied` | The token cannot read that project, or it was revoked. |
| `not_found` | Wrong UUID, or the secret is in a project the machine account cannot see. |
| `timeout` | Network or self-hosted server unreachable; `bws secret list` in a shell shows the same failure. |
| Works after restart, not before | `bws` caches sessions under `~/.config/bws/state`, so a revoked token can appear to work until that state expires. Delete that directory to force re-auth. |

Rate limits: `bws` is a one-shot CLI, so every redemption is a request. The resolver caches values for
five minutes and misses for thirty seconds, so a board with many tasks does not multiply that.

