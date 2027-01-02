# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for a security problem.
Use the private vulnerability reporting of the repository hosting service
("Security" tab → "Report a vulnerability"), or contact the maintainers
privately. Include:

- the affected version or commit,
- a description of the problem and its impact,
- the steps to reproduce it (a minimal proof of concept if possible).

We aim to acknowledge a report within 7 days and to publish a fix, with
credit if you wish, once it is available.

## Scope

Elpis runs code on behalf of users inside a per-user Docker sandbox. Reports
about escaping that sandbox, crossing user boundaries, authentication or
session handling, and server-side request forgery are especially welcome.
Deployments that expose the `desktop-agent` or the tool host without
authentication are outside the supported configuration.

## Threat model (summary)

Elpis trusts its administrators. Users are authenticated and isolated from one
another. The LLM agent acting for a user, and everything in that user's
sandbox, are untrusted: the agent may follow instructions found in a web page,
a document or a repository. The per-user container is the security boundary.
The tool host's account drives Docker, which makes it close to root on the host:
run Elpis on a dedicated machine or VM. Details below.

## Threat model (details)

**Actors**

- Administrators: full trust (accounts, connectors and their keys,
  backups).
- Users: authenticated, isolated from one another (conversations, files,
  sandbox, Git credentials).
- A user's LLM agent: **untrusted**. It acts with that user's rights and
  may follow instructions found in a web page, a document or a repository.
- The content of a sandbox, written by the user and their agent: **untrusted**
  for the host.

**Boundaries**

- Browser ↔ server: session, roles and permissions; previews of active files
  (HTML, SVG) and of the servers of a sandbox run in an opaque origin.
- User ↔ user: data filtered by account on the server side; one sandbox and
  one container per account.
- Sandbox ↔ host: the container is the boundary (only the necessary
  capabilities — neither `NET_RAW` nor `MKNOD` —, memory, CPU and process
  limits, no network card: the host judges and makes its connections, under
  the account's network profile). Every agent operation runs inside the user's
  sandbox: the host neither reads nor writes the content of
  `/work` (exceptions, metadata only: `du` for the quota, idle clock,
  account deletion, creation of `P/work` —
  docs/sandbox-gateway.md), and a single UID, the container's, writes there. Git runs in the sandbox, and its network operations
  launched by Elpis go through a host relay that adds the
  credential: Git credentials stay on the host.
- Server ↔ network: addresses of Git repositories and MCP servers checked
  and resolved on the server side (see the limits below).
- External clients ↔ tools: an MCP or OpenAPI client (editor, agent,
  script) acts only through a personal token (`ept_`) or an OAuth
  authorization granted by the account on the consent screen,
  with THAT account's rights and only the families granted, bounded
  by the administrator's policy (`mcp.tokens.*`, `mcp.oauth.*`,
  including `mcp.oauth.dcr_enabled` for dynamic client
  registration). Tokens are stored as fingerprints, revocable by the account or by
  the administrator, and revoked along with the account's sessions. The relay
  never passes the client's token to the tool service (signed
  delegation) and refuses undeclared browser origins.
- OpenID Connect single sign-on (SSO; optional, off by default): an OpenID Connect provider
  decides who a person is and which groups they belong to; Elpis only signs in members of the required
  groups, never links a person to an existing account by name or email, and keeps the secrets of the
  providers in the vault. In scope: the sign-in and linking flows, the provider
  settings. Assumed: the identity provider (and any directory behind it) is trusted and well run, the host name of
  Elpis is dedicated to it, HTTPS is in force, and the certificate authority of the provider is the one
  configured. The person's password never goes through Elpis.
  Optionally (off by default), the role and some Elpis groups follow the provider's groups: exact matches
  only, a membership that cannot be read changes nothing, and administrator groups need an explicit
  confirmation and a second factor proven by the token. Provider-side sign-out and back-channel
  logout end the sessions of that provider only, on a signed logout token.
  See [docs/sso-oidc.md](docs/sso-oidc.md).
- Driven browser: it runs inside each account's sandbox; its traffic
  leaves through the account's relay on the host, which applies the
  sandbox network profile and refuses loopback, link-local and the
  addresses of the host or its containers; vault secrets never enter
  the sandbox (the relay substitutes them for the secret's own origins).
- Approvals (beta, off until an account turns them on): the assistant asks its user before a
  call leaves the sandbox or opens a sensitive file, and the account's own rules can forbid one.
  They come on top of the boundaries above: what the network profile refuses stays refused,
  whatever is approved. See [docs/tools.md](docs/tools.md#approvals).

**Out of scope**

- A malicious administrator, or a host machine that is already compromised.
- A compromised directory or identity provider, or one that vouches for the wrong people.
- The accuracy of a model's answers, the models and providers
  themselves.
- A `desktop-agent` or a tool host exposed without authentication; an
  instance open to the network without HTTPS.

**Known limits**

- During a network Git operation launched by Elpis (at most its duration), the
  relay accepts the Git requests coming from the sandbox for only the repository and
  the service of that operation; a push modifies only the requested
  refs there, with no deletion. Outside an operation, a connection to the relay without
  a valid ticket is closed without relaying anything.
- A Git remote over `http://` is relayed in clear, connector credential
  included.
- Which repositories the Git relay reaches is set per network profile, whatever its
  mode: none (the default in `config.json`), all of them, only servers chosen by the
  administrator (a whole server, or a server and an organization), or only those covered
  by the account's own verified Git accounts. A Git account on a server the rule leaves out is refused, and
  the pull requests Elpis opens follow the same rule. The rule is read when an operation
  starts and applied to each of its requests. It bounds the Git relay only: the
  commands of the sandbox reach what the network profile allows. The Git relay applies
  the protections of an open profile too, with no IPv6 when one is on; under a closed
  profile it reaches the local network, but not the host nor an IPv6 address. Only the
  servers chosen by the administrator escape the local network and host protections.
  It never reaches cloud metadata. Under a profile without network, this relay is the sandbox's
  only way out (the browser relay refuses everything there): with chosen servers and
  none listed, nothing leaves over the network.
- At every turn, the assistant's context lists the allowed domains and ports of its
  sandbox's network profile and the Git servers chosen for its relay; an external model
  provider receives them with the conversation. The profile's address ranges and DNS
  resolvers are only counted there, never listed.
- Remote MCP server: its address is checked when it is registered, not
  at every DNS resolution. The server runs no command taken from its
  configuration: a third-party MCP server is reached over HTTP. An entry
  that asks for a local command is refused when it is added from the
  interface or the API, and never run (a legacy entry left in a
  configuration file is refused at use).
- The site map of screen vision (sites and paths already visited
  by the control agent) is a memory shared by the team: an account
  sees the sites mapped by the others.
- With one account per service, main and the console read the sandboxes folder (sizes,
  backups, every account's files) but never write it: only the tool host does, and it
  starts a sandbox only when no other account can change the folders it mounts. The
  console reaches an account's sandbox through the tool host, never by itself.
- The operator, the account that runs `sudo ./elpis`, owns the code and the settings root
  reads: it is equivalent to root.

**Responsibilities**

| Layer | Ensures |
|---|---|
| Interface | content escaping, no client-side secret, isolated active previews |
| API | authentication, roles and permissions, size and rate limits on tools |
| Agent runtime | tools allowed per conversation, approvals (beta), budgets, cancellation |
| Sandbox | container isolation, quotas, network profiles |
| Administration | accounts, connectors and their keys, backups |

**Supported configurations**: Debian 12/13 or Ubuntu 24.04; the distribution's Docker (`./elpis doctor`);
local listening by default,
HTTPS (Caddy) as soon as the instance is open to the network.

**Service accounts**: under systemd, each service runs under its own system account
(`elpis-main`, `elpis-admin`, `elpis-toolhost`; `docs/operations/service-accounts.md`). Only the tool host unit gets the `docker` group, which makes that account in
effect **close to root** on the host: dedicate a machine or VM to Elpis. The other services
never reach Docker, and each file is reserved to the accounts that use it: the vault key,
the session secret and the remote backup credentials to main and the console (`elpis-cle`),
the signing key to the journal writers, the shared state (`user_db/`, logs) to
the `elpis-donnees` group, the sandboxes folder, the file history and the Office cache to the
tool host (the group reads the sandboxes, never writes them), the local backups to the operator, nothing to other accounts. With
systemd 250 or later, the platform keys are no longer files a group reads: the vault key, the
legacy encryption key, the session secret and the signing key are encrypted by `systemd-creds` in
`/etc/elpis/credentials/` (root only; bound to the TPM2 when there is one) and systemd hands each
unit, decrypted for it alone, only the keys it uses: main and the console all four, the tool host the signing key only. `elpis-cle` then only gives the remote backup
credentials, rsyslog reads the logs but not the signing key, and no platform key is left in
`user_db/`, where the tool host could replace it, except a fallback vault key `user_db/.vault.key`
kept for `vault rekey --from` until its secrets are re-encrypted (`./elpis doctor` reports it). The
values of `config.json` no longer choose these keys: when the units point the core at the key files,
`config.json` is ignored, and the console refuses to set them. The commands root runs under the console's
account are a transient unit (`systemd-run`) that gets the console's keys the same way; copies of
the keys are kept off the machine (`docs/operations/platform-keys.md`). The operator's commands
never run the application's code on the services' configuration (without their keys, the core would
create new ones next to the database): those that need it ask for `sudo`. When other accounts cannot
reach the installation (a clone in a home folder), `service install` stops with the reason: a first
`./install.sh` in a standard installation moves such a clone to `/opt/elpis`, and `--service` stops
before installing anything.
`user_sandboxes/` is reserved to these accounts (2750, the tool host's): a container's root can
place setuid files there; a dedicated `nosuid,nodev` mount point neutralizes them for the
service accounts too.

**systemd units** (`deploy/systemd/`): every service runs without privileges, with the
system read-only except its own folders, a private `/tmp` and `/dev`, and memory and task
limits; `systemd-analyze security` rates each unit "OK" (details in `docs/operations/systemd.md`).

**Sandbox containers** (`packages/sandbox/src/container.ts`, `hardening.ts`,
`services/sandbox-agent/start.sh`): commands, the agent and the terminal enter directly
under the account's user (`executors.exec_user`, 10001 by default), the browser service and
the network forwarder under accounts of their own, never through a root step, and the
container's own `PATH` holds system folders only. By default the account can become root in
its own container with `sudo` (`executors.allow_sudo`); a kernel flaw is then all that
separates that root from the host. With `sudo` turned off, the container is hardened:
`no-new-privileges`, six capabilities, read-only root filesystem, `/tmp` in memory, and
the account never runs as root there. Only the startup script, with a clean environment,
and a few host steps (ownership of `/work`, process cleanup, the sweep of stale uploads,
account purge) run as root, with system programs.

**Sandbox network** (`packages/sandbox/src/egress.ts`, `egress-proxy.ts`, `egress-relay.ts`,
`egress-rule.ts`): a container has no network card, whatever its profile, and no sandbox
holds `NET_ADMIN`. Its TCP connections and DNS queries go to a proxy, over a unix socket; the
rules set in the container only lead there, and without them nothing gets out. The proxy runs
in a container apart, under an account of its own (UID 10005), read-only, without any
capability, Docker access, secret or file of Elpis: it carries the connections, the tool host
decides. No sandbox runs with a network of its own. For each connection, the tool host
resolves the name itself and judges the port, the name and every address of the name under the
profile the account has at that moment; the proxy connects only to the addresses it judged.
Destinations, allowed or refused, are recorded in the security journal (`sandbox.egress`,
`sandbox.egress.denied`). A change of profile applies to the running sandbox and cuts the
connections it no longer allows; if the core stops answering, the last profile holds for 10
minutes, then the sandbox has no network. The relay bounds what one sandbox takes from the
host: 256 connections open at a time, 6,000 connections and names per minute, the first 16
addresses of a name.

An allowlist profile lets out only the names and addresses it lists, on its ports. A name
it does not list is refused without a DNS query, unless the profile lists both addresses and
resolvers: these are asked, and the name must lead to those addresses. Neither a listed name
nor a listed network opens a cloud metadata address or an address of the host: the profile
must list that exact address. An open profile refuses, unless told otherwise, cloud metadata
(169.254.0.0/16 and the other addresses of the main providers), the host (its own addresses)
and the local network: whatever is not known to be on the internet, the networks the host is
on included. No profile reaches the host's loopback or the internal networks of its
containers. A setting that is missing or does not read closes, it never opens.
The browser relay and the Git relay apply the same rule. Connections come from the machine of
the tool host, and an open profile without protection reaches what that machine reaches: keep
its protections, or list the destinations.

Known limits of the sandbox: the `/work` quota is enforced by the application, not by
the kernel, so put `user_sandboxes/` on its own filesystem if a full disk must not
reach the host; while `sudo` is allowed, the container layer is writable without a
quota (a dedicated Docker data root bounds it; `--storage-opt size=` in
`executors.extra_run_args` works only with overlay2 on xfs mounted with project quotas,
and elsewhere no sandbox starts). `./elpis doctor` reports the state of this isolation.

**Hardened isolation**, not covered by our tests:

- an application-kernel runtime, gVisor (`executors.runtime = "runsc"`): the most
  isolating option, for sandboxes without network only. It has a network stack of its own,
  which the route to the relay does not reach: a profile with a network fails there with an
  error, and nothing gets out;
- UID remapping of the Docker daemon (`userns-remap`) or rootless Docker: the
  container's root is no longer root on the host. These are daemon settings,
  which apply to all its containers; on the host, the files in `/work`
  then belong to shifted UIDs.
