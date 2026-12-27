# HTTPS: Caddy front end

See [`deploy/caddy/README.md`](../../deploy/caddy/README.md) for details.

```
browser ──https──▶ Caddy (same host, catch-all) ──http 127.0.0.1──▶ services
   :443  ────────────────────────────────────────▶ 127.0.0.1:8001  (main)
   :8443 ────────────────────────────────────────▶ 127.0.0.1:8002  (admin)
   :8444 ────────────────────────────────────────▶ 127.0.0.1:8003  (web preview)
   :80   ─ redirects 302 to https + serves /ca.crt
         └ EXCEPTION @bootstrap: installers served IN CLEAR ─▶ :8001
```

Design points:

- **Stable 10-year openssl PKI**, not Caddy's `tls internal` (which rotates
  its certs every 12 h → the browser warning would keep coming back).
- **Catch-all sites**: any IP/name reaching the machine works.
  Main and admin share the hostname (different ports) → the host-scoped cookie
  stays shared.
- **Certificate from your own PKI**: `install_caddy.sh --cert FULLCHAIN --key KEY`
  (or `./install.sh --with-caddy --caddy-cert … --caddy-key …`) serves your
  full chain (server certificate first) instead of the local CA, after
  `caddy validate` has accepted it. No local CA is kept then (`/ca.crt` answers
  404). Re-running with new files renews it, before its end date (the doctor
  does not warn yet); to go back to a new local CA, see
  [deploy/caddy/README.md](../../deploy/caddy/README.md).
- **Web preview of the editor**: a server of the sandbox is shown on its own port
  (`security.https.preview_port`, 8444), so that its page has its own origin. An
  installation older than the preview gets the port by running `install_caddy.sh`
  again, with the same extra names or addresses as the first time (without them,
  the local certificate is issued again and loses them); with a public domain, run
  `sudo ./elpis configure` instead, as the script would put the local certificate
  back. `./elpis doctor` tells when the port is missing. To use another port, change it
  in the Caddyfile and in `preview_port`. Behind another front end, relay
  a second address to `127.0.0.1:8003` and give it in `security.preview_url`
  (`https://preview.example.org`). It must share the parent domain and the scheme
  of Elpis.
- Caddy runs **permanently**; switching HTTPS ↔ direct HTTP is done from
  the admin console, which writes `security.https.enabled` then restarts the core
  (`SIGHUP`, restart by `./elpis` or systemd), which re-reads the flag at startup. An **anti-lockout
  guard** probes the ports before cutting off direct access.
- Caddy's **admin API is off** (`admin off`): any change to its configuration
  restarts it (brief cut), there is no `caddy reload`.
- `@bootstrap`: the desktop agent's install routes stay in clear text on
  `:80` — the target machine does not know the CA yet. See
  [deploy/caddy/README.md](../../deploy/caddy/README.md).

## `security.https` belongs to the toggle, and to no one else

The bind (`127.0.0.1` in HTTPS mode) is the only barrier: `security.https`,
`session.https_only` and `session.global_min_ts` belong to their endpoint,
and the "Main config" editor never rewrites them
(`apps/core/src/admin/config.ts › OWNED_PATHS`), otherwise a stale
copy of the form would reopen the public bind at the next restart.

Worth knowing:

- You **do not enable** HTTPS from the raw editor — only the toggle probes
  Caddy before writing (anti-lockout guard).
