# Browser in the sandbox

The browser runs only inside each account's sandbox (see `docs/configuration/browser.md`); there is no browser service on the host. It needs:

1. Docker and the image `elpis/sandbox:1.8.1`: `./install.sh --sandbox build` (or
   `deploy/docker/sandbox/build_offline.sh`, which builds 1.7.1 then the browser layer of
   `deploy/docker/sandbox-browser/`); offline, `deploy/docker/sandbox/load_image.sh
   elpis-sandbox-1.8.1.tar.gz`. Existing containers are recreated on it at their next use
   (`/work` is kept), and once more when the browser is installed after them (its mounts).
2. The browser installed (`./install.sh --with-browser`): the service bundle
   (`services/browser/dist/main.mjs`, built by the installer from `services/browser/src`, shipped
   prebuilt in the offline package; `./elpis upgrade` rebuilds it), its `node_modules`
   (Playwright), the Node runtime and the Playwright cache (Chromium headless shell), mounted
   read-only in the sandboxes and readable by every account of the container (nothing else of
   `services/browser/` is mounted; `chmod o+rx services/browser/node_modules services/browser/dist`
   if they were created 0700). `./elpis doctor` checks that the bundle matches the sources.
3. Preferably two CPUs per sandbox (`"executors": {"limits": {"cpu_quota_pct": 200}}`):
   Chromium shares the sandbox's CPU quota, and at the default 100 % a step screenshot (off by
   default, turned on per account in Settings › Chat) of a heavy page can miss its 3 s delay
   (none at 200 %; `./elpis doctor` warns).

Without one of them the `pw_*` tools answer `browser_sandbox_unavailable` with the cause and its
fix. `browser.mode` and `browser.sandbox_users` from earlier versions are ignored.

**Relay CA.** `user_db/browser-relay-ca/` (or `ELPIS_BROWSER_CA_DIR`): `ca.key` (ECDSA P-256,
0600, never copied into a sandbox) and `ca.crt` (365 days). Only the certificate goes to the
sandboxes (`/run/elpis/browser-ca.crt`, imported into the NSS database of each service). Back
the folder up with `user_db`. Rotation is automatic: when less than 30 days remain, the tool host
creates a new CA at its next use, recreates the relays and each sandbox service is restarted at
its account's next `pw_*` call with the new certificate. To rotate at once (suspected leak): stop
the tool host, delete the folder, start the tool host.

**Doctor.** `./elpis doctor` checks Docker and the sandbox image (the browser needs both), the
browser files, the CA (and its 0600 key), the Chromium headless shell, that the mounted files are
readable in the sandbox, the CPU quota, and, for each running sandbox service (reached without
following links), that the relay socket of its account is listening.

**Logs.** `./elpis logs browser <account> [-f]` (the account is required) shows the service log of that account's sandbox
(`/var/lib/elpis-browser/service.log`, rotated at 5 MB, gone with the container), without control characters (the
sandbox writes it). Relay refusals and upstream failures are in
the tool host log (`[relay <account>]`).
