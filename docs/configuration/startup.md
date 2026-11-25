# Startup

## Manual mode

```bash
./elpis start      # starts all services
./elpis status     # status
./elpis logs       # logs
./elpis stop
./elpis doctor     # installation diagnostics
```

`start` runs in sequence: Qdrant (6333) → RAG (8000) → MCP tool
host (8765) → main (8001) → admin (8002); the account's tools are served by
main itself, and the browser is started by the tool host inside each account's sandbox. Main and admin
listen according to [`security.listen`](#listening-securitylisten) (`127.0.0.1` behind
Caddy in every case); the RAG extractor and Qdrant listen locally only.

## Listening (`security.listen`)

Without HTTPS, the listening address of main (8001) and admin (8002):

| Situation | Listening |
|---|---|
| HTTPS active | `127.0.0.1` (Caddy is the front end; the setting has no effect) |
| `config.json` missing or unreadable | `127.0.0.1` |
| `"listen": "local"` (default of a new installation) | `127.0.0.1`: this server only |
| `"listen": "lan"` | `0.0.0.0`: ports open **in clear text** to the network |
| key missing from an existing config | `0.0.0.0` (installations that predate the setting, unchanged) |
| `BIND` variable | takes precedence (break-glass) |

Single rule: `apps/core/src/ecoute.ts` (core), read by
`./elpis › _bind_default` for its startup message. The RAG extractor
listens on `127.0.0.1` whatever this setting says (`RAG_HOST` for a core on
another machine). Writers: `./elpis configure` ("Access"
question on the Access page, `--listen local|lan`, `ELPIS_CFG_LISTEN`) and
Admin console › System › HTTPS access › Listening (restarts the application;
"local" is accepted there only from the machine itself, so you do not
cut off your own access). The raw editor does not rewrite it (`_OWNED_PATHS`).
Reinstallation: the value in place (or its absence) is kept.

## Content security policy (`security.csp`)

The application pages (`/` of the chat, `/` and `/admin` of the console)
carry a content security policy (CSP) header: scripts from the
origin only, no evaluated scripts, a single inline script allowed by its
hash (the appearance set before the first paint), no embedded objects, no
framing by another site (`apps/core/src/interface/pages.ts ›
POLITIQUE_CSP`). Fallback setting, re-read on every page (no restart needed):

| Value | Effect |
|---|---|
| `"enforce"` (default, key missing or unknown value) | `Content-Security-Policy`: the policy is enforced |
| `"report-only"` | `Content-Security-Policy-Report-Only`: violations are reported in the browser console, nothing is blocked |
| `"off"` | policy removed (emergency fallback if a browser extension or a proxy rewrites the pages); the header common to all responses, `frame-ancestors 'self'`, remains |

```json
{ "security": { "csp": "report-only" } }
```

The sandbox previews, the HTML preview of chat code blocks (`/apercu-code`) and
the OAuth consent screen keep their own policy, independent of this
setting. So do avatars, the images of a skin and the application logo, on main and
on the console: their policy allows no script and opens them as a sandboxed document
(`sandbox`). An avatar is served only when its first bytes are those of a PNG, JPEG,
GIF or WebP image, with that image's type whatever the file name; any other file
answers 404.

## Security journal (`security.audit`)

The security journal (format and events: [audit-events.md](../audit-events.md); setup, verification and
forwarding: [operations.md](../operations/security-journal.md#security-journal-and-log-forwarding)) has four settings,
read from disk on every use, with no restart. They are written by Admin console › System › Logging;
the raw editor does not write them, and `./elpis configure --force` keeps them.

| Key | Default | Description |
|---|---|---|
| `retention_days` | `365` | Days a daily file is kept, 180 to 1095 from the console. A value written by hand below 180 is raised to 180; above 1095 it is kept as written, and the console flags it. A value that cannot be read (text, list) suspends the purge |
| `hold` | `false` | `true` keeps every file, whatever the retention. Requires `hold_reason` |
| `hold_reason` | `""` | Reason for the hold (an incident, an investigation, an authority's request), 500 characters at most; emptied when `hold` is off |
| `forwarding_expected` | `false` | `true`: files are deleted only while the syslog agent (rsyslog or syslog-ng) is installed, active and has a rule reading the journal folder |

```json
{ "security": { "audit": { "retention_days": 365, "hold": false, "forwarding_expected": true } } }
```

The console also copies the retention, the expected forwarding and the hold to marker files in the
journal folder (`.settings`, `.hold`): the purge falls back on them if `config.json` no longer has
the section, and deletes nothing if `config.json` cannot be read.

Full backups include the journal unless `backup.include_audit` is `false`; a scheduled remote send
includes it only if `backup.remote.include_audit` is `true`.
