# Operations

Upgrade, roll back, back up, monitor, and recover after an incident.
Installation and settings are in [configuration.md](configuration.md).

The commands below assume systemd services
(`sudo ./elpis service install`); without them, `./elpis start`, `./elpis stop`
and `./elpis restart` do the same job. `start` and `restart` wait until
main and admin answer on `/api/health` (120 s at most,
`ELPIS_ATTENTE_SANTE` in `.env`); otherwise they return a non-zero code and
print the end of the log of the failing service.

The application (`main`, port 8001) and the console (`admin`, port 8002) are
the TypeScript core: a Node.js bundle, `apps/core/dist/main.mjs`, launched
twice by `./elpis` with `APP_MODE=main` or `APP_MODE=admin`. The tool host is
a second Node.js bundle (`apps/toolhost/dist/main.mjs`, service `toolhost`);
it starts the Office engine's Python worker itself. Account tools (memory,
tasks, skills, charts) are served by main itself; RAG and the browser remain
separate services; the browser runs on the core's Node.js (`node/`).

## Contents

- [systemd units](operations/systemd.md)
- [Service accounts](operations/service-accounts.md)
- [Platform keys](operations/platform-keys.md)
- [System prerequisites (apt packages)](operations/system-prerequisites.md)
- [Installing an offline server](operations/offline-install.md)
- [Upgrading](operations/upgrading.md)
- [Rolling back](operations/rollback.md)
- [Deleted accounts and their sandbox folder](operations/deleted-accounts.md)
- [Backing up and restoring](operations/backup.md)
- [Monitoring](operations/monitoring.md)
- [Security journal and log forwarding](operations/security-journal.md)
- [Secrets vault key](operations/vault-key.md)
- [SSO (OpenID Connect): emergency exit](operations/sso-emergency.md)
- [Browser in the sandbox](operations/browser-sandbox.md)
- [Recovering from an incident](operations/incident.md)
- [Compatibility](operations/compatibility.md)
