# Docker sandbox

> Sandbox containers and network profiles. The gateway is in [sandbox-gateway.md](sandbox-gateway.md).
> Overview and cross-cutting parts: [architecture.md](architecture.md).

## Docker sandbox and network profiles

One persistent container per user (`elpis-sb-<name>`), volume
`user_sandboxes/<name>/work` mounted on `/work`.

```
--user 10001:10001            # exec_user configurable ("0:0" = root)
--network none | bridge | <allowlist profile>
--memory --cpus --pids-limit  # admin limits
-v <sandbox>:/work:rw
# NO /var/run/docker.sock  → no DinD escape
# default Docker seccomp + AppArmor active
```

"Permissive but compartmentalized" model: **inside** its container the user (and
the model) has full powers (sudo NOPASSWD, apt/pip, toolchain), except in a
hardened sandbox (`allow_sudo` off, or a profile that filters the network),
where sudo is refused; what protects the host and others stays in place.

### Network profiles

Defined by the admin in `executors.network_profiles`:

| Field | Role |
|---|---|
| `id` / `name` / `description` | Identity |
| `mode` | `none` \| `bridge` \| `allowlist_ip` |
| `ips` | Allowed IPs or CIDRs (allowlist mode) |
| `domains` | Resolved and allowed domains |
| `ports` | Allowed ports |
| `dns` | Resolvers |

- **Resolution**: **always** go through `resolveNetworkProfileIdFromSettings`
  (`packages/sandbox/src/container.ts`; in the core, `profilReseauDesReglages`) —
  the admin can **enforce** a profile (`forced_network_profile_id`), which takes
  precedence over the user's choice. Fail-closed fallback: `isolated`.
- The `isolated` profile is re-anchored on `mode: none`.
- `allowlist_ip` filtering is applied by iptables in the container's
  namespace.
- Filtering by **ports** is done by the startup script of the installation, whatever the image.
- `elpis.netcfg` serves as a drift marker: if the profile config changes, the
  container is reconfigured.
- The console (Sandbox › Network) shows, for the profile being edited, the iptables
  rules a sandbox created now would receive and what its sandboxes reach (graph and
  table), computed in the browser by `apps/frontend/src/features/admin/network-view.ts`:
  a mirror of `plagesRefusees` and of `services/sandbox-agent/demarrage.sh`, which
  `apps/core/test/admin-network-view.test.ts` compares with the real script (rules, `--dns`,
  `--add-host`), so a change to either goes with the mirror. Each verdict is read from
  those rules (first matching rule of the OUTPUT chain, then the policy) for
  representative addresses: the machine's, one per local range, the three metadata
  addresses, the whole internet; traffic between sandboxes stays cut by the bridge.

### `/work` permissions

Root `<root>/user_sandboxes` (or `APP_SANDBOX_DIR`). A single UID writes
to `/work`, the container's: the agent, commands (`sb.exec`) and the
terminal work with umask 0022 (files 0644, directories 0755). At
startup, the container's root gives `/work` back to that UID with 0755; once
per account (marker `.work-modes-v1` at `P`), it takes over the whole tree
inherited from the old 0666 / 0777 widening (`chown -R`, `chmod -R go-w`,
`UserSandbox.reconcileWorkModes`).
