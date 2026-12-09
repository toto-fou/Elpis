# Backing up and restoring

| Method | Use |
|---|---|
| `./elpis backup [full\|db\|sandboxes\|mcp] [--dest DOSSIER]` | archive in `backups/` (file 0600, folder 0700 if created; with one account per service, `sudo ./elpis backup`, without `--dest`: the core runs under the console's account, builds the archive in `/var/tmp` and writes it to its output, which root stores in `backups/` and hands to the operator; `./elpis upgrade` takes its backup through `sudo`); each account's `/work` is read through the tool host, which must be running (`./elpis start`; it starts a sleeping sandbox for the duration of the read); without it, each sandbox line says its `/work` was not saved; exit code 1 if the database is missing from the archive, 3 if the archive is made without the `/work` of at least one account (tool host stopped or sandbox unreadable; `./elpis upgrade` then continues); progress on stderr (part, files, size read): one line rewritten every second in a terminal, one line every 30 s otherwise |
| Admin console › System › Data › Backup | the same archive, built by the server while the console shows its progress (part, files, size read), then downloaded; **Annuler** stops the build; one backup at a time; an archive not downloaded is removed after an hour |
| Admin console › System › Maintenance › Remote backup | scheduled upload: SFTP (key), rsync over SSH, or a mounted folder |
| Admin console › System › Data › Restore | full archive or by scope |

Archives and database snapshots are built on disk, in `$TMPDIR` when it is set, otherwise in `/var/tmp`,
never in `/tmp`, which can live in memory (tmpfs, the default on Debian 13) and would count against the
service's memory limit. Leave as much free space there as the largest archive. Data that does not compress
(images, archives, models) is stored as is, and each small file costs one compression call.

With one account per service (see [Service accounts](service-accounts.md#service-accounts)), a restore from the
console recreates the restored files under the console's account: run
`sudo ./elpis service install` afterwards, which gives each file back its owner and rights. Of the
sandboxes, it then restores each account's `/work` (through the tool host) and memory only: the
tool host's own entries (markers, skills mirrors, Office cache, locks) are made again when needed,
and the snapshots are not restored (the console lists them among the errors, the server journal
too).

Wherever the archive keeps it, the memory is restored into the memory folder of the instance,
with the scope that holds it: an archive made by this version keeps it in `user_db/memoire/`
(**Database** or **Full** scope), an older archive under `sandboxes/<account>/memory/`
(**Sandboxes** or **Full** scope).

The full archive contains the database (SQLite snapshot, whatever the engine),
`user_db/` (including the encryption key, the session secret and, while no vault
key is set up, the fallback key of the secrets vault: protect them
accordingly, the instance skill library `user_db/global_skills` and the prompts edited in the console `user_db/systems`, and the accounts' memory `user_db/memoire`, also in the **Database** scope), the sandboxes, the MCP servers, the skins, the personal skills
store and the security journal (`audit/`, see
[Security journal and log forwarding](security-journal.md#security-journal-and-log-forwarding)). In the sandboxes, only regular files are backed up; other entries are
listed in `backup-warnings.txt`. The tool host's own folders at the root of the sandboxes folder
(Git relay, upload spool, write and lifecycle locks, Office preview cache) are made again when
needed: they are neither backed up nor listed.

In `user_db/`, a link to a file is never followed: it is listed in `backup-warnings.txt`. With one
account per service, the archive does not hold the tool host's private browser relay authority
(`user_db/browser-relay-ca/`, its account's alone, listed as unreadable): it is created again when
missing, and the sandboxes' browsers then trust the new one.

The browser's saved states (session cookies) are in each sandbox, under
`/work/.elpis-browser/cookies/`: they travel with the sandboxes' archive.

Not included, to be backed up separately: `config.json`, `.env`, `mcp.json`,
the key of the secrets vault (`/etc/elpis/vault.key`, see
[Secrets vault key](vault-key.md#secrets-vault-key)),
what is specific to the machine
(`.db_password`, state of a database switch); logs, PID files, the
editor's file history (`user_db/logs/`, `user_db/run/`,
`user_db/file_history/`), neither backed up nor restored.

A restore from the console that replaces the database (**Full** or
**Database** scope) cuts every session (global cut in `config.json`) as soon
as the database is replaced, before the rest of the archive is written (an
error in the rest leaves them cut): the administrator who ran it sees the
result, then the page reloads on the sign-in screen (with errors, the message
says so and the next action leads there). The accounts come back as they were
in the archive, and the confirmation says so: suspensions, token revocations
and password changes made since the backup are undone, make them again after
the restore. SSO accounts are checked again by their provider at their next
sign-in.

The `*.lock` files in `user_db/` (instance skill library included) and in the sandboxes are locks
in use: useless in a backup, taken over automatically if their process has
disappeared, and can be deleted with services stopped (like the
`*.lock.perime.*` and `*.lock.rendu` files that a hard stop can leave).

```cron
# Full backup every night at 3 a.m., under the application account (with one
# account per service, in root's crontab); archives older than 14 days are deleted.
0 3 * * * cd /opt/elpis && ./elpis backup full >/dev/null && find backups -name 'backup_*.zip' -mtime +14 -delete
```
