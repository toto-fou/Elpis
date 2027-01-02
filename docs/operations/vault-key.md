# Secrets vault key

Secrets saved in Elpis (website logins, HTTP authentication, Git, LLM and MCP keys, tokens) are
rows of the `vault_secrets` table. Each value is encrypted with AES-256-GCM and bound to its owner,
kind, name and to the columns that decide its use (scope, policy, state, version, user name): a
row changed directly in the database no longer decrypts. The secrets of routine webhooks are
encrypted with the same key, in their routine's row; `status` and `rekey` include them. The key is
never in the database; the services take the first of:

1. `ELPIS_VAULT_KEY` (environment): avoid it, prefer the key file (see
   [configuration.md](../configuration/environment-variables.md#secrets-vault));
2. `/etc/elpis/vault.key` (or `ELPIS_VAULT_KEY_PATH`);
3. `user_db/.vault.key`, a fallback created next to the database when the first secret is saved,
   and only while the vault is empty.

Only `main` and `admin` can read the key: the other units neither receive the variables nor see
the key files.

Each encrypted value carries the `kid` of its key (first 8 hexadecimal digits of the SHA-256 of
the key), so a key change is detected and repaired with `rekey`. Variables:
[configuration.md](../configuration/environment-variables.md#secrets-vault).

## Setting up the key

```bash
sudo ./elpis vault setup
sudo systemctl restart elpis.target    # or ./elpis restart
```

It creates `/etc/elpis/vault.key`: 32 random bytes in base64, mode 0440, owned by root and by the
key group of the security journal (the service account's own primary group, or `elpis-cle`), in
`/etc/elpis` (0750); with one account per service, group `elpis-cle` (main and the console only)
in `/etc/elpis` (0751). The service account is found as for `audit setup`. Safe to run again: an
existing key is kept, never replaced, and its owner and mode are applied again. The key is checked
by the core itself, with the rule the services apply (canonical base64 or 64 hexadecimal digits,
32 bytes, not a single repeated byte): an invalid key is refused and left as it is. The command
therefore needs the core bundle (`./install.sh`). The services read the key when they start, and
`sudo ./elpis service install` hides it from the units other than `main` and `admin`.

With one account per service and systemd 250 or later, `vault setup` writes no plaintext file: an
existing `/etc/elpis/vault.key` is checked by the core, encrypted into
`/etc/elpis/credentials/vault.key`, then removed (kept while the installed units still read it:
the next `sudo ./elpis service install` gives them the key and removes it; `audit setup` does the
same with the signing key); otherwise the key in place is kept, or a new one is created in memory
and encrypted directly. It then prints the command that copies it off the machine
([Platform keys](platform-keys.md#platform-keys)).

If secrets were saved before, under the fallback key, re-encrypt them once the services have
restarted, then delete the fallback:

```bash
./elpis vault rekey --from user_db/.vault.key
./elpis vault status          # exit code 0: every secret uses the current key
rm "$(./elpis data-dir)/user_db/.vault.key"
```

`rekey` also renews the test fingerprints of the OpenID Connect single sign-on providers whose registered
secret is unchanged: these providers stay active after a key change.

With one account per service, the operator cannot read the key: prefix these commands with
`sudo` (they then run under `elpis-admin`).

## Updating: connector and image engine keys

From the version that adds migration `0028_vault_llm_images`, the API keys of the LLM connectors and of the
image engine live in the vault. At the first start of `main` (admin, the tool host and the commands leave it
to `main`), the migration moves them there and the log says how many (`migration 0028_vault_llm_images: …`).
Set the key up **before** that restart (`sudo ./elpis vault setup`), so that they go under
`/etc/elpis/vault.key` rather than the fallback key. Then:

- `./elpis secret ls` lists them: `llm-<provider>-<id>` (an account's, or the instance's for a
  shared connector) and `image-engine`;
- a key that the current encryption key could not decrypt is kept and logged as a warning; the console shows
  "key to re-enter" on the connector: enter the key again, or restore the former `APP_ENCRYPTION_KEY` /
  `user_db/.encryption_key` and restart. Without any encryption key, none is created: the Fernet keys wait as
  they are and move at a start where the key is back;
- if the vault key cannot be read, the migration fails (error in the log, `./elpis doctor`
  lists it as pending) and nothing changes until a restart with a readable key;
- the secrets it creates are reported in that startup log and written to the security journal
  (`vault.secret.created`);
- `main` then compacts the database once (`VACUUM` on SQLite, `VACUUM FULL` of the connectors
  table on PostgreSQL; a failure is logged as a warning and does not stop the start);
- at the next starts, `main` retries what is left (kept keys, MCP values not moved yet, former AX
  credentials) under the schema lock, writes nothing when nothing is left, and compacts again only
  after a retry that removed old values;
- **rotate the provider keys afterwards** (in the provider's console, then in Admin console ›
  Models › **Engines** and **Images**): the backups taken before the update still hold the old keys, encrypted
  with the Fernet key, which they or the machine may also hold. The update removes them from the
  database file (`secure_delete` and the compaction), from `config.json` and from
  `config.json.bak`.

Going back to an earlier version is not supported. A key that an earlier version writes again is
compared with the vault at the next start of `main`: the vault value is kept, the other removed,
and a warning is logged when they differ.

## Backing up the key

Backups (`./elpis backup`, the console) contain the database, so the encrypted secrets, but not
`/etc/elpis/vault.key` (nor `/etc/elpis/credentials/vault.key`: `sudo systemd-creds decrypt
--name=vault.key /etc/elpis/credentials/vault.key FILE` copies it, see
[Platform keys](platform-keys.md#platform-keys)). **Back the key up separately, off the machine** (offline medium,
administrators' password manager): without it, the secrets cannot be decrypted and must be
entered again. Keep it away from the backups: whoever holds a backup and the key can read every
secret. The fallback `user_db/.vault.key` is inside the backups, which is why `./elpis doctor`
warns while it is in use.

## Changing the key

1. Keep a copy of the old key, readable by the service account (`rekey` runs under it), for
   example `sudo install -m 0400 -o <account> /etc/elpis/vault.key /home/<account>/vault.key.old`.
   With keys handed by systemd, a copy only root can read is enough (`sudo ./elpis vault rekey
   --from /root/vault.key.old`: root checks it and hands it to the console's transient unit).
2. Remove `/etc/elpis/vault.key` (`setup` never replaces it), run `sudo ./elpis vault setup`
   (or set `ELPIS_VAULT_KEY`) and restart the services. Until the next step, the secrets of the old
   key are refused (`secret_undecryptable`).
3. `./elpis vault rekey --from /home/<account>/vault.key.old` re-encrypts, one by one, the
   secrets of the old key with the current one. A secret changed meanwhile is left for the next
   run. The command is written to the security journal (`vault.key.rekeyed`, outcome `failure`
   for any exit code other than 0). Exit codes:

   | Code | Meaning |
   |---|---|
   | 0 | No secret is left under another key than the current one |
   | 1 | At least one secret of the old key could not be re-encrypted (altered, or a column changed in the database) |
   | 2 | Bad command line, old key missing or invalid, no current key |
   | 3 | Nothing altered, but secrets remain under another key: a third key, or secrets changed during the run (run it again, then `./elpis vault status`) |

4. `./elpis vault status` reports no secret under another key: destroy the old copy.

A relative `--from` path is read from the data folder (`./elpis data-dir`).

## Commands

| Command | Role |
|---|---|
| `sudo ./elpis vault setup` | Creates the key (above) |
| `./elpis vault status` | Source and `kid` of the key, number of secrets (accounts, instance), secrets under another key. Exit code 0 when the key is readable and every secret uses it, 1 otherwise |
| `./elpis vault rekey --from FILE` | Re-encrypts the secrets of an old key with the current one |
| `./elpis secret ls [--user ACCOUNT]` | Metadata of the secrets: owner, name, kind, scope, user name, state, version, uses, last use, key. Never a value |

They use the core bundle and the database. Run them as the service account; with `sudo`, they
switch to it, so that root never creates database files.

## Losing the key

When `/etc/elpis/vault.key` disappears while secrets exist, the services cannot read them (after
a restart), and saving a secret is refused (`secret_key_unavailable`): no new fallback key is
created, since secrets encrypted with it would hide the problem. `./elpis doctor` and
`./elpis vault status` say so. Restore the key from its copy and restart the services. Without a
copy, run `sudo ./elpis vault setup`, then give each secret its value again (rotation).

## What `./elpis doctor` checks

- with keys handed by systemd, `/etc/elpis/credentials/vault.key` (see
  [Platform keys](platform-keys.md#platform-keys)); otherwise
- `/etc/elpis/vault.key`: 0440, root, group reserved to the service account (to main and the
  console with one account per service), readable by each of them. Run
  under the service account, a session opened before the account joined that group cannot read it
  (the services started from it could not open the vault): the doctor says so, as for the key of
  the security journal;
- the key in use, as the core sees it: a warning for the fallback `user_db/.vault.key`, for a key
  that cannot be read or is invalid, for secrets encrypted with another key
  (`./elpis vault rekey`), and for secrets left without any key (restore it).
