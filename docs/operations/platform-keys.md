# Platform keys

With one account per service and systemd 250 or later (with `systemd-creds`, part of systemd on
Debian 12/13 and Ubuntu 24.04), the keys of the platform no longer sit in files that a group of
accounts can read: `sudo ./elpis service install` encrypts each of them with
`systemd-creds encrypt --with-key=auto` into `/etc/elpis/credentials/` (folder `0700 root:root`,
each key `0600 root:root`), and systemd hands each unit only the keys it uses, decrypted for that
unit alone (`LoadCredentialEncrypted=`, read from the unit's `$CREDENTIALS_DIRECTORY`):

| Key | Units | Variable given to the code | Taken over from |
|---|---|---|---|
| `vault.key` | main, the console | `ELPIS_VAULT_KEY_PATH` | `/etc/elpis/vault.key`; when only the fallback `user_db/.vault.key` exists, it becomes the key (same secrets, no rekey); when both exist, the fallback stays for `vault rekey --from`; none: created |
| `encryption.key` | main, the console | `APP_ENCRYPTION_KEY_PATH` | `user_db/.encryption_key` (next to the database), or `app.encryption_key` of `config.json`; none: created, in the format the core creates |
| `session.secret` | main, the console | `APP_SESSION_SECRET_FILE` | `user_db/.session_secret`, or `app.session_secret` of `config.json`; none: created |
| `audit.key` | main, the console, the tool host | `ELPIS_AUDIT_KEY_PATH` | `/etc/elpis/audit.key`; none: created |
| `qdrant.key` | main, the console, Qdrant | `QDRANT_API_KEY_FILE` (Qdrant: `QDRANT__SERVICE__API_KEY`, set by `deploy/qdrant/lancer.sh` from its credentials) | `rag.qdrant_api_key` of `config.json`; none: created (48 random characters) |
| `rag.token` | main, the console, the RAG | `RAG_SERVICE_TOKEN_FILE` | `rag.service_token` of `config.json`, `/etc/elpis/rag.token` or `user_db/.rag_service_token`, while no token is in service (`./elpis configure` no longer writes that file once the units receive the key); none: created |

The tool host never receives the vault key, the encryption key nor the session secret, the RAG
its token only; rsyslog (`elpis-journal`) reads the log files only, no longer the signing key;
`elpis-cle` keeps the remote backup credentials only, `elpis-rag` the RAG store only. Qdrant then
refuses any request without its key (its health endpoints `/healthz`, `/livez` and `/readyz` stay
open); with one account for every service, and with `./elpis start`, Qdrant keeps running without
a key, as before. Without such a systemd (or with one account for every service),
the files of [Service accounts](service-accounts.md#service-accounts) stay, and `./elpis doctor` says so.

**Taking keys over.** At each `service install`, services stopped, a plaintext key found at its
former place is read without following links (a regular file with one link, belonging to root,
the operator or a former single account, that nobody else can write), encrypted through a pipe
(never a plaintext temporary file, never a command line), decrypted again and compared, and only
then removed: no plaintext copy stays on the machine. A file that does not qualify is reported and
left as it is, and no new key replaces it. A plaintext file that differs from a key already in
service is left too, with a warning: keep the right one (copy it off the machine first), remove
the other, run `service install` again. Values of `config.json` (`app.session_secret`,
`app.encryption_key`, `rag.service_token`, `rag.qdrant_api_key`) come first and fill only a key
that is missing: a session secret of 40 characters at least, a token or key of 32, an encryption
key in the Fernet format; a value that differs from the key in service, or is refused, stays in
`config.json` with a warning (remove it). They are taken in two steps: `deploy/configure.py
--ranger-secrets --sortie - --garder` hands them over without removing them, root writes and checks
the keys, then `--ranger-secrets --retirer` removes from `config.json` only the values written or
equal to the key, if unchanged. A second pass changes nothing.

**Copy off the machine.** The backups of Elpis no longer contain these keys (they were in
`user_db/`). Keep a copy of the vault key, the encryption key and the signing key off the machine
(offline medium, the administrators' password manager), away from the backups:

```bash
sudo sh -c 'umask 077; systemd-creds decrypt --name=vault.key /etc/elpis/credentials/vault.key FILE'
sudo sh -c 'umask 077; systemd-creds decrypt --name=encryption.key /etc/elpis/credentials/encryption.key FILE'
sudo sh -c 'umask 077; systemd-creds decrypt --name=audit.key /etc/elpis/credentials/audit.key FILE'
```

`umask 077` creates `FILE` readable by root only: write it to the offline medium. `service install`
prints the command when it creates or takes over one of these keys, `vault setup` and
`audit setup` always.

**TPM.** With a TPM2 (and outside a container), `--with-key=auto` binds each key to the TPM2 and to
the host key `/var/lib/systemd/credential.secret`: the keys can then only be decrypted on this
machine. They are bound to no PCR (`--tpm2-pcrs=`, set explicitly: systemd 250 to 257 bind to PCR 7
by default, so a Secure Boot change such as a db/dbx update would have made every key unreadable at
the next boot; this is not verified on a real or virtual TPM yet). Clearing the TPM, replacing the motherboard (or the virtual TPM of a VM), or losing
`/var/lib/systemd/credential.secret` makes them unreadable; `./elpis doctor` reports it and the
units, like the commands `sudo ./elpis` runs under the console's account, fail to start.
Recovery: put the copies made off the machine back at their former places (table below), then run
`sudo ./elpis service install`, which encrypts them again (an unreadable key is replaced by its
plaintext file). Without a copy, remove the unreadable key (`sudo rm
/etc/elpis/credentials/NAME`) and run `service install`, which creates a new one: the secrets of a
lost vault key must then be entered again. Without a TPM2, only the host key protects them: a copy
of the disk that includes `/var/lib/systemd/` holds both.

**Restoring on another machine.** Put each plaintext key back at its former place, then run
`sudo ./elpis service install`:

| Key | Place (root, `0600`) |
|---|---|
| `vault.key` | `/etc/elpis/vault.key` |
| `encryption.key` | `.encryption_key` next to the database (`user_db/` by default) |
| `session.secret` | `.session_secret` next to the database (without it, a new one is created: sessions are closed) |
| `audit.key` | `/etc/elpis/audit.key` |
| `rag.token`, `qdrant.key` | not needed: new ones are created |

**Back to one account, `service remove`.** `sudo ELPIS_COMPTE_UNIQUE=1 ./elpis service install`
decrypts each key back to its file of the single account (`/etc/elpis/vault.key` and
`/etc/elpis/audit.key` `0440`, root and the key group; `.encryption_key` and `.session_secret`
`0600` next to the database and the RAG token to `user_db/.rag_service_token`, `0600`, all three to
that account, the state folders being given back to it first; the Qdrant key is dropped, Qdrant
running without one), then removes `/etc/elpis/credentials/`; `service remove` does the same for
the operator, so the next `service install` takes the token over again. A file already there that differs keeps the key in the folder, with a
warning. Both can be run again.

**Commands.** Under `sudo`, the commands that need a key (`vault status`, `vault rekey`,
`secret ls`, `audit verify`, `doctor`, `backup`) run in the console's transient unit, which
receives its keys from systemd. For `vault rekey --from FILE` and each `audit verify --key FILE`
(relative to the installation folder), root checks `FILE` (a regular file of root or the operator,
one link) and hands a copy of it to that unit (`LoadCredential=`, the argument rewritten): a copy
only root can read works. `db --password-env NAME` takes `NAME` (capital letters, digits and `_`)
from root's environment (`sudo --preserve-env=NAME`) and hands it to that unit through its
environment file, never on a command line. Without `sudo`, these commands say `lancez sudo
./elpis …` ([Service accounts](service-accounts.md#service-accounts)).

**What `./elpis doctor` checks.** The systemd version, that each key is there and that
`systemd-creds` decrypts it (under `sudo`), that each unit carries the keys it uses and no other,
and that no plaintext key is left in `/etc/elpis` or next to the database. Without `sudo`, the
core's checks, the RAG's included, are skipped: the operator runs no code on the services'
configuration (`sudo ./elpis doctor` runs them with the console's keys).
