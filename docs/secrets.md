# Secrets, Git accounts and keys

> The secrets vault, Git accounts, and the LLM connector and image engine keys.
> Overview and cross-cutting parts: [architecture.md](architecture.md).

## Secrets vault

One store for the secrets that an account, or the instance for shared connectors, hands to Elpis:
website logins, HTTP authentication, Git tokens, LLM and MCP keys, plain tokens. A value is
write-only: no route returns it, except the internal resolution for the tool host.

| Part | Where | Role |
|---|---|---|
| Encryption | `packages/security/src/coffre.ts` | `chiffrerSecret(clair, aad)` → `v1.<kid>.<nonce>.<ciphertext+tag>` (AES-256-GCM, random 96-bit nonce, 128-bit tag, base64url); `dechiffrerSecret(enc, aad)` throws `SecretIndechiffrable` (format, unknown `kid`, altered data or another AAD) and never returns `""`; `chargerCleCoffre()`, `cleCoffre()`, `kidCoffre()`, `etatCleCoffre()` |
| Store | `apps/core/src/secrets/` | `creerSecret`, `modifierSecret`, `rotation`, `verifierSecret`, `supprimerSecret`, `listerSecrets` (metadata only), `lireSecretPourUsage`; `rechiffrerCoffre` for `rekey` |
| Routes | `apps/core/src/secrets/routes.ts` | Account, console and internal routes below; contracts in `packages/contracts/src/rest/secrets.ts` |
| Commands | `apps/core/src/cli/coffre.ts` | `./elpis vault status\|rekey`, `./elpis secret ls`, the vault lines of `./elpis doctor`; `vault setup` is done by the launcher (root) |

```
vault_secrets
  id, user_id (NULL = instance), kind, name (unique per owner: index on (COALESCE(user_id, 0), name)),
  scope_json, username, secret_enc ("v1.<kid>.<nonce>.<ct+tag>"), kid, version (+1 per new value),
  state (active | unverified), policy_json, meta_json, created_at, updated_at, rotated_at,
  last_used_at, use_count
```

| `kind` | `scope` |
|---|---|
| `web-login`, `http-auth` | `{"origins": [...]}`: 1 to 10 exact origins `scheme://host[:port]`, normalised as WHATWG does (lower case, punycode, default port dropped); no user, path, query or fragment |
| `git` | `{"host": "git.example.lan"}`, optional port |
| `llm` | `{"connector_id": 3}` |
| `mcp` | `{"server": "shared:2"}` (or a personal server id) |
| `token` | `{}` (designated by its name only); only the instance secret `image-engine` (image engine key) takes `{"origins": [...]}`, refused on any other token |

- **Name**: slug `[a-z0-9][a-z0-9._-]{0,47}`, unique per owner. 200 secrets at most per owner.
- **Policy**: `{"subagents": true, "routines": false, "confirm_first_use": false, "tls": "strict"}` by
  default; partial updates are merged. `confirm_first_use: true` is refused
  (`secret_meta_invalid`) until the resolution applies it.
- **AAD**: `vault|v2|<user_id or 0>|<kind>|<name>|<sha256>`, where `<sha256>` is the SHA-256 (hex)
  of the JSON array `[scope_json, policy_json, state, version, username]`, the column values exactly
  as stored. The GCM tag therefore covers everything that decides how a secret may be used. A
  ciphertext moved to another row, an older ciphertext restored after a rotation or a scope change,
  or any of these columns written outside the module (scope widened, state forced to `active`,
  `tls` set to `insecure`, user name changed) makes decryption fail: the resolution answers
  `secret_undecryptable` and writes `vault.secret.refused`. A rollback of the whole row to an
  earlier copy cannot be detected this way. `meta_json` is not bound: nothing may decide on it.
- **Updates**: absent fields are unchanged, an empty `value` too. Every module write that changes
  a bound column re-encrypts the value (the module holds the key): rename, scope, policy, user name,
  verification, rotation. A change of `meta` alone does not. A new value raises `version` and sets
  `rotated_at`. Widening the scope (an origin added, another host, connector or server) or moving
  to `tls: insecure` requires the value again, so an open session alone cannot send an existing
  secret elsewhere. The kind never changes. An update that needs the current value and cannot
  decrypt it is refused (`secret_undecryptable`): rotate the secret.
- **State**: `unverified` (secrets imported from older stores) is never resolved until its owner
  verifies it (`POST …/verify`), which re-encrypts it for its new state.

| Route | Process, access | Role |
|---|---|---|
| `GET /api/secrets` · `POST /api/secrets` · `PUT /api/secrets/:secret_id` · `POST /api/secrets/:secret_id/rotate` · `POST /api/secrets/:secret_id/verify` · `DELETE /api/secrets/:secret_id` | main, session | The account's secrets |
| `GET /api/admin/secrets` · `POST /api/admin/secrets/:secret_id/rotate` · `DELETE /api/admin/secrets/:secret_id` | admin, admin | Instance secrets (created by the connector forms) |
| `GET /api/chats/:chat_id/secrets` · `PUT /api/chats/:chat_id/secrets` | main, session | Secrets attached to a conversation (below) |
| `POST /api/internal/secrets/resolve` | main, service token and signed identity (`X-Elpis-Identity`) | Value for the tool host |
| `POST /api/internal/secrets/match` | main, service token and signed identity | Attached secrets that cover an origin, without value (`pw_session`) |
| `POST /api/internal/secrets/tripwire` | main, service token and signed identity | A session closed by the browser service on a tripwire (`secret_session_closed`, inert): detach the secret, journal the refusal |
| `POST /api/internal/secrets/import-ax` | main, service token and signed identity | The tool host's former AX credentials of one account |

Responses carry metadata only (`schemaSecret`: scope, user name, state, version, policy, uses,
`key_current` when the ciphertext uses the current key), never the value or its ciphertext.
Errors are `{detail, code}`, `detail` in English.

**Resolution.** Body `{usage: "web-login" | "http-auth", name?, origin, chat_id?, run?}`. The
account, the conversation and the sub-agent come from the signed identity only: the tool host signs
the `chat_id` of the tool call (`root#task-<id>` for a sub-agent) and its `subagent`; a `chat_id` in
the body is optional and must equal the signed one (`secret_request_invalid`). The conversation must
be a chat of that account, or a running routine run of it (`routine:<id>:run:<n>`, table
`editor_routine_runs`), with an optional `#task-<id>` suffix; otherwise, or without a signed
conversation, every secret is refused (`secret_not_attached`). The sub-agent marker is the
envelope's `subagent` or the `#task-` suffix; the routine marker comes from the run key. By name, the
secret must exist (`secret_unknown`), be attached to the conversation (`secret_not_attached`; a
sub-agent only when `policy.subagents`, a routine run only when `policy.routines`), be of the kind
asked (`secret_type_mismatch`), be verified (`secret_unverified`) and cover the origin
(`secret_scope_mismatch`). Without a name, the single attached and verified secret of that kind
whose scope covers the origin is used (`secret_ambiguous` when there are several). The answer is
`{name, username, secret, tls, version}` with `Cache-Control: no-store`; `use_count` and
`last_used_at` are updated and `vault.secret.used` is written, a refusal writes
`vault.secret.refused` ([audit-events.md](audit-events.md#secrets-vault)). A ciphertext of another
key gives `secret_undecryptable`, a missing key `secret_key_unavailable`, an `http-auth` secret
without a user name `secret_username_required` (no use counted). `lireSecretPourUsage` derives
`exigeAttachement` from the kind, whatever the caller passes: `web-login` and `http-auth` always
require attachment, `git`, `token` and `mcp` never (the core's connector readers have no
conversation). When attachment is required, a name that is unknown,
of another kind or of another account gets the same answer as a secret that is not attached
(`secret_not_attached`), and so does an origin that only non-attached secrets cover: the tool host
learns nothing about secrets it may not use.
`POST /api/internal/secrets/match` (`{origin, name?}` → `{secrets: [{name, kind, username, origins,
tls, subagents}]}`) applies the same checks without a value, a use count or a journal line.
`POST /api/internal/secrets/tripwire` (`{name}` → `{ok: true, detached}`) detaches the secret from
the signed conversation and writes `vault.secret.refused` with `reason: "tripwire"`.

**Attachment to a conversation.** The user attaches `web-login` and `http-auth` secrets to a
conversation (`/secret attach <name>`); the ids are stored on the root conversation,
`chats.meta_json.secrets` (10 at most), and every sub-agent of it (`root#task-…`) inherits them when
the secret's policy allows sub-agents. A routine run has no conversation: there a secret applies only
when its policy allows routines. Two ways to change the set, both from the composer:

- the body of a chat turn (`POST /api/chat-saved-stream3`) carries `secrets: [ids]`, which replaces
  the set at turn **preparation**, before any tool runs (a new chat is created blank first); ids that
  are not the account's attachable secrets are dropped;
- `PUT /api/chats/:chat_id/secrets` `{ids}` (order kept, duplicates ignored) replaces it at once
  and refuses an id that is unknown or of another account (404 `secret_unknown`), of another kind
  (`secret_type_mismatch`) or unverified (`secret_unverified`); `GET` returns `{secrets: [Secret]}`
  (metadata, attachment order), as `PUT` does; an unknown chat gives 404.

Each change writes `vault.secret.attached` or `vault.secret.detached`. The model learns the set from a
`<secrets selection="…">` block joined to the question of the turn (never to the system prompt;
`apps/core/src/secrets/annonce.ts`): one line per secret
(`- <name>  <kind>  <origins>  user=<username>`, `(not for sub-agents)` when the policy says so),
"Values are never shown to you", and how to use them (`pw_session` on a matching origin, then
`pw_login(secret=…)`). It is sent only when what the model sees changes (fingerprint of the lines),
redone when compaction summarised it, stored in `llm_user_suffixes` and replayed as is; emptying the
set sends a `selection="none"` block once. The system head and the history stay byte-identical.

<a id="imported-ax-credentials"></a>
**Imported AX credentials.** `pw_session` no longer remembers or injects HTTP credentials. Rows of
the former `ax_credentials` table become `http-auth` secrets in state `unverified`, scope
`{origins: [site]}`, named after the host (`intranet.lan-8443`, `-2`… when taken), user name kept,
`meta {source: "ax_credentials"}`; a row whose key has no scheme (an old site key, origin unknown)
is skipped and listed, a row that matches an `http-auth` secret of the same origin and user name is
`exists`. Owners are found by user name, or by the single account of that canonical form (the
tools stored sanitised names). The core imports the rows of its own database at every start of
`main` while some remain, under the schema lock (`.init_db.lock`, one process at a time): each
secret is created in its own transaction, so `vault.secret.created` is written only once it is
committed; Fernet rows are decrypted with the core's key; rows kept for a missing Fernet key or the
account's limit (`failed`) wait for the next start; rows of a deleted account or that no longer
decrypt are removed and listed. The tool host (local or remote) imports the rows of its own
database in the background at startup (it never holds up the start): it decrypts them with its
Fernet key, sends them account by account to `POST /api/internal/secrets/import-ax` (signed
identity of that account, `{rows: [{site, username, password}]}` → one `{site, status: imported |
exists | skipped | failed, reason?, name?}` per row), and retries a few times while rows wait (core
unreachable, Fernet key missing, limit), then at its next start. This route is a write path of the
service token: it creates secrets for the account of the signed identity, nothing else. Rows are
deleted only when acknowledged and unchanged since they were read, with `PRAGMA secure_delete` on
(SQLite) followed by a `wal_checkpoint(TRUNCATE)` under the schema lock, so the old passwords stay
neither in the file nor in its WAL; on PostgreSQL the table is rewritten with
`VACUUM FULL ax_credentials`. No process runs a `VACUUM` of the whole database for this. A summary
`vault.ax.imported` is written for each account. The console's AX pages (`/api/ax/sites`) show
`has_credentials`, `cred_username`, `cred_origin`, `cred_use_count` and `cred_last_ok` from the
session account's own vault secrets.

**MCP servers.** A personal MCP server (`users.settings_json › mcp_servers[]`) or a shared one
(`mcp_shared_servers`) with a secret has one `mcp` secret: owner its account (the instance for a
shared server), scope `{"server": "<server id>"}` (`shared:<n>` for a shared server; the binding is
in the scope, never in `meta`), name `mcp-<server id>` as a slug (suffixed `-2`, `-3`… when taken),
policy with `routines` and `subagents` allowed (they used these secrets before the vault). The
server keeps its other settings and the id of its secret (`secret_id`). The value is a JSON object
holding the non-empty parts: `auth` (token, password or header value of the auth mode), `headers`
and `env` (lists of `{name, value}`; an object is also read); a value that is not a JSON object is
taken as `auth`. The core (`apps/core/src/secrets/mcp.ts`, the `CoffreMcp` port of `@elpis/mcp`)
reads it whenever it resolves the server for a turn, a routine or a sub-agent: owner, kind, scope,
state and policy are checked, the value is decrypted at most once per turn (a cache keyed by id,
version and key id, dropped with the turn), so a rotation applies to the next turn. These reads are
not resolutions for the tool host: they change neither `use_count` nor the journal; the writes do
(`vault.secret.created`, `updated`, `deleted`), once the enclosing transaction commits (a
rolled-back change writes nothing: `apresValidation` of `@elpis/db`). A server whose secret cannot
be read or was removed from the vault is left out, with a warning in the core log (once an hour per
server and reason), never connected with part of its secrets. The server forms keep write-only
fields: an empty field keeps the value, the auth mode "None" or an emptied list removes it, a
secret that cannot be decrypted or was removed is only replaced by new input (or deleted with its
server), and old values not yet in the vault are listed and kept until new values replace them.
`PUT /api/settings` reads the list, writes the vault and the settings in one write transaction
(the URL guard is asked beforehand, outside it). Migration `0029_vault_mcp`
(`apps/core/src/secrets/migration-mcp.ts`, Fernet read through the port of its context) moved the
earlier values; the ones it could not read stay in place, flagged `undecryptable` (another Fernet
key) or `not_migrated` (no Fernet key: the port never creates one), and are tried again by main at
each start while some are left (`reprendreMcpAuDemarrage`)
([configuration.md](configuration/mcp-secrets.md#mcp-servers-secrets)). The MCP pool keys use an HMAC of the
auth material under a key drawn at process start, and the pool logs server names, not keys.

Error codes (`CODES_ERREUR_SECRET`): `secret_request_invalid`, `secret_name_invalid`,
`secret_name_taken`, `secret_scope_invalid`, `secret_value_required`, `secret_value_invalid`,
`secret_meta_invalid`, `secret_limit`, `secret_unknown`, `secret_type_mismatch`,
`secret_unverified`, `secret_scope_mismatch`, `secret_not_attached`, `secret_ambiguous`,
`secret_undecryptable`, `secret_key_unavailable`, `secret_username_required`, `secret_managed`.

**Secrets held by a connector.** LLM keys (`llm`), Git tokens (`git`), MCP servers (`mcp`) and the
image engine key (instance `token` `image-engine`) belong to their connector: `DELETE
/api/secrets/:secret_id` and `DELETE /api/admin/secrets/:secret_id` refuse them (409
`secret_managed`, the `detail` names where to manage them), and deleting the connector deletes its
secret. The rotation routes refuse an `mcp` secret too (its value is the server's JSON).

**Git accounts.** Each Git connector keeps its token in a `git` secret of its owner (scope: the
connector's host, and its organization or repository path when it has one), linked by
`git_connectors.secret_id`; see
[Git accounts](#git-accounts). Git secrets are created with
`{"subagents": true, "routines": true}`, as connectors were usable by both before the vault; they
are listed by `/api/secrets` like the others.

**Routine webhook secrets.** The secret of a routine webhook must stay readable to check the HMAC
of a delivery: it is encrypted in place with the vault key (`editor_routines.webhook_secret_enc`,
AAD `vault|v1|routine-webhook|<routine id>`), never listed by `/api/secrets`, and still shown once
by `POST /api/routines/:routine_id/webhook/rotate`. `vault status` counts these secrets and
`vault rekey` re-encrypts them with the vault rows.

**Migration `0027_vault_git`** (the first TS migration, `packages/db/src/coffre-git.ts`): every
plain `git_connectors.token_enc` becomes a `git` secret through the `ranger` port (`secret_id` set,
`token_enc` emptied, `token_scheme` = `vault`), and every plain `webhook_secret` moves to
`webhook_secret_enc` through the `chiffrer` port (AAD `aadWebhookRoutine`), in one transaction. A
token that the vault rules refuse (an invalid host) stays as it was, with a warning in the startup
log. The ports use the current vault key; with none, they create the fallback key only while
nothing is encrypted yet, like the first secret. Without a usable key the migration fails, leaves
everything as it was and is retried at the next start (`migration 0027_vault_git en échec` in the
log, still pending in `./elpis db info`); admin, the tool host and the commands leave it to `main`.
Routine webhook secrets follow the same key rule, and their ciphertexts count as existing secrets
for it.

**Key.** `ELPIS_VAULT_KEY`, otherwise `/etc/elpis/vault.key` (`ELPIS_VAULT_KEY_PATH`, created by
`sudo ./elpis vault setup` like the key of the security journal), otherwise `user_db/.vault.key`.
The fallback is created 0600 under a lock the first time a secret is saved, only while
`vault_secrets` is empty, and published in one step (hard link of a synced temporary file). With
secrets and no key, saving a secret is refused (`secret_key_unavailable`), never answered with a
new key. Any file system error while creating it gives the same refusal. A key that exists but
cannot be read is an error, never a reason to fall back. `chiffrerSecret` never creates a key;
`chargerCleCoffre()` does, and only the module calls it, after checking that the vault is empty.

One validator (`validerCleCoffre`) decides for the core, for `vault setup` (through
`exploitation.mjs vault check-key`, the key on standard input) and for the doctor: canonical base64
(44 characters) or 64 hexadecimal digits, 32 bytes, not a single repeated byte. `kid` = first 8
hexadecimal digits of the SHA-256 of the key; `./elpis vault rekey --from` re-encrypts the rows of
an old `kid`, routine webhook secrets included ([operations.md](operations/vault-key.md#secrets-vault-key)).

`main` and `admin` delete `ELPIS_VAULT_KEY` and `ELPIS_VAULT_KEY_PATH` from their environment
once read. The other units get `UnsetEnvironment=` for both and `InaccessiblePaths=` for
`/etc/elpis/vault.key` and the fallback, and `./elpis start` runs them without the variables. The
Fernet encryption (`packages/security/src/chiffrement.ts`) is only read, without ever creating a
key, to move the former values into the vault (migrations and startup catch-ups).

### Git accounts

Settings › Secrets › Git accounts (`/api/git/connectors`). Providers: `github`, `gitlab`, `bitbucket-cloud`, `bitbucket-server`, `gitea`, `generic`; each one can open a PR/MR.

- An account applies to a **host**, optionally narrowed to a **path** (`git_connectors.path`):
  `''` for the whole host, an organization (`acme`) or a repository (`acme/api`; nested groups
  allowed), `NULL` for an account with no scope (inactive: migration `0030_git_account_scope`
  leaves it so when several accounts shared a host, and gives the host to the most recently
  used). Unique per `(owner_user_id, host, path)`; when an account is created or moved, the
  path is also compared without case unless both accounts are `generic`; the label is free text.
  The public view carries `to_verify` for an account whose token was imported from the sandbox
  file and not verified yet. A path is plain
  segments (`[A-Za-z0-9._~-]`, no `.git`, eight at most; `cheminDepot`,
  `apps/core/src/secrets/portee.ts`), stored in lower case, except for a `generic` account,
  whose server may tell paths apart by case (`pathForType`).
- **Resolution** (`compteDuDepot`): among the accounts of the exact host of the remote, the one
  with the longest path that covers the repository path on a segment boundary, compared in the
  case of each account's type; none covers it: no credential. The repository path is read the
  way the Git relay reaches it (the URL path, trailing slashes and one `.git` removed, nothing
  else: `repoPathOfUrl`). A path that is not plain segments (query, percent-encoding, `@`, empty
  or dot segment, second `.git`) is only covered by a whole-host account, and by none as soon
  as an account of that host is narrowed to a path.
- The token lives in the [secrets vault](#secrets-vault): one `git` secret per connector, scope
  `{"host": "<host[:port]>"}` or `{"host": …, "path": "<path>"}`, named
  `git-<host>-<path>-<label>` (slug, suffixed when taken), linked by
  `git_connectors.secret_id`; `token_enc` stays empty and `token_scheme` is `vault`. The `token`
  field of `POST`/`PUT` is write-only (empty = unchanged); changing the host, the provider type or
  the API base so that the effective API (`getProvider(type).apiBase(host, api_base)`) changes,
  without a new token, clears the token (its secret, or a plain `token_enc` not migrated yet): a
  token never follows an account to another host or API. Narrowing the path keeps the token;
  a path that the old one does not cover is a wider scope for the vault, refused without the
  token (`secret_value_required`, 400 on these routes). Deleting the connector deletes its
  secret. `has_token` is true only when the secret is a `git` secret for that host and path,
  active (not `unverified`) and decryptable with the current key.
- The token is **never** returned by the listing. It is read only through `lireSecretPourUsage`
  (`resolveGitCredential` and `connectorToken`, `apps/core/src/git/connectors.ts`), which checks
  kind, state, scope and policy, counts the use and writes `vault.secret.used` (a refusal,
  `vault.secret.refused`); the target is `<host>/<repository path>`, so the vault itself refuses
  a repository outside the secret's path even if the connector row says otherwise: connection
  test, repository list (limited to the account's path), PR opening, and
  `GET /api/internal/git/credential` for the tool host, which takes the account from the signed
  identity (`X-Elpis-Identity`), never from the query. The tool host signs, with the account, the
  conversation (`chat_id`) and the sub-agent of the tool call taken from its `_meta`; the core
  reads a routine run from that `chat_id` (`routine:<id>:run:<id>`, its sub-agents' `…#task-<id>`
  included), so the secret's `subagents` and `routines` policy applies and the audit log carries
  `chat_id`, `run` and `subagent`. The tool host keys its 15-second cache by that signed caller.
- `GET /api/internal/git/credential/available` tells the tools whether such a token exists (same
  rules, nothing decrypted for the caller, no use counted, nothing logged): `git_clone` and
  `git_submit` ask it after a failure only, to choose their message; only the network operation
  itself reads the token. `GET /api/internal/git/connector-hosts` (scopes of the Git accounts, for
  a network profile whose Git rule allows only them) also reads the account from the signed
  identity.
- An old `/work/.git-credentials.json` (written by the Python core, but writable by the agent) is
  imported once per account, for a host already registered by the account or by an administrator:
  its tokens become `git` secrets in state `unverified` with `meta.source` `sandbox-file`, which
  never resolve until the user verifies them in Settings › Secrets or types the token in
  Settings › Secrets › Git accounts.
- No tool receives a credential: a token is entered by the user, in Settings › Secrets › Git accounts or in
  the editor's clone and push/pull dialogs (a token typed at clone time is saved through the
  internal route, origin `editeur`, for the scope chosen in the dialog (`cred_scope`); without
  one: the path-scoped account that covers the repository, the whole host when no account has
  it, otherwise the repository's parent path, never over a whole-host account (an unreadable
  repository path on a host whose whole-host account exists saves nothing, and the editor then
  sends no scope). They are saved only when the upstream asked for them (401) and the clone
  succeeded, so a token a public repository never saw is not kept, and never into an account
  whose token is still `unverified` (imported from the sandbox file: its type and API base come
  from the agent). Push and pull never save it).

- **Anti-SSRF** (`packages/security/src/ssrf.ts`, `apps/core/src/git/guard.ts`)
  on remote URLs.
- Authentication is added by the host's Git relay
  (`apps/toolhost/src/files/relais-git.ts`) — no credential enters the
  sandbox.

### LLM connector and image engine keys

| Part | Where | Role |
|---|---|---|
| Connector keys | `apps/core/src/llm/cle-coffre.ts`, `apps/core/src/llm/connecteurs.ts` | `llm_connectors.secret_id` links a connector to its secret (kind `llm`, scope `{"connector_id": N}`, owner = the account, `NULL` for a shared connector, name `llm-<provider>-<id>`). Every read joins the secret to the connector (`SELECT_CONNECTEUR`) and decrypts it with `dechiffrerLigne`; nothing is cached across requests |
| Image engine key | `apps/core/src/images/cle.ts` | Instance secret `image-engine`, kind `token`, scope `{"origins": ["<engine origin>"]}` (exact WHATWG origin): returned only while the configured `url` has that origin, otherwise `stale` |
| Migration | `packages/db/src/coffre-llm-images.ts` (`0028_vault_llm_images`), `apps/core/src/secrets/reprise.ts` | Moves the old keys (Fernet or clear `api_key_enc`, `config.json › image.api_key_enc`) into the vault in one transaction; `main` passes it with the core's ports (`portsMigrationsDuCore`: same row and AAD v2 as `creerSecret`, fallback key only on an empty vault; Fernet read without creating a key) |

- **Writes.** Creating, editing or deleting a connector writes its secret in the same database
  transaction (`creerSecret`, `rotation`, `supprimerSecret`, journalled as `vault.secret.*`); a key
  field left empty keeps the secret. A connector created without a key has none (`secret_id`
  `NULL`). If the vault key is unavailable, nothing is written: the route answers 503.
- **Reads.** `getSecretForUser`, `getUserSecret` and `getSharedSecret` return the key decrypted from
  the vault, or `api_key: ""` with `key_error`; `vuePublique` decrypts it only to tell
  `has_key` (true for a key the current vault key decrypts). `resolveLlmTarget` refuses a connector
  whose key is unusable (`EngineUnavailable("key")`) instead of calling the provider without it;
  the target then carries the key for the turn, so a rotation applies to the next turn.
  `testConnector` and `fetchModels` answer without calling the provider. Each resolution that
  touches the connector also updates the secret's `use_count` and `last_used_at`; engine use is not
  written to the security journal call by call.
- **`key_error`** (`ERREURS_CLE_CONNECTEUR`): `vault_unavailable`, `undecryptable`, `missing`
  (secret deleted, or no longer of this connector), `legacy_unreadable` (old key that the Fernet
  key could not decrypt: kept in `api_key_enc`, `key_scheme` `unreadable`), `legacy_pending`
  (migration not applied yet). `key_scheme` is `vault` for a key in the vault, `plain` without a
  key.
- **Migration.** `0028_vault_llm_images` is applied by `main` only (`MIGRATIONS_DU_CORE` with
  `portsMigrationsDuCore`, see [TS migrations](database.md#database)); admin, the tool host, the installer and
  the commands leave it pending (logged as info). An unavailable vault key makes it fail loudly
  (error in the log, retried at the next start); a key that cannot be decrypted is kept and marked
  `unreadable`, never dropped; without any Fernet key (never created for this), the Fernet keys
  stay as they are (`legacy_pending`). A row that cannot be read only holds back itself: clear keys
  and the other rows move. After the migration, `main` retries the kept keys at each start, seeds
  the image key if the vault has none, and removes `image.api_key_enc` from `config.json` and
  `config.json.bak` once the vault holds it; this catch-up runs under the schema lock and opens no
  transaction while no key is left in `llm_connectors` and no image key waits. The secrets created
  are reported in the startup log and written to the security journal (`vault.secret.created`)
  once committed. The rewrite and the startup retry run with `PRAGMA secure_delete` on (SQLite),
  then `main` compacts the database once, and again after a retry that moved keys (older backups
  still hold the keys: rotate the provider keys).
- **Downgrades are not supported.** If an older version writes a key again (Fernet
  `api_key_enc` on a connector that has a `secret_id`, `image.api_key_enc` back in
  `config.json`), the next start of `main` compares it with the vault, keeps the vault value,
  clears the old one and logs a warning when they differ. A connector whose secret has gone
  takes the old key back into the vault, as at the migration.
- **Vault rules that apply to connector keys.** Each key is one secret: the limit of 200 secrets
  per owner counts an account's connectors, and the instance's 200 are shared by the shared
  connectors, `image-engine` and the instance secrets of the console. The `subagents`,
  `routines` and `tls` policy of these secrets is not used: the engine reads the key of the
  connector it calls, whatever the caller, with the connector's own TLS settings.
