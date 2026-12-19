# Controlled browser

The browser (`services/browser/`, `pw_*` tools) runs only inside each account's sandbox: the tool
host starts its service in the container at the account's first `pw_*` call (Docker and the sandbox
image `elpis/sandbox:1.8.0` are required). It reaches the sandbox loopback directly
(`http://localhost:<port>`: sites served in `/work`); all its other traffic — navigation, redirects,
subresources, WebSocket — goes through the account's secret relay in the tool host, which resolves
each name itself and connects only to the address it has judged. The account's network profile
decides first (the default `isolated` profile allows nothing outside the sandbox, with a clear
error); then the browser policy refuses loopback, link-local (including metadata addresses),
addresses belonging to the Elpis host, and container networks. The local network is allowed by
default (intranet). Optional allowlist, re-read live: `browser.url_allowlist` in `config.json` —
exact hosts, `*.domain`, IP addresses or CIDR blocks; when set, it restricts the LOCAL NETWORK to
the hosts and networks it names (public destinations stay reachable, and the refusals above stay
absolute).

Downloads, recordings and visual references go to the account's `/work` (`downloads/`, `recordings/`,
`baselines/`); saved states are kept by the tool host, out of the sandbox's reach. The service of a sandbox keeps at most 3 sessions per
owner and 4 for the account and its subagents together, one place of which stays with the chat
(`BROWSER_MAX_SESSIONS_PER_OWNER`, `BROWSER_MAX_SESSIONS_PER_GROUP` in the service's environment,
which the tool host does not fill: the defaults apply). A new session never closes the account's
or a sibling's session when a subagent is the one asking. At a cap, the requester's oldest idle
session gives way (an isolated one before the account's main session), never one that is busy or
opened for a vault secret; the start result names it (`evicted_sessions` and a warning), and when
none can give way the start is refused (`browser_quota`, `protected_sessions`). Each `task`
subagent that drives the browser has its own private session, which counts toward its account's
quota: the chat and three `web` agents fit in the four places, and a batch that contains a `web`
agent launches only three at a time. At the quota, startup is refused with the error
`browser_quota` (with its `fix`, readable by the model), and the launch of a `web` agent is
refused even before it tries (`task_unavailable`).

| Key (`config.json`) | Default | Effect |
|---|---|---|
| `browser.sandbox_idle_minutes` | `15` | Minutes without a call before a sandbox browser service stops (started again by the next `pw_*` tool). |
| `browser.url_allowlist` | `[]` | Local-network allowlist of the browser policy (above). |

`browser.mode` and `browser.sandbox_users`, from earlier versions, are ignored (the tool host
says so once at start).

| Variable | Default | Effect |
|---|---|---|
| `ELPIS_BROWSER_CA_DIR` | `user_db/browser-relay-ca` | Folder of the instance CA of the secret relay (`ca.key` 0600, `ca.crt`, 365 days, renewed 30 days before its end). |
| `PLAYWRIGHT_BROWSERS_PATH` | `~/.cache/ms-playwright` | Playwright cache mounted read-only in the sandboxes (Chromium headless shell). |

When the sandbox cannot serve (Docker missing or stopped, image missing, browser not installed),
the `pw_*` tools answer `browser_sandbox_unavailable` and send the user to their administrator;
the cause is in the tool host's log and `./elpis doctor` reports it. See `docs/browser-tool.md` and
`docs/operations/browser-sandbox.md`.

⚠ **Upgrade**: an automation that navigated to the host's address or a local container from the
browser is refused; `localhost` now means the account's sandbox.
