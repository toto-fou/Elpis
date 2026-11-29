# Deleted accounts and their sandbox folder

Deleting an account, with or without its sandbox, always runs in the same order, so that an account created later
under the same name never inherits anything of the old one:

1. Access is cut (sessions revoked, container removed by the tool host of this machine: the console never runs
   Docker; if that host does not answer, the account is not deleted).
2. The sandbox folder and its snapshots (`user_sandboxes/_snapshots/<name>`) are renamed
   `.supprime-<account id>-<timestamp>` in the sandbox directory (`user_sandboxes/`), locally and on the remote
   tool host of the account; with one account per service, the local folder is renamed by the tool host of this
   machine, never by the console. If a rename fails, the account is not deleted, everything is put back and the console
   reports a failure: retry once the host answers.
3. The site credentials of the account are removed on every declared tool host that has a URL and a service token
   (a host without them holds none and is skipped). If a host cannot be reached or fails, the account is not deleted, everything is put back and the failing host is named in the
   server log: fix it, or remove the host from the manifest, then retry.
4. The account is deleted from the database. If that fails, the renamed folders are put back; if the account was
   already deleted by a concurrent request, nothing is put back.
5. With the sandbox (`delete_sandbox=true`), the renamed folders are then deleted, locally and on the remote host;
   a `/work` that the console cannot empty (files owned by the container's UID) is emptied by the tool host of this
   machine. A failure here does not bring the account back: the console reports the reason (`sandbox_error`) and the
   renamed folders stay out of reach of any account name until an administrator deletes them on the host.

Without the sandbox (the console default), the renamed folders are kept: an administrator can recover files from
them on the host (or delete them); they are not listed anywhere in the console. The account's memory
(`user_db/memoire/<name>`) is renamed with them, under the same `.supprime-<account id>-<timestamp>` name in the
memory folder, put back with them and deleted with them; its personal skills are deleted with the account.

Account names cannot start with `_` (the sandbox directory keeps `_snapshots` there); an older account whose name
does, when deleted, never has its folders renamed or deleted.
