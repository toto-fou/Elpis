# Production mode (systemd)

```bash
sudo ./elpis service install    # or: service remove ; ./elpis service print to see the units
```

- One unit per service (`elpis-qdrant`, `elpis-rag`, `elpis-toolhost`,
  `elpis-main`, `elpis-admin`), grouped under
  `elpis.target`, started at boot, restarted on failure, logs in
  journald under the tag `elpis-<service>` (`./elpis logs main -f`).
  Rerun `sudo ./elpis service install` after an update that changes the units
  (`./elpis upgrade` does not rewrite them).
- Service accounts: one per service (`elpis-main`, `elpis-admin`, `elpis-toolhost`,
  created by `service install`; only the tool host unit gets the `docker` group), when other
  accounts can reach the installation (`/opt/elpis` recommended; from a home folder, a first
  `./install.sh` in a standard installation, or with `--standard`, moves the clone there, and `--service`
  stops before installing anything). Otherwise, or with `ELPIS_COMPTE_UNIQUE=1`, one account for every service: the one
  who runs `sudo` (suggested, changeable; `ELPIS_USER=name` with no question), which must be
  able to read the repository and is added to the `docker` group. Details, groups and rights:
  [operations.md](../operations/service-accounts.md#service-accounts).
- `config.json` moves to `/etc/elpis/config/` (a link stays in the repository) and only the
  console writes it; with one account per service, `./elpis configure` runs with `sudo`, then
  `sudo ./elpis service install` again ([operations.md](../operations/systemd.md#configjson-under-systemd)).
- With one account per service and systemd 250 or later, the platform keys (vault key, legacy
  encryption key, session secret, signing key) are encrypted by `systemd-creds` in
  `/etc/elpis/credentials/` and handed by systemd to the units that use them; the units set the
  `…_PATH` and `…_FILE` variables below to them ([operations.md](../operations/platform-keys.md#platform-keys)).
  Their values in `config.json` are then ignored, and the console refuses to set or change
  `app.session_secret`, `app.encryption_key`, `rag.service_token`, `rag.qdrant_api_key` and
  `agent_memory.qdrant_api_key` (managed by the installation) in every mode.
- `elpis.target` also pulls in Caddy when HTTPS is active, and the local
  voice services (`elpis-whisper`, `elpis-tts`) when they are installed.
- `.env` is read by each unit (`EnvironmentFile`); it overrides the
  units' default values.

# Minimal launch

```bash
export APP_SESSION_SECRET="$(cat user_db/.session_secret)"
ELPIS_RACINE=$PWD APP_MODE=main node/bin/node apps/core/dist/main.mjs
```

> **Session secret.** Order: `APP_SESSION_SECRET` > `APP_SESSION_SECRET_FILE` when set (read only; the
> installation sets it, and `config.json › app.session_secret` is then ignored, with a warning) >
> `config.json › app.session_secret` > `user_db/.session_secret` (created with 0600 under an
> `fcntl` lock on first startup, and re-hardened to 0600 on every boot). The published
> placeholders (`mysecretsessiontomodify`, `changeme`, …) are **treated
> as absent** — otherwise the committed example would have served as the signing
> key. A weak or short secret (< 32 chars) triggers a
> `[CRITICAL]` warning at boot.
