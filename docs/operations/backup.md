# Backing up and restoring

| Method | Use |
|---|---|
| `./elpis backup [full\|db\|sandboxes] [--dest DEST]` | archive in `backups/` (file 0600, folder 0700 if created; with one account per service, `sudo ./elpis backup`, without `--dest`: the core runs under the console's account, builds the archive in `/var/tmp` and writes it to its output, which root stores in `backups/` and hands to the operator; `./elpis upgrade` takes its backup through `sudo`); each account's `/work` is read through the tool host, which must be running (`./elpis start`; it starts a sleeping sandbox for the duration of the read); without it, each sandbox line says its `/work` was not saved; exit code 1 if the database is missing from the archive, 3 if some data could not be read into the archive, named `…_incomplete.zip` (a `/work` when the tool host is stopped, a file the console cannot read; each one is listed, and `./elpis upgrade` then continues); progress on stderr (part, files, size read): one line rewritten every second in a terminal, one line every 30 s otherwise |
| Admin console › Data › Backups | the same archive, built by the server while the console shows its progress (part, files, size read), then downloaded; **Cancel** stops the build; one backup at a time; an archive not downloaded is removed after an hour |
| Admin console › Data › Backups › Remote backup | scheduled upload: SFTP (key), rsync over SSH, or a mounted folder |
| Admin console › Data › Backups › Restore | full archive or by scope |

Archives and database snapshots are built on disk, in `$TMPDIR` when it is set, otherwise in `/var/tmp`,
never in `/tmp`, which can live in memory (tmpfs, the default on Debian 13) and would count against the
service's memory limit. Leave as much free space there as the largest archive. Data that does not compress
(images, archives, models) is stored as is, and each small file costs one compression call.

With one account per service (see [Service accounts](service-accounts.md#service-accounts)), the files a
restore from the console writes belong to the console's account and stay open to the data group, as those
main writes: nothing to run afterwards. The console never writes the keys of the platform: a key of the
archive that is the one in service (beside the database, or handed by systemd) is restored as it is; another
one, from an archive of another machine, is listed among the errors, and what it encrypted stays unreadable
until it is back. For the fallback key of the vault, extract it to a file the console's account can read
(with keys handed by systemd, one only root can read is enough) and run `sudo ./elpis vault rekey --from FILE`
([Changing the key](vault-key.md#changing-the-key)); for the
encryption key, write it beside the database as root, mode `0600`, then run `sudo ./elpis service install`
([Taking keys over](platform-keys.md#taking-keys-over): with keys handed by systemd, the key in service,
copied off the machine first, is removed beforehand). Of the
sandboxes, it then restores each account's `/work` (through the tool host) and memory only: the
tool host's own entries (markers, skills mirrors, Office cache, locks) are made again when needed,
and the snapshots are not restored (the console lists them among the errors, the server journal
too).

The accounts' memory and the instance skill library are always archived as `user_db/memoire/` and
`user_db/global_skills/`, even when `APP_MEMORY_DIR` or `APP_SKILLS_DIR` moves them, and restored where the
instance keeps them. A former folder left in `user_db/` is not saved, and is listed in `backup-warnings.txt`.

Wherever the archive keeps it, the memory is restored into the memory folder of the instance,
with the scope that holds it: an archive made by this version keeps it in `user_db/memoire/`
(**Database** or **Full** scope), an older archive under `sandboxes/<account>/memory/`
(**Sandboxes** or **Full** scope).

An archive made by 0.4.5 or earlier can also hold `mcp_custom_servers/`, the MCP servers once uploaded to the
instance. Nothing runs them any more: the rest is restored, and the errors say how many of these files were left out.

The full archive contains the database (SQLite snapshot, whatever the engine),
`user_db/` (including the encryption key and, while no vault
key is set up, the fallback key of the secrets vault: protect them
accordingly, the instance skill library `user_db/global_skills` and the prompts edited in the console `user_db/systems`, and the accounts' memory `user_db/memoire`, also in the **Database** scope), the sandboxes, the skins, the personal skills
store and the security journal (`audit/`, see
[Security journal and log forwarding](security-journal.md#security-journal-and-log-forwarding)). In the sandboxes, only regular files are backed up; other entries are
listed in `backup-warnings.txt`. The tool host's own folders at the root of the sandboxes folder
(Git relay, upload spool, write and lifecycle locks, Office preview cache) are made again when
needed: they are neither backed up nor listed.

In `user_db/`, a link to a file is never followed: it is listed in `backup-warnings.txt`; a link in place of the
memory or of the instance skill library is not followed either, and the archive is then incomplete. The archive
never holds the private key of the browser relay authority (`user_db/browser-relay-ca/`), and a restore leaves the
one in use: it is created again when missing, and the sandboxes' browsers then trust the new one.

The browser's saved states (session cookies) are in each account's folder, beside its `/work`
(`.elpis-browser/`): they travel with the sandboxes' archive. With one account per service, a restore leaves
them out and says so: the account saves them again.

Not included, to be backed up separately: `config.json`, `.env`, `mcp.json`, the key of the secrets vault
(`/etc/elpis/vault.key`, see [Secrets vault key](vault-key.md#secrets-vault-key)) and the database password
(`.db_password`). What belongs to the machine is neither backed up nor restored, and a restore leaves the
machine's own in place: the state of a database switch, the session secret (a restore cuts every session
anyway), the tool host token, the key, password, known hosts and last sending of the remote backup (set with
`config.json`), the cache of tool categories, the logs, PID files and editor's file history
(`user_db/logs/`, `user_db/run/`, `user_db/file_history/`).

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

The locks at the root of `user_db/` (`*.lock`) are neither backed up nor restored. Elsewhere (the instance skill
library, the sandboxes), the `*.lock` files are locks in use: useless in a backup, taken over automatically if
their process has disappeared, and can be deleted with services stopped (like the `*.lock.perime.*` and
`*.lock.rendu` files that a hard stop can leave).

```cron
# Full backup every night at 3 a.m., under the application account (with one
# account per service, in root's crontab); archives older than 14 days are deleted.
0 3 * * * cd /opt/elpis && ./elpis backup full >/dev/null && find "$(./elpis data-dir)/backups" -name 'backup_*.zip' -mtime +14 -delete
```
