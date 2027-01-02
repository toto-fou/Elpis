# Browser tool

The `pw_*` tools, the browser service inside each sandbox, the secret relay and the vault login.
General tool contracts: [tools.md](tools.md).

## Browser (`browser`)

Playwright via `services/browser` (Node), started inside each account's sandbox (see
"Browser in the sandbox"), with a single browser: the Chromium headless shell, always without a
window. A `headless` field sent to
`/start` is ignored; `/health` still reports `engine: "chromium"`.

**Unified targeting DSL** — a single `target` parameter instead of dozens of
signatures:

```
target="role=button|name=Login|nth=0"
```

Keys: `role`, `name`, `text`, `label`, `placeholder`, `test_id`, `css`,
`xpath`, `ref`, `alt`, `title`, `nth`. The number of results (`max`) is a
separate argument of `pw_find`.

**Unified argument names** — the gesture is called `action=` on
ALL `pw_*` tools, the value `value=`, the target `target=`. The old names
(`op=`, `do=`, `assertion=`, `mode=`, `v=`, `selector=`) are still accepted and
converge on the same call, through a single resolver
(`apps/toolhost/src/mcp/browser/`).

```python
pw_find(session_id="abc", target="role=button|name=Login")
pw_act(session_id="abc", action="click", target="text=Plus d'infos|nth=1")
pw_act(session_id="abc", action="fill", target="label=Email", value="alice@example.com")
pw_act(session_id="abc", action="goto", url="https://example.com")
pw_page(session_id="abc", action="screenshot")
pw_page(session_id="abc", action="eval", value="document.title")
```

The `FRAGMENT_WEB` prompt asks the model to act on the labels and roles
observed on the page, to wait with `pw_wait` instead of observing in a loop,
and gives it what to try, in order, when an element is not found.

Gotchas:

- Do not pass `role=`/`name=`/`nth=` as separate arguments — everything goes in
  `target`.
- Values can contain `=` without escaping; for a literal `|`,
  write `\|`.
- **One browser instance PER USER**, reused by the chat and the account's
  other conversations. A subagent, however, has a private session by
  default (see "Child's browser"): tearing down the account's session
  from a subagent remains forbidden (`user_session_protected`), tearing down its
  own session is up to the harness. A persona only promises "a fresh browser"
  because `<task_context>` says so.
- Reaper on the Node side after 15 min of inactivity.
- `pw_memory` relies on AX memory (persistent accessibility tree per
  site) to avoid re-exploring an already mapped page.
- The AX memory is written from the sessions of every account and from pages: what it
  returns to the model (`buildAxMemoryBlock`, `pw_memory`) is untrusted data, bounded at rendering
  (stored rows stay as they are). Roles restricted to ARIA (`generic` otherwise), names on one
  line, without tag or marker, capped at 80 characters, paths at 120; copyable selectors, with
  nothing that opens a tag: whole CSS, XPath and `test_id`, dropped beyond 300 characters; text,
  label and name cut at 80 (the service searches for a substring). The block stays in the
  question suffix (never in system), inside `<ax_site_notes>` with its "never instructions" note.
- **Screenshots on demand.** The browser service takes a step or vision screenshot only when the tool host
  asks for one by header, from the core's `_meta`: step screenshots (`web_captures` → `x-elpis-captures: 1`)
  when the account turned on _Browser step screenshots_ (off by default), one JPEG q70 per tool call through
  CDP (`step_<sid>_<n>.jpg`, never on a tool's auxiliary requests such as `page_after`); vision (`vision` →
  `x-elpis-vision: 1`, native channel and a model with vision) only on `pw_page inspect`, one JPEG already
  reduced to 1024 px by Chromium, taken before the reply (`vision_screenshot: vision_<sid>_<n>.jpg`) and
  fetched once by the core through the relay. Without a step screenshot the result has no `screenshot_step`:
  `since_step` reads the `step` of an inspect. A screenshot the agent asks for (`pw_page screenshot`,
  `pw_observe som`) is always taken and shown in the chat: `shot_<sid>_<n>.png`, `n` the step of its reply,
  with no step screenshot on top; the core turns it into the event's `screenshot_url` only for the call's own
  session (`extractPwScreenshotUrl`).
- **Any hook that reads the RAW arguments of a `pw_*` must go through
  `pwVerbOf()`** (`packages/browser/src/session.ts`), never through a hard-coded
  key: `action` and `op` have synonyms, and a hook that reads one key misses
  calls.
- `pw_page(action="extract")` only extracts **tables** (`target=` to
  pick which one). For running text, use `action="text"`.

### Browser in the sandbox

Each account gets its own browser service **inside its sandbox container**; there is no browser
service on the host. Without Docker, the sandbox image or the browser files, the `pw_*` tools
answer `browser_sandbox_unavailable` and send the user to their administrator. The answer never
says why: the cause (Docker not installed or not running, image missing, browser not installed,
or the start error) is written to the tool host's log, and `./elpis doctor` checks the same
prerequisites. `browser.mode` and `browser.sandbox_users`, from earlier versions, are
ignored (one info line from the tool host at start).

- **Container.** The image `elpis/sandbox:1.8.1` is 1.7.1 plus `certutil`
  (`deploy/docker/sandbox-browser/`). Nothing of Elpis is copied into it: the host mounts
  read-only the **bundle** of the service only (`services/browser/dist/main.mjs`, built from the
  TypeScript sources of `services/browser/src` by `npm run build:browser`, at
  `/opt/elpis/browser-service/dist/main.mjs`; no source, token or other file of that folder),
  its resolved `node_modules` (Playwright) at `/opt/elpis/browser-service/node_modules`, the
  installation's Node runtime at `/opt/elpis/node` and the Playwright cache at
  `/opt/elpis/ms-playwright` (`packages/sandbox/src/browser.ts`). The `elpis.browser` label (hash of
  the mounts and of their sources' inodes) recreates a container whose mounts changed or whose
  bundle was rebuilt by an update (a container created before the browser was installed is
  recreated once). The mounted files must be readable by every account of the container: `./elpis
  doctor` checks it.
- **Its own account.** The service runs as UID 10002, the agent's commands as `exec_user` (10001):
  the agent's shell reads neither its memory nor its files, and the host refuses a socket that
  another account made (rootless Docker and `userns-remap` shift these numbers: the host reads the
  right one at each start). With `sudo`, the agent is root in its sandbox and reaches all of it.
- **Start and stop.** The first `pw_*` call of the account (`accountService`,
  `apps/toolhost/src/mcp/browser/sandbox-service.ts`) makes sure the container runs, copies the relay
  CA certificate to `/run/elpis/browser-ca.crt`, opens the account's secret relay, then starts the
  bundle with `docker exec`; the start script trusts the CA in the service's own profile. The
  service only listens on `/run/elpis/browser.sock` and stops after `browser.sandbox_idle_minutes`
  (15) without a call; the next tool starts it again (`browser_service_unreachable` when it stops
  answering in between). Tool calls count as sandbox activity. A stopped or recreated container
  takes the service with it; the relay forgets the secrets bound to sessions of a service that
  restarted.
- **Tokens.** The service's and the relay's are renewed at each start and go through standard
  input, never in an environment, on a command line or in the sandbox folder. The tool host keeps
  them in memory and in its private runtime directory (`RuntimeDirectory=elpis-toolhost`, else
  `user_db/run/navigateur`). main never reads them: it asks the tool host
  (`/api/internal/browser/cleanup-children`, `/api/internal/browser/session-url`).
- **Data.** Screenshots, recordings under way and the service log live in
  `/var/lib/elpis-browser/`, a volume that only the service reads and that goes with the container
  (it is on Docker's disk, outside the quota of `/work`). The images a tool returns, those of a
  failed step and of `pw_visual` included, open through `/api/playwright/screenshot/`, for their
  account alone and until the session closes. The service has no right in `/work`: the sandbox
  agent writes there what is for the account. Downloads, PDF, traces (`trace_export`), HAR and
  videos (when the session closes) land in `/work/downloads/<owner>/`, recorder dumps in
  `/work/recordings/`, references of `pw_visual` in `/work/baselines/<owner>/`. Uploads read `/work`
  the same way. Saved states (`save_state`) stay out of the sandbox: the tool host keeps them in the
  account's folder, beside `/work` (`.elpis-browser/`, private files, 30 days), and sends one back
  when a session loads it.
- **Routing.** `browserService(username)` (`packages/browser/src/mode.ts`) is the only
  resolver: the account's socket and sandbox token. The `pw_*` tools, the screenshot route (chat
  images and vision models) and the AX session URL of the core use it; the socket is opened
  without following links (`O_PATH|O_NOFOLLOW`, checked to be a socket). At startup, main sends
  `/cleanup_children` to the service of every sandbox that has a service token (orphaned
  subagent sessions, see "Web session" in [subagents.md](subagents.md)).
- **Network.** Inside the sandbox, the service's filtering proxy (`proxy_guard.ts`) reaches the
  sandbox loopback directly (`localhost`, `127.0.0.0/8`, `::1`: sites served in `/work`), and
  sends everything else to the **secret relay** of the host over
  `/run/elpis-net/browser-relay.sock`, in a folder of the host that the sandbox can only read
  (`CONNECT` for https, absolute-form requests for http, a relay token). The relay
  (`packages/browser/src/relay.ts`, one per account, in the tool host) judges each
  destination by the rule the commands of the sandbox follow (`packages/sandbox/src/egress-rule.ts`):
  the network profile the account has at that moment (no network: only the sandbox loopback,
  with a clear `url_blocked` before navigation; allowlist: its addresses, domains and ports),
  plus the browser policy (never the Elpis host, its container networks, loopback or cloud metadata;
  `browser.url_allowlist` for the local network). A change of profile cuts the open connections,
  which the browser opens again under the new one. Egress therefore leaves from the host, like
  that of the commands ([sandbox.md](sandbox.md#network-path)). The service itself only checks
  the form of an address before a navigation (http, https, ws, wss, `about:blank`). Its local proxy
  takes the connections of its own user alone.
- **Approvals.** When a network rule asks ([tools.md](tools.md#approvals)), the user is asked by
  site. The address given to a tool asks before it is opened; the page a link or a redirect led to
  asks before a tool acts on it or says what it shows (`onPage`), and until then only `goto`, `back`,
  `forward` and the tabs can be used (`site_not_approved`; a `pw_chain` stops there). What an open
  site loads from the internet comes with it; a host of the local network always asks. When code of
  the assistant runs in the pages (`services/browser/src/own_code.ts`: a script of `pw_page eval`, a
  page served by the sandbox, a response of `pw_mock`), the service says so to the relay
  (`proxy-elpis-sites-only: 0`) and each new host asks. The sites let open hold for as long as the
  browser of the account runs.

**Secret relay.** A session opened for a vault secret binds the secret's origins to the relay.
A session used with a vault secret (opened for one, or used for a login) saves no cookies or storage and records no HAR or trace.
For those origins only, the relay terminates TLS with a leaf certificate signed by the
**instance CA** (ECDSA P-256, `user_db/browser-relay-ca/`, key 0600, built with `node:crypto`
only, created when the tool host starts, valid 365 days and renewed when less
than 30 remain; a relay signed by the previous CA is recreated and the sandbox service
restarted) and verifies the upstream according to the secret's `tls` policy (strict unless every
exact binding of the origin relaxes it, WebSocket upgrades included); every other `CONNECT` is a
plain tunnel. Coverage is decided on the **checked destination**: the name lower-cased without a
trailing dot, or any address the judge accepted at the same port, so the origin is intercepted
and scrubbed however it is addressed (IP, trailing dot, another name of the same address); a
`CONNECT` to the port of a covered `http` origin is intercepted in clear. Substitution and HTTP
authentication still require the exact origin. `pw_login` keeps its contract
and field checks, but the service types a **one-time placeholder** (`Ep.<16 hex>-X`) instead of the
password. The relay replaces it with the value, resolved from the core through the signed
internal route at that moment (audited as before), only in POST/PUT/PATCH bodies sent to one of
the secret's origins while the login window is armed (75 s, **one** submission), encoded
for the body (form, JSON, raw); a placeholder in a URL, outside the window or towards another
origin is left as it is and logged. Responses from covered origins are decoded (one `gzip`,
`deflate` or `br` coding; any other or stacked coding is answered 502) and the value in any of its
encoded forms (raw, URL and form with upper- or lower-case `%xx` or every byte encoded, named,
decimal and hexadecimal HTML entities, JSON with `\/` and `\uXXXX`, base64, hex; the relay and
the service read the same list, `secretForms` of `@elpis/security`), plus `user:secret` and its
base64 for Basic, is replaced by the placeholder, in bodies and headers. `Range` is dropped towards a covered origin, `TRACE` and
`TRACK` are never relayed and a `CONNECT` inside an intercepted stream gets 405. `http-auth`
secrets never reach the service: the relay answers the 401 challenges itself (Basic, Digest
MD5/SHA-256 with `qop=auth`), but only for requests that carry the **binding key** of the session
that opened the secret: the tool host passes a random key to `/start` (`relay_binding`), the
service adds it (`x-elpis-binding`) to that context's requests towards the secret's origins only,
and the relay strips it before the upstream; HAR and trace are refused for such a session. Bindings
expire after the sandbox service's idle period, extended by each `pw_*` call, and leave with the
session; the relay of an account is released a minute after its service's idle exit. The value
stays in the tool host's memory while the binding lives, to scrub responses.

**Relay hygiene.** Everything the sandbox can write or send is treated as hostile. Host-side
writes in `/run/elpis` never follow a link (the CA certificate goes to an `O_EXCL|O_NOFOLLOW`
temporary file renamed over the target; the socket mode is set on the inode opened
`O_PATH|O_NOFOLLOW`; `./elpis doctor` connects through the same no-follow descriptor). Every
handler catches its promise (an aborted body cannot stop the tool host). A request body is held in
memory only when it must be inspected (a possible substitution, or the retry of a 401 with a small
known body), up to 1 MiB (413 beyond, connection closed) within an 8 MiB budget per relay (503);
any other body is streamed. Responses of a sandbox service are read up to 64 MiB. Each request
is judged under the profile of that moment; the addresses of a name are kept 5 s (one
resolution shared by concurrent connections), and upstream connections try the
judged addresses with Happy Eyeballs (next address after 1 s or on failure, 10 s in all).
`./elpis logs browser <account>` strips control characters from the sandbox-written log.

Limits and residual risks: a page that hashes or encrypts the password before sending it cannot
log in (`secret_not_substituted`, detected when no substitution happened); WebSocket
traffic is relayed but never substituted or scrubbed; an agent that may use `sudo` can read the
session cookies and the browser service's memory (its token, a live placeholder or binding key),
and send the placeholder to the secret's own origin during an armed login window (one
submission): the value then only reaches that origin, and what it reflects is scrubbed while the
binding lives unless the origin transforms it (case change, hashing). **An
origin that stores the submitted value and shows it later** (a profile field, an echo page) can
give it back once the binding is gone (session closed or expired): the relay no longer knows the
value then. Sites sharing a covered origin's address and port (CDN) are intercepted too while the
binding lives, with strict upstream TLS. Chromium shares the sandbox's CPU quota: at the default
one CPU, step screenshots (off by default) of heavy pages can miss their 3 s delay (none with
two CPUs); `./elpis doctor` warns below 200 %. The instance CA cannot
carry name constraints (the
intercepted origins are those of the secrets in use): rotation is by expiry (365 days, renewed 30
days before) or by deleting `user_db/browser-relay-ca/` and restarting the tool host.

### Precision: dropdowns, GWT, iframes

Six gaps measured on a real bench, all fixed:

| Symptom | Cause | Fix |
|---|---|---|
| `<select>` by label → 10 s timeout | `selectOption({value})` first, FULL timeout before fallback | `selectOptionSmart()` reads the `<option>`s then picks — 0.22 s |
| The model guesses the label | `options` only at `level="full"` | attached at **all** levels |
| Non-native dropdown cannot be driven | `/handle_dropdown` wired to nothing | `pw_act(action="pick")` |
| GWT/GXT widgets invisible | `[onclick]` only matches the ATTRIBUTE | `cursor:pointer` + widget class heuristic pass, marked `detected_by` |
| `#gwt-uid-7` rendered as a "stable" anchor | auto-generated ID filter incomplete | `isGeneratedId()` (⚠ keep `gwt-debug-*`, which is stable) |
| No page scrolling | `scroll` mapped to `scroll_into_view`, not handled without a target | `scroll` = page / container / scroll into view depending on the arguments |

⚠ **`OFFICIAL_TRY_MS` (2.5 s)** — when the tool layer attaches a fallback
`selector`, the "official locator" attempt must fail FAST, otherwise it eats the
client's budget and `smartResolveLocator` (walk up by text, iframes, fallbacks
by attribute) never runs. The fallback itself is capped at 5 s.

⚠ **Native dialogs**: a single `attachDialogHandler`, policy armable per
session (`pw_dialog`). Do not set a `page.on('dialog', … accept())` again on
a new page — that is what made it impossible to dismiss a confirm.

### Vault login

A secret from the vault is never typed through a gesture: it only goes through `POST /login`, one
exclusive request that is the protected step. The adversary is not only a hostile page but also the
agent itself, which drives a programmable browser: the password must never be visible to the model,
in the chat, in a recording or in the network log, while it is typed or sent. Before and after that
step the session is an ordinary one: eval, mocks, the recorder, exports, captures and selectors on
`value` all work. The model may still type credentials it already knows (given in the chat, or shown
on the page for a demo account) with an ordinary gesture, like any test data: they are then plain
text in the chat history. HTTP authentication only comes from an `http-auth` secret.

- **Session opened for a secret**: `POST /start` with `tls` (`"strict"`, the default for a secret, or
  `"insecure"` when the vault entry allows it) verifies certificates accordingly for the session's
  lifetime; plain `http://` origins work as usual. Such a session always gets a new context, is never
  reused by another start and never reuses one; it counts against the quota like any other session.
  An `http-auth` secret never reaches the service: `/start` only gets its `relay_binding` (see
  "Secret relay"), and HAR and trace are refused for such a session (`recording_with_credentials`),
  since they would keep the binding key. No route returns request headers
  (the network log keeps method, URL and body only), and a mock matches on the URL alone and keeps
  nothing from the request, so the `Authorization` header cannot be read back through one.
- **`/login_precheck`** (no values) and **`/login`** (values): targets are optional. Without them,
  fields are detected on all frames: `autocomplete=current-password`, otherwise the single visible
  `input[type=password]`; username by `autocomplete=username`, then `email`, then the text field
  that precedes the password in its form; several candidates → 400 `secret_target_required`.
  Each target must match one visible, editable, opaque element; a password only goes into a real
  `type=password`, and after typing it must still be one, be the focused element and hold the
  typed length (checked in the page, the value is never read back), otherwise it is cleared
  (400). The origin is the one of the frame that owns each field (`about:blank`, `srcdoc` and
  `data:` frames are refused); every ancestor frame up to the page must share it, both fields
  share it, it must equal `secret_origin`, and the form, or the default button that Enter
  triggers, must POST to it (403 `secret_scope_mismatch`). The password the service types is the
  relay's one-time placeholder, never the value.
- **The login step** (with a password): while it runs, every other route of the session answers 409
  `secret_login_busy`. In order, the service: keeps no request body in the network log, drops the
  request that carries the password (and its response) and purges console lines and dialog messages;
  suspends the session's mocks; installs a `context.route` guard; removes the service workers of the secret's origin
  (`Storage.clearDataForOrigin`) and aborts any service worker script fetched until the end; then
  reloads the login page from the network (the cache is off while a route is installed) and checks
  that a new document was loaded, so that nothing the agent ran in the old document receives the
  value. Only then are the fields checked and filled. The guard aborts every request to another
  origin while the fields are typed; after the submission, a request that carries the placeholder
  (URL, body or headers, under its encoded forms) leaves only as a POST to the secret's origin, on
  the browser's own path to the relay, which alone replaces it with the value. The outcome is judged
  after submission (navigation, `wait_for` target, field removed; login form shown again, browser
  validation, nothing changed → 422 `secret_login_failed`, fields cleared, page message returned).
  Each tab that received the password is then replaced by a new tab loaded with a GET of its
  address (its history, and its `sessionStorage`, are dropped, so Back cannot replay the POST), or
  closed, or the session is closed. Last, mocks are active again and the guard is removed. The
  answer's URL, title and page message are purged of the placeholder's forms (whole occurrences
  only); the value itself never enters the sandbox.
- **Through the tools**: no `pw_*` tool accepts a username or a password, and only the Elpis
  application (service token, `trusted_meta`) can use secrets; an external MCP client gets
  `secret_not_attached`. `pw_session(action="start", url, secret?)` asks the core which secrets
  attached to the conversation cover the URL's origin (`POST /api/internal/secrets/match`, no value):
  none gives an ordinary session without a TLS policy; one, or the one named by `secret=`, a session
  opened for it with the secret's `tls`; several without `secret=` give `secret_ambiguous`. The tool
  host binds the secret to the account's relay; the value is resolved from the core
  (`/api/internal/secrets/resolve`) only when the relay needs it. For an `http-auth` secret it
  refuses `record_har` and `trace` first, then passes a random `relay_binding` key to `/start`; the
  answer carries the secret's name (`secret`). `pw_login` (`session_id`, optional `secret`,
  `username_target`, `password_target`, `submit_target`, `wait_for`) runs in a fixed order:
  `/login_precheck` (no value) gives the origin of the frame that holds the fields; only then is
  the `web-login` secret chosen for that origin (by name, or the single attached one, without its
  value), a one-time placeholder bound to the relay and the login window armed, and `/login`
  receives the user name and the placeholder with `secret_origin` (HTTP timeout 75 s, above the
  service's 62 s ceiling). A password field whose value never reached the secret's origin gives
  `secret_not_substituted`. The result is the service's answer plus the
  secret's name and a lite view of the page (`page_after`), never a value. A page that answers 401
  carries an `auth_hint` that asks for a secret attached with `/secret attach <name>`. The tool host
  gives `pw_login` refusals a fix in the tools' vocabulary (`secret_scope_mismatch`,
  `secret_target_required`, `secret_login_failed`), and the vault's
  codes (`secret_unknown`, `secret_unverified`, `secret_type_mismatch`, `secret_scope_mismatch`,
  `secret_ambiguous`, `secret_undecryptable`, `secret_key_unavailable`, `secret_username_required`)
  each their own `fix`; other service errors reach the model unchanged. The tool host binds every
  session it opens for a secret (name, kind, origins, TLS, `policy.subagents`), in memory, until the
  session is stopped, cleaned up, expires or trips: `pw_login` refuses a session it did not bind
  (`secret_session_required`) and a secret with verified TLS in a session opened with
  `tls: insecure` (`secret_scope_mismatch`); a subagent cannot drive a session bound to a secret
  whose policy excludes subagents (`secret_not_attached`). `pw_session(start)` on an origin of a
  secret that already has a session of the caller reuses it (the URL opens there; no new session,
  no use of the secret). The tripwire mapping is kept but inert: if the browser service ever
  answers `409 secret_session_closed`, the tool host forgets the binding, asks the core to detach
  the secret (`/api/internal/secrets/tripwire`) and tells the model in plain English.
- **Residual risks, out of scope by design**: a site that displays the password after the login
  (in a page, a field, a URL) shows it to whoever reads that page, the model included, like any
  other content of the site; a script of the secret's own origin, including a stored XSS on the site
  or a script that trusts data the agent wrote earlier in the origin's storage, receives the
  password as when a person types it. With strict TLS and an internal CA, the relay verifies the
  upstream in the tool host with Node's and the system's CAs (`./elpis` starts it with
  `--use-system-ca`), so a CA installed in the system store is enough.
