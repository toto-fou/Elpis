# SPDX-License-Identifier: MIT
"""deploy/droits.py — rights set and secrets written by root (``sudo ./elpis service install``) without following a link."""
from __future__ import annotations

import base64
import contextlib
import errno
import fnmatch
import grp
import hashlib
import json
import os
import pwd
import re
import secrets
import signal
import stat
import subprocess
import sys
import time

IS_ROOT = os.geteuid() == 0
USAGE = """usage: droits.py arbre FOLDER GROUP FILES FOLDERS [--proprio ACCOUNT] [--comptes A,B] [--comptes-dossiers A,B]
                [--sauf PATTERN]... [--prive ACCOUNT:PATH]... [--regle ACCOUNT:GROUP:FILES:FOLDERS:PATH]... [--sous BASE]
          contents of FOLDER (without crossing a mount point): GROUP (and ACCOUNT), symbolic modes "g+rwX,o-rwx"
          (s: setgid of folders, "-": unchanged; setuid and setgid of files always removed); --comptes: entries
          of these accounts only (--comptes-dossiers: folders only); an entry of root is given to another
          account only with --avec-root or root in --comptes; --sauf: a name (pattern, at any depth) or a PATH, neither
          changed nor walked; --prive: PATH and its contents to ACCOUNT alone (go-rwx); --regle: PATH and its contents to
          ACCOUNT ("-": kept) and GROUP ("-": the tree's), with the FILES and FOLDERS modes; PATH: absolute, or a pattern
          relative to FOLDER, component by component and anchored at its depth ("*/work"); the first rule that covers an
          entry wins, the --prive rules always coming before the --regle rules
        droits.py dossier PATH MODE OWNER GROUP [--admis A,B] [--creer] [--sous BASE] [--groupe-racine G]
          folder PATH (created if missing with --creer) set to OWNER:GROUP with MODE; refused if it is a link, if it
          belongs to an account other than root, OWNER and --admis, if it belongs to root without group G, or to root,
          not empty and to be handed over under a parent open for writing (except a parent of OWNER that no one else can write)
        droits.py fichiers FOLDER OWNER GROUP MODE PATTERN... [--comptes A,B] [--avec-root]
          regular files of FOLDER named after a PATTERN: OWNER ("-": kept), GROUP, octal MODE
        droits.py secret FOLDER NAME
          random secret (ELPIS_ and 64 hexadecimal digits, 0600) created in FOLDER if missing or shorter than
          40 characters; a link or special file with that name is refused
        droits.py ranger BASE [--magasin KEYSTORE]
          secrets of the JSON object on standard input (deploy/configure.py --ranger-secrets --garder) into
          BASE/.session_secret and BASE/.encryption_key (0600) if they differ, or, with --magasin, session secret and
          encryption key as systemd credentials, set only if they are missing (40 characters for the secret, Fernet
          key; a different key in use: kept, value left); a link or special file is refused; output: the config.json
          keys to remove (written, or equal to the key, or without a value), one per line
        droits.py memoire SANDBOXES MEMORY [OWNER GROUP ACCOUNTS]
          memory/ of each account of SANDBOXES (and the old .memory/ if there is no memory/) moved into MEMORY/<account>/
          by renaming, without following a link (an empty destination is replaced), then its entries of the given ACCOUNTS
          given to OWNER:GROUP (g+rwX, nothing for others; those of another account, root included: left, reported,
          code 1); a link or file: left, reported; a non-empty destination, another file system or a refusal: left,
          reported (code 1)
        droits.py skills SANDBOXES STORE
          old skills/ store of each account of SANDBOXES renamed to STORE/<account> if the latter is missing (otherwise it is
          the store's mirror, left), without following a link; a link, file or folder that a service can change: left,
          reported; another file system or a refusal: left, reported (code 1)
        droits.py global-skills OLD LIBRARY
          entries of the repository's old skills/ folder OLD taken into the instance library LIBRARY (created): those of
          learned/ into LIBRARY/learned, the others except the files the old versions shipped (left, listed), renamed when
          their name is free, without following a link; name taken, other file system or refusal: left, traced (code 1)
        droits.py prompt-edits OVERRIDES SHIPPED FILE...
          console edits of the system prompts (each FILE: a changed shipped prompt or a file left in the old folder)
          copied to OVERRIDES/<name> (created) when the name is free there and the bytes differ from SHIPPED/<name>
          and from every text shipped before 0.3.0,
          same owner, nothing followed or overwritten; name taken, link or refusal: left, traced (code 1)
        droits.py ecarter SANDBOXES
          entry of SANDBOXES or of SANDBOXES/_snapshots that is not a folder, entry of SANDBOXES/_snapshots/<account>
          that is neither a regular file nor a folder, and work or .elpis-agent that is not a folder in an account
          folder (set-aside ones included): renamed aside (".ecarte-<date>-<name>", same folder), never followed,
          reported; a failing entry does not stop the others (code 1)
        droits.py retirer FOLDER NAME...
          files NAME of FOLDER removed (folder reached without following a link)
        droits.py sur FILE [--proprio A,B]
          code 0 if FILE is missing, or is a regular file with a single link, owned by one of the accounts, that no
          service account can write or replace
        droits.py pid FOLDER NAME
          process number in file NAME of FOLDER (regular file, digits only), read without following a link or
          waiting; code 1 otherwise
        droits.py filtre [--tui]
          standard input copied to the output, in one pass: OSC, DCS, APC, PM and SOS sequences, C1 controls (UTF-8 or raw)
          removed, other control characters replaced by "?"; without --tui, escape sequences removed
          except colors (CSI ... m); --tui: CSI kept (wizard screen)
        droits.py journal [--suivre] [--lignes N] FILE...
          last N (50) lines of each FILE (1 MiB at most), read without following a link or waiting, regular
          file only, filtered like "filtre"; --suivre: what comes next, file reopened the same way if it is replaced
        droits.py mdp-base FOLDER NAME OWNER [--admis ACCOUNT]...
          local database password (48 hexadecimal digits) written to the output: read without following a link from a
          regular file with a single link owned by OWNER, root or an allowed account, or created (0600, OWNER) if missing
          or empty; other content: refused
        droits.py cle KEYSTORE NAME [--source FILE] [--proprio A,B] [--min N] [--creer KIND] [--copie] [--garder-source]
          key NAME of the systemd keystore (systemd-creds encrypt --name=NAME --with-key=auto --tpm2-pcrs=, no PCR: a
          Secure Boot update does not make it unreadable; plaintext through a pipe, 0600 root,
          decrypted and compared before being renamed): taken over from FILE (regular file with a single link of one of the
          accounts, with no write access for others, N characters at least), which is then removed; FILE different from a key
          in use: both left; otherwise key kept, otherwise created, but refused without FILE (KIND:
          coffre, fernet, session, journal); --copie: command to copy the key off the machine, shown when the key changes;
          --garder-source: FILE encrypted but left (units that still read it)
        droits.py cle-rendre KEYSTORE NAME TARGET OWNER GROUP MODE [--remplacer]
          key NAME decrypted into TARGET (exclusive temporary file, OWNER:GROUP, octal MODE, same inode checked after the
          rename) if TARGET is missing or is the same (single-link file), then removed from the keystore; TARGET "-": key removed only; different TARGET: both left
          (--remplacer: TARGET replaced by the key in use, reported)
        droits.py cle-etat KEYSTORE NAME...
          one line per key: "NAME ok LENGTH", "NAME absent", "NAME illisible" or "NAME erreur" (transient failure of
          systemd-creds); never the content
        droits.py copier FILE FOLDER NAME [--proprio A,B]
          FILE (regular file with a single link of one of the accounts, 4 KiB at most), read without following a link, copied to
          FOLDER/NAME (0600, exclusive creation)
Service accounts: ELPIS_DROITS_SERVICES (and their groups too: ELPIS_DROITS_GROUPES); every folder above
a processed folder (above BASE with --sous) must be closed to their writes (sticky bit: next entry
outside their accounts). Outside root: modes only. File with several hard links: left, reported.
Code 1 at the slightest refusal."""
CLAUSE = re.compile(r"([ugo]+)([+-])([rwxXs]+)")


DB_PASSWORD = re.compile(r"[0-9a-f]{48}")
KEY_NAME = re.compile(r"[a-z0-9][a-z0-9.-]{0,63}")
# config.json secrets stored as systemd keys (ranger --magasin); the others go to their files.
TO_KEYS = {"app.session_secret": "session.secret", "app.encryption_key": "encryption.key"}
# Names of the config.json fields stored apart (names, never values: ranger writes them on the output).
STORED_FIELDS = ("app.session_secret", "app.encryption_key")


class Refusal(Exception):
    """Refused path (link, folder open to services, mount point of a service…); the message says why."""


def _say(*texts: object, file=None) -> None:
    """print without control characters, so a name chosen by a service adds no line or sequence to the terminal or log."""
    text = " ".join(map(str, texts))
    print("".join(c if c == "\t" or c.isprintable() else "?" for c in text), file=file)


def _uids(names: str) -> set[int]:
    found_uids = set()
    for name in names.replace(",", " ").split():
        with contextlib.suppress(KeyError):
            found_uids.add(pwd.getpwnam(name).pw_uid)
    return found_uids


def _services() -> tuple[set[int], set[int]]:
    """UIDs of the service accounts and GIDs of their groups (primary, member, ELPIS_DROITS_GROUPES)."""
    names = os.environ.get("ELPIS_DROITS_SERVICES", "").replace(",", " ").split()
    uids, gids = set(), set()
    for name in names:
        with contextlib.suppress(KeyError):
            p = pwd.getpwnam(name)
            uids.add(p.pw_uid)
            gids.add(p.pw_gid)
    for g in grp.getgrall():
        if any(m in names for m in g.gr_mem):
            gids.add(g.gr_gid)
    for name in os.environ.get("ELPIS_DROITS_GROUPES", "").replace(",", " ").split():
        with contextlib.suppress(KeyError):
            gids.add(grp.getgrnam(name).gr_gid)
    return uids, gids


SERVICE_UIDS, SERVICE_GIDS = _services()


def service_writable(st: os.stat_result) -> bool:
    """True if a service account can change this entry: as owner, through its group, or because anyone can."""
    return (st.st_uid in SERVICE_UIDS or bool(st.st_mode & 0o020 and st.st_gid in SERVICE_GIDS)
            or bool(st.st_mode & 0o002))


def only_writer(st: os.stat_result, name: str) -> bool:
    """True if only account NAME can write this folder: its own, closed to others, writable by its group only if private."""
    try:
        p, g = pwd.getpwnam(name), grp.getgrgid(st.st_gid)
    except KeyError:
        return False
    private = st.st_gid == p.pw_gid and set(g.gr_mem) <= {name} and not any(
        q.pw_gid == st.st_gid and q.pw_name != name for q in pwd.getpwall())
    return st.st_uid == p.pw_uid and not st.st_mode & 0o002 and (not st.st_mode & 0o020 or private)


def _clean(path: str) -> str:
    """PATH without trailing or double "/" ("." and ".." stay: refused at opening)."""
    return "/" + "/".join(p for p in path.split("/") if p) if path.startswith("/") else path


def _is_under(path: str, base: str | None) -> bool:
    return base is not None and (path == base or path.startswith(base.rstrip("/") + "/"))


def _open_walk(path: str, strict: bool, below: str | None, create: int | None) -> tuple[int, os.stat_result]:
    """(O_PATH fd of folder PATH, state of its parent), opened component by component from "/" without following a link."""
    if not path.startswith("/") or "\0" in path or any(p in (".", "..") for p in path.split("/")):
        raise Refusal("relative path, or with . or ..")
    fd = os.open("/", os.O_PATH | os.O_DIRECTORY)
    st_parent = st = os.fstat(fd)
    current_dir = "/"
    try:
        parts = [p for p in path.split("/") if p]
        for i, name in enumerate(parts):
            here = os.path.join(current_dir, name)
            try:
                try:
                    nfd = os.open(name, os.O_PATH | os.O_NOFOLLOW | os.O_DIRECTORY, dir_fd=fd)
                except FileNotFoundError:
                    if create is None or i < len(parts) - 1:
                        raise
                    os.mkdir(name, create, dir_fd=fd)
                    _say(f"[elpis] Directory {path} created.")
                    nfd = os.open(name, os.O_PATH | os.O_NOFOLLOW | os.O_DIRECTORY, dir_fd=fd)
            except NotADirectoryError:
                raise Refusal(f"{here}: symbolic link or file") from None
            except OSError as e:
                if e.errno == errno.ELOOP:
                    raise Refusal(f"{here}: symbolic link") from None
                raise
            st = os.fstat(nfd)
            refus = ""
            if strict and not _is_under(current_dir, below) and service_writable(st_parent) and not (
                    st_parent.st_mode & stat.S_ISVTX and st_parent.st_uid not in SERVICE_UIDS
                    and st.st_uid not in SERVICE_UIDS):
                refus = f"{current_dir} can be changed by a service account"
            elif st.st_dev != st_parent.st_dev and st.st_uid in SERVICE_UIDS:
                refus = f"{here}: mount point of a service account"
            if refus:
                os.close(nfd)
                raise Refusal(refus)
            os.close(fd)
            fd, current_dir = nfd, here
            if i < len(parts) - 1:
                st_parent = st
        return fd, st_parent
    except BaseException:
        os.close(fd)
        raise


def open_folder(path: str, *, strict: bool = True, below: str | None = None, create: int | None = None) -> int:
    """O_PATH fd of folder PATH, no link followed; strict: refuses a component a service account could replace (above BELOW); create: mode of a missing last folder."""
    return _open_walk(path, strict, below, create)[0]


def modes(spec: str, mode: int, folder: bool) -> int:
    """Mode after SPEC: exact octal, "-" (unchanged) or "g+rwX" clauses (X: x of folders and executables)."""
    if spec == "-":
        return mode
    if spec.isdigit():
        return int(spec, 8)
    for clause in spec.split(","):
        m = CLAUSE.fullmatch(clause)
        if m is None:
            raise SystemExit(f'droits.py: mode "{clause}" not understood')
        who, op, rights = m.groups()
        bits = 0
        for q in who:
            for d in rights:
                if d == "s":
                    bits |= {"u": stat.S_ISUID, "g": stat.S_ISGID}.get(q, 0) if folder else 0
                elif d != "X" or folder or mode & 0o111:
                    bits |= {"r": 4, "w": 2, "x": 1, "X": 1}[d] << {"u": 6, "g": 3, "o": 0}[q]
        mode = mode | bits if op == "+" else mode & ~bits
    return mode


def apply(dfd: int, name: str, shown: str, uid: int, gid: int, specs: tuple[str, str],
          accounts: set[int] | None, files_only: bool = False, dev: int | None = None,
          folder_accounts: frozenset[int] = frozenset(), give_root: bool = False) -> tuple[bool, bool]:
    """Applies rights to entry NAME of folder DFD (device DEV only, ACCOUNTS only, root entry given only with GIVE_ROOT); returns (ok, to descend)."""
    try:
        fd = os.open(name, os.O_PATH | os.O_NOFOLLOW, dir_fd=dfd)
    except FileNotFoundError:
        return True, False
    try:
        st = os.fstat(fd)
        folder = stat.S_ISDIR(st.st_mode)
        if not (stat.S_ISREG(st.st_mode) or (folder and not files_only)):
            return True, False
        if dev is not None and st.st_dev != dev:
            _say(f"[warn ] {shown}: other file system, left unchanged (check it).", file=sys.stderr)
            return True, False
        if accounts is not None and st.st_uid not in accounts and not (folder and st.st_uid in folder_accounts):
            return True, folder
        if not folder and st.st_nlink != 1:
            _say(f"[warn ] {shown}: several hard links, left unchanged (check it).", file=sys.stderr)
            return False, False
        path = f"/proc/self/fd/{fd}"
        u = st.st_uid if uid < 0 or (st.st_uid == 0 and not (give_root or (folder and 0 in folder_accounts))) else uid
        g = st.st_gid if gid < 0 else gid
        if IS_ROOT and (u, g) != (st.st_uid, st.st_gid):
            os.chown(path, u, g)
        current = stat.S_IMODE(os.fstat(fd).st_mode)
        wanted = modes(specs[1] if folder else specs[0], current, folder) & (0o7777 if folder else 0o1777)
        if wanted != current:
            os.chmod(path, wanted)
        return True, folder
    except OSError as e:
        _say(f"[warn ] {shown}: {e.strerror}: permissions not set.", file=sys.stderr)
        return False, False
    finally:
        os.close(fd)


def ident(name: str, base: type) -> int:
    """UID or GID of NAME ("-" or not root: -1, nothing changes)."""
    if name == "-" or not IS_ROOT:
        return -1
    return pwd.getpwnam(name).pw_uid if base is pwd else grp.getgrnam(name).gr_gid


def _options(rest: list[str], known: set[str], flags: set[str] = frozenset()) -> dict[str, list[str]]:
    found: dict[str, list[str]] = {}
    while rest:
        option = rest.pop(0)
        if option in flags:
            found.setdefault(option, []).append("")
        elif option in known and rest:
            found.setdefault(option, []).append(rest.pop(0))
        else:
            raise SystemExit(USAGE)
    return found


def _refused(path: str, e: BaseException) -> bool:
    text = str(e) if isinstance(e, Refusal) else (e.strerror or str(e))
    _say(f"[warn ] {path}: {text}: refused, nothing is set there (check it).", file=sys.stderr)
    return False


def _rule_target(path: str) -> str | tuple[str, ...]:
    """Rule path: absolute (normalized), else a pattern relative to the tree, one per component, without "." or ".."."""
    if path.startswith("/"):
        return os.path.normpath(path)
    parts = tuple(path.split("/"))
    if "\0" in path or any(p in ("", ".", "..") for p in parts):
        raise SystemExit(f'droits.py: rule path "{path}" not understood')
    return parts


def _covers(target: str | tuple[str, ...], full: str, relative: tuple[str, ...]) -> bool:
    """True if the entry (FULL path, or RELATIVE to the tree) is the TARGET of a rule or lies below it."""
    if isinstance(target, str):
        return full == target or full.startswith(target + "/")
    return len(relative) >= len(target) and all(fnmatch.fnmatchcase(n, m) for n, m in zip(relative, target))


def tree(args: list[str]) -> bool:
    root, group, spec_f, spec_d, *rest = args
    o = _options(rest, {"--proprio", "--comptes", "--comptes-dossiers", "--sauf", "--prive", "--regle", "--sous"},
                 {"--avec-root"})
    root = _clean(root)
    rules = []
    for v in o.get("--prive", []):
        account, _, path = v.partition(":")
        rules.append((_rule_target(path), account, "-", "go-rwx", "go-rwxs"))
    for v in o.get("--regle", []):
        account, g, sf, sd, path = v.split(":", 4)
        rules.append((_rule_target(path), account, g, sf, sd))
    rules = [(c, ident(a, pwd), ident(g, grp) if g != "-" else -2, sf, sd) for c, a, g, sf, sd in rules]
    accounts = _uids(",".join(o["--comptes"])) if "--comptes" in o else None
    give_away = "--avec-root" in o or (accounts is not None and 0 in accounts)
    folder_accounts = frozenset(_uids(",".join(o.get("--comptes-dossiers", []))))
    exclude = [v if "/" not in v else _rule_target(v) for v in o.get("--sauf", [])]
    uid, gid, all_ok = ident((o.get("--proprio") or ["-"])[-1], pwd), ident(group, grp), True
    try:
        fd = open_folder(root, below=(o.get("--sous") or [None])[-1])
    except FileNotFoundError:
        return True
    except (Refusal, OSError) as e:
        return _refused(root, e)
    try:
        dev = os.fstat(fd).st_dev
        for path, folders, files, dfd in os.fwalk(".", dir_fd=fd, follow_symlinks=False):
            base = os.path.normpath(os.path.join(root, path))
            upper = () if path == "." else tuple(os.path.normpath(path).split("/"))
            for name in list(folders) + files:
                full = os.path.join(base, name)
                rule = next((r for r in rules if _covers(r[0], full, (*upper, name))), None)
                if any(fnmatch.fnmatchcase(name, m) if isinstance(m, str) and "/" not in m else _covers(m, full, (*upper, name))
                       for m in exclude):
                    descend = False
                elif rule is not None:
                    _, ru, rg, sf, sd = rule
                    elig = None if accounts is None else accounts | ({ru} if ru >= 0 else set())
                    ok, descend = apply(dfd, name, full, ru, gid if rg == -2 else rg, (sf, sd), elig, dev=dev,
                                          folder_accounts=folder_accounts, give_root=give_away)
                    all_ok &= ok
                else:
                    ok, descend = apply(dfd, name, full, uid, gid, (spec_f, spec_d), accounts, dev=dev,
                                          folder_accounts=folder_accounts, give_root=give_away)
                    all_ok &= ok
                if name in folders and not descend:
                    folders.remove(name)
    finally:
        os.close(fd)
    return all_ok


def folder(args: list[str]) -> bool:
    path, mode, owner, group, *rest = args
    o = _options(rest, {"--admis", "--sous", "--groupe-racine"}, {"--creer"})
    allowed = {"root", owner, *",".join(o.get("--admis", [])).replace(",", " ").split()}
    if not IS_ROOT:
        allowed.add(pwd.getpwuid(os.geteuid()).pw_name)
    path = _clean(path)
    try:
        fd, parent = _open_walk(path, True, (o.get("--sous") or [None])[-1], int(mode, 8) if "--creer" in o else None)
    except (Refusal, OSError) as e:
        if isinstance(e, FileNotFoundError):
            return _refused(path, Refusal("missing"))
        return _refused(path, e if isinstance(e, Refusal) else Refusal(f"symbolic link, file or moved folder ({e.strerror})"))
    try:
        st = os.fstat(fd)
        try:
            p = pwd.getpwuid(st.st_uid).pw_name
        except KeyError:
            p = str(st.st_uid)
        if p not in allowed:
            _say(f"[warn ] {path} belongs to {p}, not to {owner}: refused (services running as {p}: ELPIS_USER={p}; "
                  f"switching to {owner}: sudo ELPIS_USER={owner} ./elpis service install).", file=sys.stderr)
            return False
        required = (o.get("--groupe-racine") or [""])[-1]
        if required and p == "root" and st.st_gid != next((g.gr_gid for g in grp.getgrall() if g.gr_name == required), None):
            _say(f"[warn ] {path}: owned by root without group {required} (a folder outside the repository, to be "
                  f"prepared by the administrator as root:{required}, 2770): refused.", file=sys.stderr)
            return False
        if p == "root" and owner != "root":
            read_fd = os.open(".", os.O_RDONLY | os.O_DIRECTORY, dir_fd=fd)
            try:
                has_entries = bool(os.listdir(read_fd))
            finally:
                os.close(read_fd)
            if has_entries and parent.st_mode & 0o022 and not only_writer(parent, owner):
                _say(f"[warn ] {path}: non-empty folder of root to hand over to {owner}: refused (check it).",
                      file=sys.stderr)
                return False
        link = f"/proc/self/fd/{fd}"
        uid, gid = ident(owner, pwd), ident(group, grp)
        if IS_ROOT and (uid, gid) != (st.st_uid, st.st_gid):
            os.chown(link, uid, gid)
        if stat.S_IMODE(os.fstat(fd).st_mode) != int(mode, 8):
            os.chmod(link, int(mode, 8))
        return True
    except OSError as e:
        _say(f"[warn ] {path}: {e.strerror}: permissions not set.", file=sys.stderr)
        return False
    finally:
        os.close(fd)


def files(args: list[str]) -> bool:
    folder_, owner, group, mode, *patterns = args
    accounts, give_away = None, "--avec-root" in patterns
    patterns = [m for m in patterns if m != "--avec-root"]
    if "--comptes" in patterns:
        i = patterns.index("--comptes")
        accounts, patterns = _uids(patterns[i + 1] if i + 1 < len(patterns) else ""), patterns[:i] + patterns[i + 2:]
        give_away = give_away or 0 in accounts
    try:
        dfd = open_folder(_clean(folder_))
    except FileNotFoundError:
        return True
    except (Refusal, OSError) as e:
        return _refused(folder_, e)
    try:
        read_fd = os.open(".", os.O_RDONLY | os.O_DIRECTORY, dir_fd=dfd)
        try:
            names = sorted(os.listdir(read_fd))
        finally:
            os.close(read_fd)
        uid, gid, all_ok = ident(owner, pwd), ident(group, grp), True
        for name in names:
            if any(fnmatch.fnmatchcase(name, m) for m in patterns):
                elig = None if accounts is None else accounts | ({uid} if uid >= 0 else set())
                all_ok &= apply(dfd, name, os.path.join(folder_, name), uid, gid, (mode, mode), elig, True,
                                give_root=give_away)[0]
        return all_ok
    finally:
        os.close(dfd)


def _place_text(folder_: str, name: str, make_text) -> bool:
    """Replaces NAME of FOLDER with make_text(current, None if missing) when it returns text, through a synced temporary file; a link or special file is refused."""
    try:
        dfd = open_folder(_clean(folder_))
    except (Refusal, OSError) as e:
        if isinstance(e, FileNotFoundError):
            raise
        return _refused(folder_, e)
    try:
        try:
            fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dfd)
        except FileNotFoundError:
            current = None
        except OSError:
            _say(f"[warn ] {os.path.join(folder_, name)}: link or special file, left in place (check it).", file=sys.stderr)
            return False
        else:
            with os.fdopen(fd, "rb") as f:
                if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
                    _say(f"[warn ] {os.path.join(folder_, name)}: special file, left in place (check it).", file=sys.stderr)
                    return False
                current = f.read(65536).decode("utf-8", "replace")
        text = make_text(current)
        if text is None:
            return True
        tmp = f".{name}.{secrets.token_hex(8)}"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=dfd)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(text)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp, name, src_dir_fd=dfd, dst_dir_fd=dfd)
        except BaseException:
            with contextlib.suppress(OSError):
                os.unlink(tmp, dir_fd=dfd)
            raise
        return True
    finally:
        os.close(dfd)


def secret(args: list[str]) -> bool:
    folder_, name = args
    return _place_text(folder_, name, lambda a: None if a is not None and len(a.strip()) >= 40 else "ELPIS_" + secrets.token_hex(32))


def store_secrets(args: list[str]) -> bool:
    base, *rest = args
    store = (_options(rest, {"--magasin"}).get("--magasin") or [None])[-1]
    values = json.loads(sys.stdin.read() or "{}")
    values = values if isinstance(values, dict) else {}
    targets = {"app.session_secret": (base, ".session_secret"), "app.encryption_key": (base, ".encryption_key")}
    all_ok, to_remove = True, []
    for config_key in STORED_FIELDS:
        value = values.get(config_key)
        if not (isinstance(value, str) and value.strip()):
            to_remove.append(config_key)
            continue
        text = value.strip() + "\n"
        try:
            if store and config_key in TO_KEYS:
                written = _import_key(store, TO_KEYS[config_key], text.encode(), config_key)
            else:
                written = _place_text(*targets[config_key], lambda a, t=text: None if a == t else t)
        except OSError as e:
            _say(f"[warn ] {os.path.join(*targets[config_key])}: {e.strerror}: {config_key} not written.", file=sys.stderr)
            written = False
        if written:
            to_remove.append(config_key)
        all_ok &= written
    print("\n".join(to_remove))
    return all_ok


class Unreadable(Exception):
    """Store key that systemd-creds no longer decrypts (TPM or host key changed, other name)."""


def _creds(*args: str, stdin_data: bytes = b"") -> subprocess.CompletedProcess:
    """Runs systemd-creds ARGUMENTS: the plain text goes through a pipe, never the command line or a file."""
    try:
        return subprocess.run(["systemd-creds", *args], input=stdin_data, capture_output=True, timeout=120, check=False)
    except subprocess.TimeoutExpired:
        raise OSError(errno.ETIMEDOUT, "systemd-creds not responding") from None


def _reason(r: subprocess.CompletedProcess) -> str:
    return (r.stderr.decode("utf-8", "replace").strip().splitlines() or [f"code {r.returncode}"])[-1]


# systemd-creds failures that mean an unreadable key; anything else (memory, busy TPM, timeout) replaces nothing.
UNREADABLE = re.compile(r"bad message|does not match|not valid|failed to unseal|failed to decrypt|host key|not available|too short",
                       re.I)
TRANSIENT = re.compile(r"resource busy|temporarily unavailable|cannot allocate|out of memory|timed out|interrupted|try again", re.I)


def _decrypt(store: str, name: str) -> bytes:
    r = _creds("decrypt", f"--name={name}", os.path.join(store, name), "-")
    if r.returncode != 0:
        text = r.stderr.decode("utf-8", "replace")
        if UNREADABLE.search(text) and not TRANSIENT.search(text):
            raise Unreadable(_reason(r))
        raise OSError(errno.EAGAIN, f"systemd-creds decrypt: {_reason(r)} (nothing is replaced)")
    return r.stdout


def _fsync_folder(dfd: int) -> None:
    read_fd = os.open(".", os.O_RDONLY | os.O_DIRECTORY, dir_fd=dfd)
    try:
        os.fsync(read_fd)
    finally:
        os.close(read_fd)


def _key_present(dfd: int, name: str) -> bool:
    try:
        st = os.stat(name, dir_fd=dfd, follow_symlinks=False)
    except FileNotFoundError:
        return False
    if not stat.S_ISREG(st.st_mode):
        raise Refusal(f"{name}: link or special file in the keystore")
    return True


def _encrypt(store: str, dfd: int, name: str, plain: bytes) -> None:
    """Puts key NAME: encrypted into a store temporary (no PCR), 0600 root, decrypted and compared, then renamed; nothing left on failure."""
    tmp = f".{name}.{secrets.token_hex(8)}"
    try:
        r = _creds("encrypt", f"--name={name}", "--with-key=auto", "--tpm2-pcrs=", "-", os.path.join(store, tmp), stdin_data=plain)
        if r.returncode != 0 and re.search(rb"unrecognized option|invalid option|unknown option", r.stderr, re.I):
            r = _creds("encrypt", f"--name={name}", "--with-key=auto", "-", os.path.join(store, tmp), stdin_data=plain)
        if r.returncode != 0:
            raise OSError(errno.EIO, f"systemd-creds encrypt: {_reason(r)}")
        fd = os.open(tmp, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dfd)
        try:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                raise OSError(errno.EINVAL, "special file")
            if IS_ROOT:
                os.fchown(fd, 0, 0)
            os.fchmod(fd, 0o600)
            os.fsync(fd)
        finally:
            os.close(fd)
        r = _creds("decrypt", f"--name={name}", os.path.join(store, tmp), "-")
        if r.returncode != 0 or r.stdout != plain:
            raise OSError(errno.EIO, "read-back by systemd-creds decrypt differs")
        os.replace(tmp, name, src_dir_fd=dfd, dst_dir_fd=dfd)
        _fsync_folder(dfd)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp, dir_fd=dfd)
        raise


def _format_problem(name: str, plain: bytes) -> str:
    """Why PLAIN is refused for key NAME, empty if fine: session secret of 40 characters, Fernet key."""
    v = plain.strip()
    if name == "encryption.key":
        try:
            return "" if len(v) == 44 and len(base64.b64decode(v, altchars=b"-_", validate=True)) == 32 else "not a Fernet key"
        except ValueError:
            return "not a Fernet key"
    return "" if len(v) >= 40 else "fewer than 40 characters"


def _import_key(store: str, name: str, plain: bytes, config_key: str) -> bool:
    """config.json value CONFIG_KEY stored as key NAME if missing and well formed; true if the key equals it (value to remove)."""
    reason = _format_problem(name, plain)
    if reason:
        _say(f"[warn ] {config_key} from config.json refused ({reason}): left, key {name} unchanged.", file=sys.stderr)
        return False
    try:
        dfd = open_folder(_clean(store))
    except (Refusal, OSError) as e:
        return _refused(store, e)
    try:
        if not _key_present(dfd, name):
            _encrypt(store, dfd, name, plain)
            return True
        try:
            if _decrypt(store, name) == plain:
                return True
            why = "differs from the key in use"
        except Unreadable as e:
            why = f"key in use unreadable by systemd-creds ({e})"
        _say(f"[warn ] {config_key} in config.json: {why}: key {name} kept, value left in config.json "
              "(remove it).", file=sys.stderr)
        return False
    except (Refusal, OSError) as e:
        return _refused(os.path.join(store, name), e)
    finally:
        os.close(dfd)


def _key_bytes() -> bytes:
    """32 random bytes, never a single repeated byte (refused by the vault rule)."""
    while len(set(raw_bytes := os.urandom(32))) == 1:
        pass
    return raw_bytes


# Keys created in the format their code creates: vault setup (base64), Fernet.generateKey(), session secret, audit setup.
KEY_KINDS = {"coffre": lambda: base64.b64encode(_key_bytes()) + b"\n", "fernet": lambda: base64.urlsafe_b64encode(os.urandom(32)),
          "session": lambda: b"ELPIS_" + secrets.token_hex(32).encode(), "journal": lambda: secrets.token_hex(32).encode()}


def _read_source(path: str, owners: set[int], minimum: int, size: int = 65536):
    """Reads the plain source PATH without following a link: (folder fd, name, state, content), None if missing, False if refused."""
    head, name = os.path.split(_clean(path))
    try:
        dfd = open_folder(head)
    except FileNotFoundError:
        return None
    except (Refusal, OSError) as e:
        _refused(path, e)
        return False
    try:
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dfd)
    except OSError as e:
        os.close(dfd)
        if isinstance(e, FileNotFoundError):
            return None
        _say(f"[warn ] {path}: link or special file: ignored (check it, then remove it).", file=sys.stderr)
        return False
    with os.fdopen(fd, "rb") as f:
        st = os.fstat(f.fileno())
        compliant = (stat.S_ISREG(st.st_mode) and st.st_uid in owners and st.st_nlink == 1
                    and not st.st_mode & 0o022 and st.st_size <= size)
        content = f.read(size + 1) if compliant else b""
    if not compliant or len(content) > size:
        try:
            who = pwd.getpwuid(st.st_uid).pw_name
        except KeyError:
            who = str(st.st_uid)
        _say(f"[warn ] {path} ignored (owned by {who}, mode {stat.S_IMODE(st.st_mode):o}, {st.st_nlink} link(s): only a "
              "regular file with a single link, owned by root, the operator or a former single account, with no write "
              "access for others, is read): check it.", file=sys.stderr)
        os.close(dfd)
        return False
    if len(content.strip()) < max(1, minimum):
        _say(f"[warn ] {path}: empty or too short: ignored (check it).", file=sys.stderr)
        os.close(dfd)
        return False
    return dfd, name, st, content


def _remove_source(dfd: int, name: str, st: os.stat_result, path: str) -> bool:
    """Removes the plain source if it is still the file read (same inode); true if it is gone."""
    try:
        seen = os.stat(name, dir_fd=dfd, follow_symlinks=False)
    except FileNotFoundError:
        return True
    if (seen.st_dev, seen.st_ino) != (st.st_dev, st.st_ino):
        _say(f"[warn ] {path}: replaced during the import: left in place (check it).", file=sys.stderr)
        return False
    os.unlink(name, dir_fd=dfd)
    return True


def key(args: list[str]) -> bool:
    store, name, *rest = args
    o = _options(rest, {"--source", "--proprio", "--min", "--creer"}, {"--copie", "--garder-source"})
    kind = (o.get("--creer") or [None])[-1]
    if not KEY_NAME.fullmatch(name) or (kind is not None and kind not in KEY_KINDS):
        raise SystemExit(USAGE)
    store = _clean(store)
    key_path = os.path.join(store, name)
    copy_hint = (f"[elpis] Copy off this machine (offline medium): sudo sh -c 'umask 077; systemd-creds decrypt --name={name} "
             f"{key_path} FILE'")
    try:
        dfd = open_folder(store)
    except (Refusal, OSError) as e:
        return _refused(store, e)
    source = None
    try:
        present = _key_present(dfd, name)
        if "--source" in o:
            source = _read_source(o["--source"][-1], _uids(",".join(o.get("--proprio", ["root"]))),
                                  int((o.get("--min") or ["1"])[-1]))
        if source:
            source_dfd, source_name, source_stat, plain = source
            src, current = o["--source"][-1], None
            if present:
                try:
                    current = _decrypt(store, name)
                except Unreadable as e:
                    _say(f"[warn ] {key_path}: unreadable by systemd-creds ({e}): replaced by {src}.", file=sys.stderr)
            if current is not None and current != plain:
                _say(f"[warn ] {src} differs from key {name} in use ({key_path}): both left in place; keep the right one "
                      "(copy it off this machine first), remove the other, then rerun sudo ./elpis service install.",
                      file=sys.stderr)
                return False
            if current != plain:
                _encrypt(store, dfd, name, plain)
                _say(f"[elpis] {src} encrypted by systemd-creds: {key_path}.")
                if "--copie" in o:
                    _say(copy_hint)
            if "--garder-source" in o:
                _say(f"[elpis] {src} kept: units still read it (sudo ./elpis service install removes it).")
                return True
            if not _remove_source(source_dfd, source_name, source_stat, src):
                return False
            _say(f"[elpis] {src} removed: no plaintext copy is left on this machine.")
            return True
        if present:
            try:
                _decrypt(store, name)
            except Unreadable as e:
                _say(f"[warn ] {key_path}: unreadable by systemd-creds ({e}): put its off-machine copy back where it was "
                      "(docs/operations/platform-keys.md), then rerun sudo ./elpis service install.",
                      file=sys.stderr)
                return False
        elif kind is not None and source is None:
            _encrypt(store, dfd, name, KEY_KINDS[kind]())
            _say(f"[elpis] Key {name} created, encrypted by systemd-creds: {key_path}.")
            if "--copie" in o:
                _say(copy_hint)
        return source is not False
    except (Refusal, OSError) as e:
        return _refused(key_path, e)
    finally:
        if source:
            os.close(source[0])
        os.close(dfd)


def _place_plain(target: str, plain: bytes, owner: str, group: str, mode: int, key_name: str, replace: bool = False) -> bool:
    """Puts TARGET at PLAIN if missing, keeps it (rights reapplied) if equal; if different or not a regular file, leaves it unless REPLACE."""
    head, name = os.path.split(_clean(target))
    try:
        dfd = open_folder(head)
    except (Refusal, OSError) as e:
        return _refused(target, e)
    try:
        uid, gid = ident(owner, pwd), ident(group, grp)
        try:
            fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dfd)
        except FileNotFoundError:
            fd = None
        except OSError:
            _say(f"[warn ] {target}: link or special file: left in place, key {key_name} kept (check it).", file=sys.stderr)
            return False
        if fd is not None:
            with os.fdopen(fd, "rb") as f:
                if not stat.S_ISREG(os.fstat(f.fileno()).st_mode) or os.fstat(f.fileno()).st_nlink != 1:
                    _say(f"[warn ] {target}: special file or several links: left in place, key {key_name} kept (check it).",
                          file=sys.stderr)
                    return False
                if f.read(65537) == plain:
                    if IS_ROOT:
                        os.fchown(f.fileno(), uid, gid)
                    os.fchmod(f.fileno(), mode)
                    return True
            if not replace:
                _say(f"[warn ] {target} exists and differs from key {key_name}: both left in place (check it).", file=sys.stderr)
                return False
            _say(f"[warn ] {target} differed from key {key_name} in use: replaced by it.", file=sys.stderr)
        tmp = f".{name}.{secrets.token_hex(8)}"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=dfd)
        with os.fdopen(fd, "wb") as f:
            try:
                f.write(plain)
                f.flush()
                if IS_ROOT:
                    os.fchown(f.fileno(), uid, gid)
                os.fchmod(f.fileno(), mode)
                os.fsync(f.fileno())
                os.replace(tmp, name, src_dir_fd=dfd, dst_dir_fd=dfd)
            except BaseException:
                with contextlib.suppress(OSError):
                    os.unlink(tmp, dir_fd=dfd)
                raise
            written, seen = os.fstat(f.fileno()), os.stat(name, dir_fd=dfd, follow_symlinks=False)
        if (seen.st_dev, seen.st_ino) != (written.st_dev, written.st_ino):
            _say(f"[warn ] {target}: replaced by another file right after writing: key {key_name} kept (check it).",
                  file=sys.stderr)
            return False
        _fsync_folder(dfd)
        return True
    finally:
        os.close(dfd)


def key_restore(args: list[str]) -> bool:
    store, name, target, owner, group, mode, *rest = args
    if not KEY_NAME.fullmatch(name) or not re.fullmatch(r"0?[0-7]{3}", mode) or rest not in ([], ["--remplacer"]):
        raise SystemExit(USAGE)
    store = _clean(store)
    try:
        dfd = open_folder(store)
    except FileNotFoundError:
        return True
    except (Refusal, OSError) as e:
        return _refused(store, e)
    try:
        if not _key_present(dfd, name):
            return True
        if target != "-":
            try:
                plain = _decrypt(store, name)
            except Unreadable as e:
                _say(f"[warn ] {os.path.join(store, name)}: unreadable by systemd-creds ({e}): kept; put its "
                      f"off-machine copy back at {target}.", file=sys.stderr)
                return False
            if not _place_plain(target, plain, owner, group, int(mode, 8), name, bool(rest)):
                return False
        os.unlink(name, dir_fd=dfd)
        _say(f"[elpis] Key {name} " + (f"released to {target} ({mode}), " if target != "-" else "") + f"removed from {store}.")
        return True
    except (Refusal, OSError) as e:
        return _refused(os.path.join(store, name), e)
    finally:
        os.close(dfd)


def key_status(args: list[str]) -> bool:
    store, *names = args
    if not all(KEY_NAME.fullmatch(n) for n in names):
        raise SystemExit(USAGE)
    store = _clean(store)
    try:
        dfd = open_folder(store)
    except FileNotFoundError:
        dfd = None
    except (Refusal, OSError) as e:
        return _refused(store, e)
    try:
        for name in names:
            try:
                if dfd is None or not _key_present(dfd, name):
                    print(f"{name} absent")
                    continue
                print(f"{name} ok {len(_decrypt(store, name).strip())}")
            except (Refusal, Unreadable):
                print(f"{name} illisible")
            except OSError:
                print(f"{name} erreur")
        return True
    finally:
        if dfd is not None:
            os.close(dfd)


def copy_file(args: list[str]) -> bool:
    source, folder_, name, *rest = args
    read_fd = _read_source(source, _uids(",".join(_options(rest, {"--proprio"}).get("--proprio", ["root"]))), 1, 4096)
    if not read_fd:
        if read_fd is None:
            _say(f"[warn ] {source}: missing.", file=sys.stderr)
        return False
    os.close(read_fd[0])
    try:
        dfd = open_folder(_clean(folder_))
    except (Refusal, OSError) as e:
        return _refused(folder_, e)
    try:
        with os.fdopen(os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=dfd), "wb") as f:
            f.write(read_fd[3])
        return True
    finally:
        os.close(dfd)


def _names(dfd: int) -> list[str]:
    """Entries of folder DFD (O_PATH descriptor), sorted."""
    read_fd = os.open(".", os.O_RDONLY | os.O_DIRECTORY, dir_fd=dfd)
    try:
        return sorted(os.listdir(read_fd))
    finally:
        os.close(read_fd)


def _account_dirs(sfd: int) -> list[str]:
    """Account folders of sandbox folder SFD: real folders, neither snapshots nor reserved (".") ones."""
    return [n for n in _names(sfd) if n != "_snapshots" and not n.startswith(".")
            and stat.S_ISDIR(os.stat(n, dir_fd=sfd, follow_symlinks=False).st_mode)]


def _is_empty(fd: int, name: str) -> bool:
    """True if NAME of folder FD is a real empty folder."""
    try:
        nfd = os.open(name, os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
    except OSError:
        return False
    try:
        return not _names(nfd)
    finally:
        os.close(nfd)


def _stat_entry(dfd: int, name: str) -> os.stat_result:
    """State of entry NAME of folder DFD, read from a descriptor opened without following it."""
    fd = os.open(name, os.O_PATH | os.O_NOFOLLOW, dir_fd=dfd)
    try:
        return os.fstat(fd)
    finally:
        os.close(fd)


def _rename_into(afd: int, name: str, moved_to: str, open_target, account: str, target_name: str) -> None:
    """Renames real folder NAME of AFD to TARGET_NAME in the folder of OPEN_TARGET(ACCOUNT), same file system, replacing an empty one; Refusal otherwise."""
    st = _stat_entry(afd, name)
    mfd = open_target(account)
    try:
        if os.fstat(mfd).st_dev != st.st_dev:
            raise Refusal(f"other file system than {moved_to}: move it by hand")
        if os.path.lexists(f"/proc/self/fd/{mfd}/{target_name}"):
            if not _is_empty(mfd, target_name):
                raise Refusal(f"{moved_to} already exists: both are kept (merge them by hand)")
            os.rmdir(target_name, dir_fd=mfd)
        os.rename(name, target_name, src_dir_fd=afd, dst_dir_fd=mfd)
    finally:
        os.close(mfd)


def _give(dfd: int, name: str, shown: str, uid: int, gid: int, accounts: set[int]) -> bool:
    """Gives folder NAME and content to UID:GID (ACCOUNTS only, g+rwX, nothing for others), no link or file system crossed; other accounts' entries are reported and left."""
    specs, dev, all_ok = ("g+rwX,o-rwx", "g+rwXs,o-rwx"), os.fstat(dfd).st_dev, True

    def give(sfd: int, n: str, label: str) -> bool:
        nonlocal all_ok
        try:
            st = _stat_entry(sfd, n)
        except FileNotFoundError:
            return False
        if not (stat.S_ISREG(st.st_mode) or stat.S_ISDIR(st.st_mode)):
            return False
        if st.st_uid not in accounts:
            _say(f"[warn ] {label}: owned by another account (uid {st.st_uid}), left unchanged (check it).", file=sys.stderr)
            all_ok = False
            return False
        ok, below = apply(sfd, n, label, uid, gid, specs, accounts, dev=dev)
        all_ok &= ok
        return below

    if not give(dfd, name, shown):
        return all_ok
    fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=dfd)
    try:
        for path, folders, files, sfd in os.fwalk(".", dir_fd=fd, follow_symlinks=False):
            base = os.path.normpath(os.path.join(shown, path))
            for n in list(folders) + files:
                if not give(sfd, n, os.path.join(base, n)) and n in folders:
                    folders.remove(n)
    finally:
        os.close(fd)
    return all_ok


def _move_memory(sfd: int, account: str, source: str, target: str, open_target, give=None) -> bool:
    """Renames memory/ (or the old .memory/) of ACCOUNT from SOURCE to TARGET without following a link, then gives it per GIVE; true if nothing to report."""
    try:
        afd = os.open(account, os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=sfd)
    except OSError:
        return True
    try:
        presents = {}
        for name in ("memory", ".memory"):
            with contextlib.suppress(FileNotFoundError):
                presents[name] = _stat_entry(afd, name)
        if "memory" in presents:
            presents.pop(".memory", None)
        all_ok = True
        for name, st in presents.items():
            moved_from, moved_to = os.path.join(source, account, name), os.path.join(target, account, name)
            if not stat.S_ISDIR(st.st_mode):
                _say(f"[elpis] Memory left in {moved_from} (a link or file, not a folder): "
                      "if it belongs to an account, move it by hand.")
                continue
            try:
                _rename_into(afd, name, moved_to, open_target, account, name)
            except (Refusal, OSError) as e:
                all_ok = _refused(moved_from, e if isinstance(e, Refusal) else Refusal(e.strerror or str(e))) and all_ok
                continue
            _say(f"[elpis] Memory of {account} moved: {moved_from} → {moved_to}.")
            if give is not None:
                mfd = open_target(account)
                try:
                    all_ok = _give(mfd, name, moved_to, *give) and all_ok
                finally:
                    os.close(mfd)
        return all_ok
    finally:
        os.close(afd)


def _move_per_account(args: list[str], per_account: bool, move) -> bool:
    """MOVE(sfd, account, source, target, open_target) per account folder of SOURCE; OPEN_TARGET gives TARGET/account (created), or TARGET without PER_ACCOUNT."""
    source, target = _clean(args[0]), _clean(args[1])
    try:
        sfd = open_folder(source, strict=False)
    except FileNotFoundError:
        return True
    except (Refusal, OSError) as e:
        return _refused(source, e)
    opened: list[int] = []

    def open_target(account: str) -> int:
        if not opened:
            opened.append(open_folder(target, strict=False, create=0o700))
        if not per_account:
            return os.dup(opened[0])
        with contextlib.suppress(FileExistsError):
            os.mkdir(account, 0o700, dir_fd=opened[0])
        return os.open(account, os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=opened[0])

    try:
        all_ok = True
        for account in _account_dirs(sfd):
            all_ok = move(sfd, account, source, target, open_target) and all_ok
        return all_ok
    finally:
        os.close(sfd)
        for fd in opened:
            os.close(fd)


def memory(args: list[str]) -> bool:
    """Moves each account's memory/ of SANDBOXES into MEMOIRE/<account>/, ACCOUNTS entries given to OWNER:GROUP if set; true if nothing to report."""
    give = (ident(args[2], pwd), ident(args[3], grp), _uids(args[4])) if len(args) >= 5 else None
    return _move_per_account(args, True, lambda *a: _move_memory(*a, give=give))


def _adopt_skills(sfd: int, account: str, source: str, target: str, open_target) -> bool:
    """Renames the old skills/ store of ACCOUNT to TARGET/ACCOUNT if missing, without following a link; unsafe entries are reported and left."""
    try:
        afd = os.open(account, os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=sfd)
    except OSError:
        return True
    moved_from, moved_to = os.path.join(source, account, "skills"), os.path.join(target, account)
    try:
        try:
            st = _stat_entry(afd, "skills")
        except FileNotFoundError:
            return True
        mfd = open_target(account)
        try:
            if os.path.lexists(f"/proc/self/fd/{mfd}/{account}"):
                return True
        finally:
            os.close(mfd)
        if not stat.S_ISDIR(st.st_mode) or service_writable(st):
            why = ("a link or file, not a folder" if not stat.S_ISDIR(st.st_mode)
                      else "a folder that a service can change, or that is not an account")
            _say(f"[elpis] Skills left in {moved_from} ({why}): if it is an account, take them over by hand.")
            return True
        _rename_into(afd, "skills", moved_to, open_target, account, account)
    except (Refusal, OSError) as e:
        return _refused(moved_from, e if isinstance(e, Refusal) else Refusal(e.strerror or str(e)))
    finally:
        os.close(afd)
    _say(f"[elpis] Skills of {account} taken over: {moved_from} → {moved_to}.")
    return True


def skills(args: list[str]) -> bool:
    """Takes the old skills/ store of each account of SANDBOXES into MAGASIN/<account> when missing; true if nothing to report."""
    return _move_per_account(args, False, _adopt_skills)


# Entries of the repository's old skills/ folder that the versions before apps/core/skills shipped: never taken over.
OLD_SHIPPED_SKILLS = frozenset({"README.md", "_TEMPLATE.md", "apparence", "creer-un-agent", "creer-un-skill",
                                "creer-une-routine"})


def _take_entry(sfd: int, name: str, src: str, tfd: int, dest: str) -> bool:
    """Entry NAME of directory SFD renamed to the same name in directory TFD when the name is free there and both are on the same file system, without following a link; True when moved, False when left (traced)."""
    st = _stat_entry(sfd, name)
    if not (stat.S_ISDIR(st.st_mode) or stat.S_ISREG(st.st_mode)):
        _say(f"[elpis] {src} left in place (link or special file): take it over by hand.")
        return False
    if os.path.lexists(f"/proc/self/fd/{tfd}/{name}"):
        _say(f"[elpis] {src} left in place: {dest} already exists (merge them by hand).")
        return False
    if os.fstat(tfd).st_dev != st.st_dev:
        raise Refusal(f"other file system than {dest}: move it by hand")
    os.rename(name, name, src_dir_fd=sfd, dst_dir_fd=tfd)
    _say(f"[elpis] Skill taken over: {src} → {dest}.")
    return True


def global_skills(args: list[str]) -> bool:
    """Old repository directory skills/ (OLD): the entries of learned/ and the entries the old versions did not ship renamed into the instance library LIBRARY (learned/ kept as such) when their name is free there, without following a link; the old shipped files are left in place; True when nothing is left to report."""
    old, library = _clean(args[0]), _clean(args[1])
    try:
        ofd = open_folder(old, strict=False)
    except FileNotFoundError:
        return True
    except (Refusal, OSError) as e:
        return _refused(old, e)
    opened: list[int] = [ofd]
    ok, left = True, []
    try:
        lib_fd = open_folder(library, strict=False, create=0o700)
        opened.append(lib_fd)
        for name in _names(ofd):
            src, dest = os.path.join(old, name), os.path.join(library, name)
            try:
                if name in OLD_SHIPPED_SKILLS:
                    left.append(name)
                elif name != "learned":
                    ok = _take_entry(ofd, name, src, lib_fd, dest) and ok
                elif not stat.S_ISDIR(_stat_entry(ofd, name).st_mode):
                    _say(f"[elpis] {src} left in place (a link or file, not a folder): take it over by hand.")
                    ok = False
                else:
                    drafts_fd = os.open(name, os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=ofd)
                    opened.append(drafts_fd)
                    target_fd = open_folder(dest, strict=False, create=0o700)
                    opened.append(target_fd)
                    for draft in _names(drafts_fd):
                        if draft != ".gitkeep":
                            ok = _take_entry(drafts_fd, draft, os.path.join(src, draft), target_fd,
                                             os.path.join(dest, draft)) and ok
            except (Refusal, OSError) as e:
                ok = _refused(src, e if isinstance(e, Refusal) else Refusal(e.strerror or str(e))) and ok
        if left:
            _say(f"[elpis] Left in {old} (shipped by earlier versions, remove them): {', '.join(left)}.")
        return ok
    except (Refusal, OSError) as e:
        return _refused(library, e if isinstance(e, Refusal) else Refusal(e.strerror or str(e)))
    finally:
        for fd in opened:
            os.close(fd)


PROMPT_NAME = re.compile(r"[A-Za-z0-9-][A-Za-z0-9_-]*\.md")


def _read_prompt(path: str) -> tuple[bytes, os.stat_result] | None:
    """Bytes and state of the prompt file PATH (regular file, one link, 50 000 bytes at most), read without following a link; None when refused (traced)."""
    head, name = os.path.split(path)
    dfd = open_folder(head, strict=False)
    try:
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dfd)
    except OSError:
        _say(f"[elpis] {path} left in place (link or special file): take it over by hand.")
        return None
    finally:
        os.close(dfd)
    with os.fdopen(fd, "rb") as f:
        st = os.fstat(f.fileno())
        data = f.read(50_001) if stat.S_ISREG(st.st_mode) and st.st_nlink == 1 else None
    if data is None or len(data) > 50_000:
        _say(f"[elpis] {path} left in place (not a regular file with a single link, or too big): take it over by hand.")
        return None
    return data, st


# Git blob ids (12 digits) of every prompt shipped in system_prompts/ up to 0.2.0: an old shipped text is not a console edit.
OLD_SHIPPED_PROMPTS = frozenset("""
010b0841bcd0 0163eb25158a 07fd12d2da8f 084f3dc477f5 0aa0040db2ad 0ee7b498888f 1395d2021846 19170adbb458
1a0d9ac53fd1 1ed5a4f7f307 28f3cb936f8b 29a50e6e032d 2e33c665ccc4 33656dc9ef14 338c019d581d 4f0f5a49bfde
543ee7086440 565c1d0f8e28 576d2233a068 5ae5fcdfe675 6394dd3ed67e 63b9dc3da95c 6c76f67a455f 792721f31299
8636735949e1 8a3a26ebfa26 954f2fdc18d4 a0977f30eb88 ab146468e1f8 af62dbf3e9a6 b05b36695f69 b3ebdac48c6f
b9cbbf23d72c c00ed9928fa5 caa2e18b4aa6 db14bf583614 dda17f9ba6a8 e392c7ef379b e8ae9790542d eb8036891d94
f1e11c1f8b25 f295c1d5e147 f607ddd3a305 f7bb9242d141 fc9e6f7fd631
""".split())


def prompt_edits(args: list[str]) -> bool:
    """Console edits of the system prompts (FILE: a changed shipped prompt or a file left in the old folder) copied to OVERRIDES/<name> when that name is free there and the bytes differ from SHIPPED/<name> and from every text shipped before; exclusive creation, same owner, nothing followed or overwritten; True when nothing is left to report."""
    overrides, shipped, files = _clean(args[0]), _clean(args[1]), args[2:]
    ok = True
    try:
        ofd = open_folder(overrides, strict=False, create=0o755)
    except (Refusal, OSError) as e:
        return _refused(overrides, e if isinstance(e, Refusal) else Refusal(e.strerror or str(e)))
    try:
        for path in files:
            name = os.path.basename(path)
            if not PROMPT_NAME.fullmatch(name):
                continue
            try:
                read = _read_prompt(_clean(path))
                if read is None:
                    ok = False
                    continue
                data, st = read
                if hashlib.sha1(b"blob %d\0" % len(data) + data, usedforsecurity=False).hexdigest()[:12] in OLD_SHIPPED_PROMPTS:
                    continue
                with contextlib.suppress(FileNotFoundError), open(os.path.join(shipped, name), "rb") as f:
                    if f.read() == data:
                        continue
                fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o644, dir_fd=ofd)
            except FileExistsError:
                _say(f"[elpis] {path} left in place: {overrides}/{name} already exists (compare them in the console).")
                ok = False
                continue
            except (Refusal, OSError) as e:
                ok = _refused(path, e if isinstance(e, Refusal) else Refusal(e.strerror or str(e))) and ok
                continue
            with os.fdopen(fd, "wb") as f:
                f.write(data)
                os.fchown(f.fileno(), st.st_uid, st.st_gid)
                os.fchmod(f.fileno(), 0o644)
            hint = f"; restore the shipped text: git checkout -- {path}" if path.startswith(shipped + "/") else ""
            _say(f"[elpis] Edited prompt taken over: {path} → {overrides}/{name} (check it in the console){hint}.")
        return ok
    finally:
        os.close(ofd)


def _set_aside(dfd: int, name: str, shown: str) -> bool:
    """Renames NAME of folder DFD aside as ".ecarte-<date>-NAME" (255 bytes at most), not followed; true if done."""
    stamp = time.strftime("%Y%m%d-%H%M%S")
    for i in range(100):
        raw_bytes = os.fsencode(f".ecarte-{stamp}{f'-{i}' if i else ''}-{name}")
        final = min(len(raw_bytes), 255)
        while 0 < final < len(raw_bytes) and raw_bytes[final] & 0xC0 == 0x80:
            final -= 1
        moved_to = os.fsdecode(raw_bytes[:final])
        try:
            os.stat(moved_to, dir_fd=dfd, follow_symlinks=False)
            continue
        except FileNotFoundError:
            pass
        os.rename(name, moved_to, src_dir_fd=dfd, dst_dir_fd=dfd)
        _say(f"[warn ] {shown}: link or non-folder entry, set aside as {moved_to} (check it).",
              file=sys.stderr)
        return True
    return _refused(shown, Refusal("no free name to set it aside"))


def _set_aside_in(dfd: int, name: str, shown: str, files: bool = False) -> bool:
    """Sets NAME of DFD aside unless a folder (or, with FILES, a regular file); true if nothing to report, an error stops only this entry."""
    try:
        mode = _stat_entry(dfd, name).st_mode
        if stat.S_ISDIR(mode) or (files and stat.S_ISREG(mode)):
            return True
        return _set_aside(dfd, name, shown)
    except FileNotFoundError:
        return True
    except OSError as e:
        return _refused(shown, e)


def _set_aside_snapshots(dfd: int, name: str, shown: str) -> bool:
    """Sets aside what is neither a file nor a folder in an account's snapshot folder; true if nothing to report."""
    try:
        nfd = os.open(name, os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=dfd)
    except OSError:
        return True
    try:
        all_ok = True
        for n in _names(nfd):
            if not n.startswith(".ecarte-"):
                all_ok = _set_aside_in(nfd, n, os.path.join(shown, n), files=True) and all_ok
        return all_ok
    except OSError as e:
        return _refused(shown, e)
    finally:
        os.close(nfd)


def set_aside(args: list[str]) -> bool:
    """Sets aside non-folder entries of the sandboxes root, _snapshots, work and .elpis-agent, and odd snapshot entries, never followed; true if nothing to report."""
    root = _clean(args[0])
    try:
        sfd = open_folder(root)
    except FileNotFoundError:
        return True
    except (Refusal, OSError) as e:
        return _refused(root, e)
    try:
        all_ok = True
        for name in _names(sfd):
            if name.startswith(".ecarte-"):
                continue
            shown = os.path.join(root, name)
            if not _set_aside_in(sfd, name, shown):
                all_ok = False
                continue
            below = ("work", ".elpis-agent")
            if name == "_snapshots":
                below = None
            elif name.startswith(".") and not name.startswith(".supprime-"):
                continue
            try:
                afd = os.open(name, os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=sfd)
            except FileNotFoundError:
                continue
            except OSError as e:
                all_ok = _refused(shown, e) and all_ok
                continue
            try:
                names = [n for n in _names(afd) if not n.startswith(".ecarte-")] if below is None else list(below)
                for n in names:
                    all_ok = _set_aside_in(afd, n, os.path.join(shown, n)) and all_ok
                    if below is None:
                        all_ok = _set_aside_snapshots(afd, n, os.path.join(shown, n)) and all_ok
            except OSError as e:
                all_ok = _refused(shown, e) and all_ok
            finally:
                os.close(afd)
        return all_ok
    finally:
        os.close(sfd)


def remove(args: list[str]) -> bool:
    folder_, *names = args
    try:
        dfd = open_folder(_clean(folder_), strict=False)
    except FileNotFoundError:
        return True
    except (Refusal, OSError) as e:
        return _refused(folder_, e)
    try:
        for name in names:
            with contextlib.suppress(FileNotFoundError, IsADirectoryError):
                os.unlink(name, dir_fd=dfd)
        return True
    finally:
        os.close(dfd)


def check_safe(args: list[str]) -> bool:
    path, *rest = args
    o = _options(rest, {"--proprio"})
    expected = _uids(",".join(o.get("--proprio", []))) if "--proprio" in o else None
    head, name = os.path.split(_clean(path))
    try:
        dfd = open_folder(head)
    except (Refusal, OSError) as e:
        return _refused(path, e)
    try:
        try:
            st = os.stat(name, dir_fd=dfd, follow_symlinks=False)
        except FileNotFoundError:
            return True
        if service_writable(os.fstat(dfd)) and not os.fstat(dfd).st_mode & stat.S_ISVTX:
            return _refused(path, Refusal(f"{head} can be changed by a service account"))
        if not stat.S_ISREG(st.st_mode) or st.st_nlink != 1 or service_writable(st) \
                or (expected is not None and st.st_uid not in expected):
            return _refused(path, Refusal("link, special file, several links, unexpected account or can be changed by a "
                                        "service account"))
        return True
    finally:
        os.close(dfd)


# Safe text: printable ASCII (tab and newlines included), then one non-C1 UTF-8 character at a time (no repeated alternation).
SAFE_ASCII = re.compile(rb"[\t\n\r\x20-\x7e]+")
SAFE_UTF8 = re.compile(rb"\xc2[\xa0-\xbf]|[\xc3-\xdf][\x80-\xbf]|\xe0[\xa0-\xbf][\x80-\xbf]|[\xe1-\xec\xee\xef][\x80-\xbf]{2}"
                      rb"|\xed[\x80-\x9f][\x80-\xbf]|\xf0[\x90-\xbf][\x80-\xbf]{2}|[\xf1-\xf3][\x80-\xbf]{3}|\xf4[\x80-\x8f][\x80-\xbf]{2}")


def safe_end(d: bytes, i: int) -> int:
    """End of the run of safe text starting at I (I if there is none)."""
    while m := SAFE_ASCII.match(d, i) or SAFE_UTF8.match(d, i):
        i = m.end()
    return i

UTF8_START = re.compile(rb"[\xc2-\xdf]|[\xe0-\xef][\x80-\xbf]?|[\xf0-\xf4][\x80-\xbf]{0,2}")
SGR = re.compile(rb"\x1b\[[0-9;]*m")


class Filter:
    """An account's stream to root's terminal or log in one pass (nothing removed can rejoin); state kept across chunks."""

    def __init__(self, tui: bool = False) -> None:
        self.tui, self.state, self.seq, self.eight_bit, self.rest = tui, "text", bytearray(), False, b""

    def __call__(self, data: bytes, final: bool = False) -> bytes:
        d, self.rest = self.rest + data, b""
        out, i, n = bytearray(), 0, len(d)
        while i < n:
            c = d[i]
            if self.state == "text":
                j = safe_end(d, i)
                if j > i:
                    out += d[i:j]
                    i = j
                elif not final and n - i < 4 and UTF8_START.fullmatch(d, i):
                    self.rest = d[i:]
                    break
                elif c == 0x1B:
                    self.state, i = "esc", i + 1
                elif c == 0xC2 and i + 1 < n and 0x80 <= d[i + 1] <= 0x9F:
                    self._c1(d[i + 1], out)
                    i += 2
                elif 0x80 <= c <= 0x9F:
                    self._c1(c, out)
                    i += 1
                else:
                    out += bytes([c]) if self.tui and c in (0x07, 0x08) else b"?"
                    i += 1
            elif self.state == "esc":
                if c == 0x5B:
                    self.state, self.seq, self.eight_bit, i = "csi", bytearray(b"\x1b["), False, i + 1
                elif c in b"]P_^X":
                    self.state, i = "string", i + 1
                elif 0x20 <= c <= 0x2F:
                    self.state, self.seq, i = "inter", bytearray(b"\x1b" + bytes([c])), i + 1
                elif 0x30 <= c <= 0x7E:
                    if self.tui and c != 0x5A:
                        out += b"\x1b" + bytes([c])
                    self.state, i = "text", i + 1
                else:
                    self.state = "text"
            elif self.state == "inter":
                if 0x20 <= c <= 0x2F and len(self.seq) < 8:
                    self.seq.append(c)
                    i += 1
                else:
                    if 0x30 <= c <= 0x7E:
                        if self.tui:
                            out += self.seq + bytes([c])
                        i += 1
                    self.state = "text"
            elif self.state == "csi":
                if 0x20 <= c <= 0x3F and len(self.seq) < 64:
                    self.seq.append(c)
                    i += 1
                else:
                    if 0x40 <= c <= 0x7E:
                        self.seq.append(c)
                        if not self.eight_bit and (self.tui or SGR.fullmatch(self.seq)):
                            out += self.seq
                        i += 1
                    self.state = "text"
            elif self.state == "string":
                if c in (0x07, 0x9C):
                    self.state, i = "text", i + 1
                elif c == 0x1B:
                    self.state, i = "string_esc", i + 1
                elif c == 0x0A:
                    self.state = "text"
                elif c == 0xC2 and i + 1 < n and d[i + 1] == 0x9C:
                    self.state, i = "text", i + 2
                elif c == 0xC2 and i + 1 >= n and not final:
                    self.rest = d[i:]
                    break
                else:
                    i += 1
            else:
                self.state = "text" if c == 0x5C else "esc"
                i += c == 0x5C
        if final:
            out += b"?" * len(self.rest)
            self.rest, self.state = b"", "text"
        return bytes(out)

    def _c1(self, c: int, out: bytearray) -> None:
        if c == 0x9B:
            self.state, self.seq, self.eight_bit = "csi", bytearray(b"\x1b["), True
        elif c in (0x90, 0x98, 0x9D, 0x9E, 0x9F):
            self.state = "string"
        else:
            out += b"?"


def _write_fd(fd: int, data: bytes) -> None:
    while data:
        data = data[os.write(fd, data):]


def filter_stream(args: list[str]) -> bool:
    """filtre [--tui]: stdin filtered to stdout chunk by chunk (a prompt without newline passes at once); Ctrl-C ignored so the stream reaches its end."""
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    f = Filter("--tui" in args)
    try:
        while d := os.read(0, 65536):
            _write_fd(1, f(d))
        _write_fd(1, f(b"", final=True))
    except BrokenPipeError:
        pass
    return True


def _open_log(path: str) -> tuple[int, os.stat_result] | None:
    """Log opened without following a link or blocking (no FIFO or device), regular file only."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError:
        return None
    st = os.fstat(fd)
    if not stat.S_ISREG(st.st_mode):
        os.close(fd)
        return None
    return fd, st


def show_logs(args: list[str]) -> bool:
    """journal [--suivre] [--lignes N] FILE...: filtered end of each log (N lines, 1 MiB at most); --suivre follows every half second."""
    follow, line_count, paths, rest = False, 50, [], list(args)
    while rest:
        a = rest.pop(0)
        if a == "--suivre":
            follow = True
        elif a == "--lignes" and rest and rest[0].isdigit():
            line_count = max(1, int(rest.pop(0)))
        else:
            paths.append(a)
    f, opened_logs, ok, last = Filter(), {}, True, None
    signal.signal(signal.SIGINT, lambda *_: sys.exit(0))
    for c in paths:
        o = _open_log(c)
        if o is None:
            _say(f"[warn ] {c}: missing, link or special file: not read.", file=sys.stderr)
            ok = False
            continue
        fd, st = o
        start = max(0, st.st_size - (1 << 20))
        text = os.pread(fd, st.st_size - start, start)
        if len(paths) > 1:
            _write_fd(1, f(f"==> {c} <==\n".encode("utf-8", "replace")))
        _write_fd(1, f(b"".join(text.splitlines(keepends=True)[-line_count:])))
        opened_logs[c], last = [fd, st.st_ino, start + len(text)], c
    while follow:
        time.sleep(0.5)
        for c in paths:
            o = opened_logs.get(c)
            try:
                seen = os.lstat(c)
            except OSError:
                continue
            if o is None or seen.st_ino != o[1]:
                if o is not None:
                    os.close(o[0])
                n = _open_log(c)
                if n is None:
                    opened_logs.pop(c, None)
                    continue
                o = opened_logs[c] = [n[0], n[1].st_ino, 0]
            size = os.fstat(o[0]).st_size
            if size < o[2]:
                o[2] = 0
            if size > o[2]:
                text = os.pread(o[0], min(size - o[2], 1 << 20), o[2])
                o[2] += len(text)
                if len(paths) > 1 and last != c:
                    _write_fd(1, f(f"\n==> {c} <==\n".encode("utf-8", "replace")))
                _write_fd(1, f(text))
                last = c
    return ok


def pid(args: list[str]) -> bool:
    """pid FOLDER NAME: process number written by a service, read without following a link or blocking, digits only."""
    try:
        dfd = open_folder(_clean(args[0]), strict=False)
        try:
            fd = os.open(args[1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dfd)
        finally:
            os.close(dfd)
        with os.fdopen(fd, "rb") as f:
            if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
                return False
            text = f.read(33).decode("ascii", "replace").strip()
    except (Refusal, OSError):
        return False
    if not re.fullmatch(r"[0-9]{1,9}", text):
        return False
    print(text)
    return True


def db_password(args: list[str]) -> bool:
    """mdp-base FOLDER NAME OWNER [--admis ACCOUNT]...: local database password read and checked by descriptor, or created (0600, OWNER)."""
    folder_, name, owner = args[0], args[1], args[2]
    opts = _options(args[3:], {"--admis"})
    path = os.path.join(folder_, name)
    try:
        dfd = open_folder(_clean(folder_), strict=False)
    except (Refusal, OSError) as e:
        return _refused(folder_, e)
    try:
        allowed = {0} | _uids(" ".join([owner, *opts.get("--admis", [])]))
        try:
            fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dfd)
        except FileNotFoundError:
            text = ""
        except OSError as e:
            return _refused(path, Refusal(f"symbolic link or special file ({e.strerror})"))
        else:
            with os.fdopen(fd, "rb") as f:
                st = os.fstat(f.fileno())
                if not stat.S_ISREG(st.st_mode) or st.st_nlink != 1 or st.st_uid not in allowed:
                    return _refused(path, Refusal("special file, several links or unexpected owner"))
                text = f.read(4096).decode("ascii", "replace").strip()
        if text:
            if not DB_PASSWORD.fullmatch(text):
                return _refused(path, Refusal("invalid content (48 hexadecimal digits expected; remove it to generate a new one)"))
            print(text)
            return True
        text = secrets.token_hex(24)
        tmp = f".{name}.{secrets.token_hex(8)}"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=dfd)
        try:
            with os.fdopen(fd, "w", encoding="ascii") as f:
                f.write(text + "\n")
                f.flush()
                if IS_ROOT:
                    account = pwd.getpwnam(owner)
                    os.fchown(f.fileno(), account.pw_uid, account.pw_gid)
                os.fsync(f.fileno())
            os.replace(tmp, name, src_dir_fd=dfd, dst_dir_fd=dfd)
        except BaseException:
            with contextlib.suppress(OSError):
                os.unlink(tmp, dir_fd=dfd)
            raise
        print(text)
        return True
    finally:
        os.close(dfd)


if __name__ == "__main__":
    commands = {"arbre": (tree, 4), "dossier": (folder, 4), "fichiers": (files, 5), "secret": (secret, 2),
                 "ranger": (store_secrets, 1), "retirer": (remove, 1), "sur": (check_safe, 1),
                 "pid": (pid, 2), "mdp-base": (db_password, 3), "filtre": (filter_stream, 0), "journal": (show_logs, 1),
                 "cle": (key, 2), "cle-rendre": (key_restore, 6), "cle-etat": (key_status, 1), "copier": (copy_file, 3),
                 "memoire": (memory, 2), "skills": (skills, 2), "ecarter": (set_aside, 1),
                 "global-skills": (global_skills, 2), "prompt-edits": (prompt_edits, 2)}
    if len(sys.argv) < 2 or sys.argv[1] not in commands or len(sys.argv) - 2 < commands[sys.argv[1]][1]:
        raise SystemExit(USAGE)
    code = commands[sys.argv[1]][0](sys.argv[2:])
    sys.exit(code if isinstance(code, int) and not isinstance(code, bool) else (0 if code else 1))
