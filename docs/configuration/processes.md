# Multi-process: main / admin split

| Aspect | main (8001) | admin (8002) |
|---|---|---|
| Mounted routes | Everything except `/api/admin/*` and `/admin` | `/api/admin/*`, auth, system-events, public-config, password change, `/admin` |
| Linux user | unprivileged | unprivileged, never root |
| HTTP surface | large | reduced |
| Schedulers | routines, maintenance, backups, sampler | sampler only |
| MCP prewarm | yes | no (the first tab opening pays ~500 ms) |
| Cookie | HOST-scoped — valid on both ports | same |

The core mounts its route families according to `APP_MODE` (missing or invalid:
`main`). Isolation happens **at mount time**: with `APP_MODE=main`, the
administration routes never enter the routing table.

Since cookies are HOST-scoped (not port-scoped), a session created on `:8001` is valid on
`:8002` — provided both processes share `APP_SESSION_SECRET`.

The front end's "Admin" button redirects to `ADMIN_PUBLIC_URL`; "Back to chat"
goes to `MAIN_PUBLIC_URL` (read from `/api/public-config`, with
automatic rewriting of `localhost` for a remote client).

---

# Core processes

The TypeScript core runs as **one process per mode** (`apps/core/dist/main.mjs`:
`APP_MODE=main` on 8001, `APP_MODE=admin` on 8002), without workers.
`SIGTERM`, `SIGINT` and `SIGHUP` trigger a graceful shutdown (replies in
progress have 2 minutes to finish, 300 s at most in all; a second signal stops at once);
after a `SIGHUP`, the process exits with 75 to be restarted by `./elpis` or
systemd. The listening address follows the rule in [Listening](startup.md#listening-securitylisten)
(`BIND` takes precedence).
