# Zoho Sprints API — the part Kanban uses

Kanban publishes a task's finalized time report into Zoho Sprints as an **item log hour** entry. This
is the reference for that integration: the hosts, the OAuth flow, the exact endpoints and parameters,
the traps that fail silently, and the curl probes to run against a live account.

The code lives in `src/time-tracking/zoho-sprints/`. Nothing else in Kanban talks to Zoho.

## Why a hand-written client

Zoho publishes the Sprints API as a JavaScript single-page document (`sprints.zoho.com/apidoc.html`)
whose whole content is one webpack chunk; there is **no OpenAPI/Swagger document** at any of the
obvious URLs. The only importable artifact is a Postman collection. A small typed client is therefore
cheaper than any generated SDK would be, and it keeps the integration inside the runtime that already
holds the report — no second language runtime, no MCP server sitting in the middle of a billing write.

The endpoint shapes, the `log_prop` field names and the parameter traps below were cross-checked
against a working community client (`idoko-emmanuel/zoho-mcp`, MIT), which is why several of them are
known rather than guessed. That project is **not** a dependency and is not run: it targets a
Claude-style conversation and has no timesheet tools at all.

## Hosts and data centre

Zoho runs separate regional deployments; the token is issued by the accounts host of the region that
owns the account, and the API host must match. `src/time-tracking/zoho-sprints/zoho-sprints-host.ts`
derives both from one value (`dataCenter`, default `eu`):

| data centre | accounts host | API root |
| --- | --- | --- |
| `com` | `https://accounts.zoho.com` | `https://sprintsapi.zoho.com/zsapi` |
| `eu` | `https://accounts.zoho.eu` | `https://sprintsapi.zoho.eu/zsapi` |
| `in` | `https://accounts.zoho.in` | `https://sprintsapi.zoho.in/zsapi` |
| `jp` | `https://accounts.zoho.jp` | `https://sprintsapi.zoho.jp/zsapi` |
| `au` | `https://accounts.zoho.com.au` | `https://sprintsapi.zoho.com.au/zsapi` |
| `ca` | `https://accounts.zoho.ca` | `https://sprintsapi.zoho.ca/zsapi` |
| `sa` | `https://accounts.zoho.sa` | `https://sprintsapi.zoho.sa/zsapi` |
| `cn` | `https://accounts.zoho.com.cn` | `https://sprintsapi.zoho.com.cn/zsapi` |

A wrong pair fails as `INVALID_TOKEN` on a token that plainly works in a browser.

Every request carries `Authorization: Zoho-oauthtoken <access token>`.

## OAuth

1. Register an app at `https://api-console.<data centre>` (`https://api-console.zoho.eu` here).
2. Enable API access for the team in Zoho Sprints → Settings → API. Without it every call fails,
   however good the token.
3. Kanban sends the user to the authorization URL built by `buildZohoAuthorizeUrl`. Because a Kanban
   instance is not reachable from the internet, **no redirect URI is sent**: the user approves, lands
   on a page that cannot load, and pastes the `code` value out of the address bar into Settings.

The scopes are deliberately the minimum:

```
ZohoSprints.teams.READ        ZohoSprints.timesheets.READ
ZohoSprints.projects.READ     ZohoSprints.timesheets.CREATE
ZohoSprints.projectusers.READ ZohoSprints.timesheets.DELETE
ZohoSprints.items.READ        AaaServer.profile.READ
```

`AaaServer.profile.READ` is how the granting account is identified
(`GET {accounts}/oauth/user/info`); Sprints has no "current user" endpoint of its own.

Tokens:

- `POST {accounts}/oauth/v2/token` — **form-encoded** (`application/x-www-form-urlencoded`).
  `grant_type=authorization_code` with `code` / `client_id` / `client_secret`, then
  `grant_type=refresh_token` with `refresh_token`.
- The access token lasts an hour (`expires_in`), and Kanban refreshes a minute early.
- **A refresh does not return a new refresh token.** Losing the stored one means the user has to
  authorise again, so it is carried forward (`refreshZohoAccessToken`).
- Grant codes are single-use and short-lived; a trailing newline from a copy/paste is the common
  failure, so the code is trimmed.

The tokens live in `~/.cline/kanban/zoho-sprints.json`, written under a lock and `chmod 600`. The
browser never receives the secret or a token; `toZohoSprintsConnection` is the only shape it sees.

## Two different user ids

- `ZUID` — the Zoho **account** id, from `/oauth/user/info`.
- `<teamId>/projects/<projectId>/users/` → the **Sprints** user id. This is the value the timesheet
  write carries as `users=`, the value Kanban stores as `userId`, and the `Owner` of a log entry read
  back.

One is not the other, and writing hours with the ZUID attributes them to nobody.

## Endpoints used

Scopes are in brackets. An item lives either in a sprint or in the backlog, which is why the item
paths accept whichever id currently holds it (`type=[1,2,3,4]` includes the backlog, type 4).

| Purpose | Request |
| --- | --- |
| Teams | `GET /teams/` [teams.READ] |
| Projects | `GET /team/{t}/projects/?action=allprojects` [projects.READ] |
| Project members | `GET /team/{t}/projects/{p}/users/?action=data&index=1&range=250` [projectusers.READ] |
| Sprints and backlog | `GET /team/{t}/projects/{p}/sprints/?action=data&type=[1,2,3,4]` [sprints.READ] |
| Items of a sprint | `GET /team/{t}/projects/{p}/sprints/{s}/item/?action=sprintitems&subitem=true&index=1&range=250` [items.READ] |
| Log hours, read | `GET /team/{t}/projects/{p}/timesheet/?action=data&logtypes=[0]&listviewtype=1&index=1&range=250` [timesheets.READ] |
| Log hours, add (item) | `POST /team/{t}/projects/{p}/sprints/{s}/item/{i}/timesheet/` — `action=additemlog`, `duration`, `date`, `notes`, `users`, `isbillable` [timesheets.CREATE] |
| Log hours, delete | `DELETE /team/{t}/projects/{p}/timesheet/?action=deletelogs&logidarr=["…"]` [timesheets.DELETE] |

`logtypes=[0]` is item log hours; general project hours are type 2 and Kanban never touches them.
Zoho's Timesheet group also offers *add general log hours*, *update log hours*, *approve log hours*
and *update billing status* — Kanban uses none of them: it logs against the task's item, replaces its
own entries by deleting and re-adding, and leaves approvals to the account owner.

## Traps that fail silently or misleadingly

Each of these is encoded in `zoho-sprints-client.ts` with a comment saying why.

1. **Writes must be form-encoded.** A JSON body is accepted, answered with
   `{"status":"success"}`, and ignored. Nothing changes and nothing reports a problem.
2. **Many GET listings need an explicit `action`.** Without one Zoho answers
   `404 "Given URL is wrong"`, which reads like a bad path rather than a missing parameter.
3. **The user listings reject the request without both `index` and `range`**, and their `index` is
   **1-based** while other listings are not.
4. **`+` in a form value means a space.** A date sent as `2026-12-23T00:00:00+01:00` through a
   hand-written form body arrives as `…00:00:00 01:00`. `URLSearchParams` (what the client uses)
   encodes it as `%2B`; a hand-run `curl -d` does not — use `--data-urlencode`.
5. **Rate limit: 30 requests per minute per account**, answered as `errorCode` `7421`
   ("Number of API calls exceeded"). One publish costs 2–4 calls, so the budget only matters when
   several tasks are published back to back. The outcome is reported as `rate_limited`, never as a
   generic failure.
6. **At most 250 records per listing.** Listings are paged with `index`/`range`; the log read walks at
   most two pages and stops at the first short one.
7. **A write returns no id.** `additemlog` answers `{"status":"success"}` and nothing else, so a
   re-publish cannot address what it created — see "What gets logged".

## Record envelopes

Most listings answer with positional rows plus a name→index map:

```json
{ "logJObj": { "<logId>": [ "sprintId", "itemNo", "itemName", … ] },
  "log_prop": { "sprintId": 0, "itemNo": 1, "itemName": 2, "tLogId": 3, "Owner": 4,
                "logDate": 5, "logTime": 6, "itemId": 7, "billableType": 8,
                "addedBy": 11, "logNotes": 12 } }
```

`decodeZohoPositional` keys on the *shape* (`*JObj` + `*_prop`) rather than on those names, because
only the timesheet group documents its map — the other listings are shown by example. A response that
is a plain array of objects is read too, and an unrecognised shape yields an empty list rather than a
guess.

`logTime` is **milliseconds** (`"5400000"` is 1.5 h); `billableType` is `0` / `1`; `Owner` is the
Sprints user id. `logNotes` is what makes an entry recognisable as ours.

## What gets logged

- **One entry per finalized report.** `duration` is the report's own `totalHours` (the agent already
  applied the half-hour billing rule), `date` is the publish moment in local ISO with offset, `notes`
  is the rendered report prefixed with a marker line, and `users` is the mapped Sprints user.
- **The marker** is `[kanban:<taskId>]` on the first line of the note. Re-publishing reads the
  project's item log hours back, finds the entries carrying this task's marker, deletes them, and adds
  the new one — so a corrected report replaces its predecessor instead of double-billing.
- **When the marker cannot be found but a receipt says this task already published**, and an entry on
  that item has the same duration, the publish refuses (`ambiguous_existing`) instead of risking a
  duplicate. Nothing was written; the timesheet is checked by hand.
- `billable` is a per-publish choice (stored default `false`), never inferred.
- Kanban never creates Zoho projects, items or users, and never approves or re-bills an entry.

## Verification probes

Run these against the live account before trusting an integration change. `jq` is optional.

```bash
export ACCOUNTS=https://accounts.zoho.eu
export ZSAPI=https://sprintsapi.zoho.eu/zsapi
export CLIENT_ID=1000.XXXX
export CLIENT_SECRET=xxxxxxxx
export SCOPE='ZohoSprints.teams.READ,ZohoSprints.projects.READ,ZohoSprints.projectusers.READ,ZohoSprints.items.READ,ZohoSprints.sprints.READ,ZohoSprints.timesheets.READ,ZohoSprints.timesheets.CREATE,ZohoSprints.timesheets.DELETE,AaaServer.profile.READ'
```

1. Open the consent page and copy `code` out of the address bar of the page that fails to load:

```bash
open "$ACCOUNTS/oauth/v2/auth?response_type=code&client_id=$CLIENT_ID&scope=$SCOPE&access_type=offline&prompt=consent"
read -r CODE
```

2. Exchange it — form-encoded, like every Zoho OAuth call:

```bash
curl -s -X POST "$ACCOUNTS/oauth/v2/token" \
  -d grant_type=authorization_code -d client_id="$CLIENT_ID" \
  -d client_secret="$CLIENT_SECRET" --data-urlencode "code=$CODE"
```

Keep `access_token` from that answer as `AT`, and `refresh_token` as `RT` (it is not re-issued later).

3. Identify the account, then find the **Sprints** user id (`zsUserId`):

```bash
curl -s "$ACCOUNTS/oauth/user/info" -H "Authorization: Zoho-oauthtoken $AT"
curl -s "$ZSAPI/teams/" -H "Authorization: Zoho-oauthtoken $AT"
curl -s "$ZSAPI/team/$TEAM/projects/?action=allprojects" -H "Authorization: Zoho-oauthtoken $AT"
curl -s "$ZSAPI/team/$TEAM/projects/$PROJECT/users/?action=data&index=1&range=250" \
  -H "Authorization: Zoho-oauthtoken $AT"
```

4. Confirm the item and the id it is listed under (sprint or backlog):

```bash
curl -s "$ZSAPI/team/$TEAM/projects/$PROJECT/sprints/?action=data&type=%5B1%2C2%2C3%2C4%5D" \
  -H "Authorization: Zoho-oauthtoken $AT"
curl -s "$ZSAPI/team/$TEAM/projects/$PROJECT/sprints/$SPRINT/item/?action=sprintitems&subitem=true&index=1&range=250" \
  -H "Authorization: Zoho-oauthtoken $AT"
```

5. Write one probe entry. `--data-urlencode` on the date is mandatory (trap 4):

```bash
curl -s -X POST "$ZSAPI/team/$TEAM/projects/$PROJECT/sprints/$SPRINT/item/$ITEM/timesheet/" \
  -H "Authorization: Zoho-oauthtoken $AT" \
  -d action=additemlog -d duration=1.5h \
  --data-urlencode "date=$(date +%Y-%m-%dT00:00:00%:z)" \
  --data-urlencode "notes=[kanban:probe]" \
  -d users="$ZSUSER" -d isbillable=0
```

6. Read it back, then remove it:

```bash
curl -s "$ZSAPI/team/$TEAM/projects/$PROJECT/timesheet/?action=data&logtypes=%5B0%5D&listviewtype=1&index=1&range=250" \
  -H "Authorization: Zoho-oauthtoken $AT"
curl -s -X DELETE "$ZSAPI/team/$TEAM/projects/$PROJECT/timesheet/?action=deletelogs&logidarr=%5B%22$LOGID%22%5D" \
  -H "Authorization: Zoho-oauthtoken $AT"
```

### What the first real call has to settle

These are the only values the documentation does not state. Kanban echoes what it sent
(`durationLabel`) and what came back (`outcome`, `error`), so each is diagnosable from one publish:

1. **`duration` format.** The docs only ever show `1h`. Kanban sends `1.5h` / `0.25h`; if Zoho rejects
   it, the fix is in `formatZohoDuration` and nowhere else.
2. **A backlog id in the sprint slot.** Item endpoints accept `{backlogId|sprintId}`; the timesheet
   path is documented as `{sprintId}` only. Kanban stores the id the item was listed under, so this
   holds as long as the listing returned the item.
3. **`users` on someone else's behalf.** Every example attributes the hours to the token owner. Kanban
   stores the id of the mapped user, which may be the owner anyway.
4. **Notes surviving the round trip.** `logNotes` has to come back on the read side for the marker to
   work; if a team's timesheet strips notes, a re-publish falls back to the `ambiguous_existing`
   refusal instead of guessing.
