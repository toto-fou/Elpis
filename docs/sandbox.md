# Docker sandbox

> Sandbox containers and network profiles. The gateway is in [sandbox-gateway.md](sandbox-gateway.md).
> Overview and cross-cutting parts: [architecture.md](architecture.md).

## Docker sandbox and network profiles

One persistent container per user (`elpis-sb-<name>`), volume
`user_sandboxes/<name>/work` mounted on `/work`.

```
--network none                # under every profile (see "Network path")
--memory --cpus --pids-limit  # admin limits
-v <sandbox>:/work:rw
# NO /var/run/docker.sock  → no DinD escape
# default Docker seccomp + AppArmor active
# each command: docker exec --user 10001:10001 (exec_user; "0:0" = root)
```

"Permissive but compartmentalized" model: **inside** its container the user (and
the model) has full powers (sudo NOPASSWD, apt/pip, toolchain), except in a
hardened sandbox (`allow_sudo` off), where sudo is refused; what protects the
host and others stays in place.

### Paths closed to the assistant

A rule of the account that forbids a whole path of `/work` closes it (`packages/sandbox/src/closed.ts`),
by the rights of the file system rather than by reading commands:

- the file or folder goes to an owner apart (UID 10004), with no right for the group of the assistant:
  the commands it runs from then on cannot open it, whatever way leads there. The name can still be
  changed or, for a file, deleted from the folder that holds it: what was closed stays closed under its
  new name;
- `sudo`, where it is allowed, is taken from the assistant as long as something is closed: root would
  open everything. An assistant set to run as root (`exec_user` `0:0`) cannot be kept out;
- the account's own pages and terminal run under the group 10004: they keep the files and `sudo`, and
  start nothing the assistant could have written. The terminal leaves out the start-up files and the
  programs of `/work` (`HOME` is `/run/elpis/own`). The pages have an agent of their own
  (`server.py --own`); git runs there only for a repository that is closed itself, without the filters
  and merge drivers its settings name: a file they filter is compared and put back without them, and
  cannot be staged. A closed path that another repository tracks shows there as changed, and cannot be
  staged either. The web preview shows pages of the assistant: it reads with its rights;
- a command enters its working folder as the assistant: Docker would enter it as root.

Before each tool of the sandbox, the tool host compares what the rules close with what is closed, and
enters the container only when something changed: a rule added or removed, a file saved again, another
container. A rule removed gives the path back at the next tool call, wherever it was moved, and
private if it was (the sticky bit says so meanwhile). The record of what is closed (`.work-closed`)
describes the disk: a backup does not bring it back.

### Network path

A container has no network card, whatever its profile. The tool host judges each of its
connections, and a proxy makes those of its programs ([diagram](architecture.md#sandbox-network)):

1. The **forwarder** (`services/sandbox-agent/egress.py`, in the container, under an
   account of its own) receives the TCP connections and the DNS queries of the container.
   It gives each name an address of `198.18.0.0/15`, so that it can hand the name and the
   port asked for to the host, over `/run/elpis-net/egress.sock`: a folder of the host, one
   per account, that the container can only read.
2. The **proxy** (`packages/sandbox/src/egress-main.ts`) holds one relay per account
   (`egress-relay.ts`), which asks the tool host about the destination, connects to the
   addresses it gives and carries the bytes. Destinations, allowed or refused, go into the security journal
   ([audit-events.md](audit-events.md#sandbox-and-code-execution)).
3. The **rule** (`packages/sandbox/src/egress-rule.ts`) looks at the port, the name, then
   every address of the name, resolved by the host (`egress-names.ts`, `dns-query.ts`). One
   refused address refuses the name. The browser's relay and the Git relay ask the same rule.

The proxy runs in a container of its own, one per instance (`elpis-egress-<id>`), started by the tool host from the
sandbox image and ended with it (`egress-proxy.ts`). It is under an account of its own (UID 10005),
without any capability, its disk read-only: give this number to nobody on the host. It has the network
of the host and three mounts: the
folder of the sockets, `node` and its program (`dist/egress.mjs`). It sees neither Docker, nor a
secret, nor a file of Elpis. The two speak over its standard input and output; the tool host reads
what it says as coming from outside. If it ends, the connections it carried are cut, and the next use
of a sandbox, or the next review, starts another one, which first removes what is left of it.

An address passes in three cases only: a group of the profile holds this very address; a group
holds its name or its network, and it is neither the Elpis machine nor cloud metadata; or the
profile is open and the protections of its place are off. Anything else is refused.

When the profile has a network, the tool host sets this up from outside at each start of
the container (`packages/sandbox/src/egress.ts`): a short-lived helper container, which
shares only its network namespace, sets the route, then the forwarder starts. A sandbox
never holds `NET_ADMIN`. The rules set inside only lead to the forwarder: without them, the
container has no network at all. A container found with a network of its own is refused, then
recreated: no command, terminal or agent runs in it.

The forwarder holds a connection to the relay for as long as it runs, so the tool host knows
that a container is served. A forwarder that stopped is started again at the next use of the
sandbox, or within 15 s for the programs already running. If it cannot start, the commands run
without network, the assistant is told so (`network_warning`), the reason goes into the log of
the tool host, and it is tried again, less and less often.

Seen from the container:

- TCP over IPv4 only: no `ping`, no UDP, no IPv6 address.
- DNS answers address queries only (no MX, TXT or SRV), with an address that stands for the
  name; only the host knows the real one.
- A refused name does not resolve; a refused connection opens, then is reset: a port scan
  (`nc -z`) finds every port open. A connection cut on the way is reset too, unless the
  program had already closed its side: its reply then just stops.
- At most 256 connections are open at a time, and 6,000 connections and names go through per
  minute: the next ones are dropped. Of a name, the first 16 addresses count.
- Once a program has closed its connection, or has nothing more to send, the connection lasts as
  long as the destination replies: it is let go after 2 minutes of silence. A program that is
  slow to read its reply gets it whole.
- Its only interface besides the loopback, `elpis0`, leads nowhere: it is there for web
  browsers, which believe they are offline without one. It needs the `dummy` module of the
  host's kernel; without it, the network works and pages read `navigator.onLine` as false.
- Connections come from the machine of the tool host. A restart of the tool host, or of the
  proxy, cuts them; the sandboxes left running are put back on the network as soon as it can reach
  the core, programs already running included. A program that kept the address of a name has
  to look it up again.

### Network profiles

Defined by the admin in `executors`. A group (`network_groups`) holds destinations, common to
every profile:

| Field | Role |
|---|---|
| `id` / `name` | Identity |
| `addresses` | Names, exactly as written (a subdomain is another name), IPv4 addresses or CIDRs |

A profile (`network_profiles`) links the groups it allows:

| Field | Role |
|---|---|
| `id` / `name` / `description` | Identity |
| `mode` | `none` \| `bridge` (open) \| `allowlist_ip` (its groups only) |
| `groups` | Groups it allows, by `id` |
| `ports` | Allowed TCP ports of `allowlist_ip`, for names and addresses; empty: all |
| `dns` | Resolvers asked for the names not listed, when its groups hold addresses |
| `block_metadata` / `block_lan` / `block_host` | Protections of an open profile; on unless the file says `false` |
| `git_access` / `git_servers` | Repositories the Git relay reaches, none unless the file says so ([sandbox-gateway.md](sandbox-gateway.md#git)) |

- **What the groups list passes before the protections**: an open profile with `block_lan` reaches
  the internal service of a group it links, and nothing else of the local network. The Elpis
  machine and cloud metadata pass by their exact address only, never through a name or a network.
- **`block_lan` covers whatever is not known to be on the internet**: private, shared and reserved
  addresses, the networks the Elpis machine is on, whatever their addresses, that machine and
  cloud metadata.
- **What does not read is closed**: a profile with a key Elpis does not know (one that starts with
  `_` is a comment), an unknown mode, no valid port among those it asks for, or the id of another
  one has no network; a group with such a key, or the id of another one, opens nothing. An account
  whose profile no longer exists reaches nothing, repositories included. While `config.json` does
  not read, its last version stays in force; if it does not read when Elpis starts, no sandbox
  starts.
- **Former lists**: `domains` and `ips` written in a profile are read until 0.6.0, as a group
  with the name of the profile (`networkGroupsOf`). The console writes that group at the next
  save of a Sandbox page.
- **Resolution**: **always** go through `networkProfileId` (`apps/core/src/accounts/rights.ts`):
  the [rights](configuration/rights.md) of an account can **impose** a profile (`network`), which
  takes precedence over its own choice. Fail-closed fallback: `isolated`.
- The `isolated` profile is re-anchored on `mode: none`.
- **Current profile**: the tool host asks the core which profile the account has
  (`liveProfile`, kept 15 s) and reads its content in `config.json` at each connection. A
  change applies to the running container, which is kept: the core announces it
  (`POST /api/internal/sandbox/network`), and the open connections are judged again, at once
  and every 15 s, then cut if the profile no longer allows them; the programs already running
  get the network of a profile that opens. If the core does not answer, the last profile holds
  for 10 minutes; after that the sandbox has no network. A tool host without a core gives none.
- **Names** are resolved by the machine of the tool host (hosts file, its loopback lines left
  out, then its DNS servers and search domains) and kept 5 s.
- **Names not listed**, in allowlist mode, are refused without a DNS query. With addresses in the
  groups and `dns`, the resolvers of the profile are asked, and every address found must be listed.
- **Never reached**, under any profile: the host's loopback, multicast and reserved
  addresses, the IPv6 addresses that carry an IPv4 one (6to4, Teredo), and the internal networks
  of the host's containers (every bridge without a network card, whatever its name). If the host
  cannot read its own addresses, nothing is reached.
- The Git relay and the browser's relay follow the same current profile. A list is for the
  shell and the browser: under a closed profile, the Git relay reaches the internet and the local
  network, and the Elpis machine only if `git_servers` or the list of the profile holds it.
- The console (Sandbox › Network) draws what a profile allows and computes no verdict. Its test
  field asks the core (`POST /api/admin/executors/network-test`), which runs the rule itself on
  the profile and the groups sent, saved or not, and connects to nothing; the names are resolved
  by the machine of the core. The answer names the groups that would open the destination.

### Network approvals

With the approvals beta on, a destination the profile allows can also need the user's answer
([Approvals](tools.md#approvals)).

- The relay asks the core before it connects (`POST /api/internal/network/approval`: account,
  host, port, on the internet or not, terminal open or not, way out: `shell`, `browser` or `git`) and
  holds the connection until the answer. A core that does not answer refuses.
- With the identity of the account the relay reads what it has to ask about: nothing (approvals
  off, or both network rules on **Allow**), the local network, or the internet too (its rule is not
  **Allow**). The core tells the tool host when the account changes them.
- At most half the connections of a relay wait for an answer at once; one more is refused.
- The running calls of the same way out whose text names the host answer for the connection, else
  all of them for the account: each of their chats must agree, and the strictest wins. When none
  runs, an open terminal lets the connection through unless a rule is **Deny**; otherwise the answers of the last
  chat and the rules of the account hold, and what would ask is refused.
- The time a card waits counts in the timeout of the command (`timeout_sec`): when the command ends
  first, its card stays, and the answer holds for its next run.
- What is part of something the user already let through (`covered`) does not ask again, and
  **Deny** still refuses it: what a site loads, and the push of `git_submit`, which `git_push` asks
  about, to the server of one of the user's Git accounts. What the browser asks about:
  [browser-tool.md](browser-tool.md). The Git page of the editor, where the user acts, asks nothing.

### `/work` permissions

Root `<root>/user_sandboxes` (or `APP_SANDBOX_DIR`). A single UID writes
to `/work`, the container's: the agent, commands (`sb.exec`) and the
terminal work with umask 0022 (files 0644, directories 0755). At
startup, the container's root gives `/work` back to that UID with 0755; once
per account (marker `.work-modes-v1` at `P`), it takes over the whole tree
inherited from the old 0666 / 0777 widening (`chown -R`, `chmod -R go-w`,
`UserSandbox.reconcileWorkModes`).
