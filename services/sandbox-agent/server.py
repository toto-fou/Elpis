#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""services/sandbox-agent/server.py — sandbox agent: runs on ``/work``, inside the account's container, what the host asks over a unix socket.

Standard library only, Python >= 3.9, run by ``python3 -I -S``; its version is the fingerprint of this file
and the host relaunches an agent of another version. It has no more rights than the container processes, so it
does not check who calls. Paths are relative to ``/work`` (prefix accepted), UTF-8; "..", other absolute paths
and NUL are refused. Links are followed while they stay under the root (else ``outside_root``); ``remove``,
``rename`` and ``copy`` treat the last component as itself.

API — JSON bodies and replies, errors ``{"error": code, "message": …}``; request bodies by Content-Length only:

  GET  /v1/hello
  POST /v1/stat   {"paths": [...], "hash": bool, "hash_max": n}
                  → {"entries": [...]}; a failed entry: kind "error"; kind "other" (special file):
                  "special" = fifo, socket, char_device or block_device (never opened)
  GET  /v1/read   ?path= &offset= &length= &max= &expect_size= &expect_mtime_ns=
                  &expect_ino=  → bytes, header X-Elpis-Stat
  POST /v1/list   {"path", "depth", "max_entries", "hidden", "prune": [patterns],
                   "exclude": [patterns], "deadline_s", "name_contains", "kinds": [kinds],
                   "name_glob"}  → NDJSON {"path", "kind", "size", "mtime_ns", "mode"
                   [, "special"]}, last line {"done": true, …}
  POST /v1/tree   {"paths", "known": {path: mtime_ns}, "hidden", "budget", "max_dir",
                   "deadline_s"} → NDJSON {"dir", "mtime_ns", "entries": [[name, kind]],
                   "truncated"} or {"gone": path}, last line {"done": true}
  POST /v1/grep   {"paths": [...], "needle", "ignore_case", "max_file_bytes",
                   "max_hits", "files_only", "width", "deadline_s", "regex",
                   "context", "max_line"} → NDJSON {"file", "line", "col", "text"
                   [, "match_start", "match_end"]}, last line {"done": true, …}
  PUT  /v1/write  ?path= &mode= &parents=1 &if_absent=1 &if_sha256= &if_mtime_ns=
                  (body = content)  → {"size", "sha256", "mtime_ns", "created"}
  PUT  /v1/append ?path= &parents=1 &truncate=1 (body = chunk) → {"size"}
  POST /v1/fsop   {"op": "mkdir|remove|rename|copy|chmod|clear|du", ...}
  POST /v1/readmany {"paths": [...], "max_file", "max_total"} → NDJSON
                  {"path", "b64"} or {"path", "skip": code}, in order, stopped
                  before exceeding max_total; last line {"done": true}
  POST /v1/changes/begin {"skip": [names], "max_entries", "deadline_s", "all_kinds"}
                  → {"id", "complete", "files"} (snapshot before a command;
                  all_kinds: links and special files too, never followed)
  POST /v1/changes/end {"id", "max_files", "max_bytes", "max_file"} → NDJSON
                  {"path", "change", "before", "after"} ({"b64"} or {"state"});
                  link or special file (all_kinds): also "kind", and
                  before/after = {"kind"[, "target"]} or {"state": "absent"};
                  last line {"done": true, "total", "complete"}
  POST /v1/git    {"cwd", "args": [...], "timeout_s", "max_out", "env": {…},
                   "relay": {"socket", "ticket", "origin"}}
                  → {"returncode", "stdout", "stderr", "truncated", "timed_out",
                  "duration_ms"}; hardened git (_GIT_CONFIG), UTF-8 output
                  (invalid bytes replaced); "relay": network through the host
                  relay for the time of the command (see _Relay)
  POST /v1/archive {"paths": [...], "base", "prefix", "format": "zip|tgz|raw",
                   "dirs", "walk", "strict", "max_bytes", "max_files", "deadline_s"}
                  → frames (kind byte, 4-byte length, body): J
                  {"start", "files", "dirs", "bytes", "truncated"}, then D (archive
                  bytes) and J {"progress"}; in ``raw``, J {"entry", "kind",
                  "size", "mtime_ns", "mode"} before the bytes of each file;
                  last frame J {"done", "files", "bytes", "skipped", …} or
                  {"error"}. ``strict``: past the bounds, 413 before any byte.
  PUT  /v1/extract ?path= &keep= &leave= &max_bytes= &max_file= &max_members=
                  (body = tar archive, gzip or not) → {"files", "dirs", "bytes",
                  "omitted", "conflicts"}: the content of path is replaced
  POST /v1/jobs/start {"id", "command", "cwd", "env", "label", "wake_on", "chain_depth"}
                  → {"id", "pid", "state", "log", "started_at", "wake_on"}: background
                  job (``bash -c`` in a new session, output in .bg/job-<id>.log,
                  code in .bg/job-<id>.exit); optional chain_depth (depth of the turn
                  that launches it) kept in its record and written in each of its
                  events; 409 job_exists, 403 outside_root, 400 bad_request, 429 too_many_jobs
  POST /v1/jobs/kill {"id", "signal": "TERM|KILL|INT", "grace_s", "by", "purge"}
                  → {"id", "killed_pids", "state", "exit_code", "signal"}: group and
                  processes marked ELPIS_JOB_ID; 409 job_not_running
  GET  /v1/jobs/status ?id=  → {"jobs": [{"id", "state", "pid", "alive", "runtime_s",
                  "log_bytes", "log_lines", "last_line", "wake_on", "fired",
                  "exit_code", "signal", "started_at", "ended_at", "disarmed"}]} (without
                  id: all); disarmed: removed regexes, [{"spec", "reason"}]
  GET  /v1/jobs/list  → same shape, unknown .bg/ records included
  POST /v1/jobs/watch {"since_seq", "wait_s"} → NDJSON: {"tick"} at least every
                  2 s, events with seq > since_seq (jobs-events.ndjson),
                  last line {"done", "last_seq", "running", "reset"}
  GET  /v1/ports  → {"ports": [{"port", "name"}]}: TCP servers listening in the container
  CONNECT localhost:PORT → 200 then raw bytes, both ways: a server of the container, its
                  loopback included; 502 no_server, 503 busy
  POST /v1/shutdown {"if_version": v}

Header ``X-Elpis-Passive: 1``: a host request that does not count as sandbox
activity (periodic polling of the editor, job watch).

Integers taken from ``stat`` that can pass 2^53 (``size``, ``mtime_ns``, ``ino``,
and the ``bytes`` total of ``du``) travel as decimal text, so no JSON reader
rounds them; counts bounded by the request stay JSON numbers.
"""
from __future__ import annotations

import argparse
import base64
import collections
import contextlib
import errno
import fcntl
import fnmatch
import gzip
import hashlib
import io
import itertools
import json
import logging
import math
import os
import re
import secrets
import select
import shutil
import signal
import socket
import socketserver
import stat
import subprocess
import sys
import tarfile
import threading
import time
import zipfile
import zlib
from collections import deque
from http.server import BaseHTTPRequestHandler
from typing import Any, Dict, Iterable, Iterator, Optional, Tuple
from urllib.parse import parse_qs, urlsplit

_log = logging.getLogger("elpis.agent")

with open(__file__, "rb") as _f:
    VERSION = hashlib.sha256(_f.read()).hexdigest()[:16]

_BLOCK = 1 << 20                      # read/write in 1 MiB blocks
_MAX_JSON = 4 << 20                  # JSON body of a request
_MAX_READ = 64 << 20              # read without an explicit "max"
_MAX_WRITE = 1 << 30              # write without an explicit "max"
_FILE_MODE, _DIR_MODE = 0o644, 0o755   # modes of created entries, whatever the umask
_ACTIVITY_S = 10                     # mtime of the root = activity (idle GC)
_SNAPSHOT_KEEP = 512 * 1024           # snapshot: content kept per file
_SNAPSHOT_CACHE = 24 << 20             # snapshot: content kept in total
_SNAPSHOTS_OPEN = 16                # snapshots open at the same time
_SNAPSHOT_TTL_S = 3600               # a snapshot never closed is forgotten
_SNAPSHOT_TARGET = 256                 # snapshot: link text kept (beyond: its start and a digest)
_DEPTH_MAX = 4096               # list: depth (beyond that, PATH_MAX)
_TICK_S = 2.0                       # NDJSON stream: a sign of life at least every 2 s
_GREP_BATCH = 256 << 10                # regex grep: lines sent to the searcher per request
_GREP_COMPILE_S = 10.0               # regex grep: compilation in the searcher
_PROGRESS_S = 0.5                     # archive: progress at least every 0.5 s
_OMITTED_DETAILED = 100                # archive: omitted entries detailed in the summary
_OMITTED_BYTES = 64 << 10              # archive: their weight as JSON (bounded end frame)
_SMALL_FRAME = 64 << 10             # archive: frame written in one piece (beyond, the body is sent without a copy)
_SAMPLE = 64 << 10              # zip: head of a larger member, tried at level 1
_STORED_RATIO = 0.95                 # zip: a head gaining less than 5 % means a stored member (the backup rule)
_ZIP_LEVEL = 1                      # zip: interactive download, ×2.6 faster on code for +18 % size
_TAR_HEADER_MAX = 1 << 20            # extraction: pax header or GNU long name
_TEMP_STALE_S = 3600           # extraction: temporary folder of a dead agent, removed
_UNKNOWN, _TOO_BIG = object(), object()
StatKey = Tuple[int, int, int]           # (mtime_ns, size, inode)


class Refusal(Exception):
    """Refused request: HTTP status, stable code, message, extra data."""

    def __init__(self, statut: int, code: str, message: str = "", **extra: Any) -> None:
        super().__init__(message or code)
        self.statut, self.code, self.message, self.extra = statut, code, message or code, extra


_ERRNO = {errno.ENOENT: (404, "not_found"), errno.EACCES: (403, "denied"),
          errno.EPERM: (403, "denied"), errno.EROFS: (403, "read_only"),
          errno.EEXIST: (409, "exists"), errno.EISDIR: (409, "is_dir"),
          errno.ENOTDIR: (409, "not_dir"), errno.ENOTEMPTY: (409, "not_empty"),
          errno.ELOOP: (409, "loop"), errno.EXDEV: (409, "cross_device"),
          errno.EINVAL: (400, "invalid"), errno.ENAMETOOLONG: (400, "name_too_long"),
          errno.ENOSPC: (507, "no_space"), errno.EDQUOT: (507, "no_space"),
          errno.ENXIO: (409, "not_file"), errno.ESTALE: (409, "changed")}


def _os_refusal(e: OSError) -> Refusal:
    statut, code = _ERRNO.get(e.errno or 0, (500, "io_error"))
    return Refusal(statut, code, e.strerror or str(e))


def normalize(path: Any) -> str:
    """Path relative to the root (``""`` is the root); refuses "..", an absolute path outside ``/work``, NUL and non UTF-8."""
    if path is None:
        return ""
    if not isinstance(path, str):
        raise Refusal(400, "bad_path", "path: string expected")
    if "\x00" in path:
        raise Refusal(400, "bad_path", "NUL character in the path")
    try:
        path.encode("utf-8")
    except UnicodeEncodeError:
        raise Refusal(400, "bad_path", "path not in UTF-8") from None
    s = path
    if s == "/work" or s.startswith("/work/"):
        s = s[5:]
    elif s.startswith("/"):
        raise Refusal(400, "bad_path", "absolute path outside /work")
    parts = [p for p in s.split("/") if p not in ("", ".")]
    if ".." in parts:
        raise Refusal(400, "bad_path", "'..' refused")
    return "/".join(parts)


def _int_param(q: Dict[str, str], key: str, default: Optional[int] = None,
            minimum: Optional[int] = 0) -> Optional[int]:
    v = q.get(key)
    if v in (None, ""):
        return default
    try:
        n = int(v)
    except ValueError:
        raise Refusal(400, "bad_request", f"{key}: integer expected") from None
    if minimum is not None and n < minimum:
        raise Refusal(400, "bad_request", f"{key}: at least {minimum}")
    return n


def _truthy(v: Any) -> bool:
    return v in (True, 1, "1", "true", "yes")


def _mode(v: Any) -> int:
    """Requested mode: integer or octal string (``"644"``); never a setuid, setgid or sticky bit."""
    if isinstance(v, bool):
        raise Refusal(400, "bad_request", "mode: integer or octal string")
    try:
        n = v if isinstance(v, int) else int(str(v), 8)
    except ValueError:
        raise Refusal(400, "bad_request", "mode: integer or octal string") from None
    return n & 0o777


def _temp_name(folder: str) -> str:
    """Short whatever the final name is (a long name would raise ENAMETOOLONG)."""
    return os.path.join(folder, f".elpis-tmp-{secrets.token_hex(8)}")


def _overwrite(p: str, source: str, size: int) -> None:
    """Content of ``source`` written in the file ``p`` itself, its room taken first."""
    fd = os.open(p, os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(fd, "r+b") as out, open(source, "rb") as content:
        before = os.fstat(fd).st_size
        try:
            if size:
                os.posix_fallocate(fd, 0, size)
        except OSError:
            os.ftruncate(fd, before)
            raise
        shutil.copyfileobj(content, out)
        out.truncate()
        out.flush()
        os.fsync(fd)


def _sha256_fd(fd: int) -> str:
    h = hashlib.sha256()
    os.lseek(fd, 0, os.SEEK_SET)
    while True:
        b = os.read(fd, _BLOCK)
        if not b:
            return h.hexdigest()
        h.update(b)


def _sha256_path(p: str) -> str:
    fd = _open_file(p)
    try:
        return _sha256_fd(fd)
    finally:
        os.close(fd)


def _is_real_dir(p: str) -> bool:
    """Real folder (a link to a folder is not one)."""
    try:
        return stat.S_ISDIR(os.lstat(p).st_mode)
    except FileNotFoundError:
        return False


@contextlib.contextmanager
def _folder_and_fd(p: str, expected: Optional[Tuple[int, int]]) -> Iterator[Tuple[int, Any]]:
    """(descriptor, ``os.scandir``) of ``p`` opened without following a link and checked against ``expected`` (dev, ino), so a folder swapped since the walk (``ELOOP``, ``ESTALE``) is not walked; entries are relative to it."""
    fd = os.open(p, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        if expected is not None:
            seen = os.fstat(fd)
            if (seen.st_dev, seen.st_ino) != expected:
                raise OSError(errno.ESTALE, "folder replaced during the walk")
        with os.scandir(fd) as it:
            yield fd, it
    finally:
        os.close(fd)


@contextlib.contextmanager
def _folder_no_link(p: str, expected: Optional[Tuple[int, int]]) -> Iterator[Any]:
    """``_folder_and_fd`` without the descriptor."""
    with _folder_and_fd(p, expected) as (_fd, it):
        yield it


def _snapshot_target(target: str) -> str:
    """Link text for a snapshot: beyond ``_SNAPSHOT_TARGET``, its start and a digest."""
    if len(target) <= _SNAPSHOT_TARGET:
        return target
    digest = hashlib.sha256(target.encode("utf-8", "surrogateescape")).hexdigest()[:16]
    return f"{target[:_SNAPSHOT_TARGET]}…#{digest}"


def _other_state(v: Optional[Tuple[str, str]]) -> Dict[str, Any]:
    """Snapshot state of a link or special file: kind (and link text), or absent."""
    if v is None:
        return {"state": "absent"}
    if v[0] != "link":
        return {"kind": v[0]}
    return {"kind": "link", "target": v[1].encode("utf-8", "surrogateescape").decode("utf-8", "replace")}


def _open_file(p: str) -> int:
    """fd of a regular file (O_NONBLOCK: a FIFO does not block)."""
    try:
        fd = os.open(p, os.O_RDONLY | os.O_NONBLOCK | os.O_CLOEXEC)
    except OSError as e:
        raise _os_refusal(e) from None
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        raise Refusal(409, "not_file", "not a regular file")
    return fd


_TEXT_BYTES = frozenset(range(32, 127)) | {7, 8, 9, 10, 11, 12, 13, 27}


def _is_text(start: bytes) -> bool:
    """Start of a file plausible as text: no NUL, less than 30 % control bytes (same rule as the host's tools)."""
    if not start:
        return True
    if b"\x00" in start:
        return False
    others = sum(1 for b in start if b not in _TEXT_BYTES and b < 128)
    return others / len(start) < 0.30


def _text_lines(f: Any) -> Iterator[bytes]:
    """Lines of a binary file without their ends: a line ends at ``\\r\\n``,
    ``\\r`` or ``\\n``, the editor convention the host's tools number lines with."""
    for raw in f:
        if raw.endswith(b"\n"):
            raw = raw[:-2] if raw.endswith(b"\r\n") else raw[:-1]
        elif raw.endswith(b"\r"):
            raw = raw[:-1]
        if b"\r" in raw:
            yield from raw.split(b"\r")
        else:
            yield raw


def _kind(mode: int) -> str:
    if stat.S_ISREG(mode):
        return "file"
    if stat.S_ISDIR(mode):
        return "dir"
    if stat.S_ISLNK(mode):
        return "link"
    return "other"


_SPECIAL_KINDS = {stat.S_IFIFO: "fifo", stat.S_IFSOCK: "socket", stat.S_IFCHR: "char_device",
             stat.S_IFBLK: "block_device"}


def _special(mode: int) -> Optional[str]:
    """Exact kind of a special file, read from ``S_IFMT`` (never opened); ``None`` otherwise."""
    return _SPECIAL_KINDS.get(stat.S_IFMT(mode))


def _make_dir(p: str, parents: bool = True) -> None:
    """Creates ``p`` and its missing parents; each folder created gets ``_DIR_MODE``, whatever the process umask."""
    missing = []
    d = p
    while parents and not os.path.isdir(d):
        missing.append(d)
        upper = os.path.dirname(d)
        if upper == d:
            break
        d = upper
    for d in reversed(missing or [p]):
        try:
            os.mkdir(d, _DIR_MODE)
        except FileExistsError:
            if parents:
                continue
            raise
        os.chmod(d, _DIR_MODE)
    if not os.path.isdir(p):
        raise FileExistsError(errno.EEXIST, "not a folder", p)


def _copy_entry(src: str, dst: str) -> None:
    """Like ``cp -a`` for a non-folder, non-link entry: regular file copied, FIFO and socket recreated, device skipped (no node created in /work)."""
    st = os.lstat(src)
    if stat.S_ISREG(st.st_mode):
        shutil.copy2(src, dst)
    elif stat.S_ISFIFO(st.st_mode) or stat.S_ISSOCK(st.st_mode):
        os.mknod(dst, stat.S_IFMT(st.st_mode) | stat.S_IMODE(st.st_mode))
        os.utime(dst, ns=(st.st_atime_ns, st.st_mtime_ns), follow_symlinks=False)


def _delete(p: str) -> None:
    """Deletes ``p``: a folder recursively, a link as itself."""
    if _is_real_dir(p):
        shutil.rmtree(p)                                 # follows no link
    else:
        os.unlink(p)


def _delete_insistently(p: str) -> None:
    """``_delete``, then a second try after making the tree's folders writable (read-only caches): the container owns them."""
    try:
        _delete(p)
        return
    except PermissionError:
        if not _is_real_dir(p):
            raise
    stack = [p]
    while stack:                                          # rights restored BEFORE
        folder = stack.pop()                             # going down (a 0300 folder)
        try:
            st = os.lstat(folder)
            if not stat.S_ISDIR(st.st_mode):
                continue
            os.chmod(folder, stat.S_IMODE(st.st_mode) | stat.S_IRWXU)
            with os.scandir(folder) as it:
                stack.extend(e.path for e in it if e.is_dir(follow_symlinks=False))
        except OSError:
            continue
    _delete(p)


def _free_name(folder: str, name: str, suffix: str) -> str:
    """``folder/name.suffix-<hex>``: a name not taken yet, under the 255-byte limit (the original name is shortened)."""
    end = f".{suffix}-{secrets.token_hex(4)}"
    base = name.encode("utf-8", "surrogateescape")[:255 - len(end.encode())]
    return os.path.join(folder, base.decode("utf-8", "ignore") + end)


def _plain_name(v: Any) -> str:
    """An entry name (a single component), or ``""``."""
    name = normalize(v or "")
    if "/" in name:
        raise Refusal(400, "bad_path", "a name without '/' expected")
    return name


# ── archives ───────────────────────────────────────────────────────────────
class _Output:
    """Chunked HTTP reply in frames: ``D`` (archive bytes, 1 MiB blocks) or ``J`` (JSON object); 1-byte kind, 4-byte big-endian length, body."""

    def __init__(self, wfile: Any) -> None:
        self._w = wfile
        self._buffer = bytearray()
        self.finished = False

    def write(self, b: Any) -> int:
        # A finished reply ignores late writes (zip directory, gzip trailer): after the last frame they would break the connection.
        if self.finished:
            return len(b)
        if len(b) >= _BLOCK:                               # whole block: its own frame, without a copy
            self._flush()
            self._frame(b"D", b)
            return len(b)
        self._buffer += b
        if len(self._buffer) >= _BLOCK:
            self._flush()
        return len(b)

    def flush(self) -> None:
        pass

    def close(self) -> None:                              # zipfile: nothing to close here
        pass

    def json(self, obj: Dict[str, Any]) -> None:
        self._flush()
        try:
            raw = json.dumps(obj, separators=(",", ":"), allow_nan=False).encode()
        except ValueError as e:                          # never a non-JSON literal: an error frame instead
            _log.error("[agent] frame not serialisable: %s", e)
            raw = b'{"error":"internal","message":"reply not serialisable"}'
        self._frame(b"J", raw)

    def finish(self) -> None:
        self._flush()
        self.finished = True
        self._w.write(b"0\r\n\r\n")

    def abandon(self) -> None:
        """Client gone: nothing more is written."""
        self._buffer.clear()
        self.finished = True

    def _flush(self) -> None:
        if self._buffer:
            with memoryview(self._buffer) as body:
                self._frame(b"D", body)
            self._buffer.clear()

    def _frame(self, kind: bytes, body: Any) -> None:
        if self.finished:                                # see ``write``
            return
        n = len(body)
        head = b"%x\r\n%s%s" % (n + 5, kind, n.to_bytes(4, "big"))
        if n <= _SMALL_FRAME:                           # one write: one system call per small frame
            self._w.write(head + body + b"\r\n")
            return
        self._w.write(head)
        self._w.write(body)
        self._w.write(b"\r\n")


def _copy(fd: int, dest: Any, size: int) -> Tuple[int, Optional[str]]:
    """At most ``size`` bytes of ``fd`` into ``dest``: (count, ``None`` or a code, ``changed`` for a file cut short); a read error stops only this file."""
    n = 0
    while n < size:
        try:
            b = os.read(fd, min(_BLOCK, size - n))
        except OSError as e:
            return n, _os_refusal(e).code
        if not b:
            return n, "changed"
        dest.write(b)
        n += len(b)
    return n, None


class _Exact(io.RawIOBase):
    """Exactly ``size`` bytes of ``fd`` (the tar header is written): a file cut short is padded with NULs (``complete`` false)."""

    def __init__(self, fd: int, size: int) -> None:
        self._fd, self._remaining = fd, size
        self.error_code: Optional[str] = None

    @property
    def complete(self) -> bool:
        return self.error_code is None

    def readable(self) -> bool:
        return True

    def readinto(self, b: Any) -> int:
        n, got = min(len(b), self._remaining), 0         # always n bytes: tarfile
        while got < n and self.complete:              # refuses a short read
            try:
                chunk = os.read(self._fd, n - got)
            except OSError as e:                     # the entry is padded,
                self.error_code = _os_refusal(e).code      # the archive goes on
                break
            if not chunk:
                self.error_code = "changed"
                break
            b[got:got + len(chunk)] = chunk
            got += len(chunk)
        b[got:n] = bytes(n - got)
        self._remaining -= n
        return n


def _offset(t: float, offsets: Optional[list]) -> Optional[int]:
    """HOST local time offset at ``t``: ``offsets`` = [[bound, seconds], …], valid BEFORE its bound, last bound ``None``."""
    if not offsets:
        return None
    for bound, sec in offsets:
        if bound is None or t < bound:
            return int(sec)
    return int(offsets[-1][1])


def _zip_date(t: float, offsets: Optional[list] = None) -> Tuple[int, int, int, int, int, int]:
    """Date of a zip entry, clamped to 1980-2107, in the HOST's local time: zip stores no time zone and the container is in UTC."""
    try:
        sec = _offset(t, offsets)
        raw = time.gmtime(t + sec)[:6] if sec is not None else time.localtime(t)[:6]
    except (OverflowError, ValueError, OSError):         # date out of range
        raw = (2107, 12, 31, 23, 59, 58) if t > 0 else (1980, 1, 1, 0, 0, 0)
    a, mo, j, h, mi, s = min(max(raw, (1980, 1, 1, 0, 0, 0)), (2107, 12, 31, 23, 59, 58))
    return a, mo, j, h, mi, s


# Deflate level of a member: public attribute since Python 3.13, private before (the image runs 3.11).
_LEVEL_ATTR = "compress_level" if hasattr(zipfile.ZipInfo("x"), "compress_level") else "_compresslevel"


def _incompressible(fd: int) -> bool:
    """Head deflated at level 1 gaining less than 5 % (images, videos, archives), like ``zip-disque.ts``; read without moving."""
    try:
        e = os.pread(fd, _SAMPLE, 0)
    except OSError:                                      # the error will show at copy time, member by member
        return False
    return len(e) == _SAMPLE and len(zlib.compress(e, 1)) >= _SAMPLE * _STORED_RATIO


class _Zip:
    def __init__(self, output: _Output, offsets: Optional[list] = None) -> None:
        self._zf = zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED)
        self._offsets = offsets

    def folder(self, name: str, st: os.stat_result) -> None:
        zi = zipfile.ZipInfo(name + "/", _zip_date(st.st_mtime, self._offsets))
        zi.external_attr = (stat.S_IFDIR | stat.S_IMODE(st.st_mode)) << 16 | 0x10
        self._zf.writestr(zi, b"")

    def file(self, name: str, st: os.stat_result, fd: int) -> Tuple[int, Optional[str]]:
        """Member stored if its head does not compress, deflated at level 1 otherwise."""
        zi = zipfile.ZipInfo(name, _zip_date(st.st_mtime, self._offsets))
        zi.external_attr = (st.st_mode & 0xFFFF) << 16
        if st.st_size > _SAMPLE and _incompressible(fd):
            zi.compress_type = zipfile.ZIP_STORED
        else:
            zi.compress_type = zipfile.ZIP_DEFLATED
            setattr(zi, _LEVEL_ATTR, _ZIP_LEVEL)
        with self._zf.open(zi, "w", force_zip64=st.st_size >= zipfile.ZIP64_LIMIT) as w:
            return _copy(fd, w, st.st_size)

    def close(self) -> None:
        self._zf.close()


class _Tar:
    def __init__(self, output: _Output, offsets: Optional[list] = None) -> None:
        self._gz = gzip.GzipFile(fileobj=output, mode="wb", compresslevel=6)
        self._tf = tarfile.open(fileobj=self._gz, mode="w|",   # noqa: SIM115 — closed by close()
                                format=tarfile.PAX_FORMAT)

    def _info(self, name: str, st: os.stat_result) -> tarfile.TarInfo:
        ti = tarfile.TarInfo(name)
        ti.mode, ti.mtime = stat.S_IMODE(st.st_mode), int(st.st_mtime)
        return ti

    def folder(self, name: str, st: os.stat_result) -> None:
        ti = self._info(name, st)
        ti.type = tarfile.DIRTYPE
        self._tf.addfile(ti)

    def file(self, name: str, st: os.stat_result, fd: int) -> Tuple[int, Optional[str]]:
        ti = self._info(name, st)
        ti.size = st.st_size
        src = _Exact(fd, st.st_size)
        self._tf.addfile(ti, src)
        return st.st_size, src.error_code

    def close(self) -> None:
        self._tf.close()
        self._gz.close()


class _Raw:
    """Each entry is a ``J {"entry"}`` frame then the file bytes; a partly read file gets ``J {"incomplete", "code"}`` ("error" would mean the whole archive failed)."""

    def __init__(self, output: _Output, offsets: Optional[list] = None) -> None:
        self._s = output

    def _entry(self, name: str, kind: str, st: os.stat_result) -> None:
        self._s.json({"entry": name, "kind": kind, "size": str(st.st_size if kind == "file" else 0),
                      "mtime_ns": str(st.st_mtime_ns), "mode": stat.S_IMODE(st.st_mode)})

    def folder(self, name: str, st: os.stat_result) -> None:
        self._entry(name, "dir", st)

    def file(self, name: str, st: os.stat_result, fd: int) -> Tuple[int, Optional[str]]:
        self._entry(name, "file", st)
        n, error_code = _copy(fd, self._s, st.st_size)
        if error_code:
            self._s.json({"incomplete": name, "code": error_code, "bytes": n})
        return n, error_code

    def close(self) -> None:
        pass


_FORMATS: Dict[str, Any] = {"zip": _Zip, "tgz": _Tar, "raw": _Raw}


def _archive_args(d: Dict[str, Any]) -> Dict[str, Any]:
    paths = d.get("paths", [""])
    if not isinstance(paths, list) or not paths or len(paths) > 10000:
        raise Refusal(400, "bad_request", "paths: list of 1 to 10,000 paths")
    kind = d.get("format") or "zip"
    if kind not in _FORMATS:
        raise Refusal(400, "bad_request", f"unknown format: {kind!r}")
    prefix = normalize(d.get("prefix") or "")
    return {"paths": paths, "base": normalize(d.get("base") or ""),
            "prefix": prefix + "/" if prefix else "", "format": kind,
            "dirs": _truthy(d.get("dirs")), "walk": _truthy(d.get("walk", True)),
            "strict": _truthy(d.get("strict", True)),
            "max_bytes": max(0, int(d.get("max_bytes") or 1 << 30)),
            "max_files": max(0, int(d.get("max_files") or 20000)),
            "deadline_s": max(0.1, min(float(d.get("deadline_s") or 30), 300.0)),
            "utc_offsets": _valid_offsets(d.get("utc_offsets"))}


def _valid_offsets(v: Any) -> Optional[list]:
    """Host time offset table, or ``None`` (container time)."""
    if not isinstance(v, list) or not 0 < len(v) <= 256:
        return None
    result = []
    for x in v:
        if (not isinstance(x, list) or len(x) != 2 or isinstance(x[1], bool)
                or not isinstance(x[1], int) or abs(x[1]) > 86400
                or not (x[0] is None or isinstance(x[0], int) and not isinstance(x[0], bool))):
            return None
        result.append([x[0], x[1]])
    return result if result[-1][0] is None else None


class _BoundedInfo(tarfile.TarInfo):
    """Extended headers (pax, GNU long names) bounded BEFORE being read: ``tarfile`` keeps them whole in memory."""

    def _count(self, tf: Any, what: str) -> None:
        # Bounded per header AND in total: many global headers would pile up in memory.
        total = getattr(tf, "_elpis_entetes", 0) + self.size
        tf._elpis_entetes = total
        if self.size > _TAR_HEADER_MAX or total > 4 * _TAR_HEADER_MAX:
            raise tarfile.HeaderError(f"{what} too large")

    def _proc_pax(self, tf: Any) -> Any:
        self._count(tf, "pax header")
        return super()._proc_pax(tf)                     # type: ignore[misc]

    def _proc_gnulong(self, tf: Any) -> Any:
        self._count(tf, "nom long")
        return super()._proc_gnulong(tf)                 # type: ignore[misc]

    # "Sparse" files (GNU or pax) are refused: their map is not bounded.
    def _proc_sparse(self, tf: Any) -> Any:
        raise tarfile.HeaderError("sparse file refused")

    def _proc_gnusparse_00(self, *a: Any) -> Any:
        raise tarfile.HeaderError("sparse file refused")

    def _proc_gnusparse_01(self, *a: Any) -> Any:
        raise tarfile.HeaderError("sparse file refused")

    def _proc_gnusparse_10(self, *a: Any) -> Any:
        raise tarfile.HeaderError("sparse file refused")


def _remove_stale_temps(folder: str) -> None:
    """``.elpis-tmp-*`` older than an hour left in ``folder`` by an agent that died while extracting."""
    limit = time.time() - _TEMP_STALE_S
    with contextlib.suppress(OSError), os.scandir(folder) as it:
        stale = [e.path for e in it if e.name.startswith(".elpis-tmp-")
                 and e.is_dir(follow_symlinks=False)
                 and e.stat(follow_symlinks=False).st_mtime < limit]
    for p in stale:
        with contextlib.suppress(OSError):
            _delete_insistently(p)


class _Reader(io.RawIOBase):
    """The request body blocks, read as a file."""

    def __init__(self, blocs: Iterable[bytes]) -> None:
        self._blocks, self._block, self._pos = iter(blocs), b"", 0

    def readable(self) -> bool:
        return True

    def readinto(self, b: Any) -> int:
        if self._pos >= len(self._block):
            self._block, self._pos = next(self._blocks, b""), 0
        n = min(len(b), len(self._block) - self._pos)
        b[:n] = memoryview(self._block)[self._pos:self._pos + n]
        self._pos += n
        return n


class Agent:
    """The operations, with nothing of the HTTP transport."""

    def __init__(self, root: str, relay: str = "", config_git: str = "", own: bool = False) -> None:
        self.root = os.path.realpath(root)
        self.own = own
        self.relay = relay or RELAY_DIR
        self.config_git = config_git
        # Precondition checks and replacement are atomic between two host requests (the temporary file is written outside the lock).
        self._lock = threading.Lock()
        self._activity = 0.0
        # Snapshots around a command: small text file contents, read again when their stat key changes.
        self._snapshot_lock = threading.Lock()
        self._contents: Dict[str, Tuple[StatKey, bytes]] = {}
        self._kept_bytes = 0
        self._snapshots: Dict[str, tuple] = {}
        self.jobs = _Jobs(self)

    def path(self, rel: str) -> str:
        return os.path.join(self.root, rel) if rel else self.root

    def resolve(self, rel: str) -> str:
        """Resolved path, links followed: it must stay under the root."""
        p = os.path.realpath(self.path(rel))
        if p == self.root:
            return self.root
        if not p.startswith(self.root + os.sep):
            raise Refusal(403, "outside_root", "a link leads outside /work")
        return p

    def entry(self, rel: str) -> str:
        """The last component as is (a link stays a link), its parent folders resolved and contained."""
        if not rel:
            return self.root
        parent, name = os.path.split(rel)
        base = self.resolve(parent)
        p = os.path.normpath(os.path.join(base, name))
        if p == base:
            return base
        if not p.startswith(base + os.sep):
            raise Refusal(400, "bad_path", "name outside the folder")
        return p

    def mark_activity(self) -> None:
        """The idle garbage collector reads the root's mtime."""
        now = time.monotonic()
        if now - self._activity >= _ACTIVITY_S:
            self._activity = now
            try:
                os.utime(self.root)
            except OSError:
                pass

    # ── reads ──────────────────────────────────────────────────────────────
    def stat(self, rel: str, hashed: bool = False, hash_max: int = 64 << 20) -> Dict[str, Any]:
        p = self.entry(rel)
        try:
            lst = os.lstat(p)
        except FileNotFoundError:
            return {"path": rel, "kind": "missing"}
        link = stat.S_ISLNK(lst.st_mode)
        d: Dict[str, Any] = {"path": rel, "link": link}
        if link:
            d["target"] = os.readlink(p)
            try:
                p = self.resolve(rel)
            except Refusal:
                d.update(kind="link", outside=True)      # outside /work: not followed
                return d
        try:
            st = os.stat(p) if link else lst
        except OSError:
            d["kind"] = "link"                           # broken link
            return d
        d.update(kind=_kind(st.st_mode), size=str(st.st_size), mtime_ns=str(st.st_mtime_ns),
                 mode=stat.S_IMODE(st.st_mode), ino=str(st.st_ino), dev=st.st_dev)
        if _special(st.st_mode):
            d["special"] = _special(st.st_mode)
        if hashed and d["kind"] == "file" and st.st_size <= hash_max:
            d["sha256"] = _sha256_path(p)
        return d

    def stat_batch(self, paths: Iterable[Any], hashed: bool, hash_max: int) -> list:
        """An unreadable entry does not lose the batch."""
        result = []
        for c in paths:
            try:
                result.append(self.stat(normalize(c), hashed, hash_max))
            except (Refusal, OSError) as e:
                r = e if isinstance(e, Refusal) else _os_refusal(e)
                result.append({"path": c if isinstance(c, str) else "", "kind": "error",
                              "error": r.code, "message": r.message})
        return result

    def list_entries(self, rel: str, depth: int, max_entries: int, hidden: bool,
               prune: Iterable[str], timeout_s: float,
               exclude: Iterable[str] = (), contains: str = "",
               kinds: Iterable[str] = (), pattern: str = "") -> Iterator[Dict[str, Any]]:
        """Tree under ``rel``: ``exclude`` patterns are neither returned nor entered, ``prune`` folders not entered; ``contains``, ``kinds``, ``pattern`` filter what is returned and counted in ``max_entries``."""
        base = self.resolve(rel)
        exclude = tuple(exclude)
        try:
            st_base = os.stat(base)
        except OSError as e:
            raise _os_refusal(e) from None
        if not stat.S_ISDIR(st_base.st_mode):
            raise Refusal(409, "not_dir", "not a folder")
        prune = tuple(prune)
        contains = contains.lower()
        kinds = frozenset(kinds)
        deadline = time.monotonic() + timeout_s
        stack = [(base, rel, 1, (st_base.st_dev, st_base.st_ino))]
        n = errors = unreadable = 0
        truncated = False
        last_tick = time.monotonic()
        first = True
        while stack and not truncated:
            if time.monotonic() - last_tick > _TICK_S:
                last_tick = time.monotonic()
                yield {"tick": True}
            folder, drel, level, expected = stack.pop()
            try:
                with _folder_no_link(folder, expected) as it:
                    first = False
                    for entry in it:
                        if not hidden and entry.name.startswith("."):
                            continue
                        try:
                            entry.name.encode("utf-8")
                        except UnicodeEncodeError:
                            unreadable += 1              # non UTF-8 name: neither shown nor followed
                            continue
                        if n >= max_entries or time.monotonic() > deadline:
                            truncated = True
                            break
                        try:
                            st = entry.stat(follow_symlinks=False)
                        except OSError:
                            errors += 1
                            continue
                        erel = f"{drel}/{entry.name}" if drel else entry.name
                        if exclude:
                            below = erel[len(rel) + 1:] if rel else erel
                            if any(fnmatch.fnmatchcase(entry.name, m) or fnmatch.fnmatchcase(below, m)
                                   for m in exclude):
                                continue
                        kind = _kind(st.st_mode)
                        if ((not contains or contains in entry.name.lower())
                                and (not kinds or kind in kinds)
                                and (not pattern or fnmatch.fnmatchcase(entry.name, pattern))):
                            seen = {"path": erel, "kind": kind, "size": str(st.st_size),
                                  "mtime_ns": str(st.st_mtime_ns), "mode": stat.S_IMODE(st.st_mode)}
                            if _special(st.st_mode):
                                seen["special"] = _special(st.st_mode)
                            yield seen
                            n += 1
                        if kind == "dir" and level < depth and not any(
                                fnmatch.fnmatchcase(entry.name, m) for m in prune):
                            stack.append((os.path.join(folder, entry.name), erel, level + 1,
                                         (st.st_dev, st.st_ino)))
            except OSError as e:
                if first:                              # the requested folder itself
                    raise _os_refusal(e) from None         # unreadable: a refusal, not an empty list
                errors += 1
        yield {"done": True, "truncated": truncated, "errors": errors,
               "undecodable": unreadable, "count": n}

    def folders(self, paths: Iterable[str], known: Dict[str, str], hidden: bool, budget: int,
                 max_dir: int, timeout_s: float) -> Iterator[Dict[str, Any]]:
        """Editor tree, one level each: a ``known`` folder is read again only if changed, others if new, then subfolders breadth first while ``budget`` lasts."""
        deadline = time.monotonic() + timeout_s
        seen_files: set = set()
        file: collections.deque = collections.deque()

        def read(rel: str, mtime: Optional[str]) -> Optional[Dict[str, Any]]:
            try:
                p = self.resolve(rel)
                st = os.stat(p)
            except (OSError, Refusal):
                return {"gone": rel}
            if not stat.S_ISDIR(st.st_mode):
                return {"gone": rel}
            if mtime == str(st.st_mtime_ns):
                return None
            entries: list = []
            below: list = []
            truncated = False
            try:
                with _folder_no_link(p, (st.st_dev, st.st_ino)) as it:
                    for e in it:
                        if not hidden and e.name.startswith("."):
                            continue
                        try:
                            e.name.encode("utf-8")
                            kind = ("link" if e.is_symlink() else "dir" if e.is_dir(follow_symlinks=False)
                                     else "file" if e.is_file(follow_symlinks=False) else "other")
                        except (UnicodeEncodeError, OSError):
                            continue
                        if kind == "link":
                            continue
                        if len(entries) >= max_dir:
                            truncated = True
                            break
                        entries.append([e.name, kind])
                        if kind == "dir":
                            below.append(f"{rel}/{e.name}" if rel else e.name)
            except OSError:
                return {"gone": rel}
            file.extend(sorted(below))
            return {"dir": rel, "mtime_ns": str(st.st_mtime_ns), "entries": entries, "truncated": truncated}

        for rel, mtime in [*known.items(), *((c, None) for c in paths)]:
            if rel in seen_files:
                continue
            seen_files.add(rel)
            line = read(rel, mtime)
            if line is not None:
                yield line
        while file and budget > 0 and time.monotonic() < deadline:
            rel = file.popleft()
            if rel in seen_files:
                continue
            seen_files.add(rel)
            line = read(rel, None)
            if line is not None and "dir" in line:
                budget -= len(line["entries"])
                yield line
        yield {"done": True}

    def grep(self, paths: Iterable[Any], needle: str, match_case: bool, max_bytes: int,
             max_hits: int, width: int = 260, files_only: bool = False,
             timeout_s: float = 600.0, searcher: Optional["_Searcher"] = None,
             context: int = 0, max_line: int = 20000) -> Iterator[Dict[str, Any]]:
        """Lines holding ``needle`` or matching the ``searcher`` regex (outside this process); ``context`` cuts the text around the match, large or binary files are skipped, ``timed_out`` past ``timeout_s``."""
        try:
            yield from self._grep(paths, needle, match_case, max_bytes, max_hits, width,
                                  files_only, timeout_s, searcher, context, max_line)
        finally:
            if searcher is not None:
                searcher.close()

    def _grep(self, paths: Iterable[Any], needle: str, match_case: bool, max_bytes: int,
              max_hits: int, width: int, files_only: bool, timeout_s: float,
              searcher: Optional["_Searcher"], context: int,
              max_line: int) -> Iterator[Dict[str, Any]]:
        wanted_text = needle if match_case else needle.lower()
        hits = large = binary = unreadable = 0
        last_tick = time.monotonic()
        deadline = last_tick + timeout_s

        def by_text(f: Any) -> Iterator[Optional[Tuple[int, str, int, int]]]:
            for i, raw in enumerate(_text_lines(f), 1):
                if (i & 255) == 0 and time.monotonic() > deadline:
                    yield None
                    return
                line = raw.decode("utf-8", "replace")
                start = (line if match_case else line.lower()).find(wanted_text)
                if start >= 0:
                    yield i, line, start, start + len(wanted_text)

        def by_regex(f: Any, c: "_Searcher") -> Iterator[Optional[Tuple[int, str, int, int]]]:
            batch: Dict[int, str] = {}
            size = 0
            for i, raw in enumerate(itertools.chain(_text_lines(f), [None]), 1):
                if raw is not None:
                    line = raw.decode("utf-8", "replace")
                    if len(line) <= max_line:
                        batch[i] = line
                        size += len(line) + 16
                    if size < _GREP_BATCH:
                        continue
                if not batch:
                    continue
                matches = c.search(batch, deadline)
                if matches is None:
                    yield None
                    return
                for j, start, end in matches:
                    yield j, batch[j], start, end
                batch, size = {}, 0

        def summary(**more: Any) -> Dict[str, Any]:
            if unreadable:
                more["skipped_unreadable"] = unreadable
            return {"done": True, "hits_truncated": False, "skipped_large": large,
                    "skipped_binary": binary, **more}
        for c in paths:
            if time.monotonic() > deadline:
                yield summary(timed_out=True)
                return
            if time.monotonic() - last_tick > _TICK_S:
                last_tick = time.monotonic()
                yield {"tick": True}                     # long search without a result
            rel = normalize(c)
            try:
                fd = _open_file(self.resolve(rel))
            except Refusal as r:
                unreadable += r.code == "denied"         # else gone, link, special
                continue
            try:
                if os.fstat(fd).st_size > max_bytes:
                    large += 1
                    continue
                with os.fdopen(os.dup(fd), "rb") as f:
                    if not _is_text(f.read(8192)):
                        binary += 1
                        continue
                    f.seek(0)
                    for match in (by_text(f) if searcher is None else by_regex(f, searcher)):
                        if match is None:
                            yield summary(timed_out=True)
                            return
                        i, line, start, end = match
                        hits += 1
                        if files_only:
                            yield {"file": rel}
                        elif context:
                            d = max(0, start - context)
                            yield {"file": rel, "line": i, "col": start + 1,
                                   "text": line[d:end + context],
                                   "match_start": start - d, "match_end": end - d}
                        else:
                            yield {"file": rel, "line": i, "col": start + 1,
                                   "text": line if len(line) <= width else line[:width] + "…"}
                        if hits >= max_hits:
                            yield summary(hits_truncated=True)
                            return
                        if files_only:
                            break
            except OSError:
                continue
            finally:
                os.close(fd)
        yield summary()

    def read_many(self, paths: Iterable[Any], max_file: int,
                       max_total: int) -> Iterator[Dict[str, Any]]:
        """Contents of regular files in order (``b64`` or ``skip`` code); stops before exceeding ``max_total`` so the host asks for the rest."""
        reste = max_total
        for c in paths:
            asked = c if isinstance(c, str) else ""    # returned as requested
            try:
                fd = _open_file(self.resolve(normalize(c)))
            except Refusal as r:
                yield {"path": asked, "skip": r.code}
                continue
            try:
                with os.fdopen(fd, "rb") as f:
                    size = os.fstat(f.fileno()).st_size
                    data = f.read(min(max_file, reste) + 1) if size <= max_file else b""
            except OSError as e:
                yield {"path": asked, "skip": _os_refusal(e).code}
                continue
            if size > max_file or len(data) > max_file:
                yield {"path": asked, "skip": "too_large"}
                continue
            if size > reste or len(data) > reste:
                break
            reste -= len(data)
            yield {"path": asked, "b64": base64.b64encode(data).decode("ascii")}
        yield {"done": True}

    # ── writes ─────────────────────────────────────────────────────────────
    def write(self, rel: str, body: Iterable[bytes], *, mode: Any = None,
               parents: bool = False, if_absent: bool = False, if_sha256: str = "",
               if_mtime_ns: Optional[int] = None) -> Dict[str, Any]:
        """Content written to a synced temporary file, then preconditions checked and the replacement made under the lock."""
        if not rel:
            raise Refusal(400, "bad_path", "file path required")
        p = self.resolve(rel)                               # writes through a link
        # The realpath -> open race does not matter: same UID as the container processes, which can already write anywhere in /work.
        folder = os.path.dirname(p)
        perms = None if mode in (None, "", "keep") else _mode(mode)
        try:
            if parents:
                _make_dir(folder)
            tmp = _temp_name(folder)
            fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_CLOEXEC, 0o600)
        except OSError as e:
            raise _os_refusal(e) from None
        try:
            try:
                h, size = hashlib.sha256(), 0
                for bloc in body:
                    h.update(bloc)
                    size += len(bloc)
                    view = memoryview(bloc)
                    while view:
                        view = view[os.write(fd, view):]
                os.fsync(fd)
            finally:
                os.close(fd)
            with self._lock:
                try:
                    previous: Optional[os.stat_result] = os.stat(p)
                except FileNotFoundError:
                    previous = None
                if previous is not None and not stat.S_ISREG(previous.st_mode):
                    if stat.S_ISDIR(previous.st_mode):
                        raise Refusal(409, "is_dir", "a folder has this name")
                    raise Refusal(409, "not_file", "not a regular file")
                if if_absent and previous is not None:
                    raise Refusal(412, "exists", "the file already exists")
                if (if_sha256 or if_mtime_ns is not None) and previous is None:
                    raise Refusal(412, "changed", "the file no longer exists")
                if previous is not None and if_mtime_ns is not None \
                        and previous.st_mtime_ns != if_mtime_ns:
                    raise Refusal(412, "changed", "file changed in the meantime",
                                mtime_ns=str(previous.st_mtime_ns))
                if previous is not None and if_sha256:
                    current = _sha256_path(p)
                    if current != if_sha256:
                        raise Refusal(412, "changed", "content changed in the meantime", sha256=current)
                if self.own and previous is not None and previous.st_uid == os.getegid():
                    _overwrite(p, tmp, size)            # closed to the assistant: its owner (the group of this agent) and its rights stay
                    os.unlink(tmp)
                else:
                    if perms is None:                   # keeps the mode, without special bits
                        perms = stat.S_IMODE(previous.st_mode) & 0o777 if previous else _FILE_MODE
                    os.chmod(tmp, perms)
                    os.replace(tmp, p)
                st = os.stat(p)
        except BaseException as e:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            if isinstance(e, OSError):
                raise _os_refusal(e) from None
            raise
        return {"size": str(st.st_size), "sha256": h.hexdigest(), "mtime_ns": str(st.st_mtime_ns),
                "created": previous is None, "written": size}

    def append(self, rel: str, body: Iterable[bytes], *, parents: bool = False,
                truncate: bool = False) -> Dict[str, Any]:
        """Appends ``body`` to ``rel`` (``truncate`` creates or empties it first, else it must exist so a cancelled import is not reborn); not atomic, promoted later by ``rename``."""
        if not rel:
            raise Refusal(400, "bad_path", "file path required")
        p = self.resolve(rel)
        try:
            if parents:
                _make_dir(os.path.dirname(p))
            # O_NONBLOCK: a FIFO under this name does not block the thread (ENXIO); no effect on a regular file.
            flags = os.O_WRONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK
            fd = os.open(p, flags | (os.O_CREAT | os.O_TRUNC if truncate else os.O_APPEND),
                         _FILE_MODE)
        except OSError as e:
            raise _os_refusal(e) from None
        try:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                raise Refusal(409, "not_file", "not a regular file")
            if truncate:
                os.fchmod(fd, _FILE_MODE)             # whatever the umask
            for bloc in body:
                view = memoryview(bloc)
                while view:
                    view = view[os.write(fd, view):]
            size = os.fstat(fd).st_size
        except OSError as e:
            raise _os_refusal(e) from None
        finally:
            os.close(fd)
        return {"size": str(size)}

    def fsop(self, d: Dict[str, Any]) -> Dict[str, Any]:
        op = d.get("op")
        try:
            if op == "mkdir":
                p = self.resolve(normalize(d.get("path")))
                _make_dir(p, parents=_truthy(d.get("parents", True)))
                return {"ok": True}
            if op == "remove":
                rel = normalize(d.get("path"))
                if not rel:
                    raise Refusal(400, "bad_path", "the root cannot be deleted")
                p = self.entry(rel)
                if not os.path.lexists(p):
                    if _truthy(d.get("missing_ok")):
                        return {"ok": True, "removed": 0}
                    raise Refusal(404, "not_found", "not found")
                if _is_real_dir(p) and not _truthy(d.get("recursive")):
                    os.rmdir(p)
                else:
                    _delete(p)
                return {"ok": True, "removed": 1}
            if op == "du":                               # size of a file or a tree
                return self._size(self.entry(normalize(d.get("path"))),
                                    max(0.1, min(float(d.get("deadline_s") or 10), 60.0)))
            if op == "clear":                            # all of /work, not /work itself
                # Best effort, like ``rm -rf /work/* || true``: what cannot be removed is counted, the rest is removed.
                n = failures = 0
                with os.scandir(self.root) as it:
                    names = [e.name for e in it]
                for name in names:
                    q = os.path.join(self.root, name)
                    if _is_real_dir(q):
                        shutil.rmtree(q, ignore_errors=True)
                    else:
                        with contextlib.suppress(OSError):
                            os.unlink(q)
                    if os.path.lexists(q):
                        failures += 1
                    else:
                        n += 1
                return {"ok": True, "removed": n, "failed": failures}
            if op in ("rename", "copy"):
                return self._move(op, normalize(d.get("src")), normalize(d.get("dst")),
                                      _truthy(d.get("overwrite")), _truthy(d.get("parents")),
                                      op == "copy" and _truthy(d.get("follow")))
            if op == "chmod":
                if "mode" not in d:
                    raise Refusal(400, "bad_request", "chmod: mode required")
                os.chmod(self.resolve(normalize(d.get("path"))), _mode(d["mode"]))
                return {"ok": True}
        except OSError as e:
            raise _os_refusal(e) from None
        raise Refusal(400, "bad_request", f"unknown operation: {op!r}")

    def _size(self, p: str, timeout_s: float) -> Dict[str, Any]:
        """Bytes of ``p`` (lstat: a link counts as itself) and of its content; ``complete`` false if the deadline cut it."""
        st = os.lstat(p)
        if not stat.S_ISDIR(st.st_mode):
            return {"ok": True, "bytes": str(st.st_size), "entries": 1, "complete": True}
        total = n = 0
        deadline = time.monotonic() + timeout_s
        stack = [(p, (st.st_dev, st.st_ino))]
        while stack:
            if time.monotonic() > deadline:
                return {"ok": True, "bytes": str(total), "entries": n, "complete": False}
            folder, expected = stack.pop()
            try:
                with _folder_no_link(folder, expected) as it:
                    for e in it:
                        try:
                            s = e.stat(follow_symlinks=False)
                        except OSError:
                            continue
                        n += 1
                        if stat.S_ISDIR(s.st_mode):
                            stack.append((os.path.join(folder, e.name), (s.st_dev, s.st_ino)))
                        else:
                            total += s.st_size
            except OSError:
                continue
        return {"ok": True, "bytes": str(total), "entries": n, "complete": True}

    def _move(self, op: str, src: str, dst: str, overwrite: bool, parents: bool,
                  follow: bool = False) -> Dict[str, Any]:
        """``rename`` or ``copy`` without following a link at the destination; a folder is never replaced, only a file or link with ``overwrite``; ``follow`` copies a link's target."""
        if not src or not dst:
            raise Refusal(400, "bad_path", "src and dst required, other than the root")
        ps, pd = (self.resolve(src) if follow else self.entry(src)), self.entry(dst)
        os.lstat(ps)                                     # missing source: 404
        if ps == pd:
            return {"ok": True}
        if (pd + os.sep).startswith(ps + os.sep) or (ps + os.sep).startswith(pd + os.sep):
            raise Refusal(409, "inside", "one is inside the other")
        if parents:
            _make_dir(os.path.dirname(pd))
        if os.path.lexists(pd):
            if not overwrite:
                raise Refusal(409, "exists", "the destination exists")
            if _is_real_dir(pd):
                raise Refusal(409, "is_dir", "a folder is never replaced")
            if _is_real_dir(ps):
                raise Refusal(409, "exists", "a folder does not replace a file")
        if op == "rename":
            os.rename(ps, pd)
            return {"ok": True}
        tmp = _temp_name(os.path.dirname(pd))
        try:
            if os.path.islink(ps):
                os.symlink(os.readlink(ps), tmp)
            elif _is_real_dir(ps):
                shutil.copytree(ps, tmp, symlinks=True, copy_function=_copy_entry)
            else:
                _copy_entry(ps, tmp)
                if not os.path.lexists(tmp):
                    raise Refusal(409, "not_file", "a device cannot be copied")
            os.replace(tmp, pd)                          # a folder appeared meanwhile: refusal
        except BaseException:
            if os.path.lexists(tmp):
                _delete(tmp)
            raise
        return {"ok": True}


    # ── snapshot before / after a command ──────────────────────────────────
    def _walk(self, skipped: frozenset, max_entries: int, timeout_s: float, all_kinds: bool = False
                   ) -> Tuple[Dict[str, StatKey], Dict[str, Tuple[str, str]], bool]:
        """{rel: stat key} of regular files, plus {rel: (kind, link text)} of links and special files with ``all_kinds``; bool: walk complete; no link followed."""
        seen_files: Dict[str, StatKey] = {}
        others: Dict[str, Tuple[str, str]] = {}
        deadline = time.monotonic() + timeout_s
        n = 0
        stack: list[Tuple[str, str, Optional[Tuple[int, int]]]] = [(self.root, "", None)]
        while stack:
            if time.monotonic() > deadline:
                return seen_files, others, False
            folder, drel, expected = stack.pop()
            try:
                with _folder_and_fd(folder, expected) as (fd, it):
                    for e in it:
                        n += 1
                        if n > max_entries or (n & 255) == 0 and time.monotonic() > deadline:
                            return seen_files, others, False
                        try:
                            e.name.encode("utf-8")
                            st = e.stat(follow_symlinks=False)
                        except (UnicodeEncodeError, OSError):
                            continue
                        rel = f"{drel}/{e.name}" if drel else e.name
                        if stat.S_ISDIR(st.st_mode):
                            if e.name not in skipped:
                                stack.append((os.path.join(folder, e.name), rel,
                                             (st.st_dev, st.st_ino)))
                        elif stat.S_ISREG(st.st_mode):
                            seen_files[rel] = (st.st_mtime_ns, st.st_size, st.st_ino)
                        elif all_kinds and stat.S_ISLNK(st.st_mode):
                            with contextlib.suppress(OSError):
                                others[rel] = ("link", _snapshot_target(os.readlink(e.name, dir_fd=fd)))
                        elif all_kinds:
                            others[rel] = (_special(st.st_mode) or "other", "")
            except OSError:
                continue
        return seen_files, others, True

    def _read_bounded(self, rel: str, limit: int) -> Optional[bytes]:
        """Bytes of regular file ``rel``; ``None`` if missing, special, unreadable or over ``limit`` bytes."""
        try:
            fd = _open_file(self.resolve(rel))
        except Refusal:
            return None
        try:
            with os.fdopen(fd, "rb") as f:
                data = f.read(limit + 1)
        except OSError:
            return None
        return data if len(data) <= limit else None

    def _refresh(self, seen_files: Dict[str, StatKey]) -> None:
        """Kept contents: read again when their key changes, forgotten for gone files, bounded by ``_SNAPSHOT_CACHE``."""
        c = self._contents
        for rel in [r for r in c if r not in seen_files]:
            self._kept_bytes -= len(c.pop(rel)[1])
        for rel, key in seen_files.items():
            seen = c.get(rel)
            if seen is not None:
                if seen[0] == key:
                    continue
                self._kept_bytes -= len(c.pop(rel)[1])
            if key[1] > _SNAPSHOT_KEEP or self._kept_bytes + key[1] > _SNAPSHOT_CACHE:
                continue
            data = self._read_bounded(rel, _SNAPSHOT_KEEP)
            if data is None or b"\x00" in data[:8192]:
                continue
            c[rel] = (key, data)
            self._kept_bytes += len(data)

    def snapshot_begin(self, skipped: Iterable[str], max_entries: int,
                     timeout_s: float, all_kinds: bool = False) -> Dict[str, Any]:
        """Snapshot BEFORE a command: stat keys kept under an id, small text file contents updated."""
        skipped = frozenset(skipped)
        with self._snapshot_lock:
            seen_files, others, complete = self._walk(skipped, max_entries, timeout_s, all_kinds)
            self._refresh(seen_files)
            ident = secrets.token_hex(8)
            now = time.monotonic()
            for k in [k for k, v in self._snapshots.items() if now - v[-1] > _SNAPSHOT_TTL_S]:
                del self._snapshots[k]
            self._snapshots[ident] = (seen_files, others, complete, skipped, max_entries, timeout_s, all_kinds, now)
            while len(self._snapshots) > _SNAPSHOTS_OPEN:
                del self._snapshots[next(iter(self._snapshots))]     # the oldest
        return {"id": ident, "complete": complete, "files": len(seen_files)}

    def snapshot_end(self, ident: str, max_files: int, max_bytes: int,
                   max_file: int) -> Iterator[Dict[str, Any]]:
        """Files created, modified or deleted since ``snapshot_begin``: before and after contents within ``max_bytes`` (beyond, state only); links and special files give kind and text."""
        with self._snapshot_lock:
            start = self._snapshots.pop(ident, None)
            if start is None:
                raise Refusal(404, "not_found", "unknown or expired snapshot")
            before, others_before, complete_before, skipped, max_entries, timeout_s, all_kinds, _t = start
            after, others_after, complete = self._walk(skipped, max_entries, timeout_s, all_kinds)
            changes = []
            for seen_before, seen_after, other in ((before, after, False), (others_before, others_after, True)):
                for rel, key in seen_after.items():
                    old_key = seen_before.get(rel)
                    if old_key is None:
                        if complete_before:                 # otherwise: outside the first walk
                            changes.append((rel, "created", other))
                    elif old_key != key:
                        changes.append((rel, "modified", other))
                if complete and complete_before:
                    changes.extend((rel, "deleted", other) for rel in seen_before if rel not in seen_after)
            changes.sort(key=lambda x: (x[0], x[2]))      # same path: the file, then the link
            budget = max_bytes

            def state(x: Any, too_much: str) -> Dict[str, Any]:
                nonlocal budget
                if x is None:
                    return {"state": "absent"}
                if x is _UNKNOWN or x is _TOO_BIG:
                    return {"state": "unknown" if x is _UNKNOWN else "too_big"}
                if len(x) > budget:
                    return {"state": too_much}
                budget -= len(x)
                return {"b64": base64.b64encode(x).decode("ascii")}

            result = []
            for rel, kind, other in changes[:max_files]:
                if other:
                    av_, ap_ = others_before.get(rel), others_after.get(rel)
                    result.append({"path": rel, "change": kind, "kind": (ap_ or av_ or ("other",))[0],
                                  "before": _other_state(av_), "after": _other_state(ap_)})
                    continue
                seen = self._contents.get(rel)
                av: Any = (None if kind == "created"
                           else seen[1] if seen is not None and seen[0] == before.get(rel) else _UNKNOWN)
                ap: Any = None
                if kind != "deleted":
                    ap = (_TOO_BIG if after[rel][1] > max_file
                          else self._read_bounded(rel, max_file))
                    if ap is None:
                        continue                          # gone or unreadable
                if isinstance(av, bytes) and isinstance(ap, bytes) and av == ap:
                    continue                              # touched, same content
                result.append({"path": rel, "change": kind, "before": state(av, "unknown"),
                              "after": state(ap, "too_big")})
            self._refresh(after)
        yield from result
        yield {"done": True, "total": len(changes), "complete": complete and complete_before}
    # ── git ────────────────────────────────────────────────────────────────
    def git(self, d: Dict[str, Any]) -> Dict[str, Any]:
        args = d.get("args")
        if (not isinstance(args, list) or not args or len(args) > 4096
                or not all(isinstance(a, str) and "\0" not in a for a in args)):
            raise Refusal(400, "bad_request", "args: list of strings without NUL")
        args = _disable_external_diff(args)
        cwd = self.resolve(normalize(d.get("cwd")))
        if not _is_real_dir(cwd):
            raise Refusal(404, "not_found", "working folder missing")
        timeout_s = max(0.1, min(float(d.get("timeout_s") or 60), _GIT_TIMEOUT_MAX_S))
        maxi = max(1, min(int(d.get("max_out") or 1 << 20), _GIT_OUTPUT_MAX))
        env = _git_env(d.get("env"), self.config_git, self.root)
        # An LFS object missing from the cache is never downloaded at checkout (it would reach LFS outside the relay): the file stays a pointer and the command does not fail.
        config = list(_GIT_CONFIG) + [("lfs.skipdownloaderrors", "true")]
        if self.own:                                     # the assistant writes the global one, which can name programs
            env["GIT_CONFIG_GLOBAL"] = os.devnull
            _, name, rest = _split_subcommand(args)
            config += _without_programs(cwd, env, name not in _GIT_STORES_NOTHING and rest[:1] != ["pop"])
        relay = None
        with contextlib.ExitStack() as stack:
            if d.get("relay"):
                relay = stack.enter_context(_Relay(self.relay, d["relay"]))
                config.append((f"url.{relay.prefix}.insteadOf", relay.origin))
                env.update(GIT_ALLOW_PROTOCOL="http", GIT_LFS_SKIP_SMUDGE="1")
                # The agent's local listener never goes through a proxy (network profile or ``http.proxy``), which could not reach the container's loopback; git passes ``NO_PROXY`` to curl.
                no_proxy = ",".join(filter(None, (env.get("NO_PROXY") or env.get("no_proxy"),
                                              "127.0.0.1")))
                env["NO_PROXY"] = env["no_proxy"] = no_proxy
            for i, (k, v) in enumerate(config):
                env[f"GIT_CONFIG_KEY_{i}"], env[f"GIT_CONFIG_VALUE_{i}"] = k, v
            env["GIT_CONFIG_COUNT"] = str(len(config))
            res = _run(["git", *args], cwd, env, timeout_s, maxi)
        if relay is not None:
            for k in ("stdout", "stderr"):
                res[k] = res[k].replace(relay.prefix, relay.origin)
            self._restore_origin(cwd, env, relay)
        return res

    def _restore_origin(self, cwd: str, env: Dict[str, str], relay: "_Relay") -> None:
        """``FETCH_HEAD`` keeps the command URL: the relay URL turns back into the repository's (``git merge FETCH_HEAD`` messages)."""
        r = _run(["git", "rev-parse", "--absolute-git-dir"], cwd, env, 10.0, 4096)
        if r["returncode"] != 0:
            return
        p = os.path.realpath(os.path.join(r["stdout"].strip(), "FETCH_HEAD"))
        if not p.startswith(self.root + os.sep):
            return
        before, after = relay.prefix.encode(), relay.origin.encode()
        try:
            fd = _open_file(p)
        except Refusal:
            return
        with os.fdopen(fd, "rb") as f:
            raw = f.read(_GIT_OUTPUT_MAX + 1)
        if len(raw) > _GIT_OUTPUT_MAX or before not in raw:
            return
        tmp = _temp_name(os.path.dirname(p))
        try:
            with open(tmp, "xb") as f:
                f.write(raw.replace(before, after))
            os.replace(tmp, p)
        except OSError:
            with contextlib.suppress(OSError):
                os.unlink(tmp)


    # ── archives ───────────────────────────────────────────────────────────
    def archive_entries(self, a: Dict[str, Any], omit: Any
                        ) -> Iterator[Tuple[str, str, os.stat_result]]:
        """(archive name, path, stat) of the requested files, and folders if ``dirs``, in order; a requested link under the root is followed, walked links and special files are omitted through ``omit(name, code)``."""
        base, seen_files = a["base"], set()
        for c in a["paths"]:
            rel = normalize(c)
            if base and rel != base and not rel.startswith(base + "/"):
                raise Refusal(400, "bad_path", "path outside the base of the archive")
            name = rel[len(base):].lstrip("/") if base else rel
            if (name, rel) in seen_files:
                continue
            seen_files.add((name, rel))
            try:
                p = self.resolve(rel)
                st = os.stat(p)
            except Refusal as r:
                omit(name or rel, r.code)
                continue
            except OSError as e:
                omit(name or rel, _os_refusal(e).code)
                continue
            if stat.S_ISREG(st.st_mode):
                yield name or os.path.basename(p), p, st
            elif not stat.S_ISDIR(st.st_mode):
                omit(name, "special")
            elif not a["walk"]:
                omit(name, "is_dir")
            else:
                if name and a["dirs"]:
                    yield name, p, st
                yield from self._subtree(p, name, st, a["dirs"], omit)

    def _subtree(self, p: str, name: str, st0: os.stat_result, folders: bool, omit: Any
                    ) -> Iterator[Tuple[str, str, os.stat_result]]:
        stack = [(p, name, (st0.st_dev, st0.st_ino))]
        while stack:
            folder, dnom, expected = stack.pop()
            # Opened without following a link, then compared with what the walk saw: a folder swapped for a link meanwhile is not followed.
            try:
                fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
            except OSError as err:
                omit(dnom or ".", "changed" if err.errno == errno.ELOOP else _os_refusal(err).code)
                continue
            children: list = []
            try:
                seen = os.fstat(fd)
                if (seen.st_dev, seen.st_ino) != expected:
                    omit(dnom or ".", "changed")
                    continue
                with os.scandir(fd) as it:
                    for e in sorted(it, key=lambda x: x.name):
                        # stat relative to the folder fd, while it is open
                        try:
                            children.append((e.name, e.stat(follow_symlinks=False), None))
                        except OSError as x:
                            children.append((e.name, None, _os_refusal(x).code))
            except OSError as err:
                omit(dnom or ".", _os_refusal(err).code)
                continue
            finally:
                os.close(fd)
            below = []
            for ename_raw, st, code in children:
                try:
                    ename_raw.encode("utf-8")
                except UnicodeEncodeError:
                    omit(f"{dnom}/{ename_raw.encode('utf-8', 'surrogateescape').decode('utf-8', 'replace')}",
                            "undecodable")
                    continue
                ename = f"{dnom}/{ename_raw}" if dnom else ename_raw
                path = os.path.join(folder, ename_raw)
                if st is None:
                    omit(ename, code or "io_error")
                    continue
                if stat.S_ISDIR(st.st_mode):
                    if folders:
                        yield ename, path, st
                    below.append((path, ename, (st.st_dev, st.st_ino)))
                elif stat.S_ISREG(st.st_mode):
                    yield ename, path, st
                else:
                    omit(ename, "link" if stat.S_ISLNK(st.st_mode) else "special")
            stack.extend(reversed(below))

    def plan_archive(self, a: Dict[str, Any]) -> Dict[str, Any]:
        """What the archive will hold (``files``, ``dirs``, ``bytes``); past the bounds or deadline: refusal if ``strict``, else ``truncated``."""
        files = folders = nbytes = 0
        truncated = False
        deadline = time.monotonic() + a["deadline_s"]
        for _name, p, st in self.archive_entries(a, lambda *_: None):
            # Explicit file list (multi-file download): an unreadable file is not counted, so an all-unreadable selection is refused before an empty zip is sent.
            if not a["walk"] and stat.S_ISREG(st.st_mode) and not os.access(p, os.R_OK):
                continue
            if time.monotonic() > deadline:
                if a["strict"]:
                    raise Refusal(504, "timeout", "walk of the folder tree too long")
                truncated = True
                break
            is_file_entry = stat.S_ISREG(st.st_mode)
            if (files + folders >= a["max_files"]
                    or is_file_entry and nbytes + st.st_size > a["max_bytes"]):
                if a["strict"]:
                    raise Refusal(413, "too_large", "archive too large",
                                max_files=a["max_files"], max_bytes=a["max_bytes"])
                truncated = True
                break
            if is_file_entry:
                files, nbytes = files + 1, nbytes + st.st_size
            else:
                folders += 1
        return {"start": True, "files": files, "dirs": folders, "bytes": nbytes,
                "truncated": truncated}

    def write_archive(self, output: _Output, a: Dict[str, Any], plan: Dict[str, Any]
                       ) -> Dict[str, Any]:
        """The archive into ``output`` (same bounds as the plan), progress every ``_PROGRESS_S``; returns the summary; each file is read from its inode opened without following a link."""
        omitted: list = []
        n_omitted = omitted_weight = 0

        def omit(name: str, code: str) -> None:
            # Detail bounded in count AND in JSON bytes (a non ASCII name escapes to 6-12 bytes per character): the end frame must stay under the client limit.
            nonlocal n_omitted, omitted_weight
            n_omitted += 1
            entry = {"path": name[:512], "error": code}
            weight = len(json.dumps(entry, separators=(",", ":")))
            if len(omitted) < _OMITTED_DETAILED and omitted_weight + weight <= _OMITTED_BYTES:
                omitted.append(entry)
                omitted_weight += weight
        archiver = _FORMATS[a["format"]](output, a.get("utc_offsets"))
        files = folders = nbytes = 0
        truncated = bool(plan["truncated"])
        last_tick = time.monotonic()
        prefix = a["prefix"]
        for name, p, st in self.archive_entries(a, omit):
            if files + folders >= a["max_files"] or truncated and files + folders >= \
                    plan["files"] + plan["dirs"]:
                if a["strict"]:
                    raise Refusal(413, "too_large", "archive too large")
                truncated = True
                break
            if stat.S_ISDIR(st.st_mode):
                archiver.folder(prefix + name, st)
                folders += 1
                continue
            try:
                fd = os.open(p, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW | os.O_CLOEXEC)
            except OSError as e:
                omit(name, "changed" if e.errno == errno.ELOOP else _os_refusal(e).code)
                continue
            try:
                seen = os.fstat(fd)
                if not stat.S_ISREG(seen.st_mode):
                    omit(name, "special")
                    continue
                if nbytes + seen.st_size > a["max_bytes"]:
                    if a["strict"]:
                        raise Refusal(413, "too_large", "archive too large")
                    truncated = True
                    break
                n, error_code = archiver.file(prefix + name, seen, fd)
            finally:
                os.close(fd)
            if error_code:
                omit(name, error_code)                     # cut short or unreadable midway
            files, nbytes = files + 1, nbytes + n
            if time.monotonic() - last_tick >= _PROGRESS_S:
                last_tick = time.monotonic()
                output.json({"progress": True, "files": files, "dirs": folders,
                             "bytes": nbytes, "current": name[:512]})
        archiver.close()
        return {"done": True, "files": files, "dirs": folders, "bytes": nbytes,
                "truncated": truncated, "omitted": n_omitted, "skipped": omitted}

    def extract(self, rel: str, body: Iterable[bytes], *, keep: str, leave: str,
                 max_bytes: int, max_file: int, max_members: int) -> Dict[str, Any]:
        """Replaces the content of folder ``rel`` with a streamed tar: extracted and bounded in a temporary folder first, then swapped under the lock, old content deleted or moved to ``keep``, ``leave`` matches kept."""
        target = self.resolve(rel)
        if not _is_real_dir(target):
            raise Refusal(409, "not_dir", "not a folder")
        _remove_stale_temps(target)
        tmp = _temp_name(target)
        try:
            _make_dir(tmp, parents=False)
            summary = self._extract_into(tmp, body, max_bytes, max_file, max_members)
            with self._lock:
                moved_aside = self._replace(target, tmp, keep, leave)
            summary["conflicts"] += len(moved_aside)
            summary["conflict_paths"] = moved_aside[:50]
        except OSError as e:
            raise _os_refusal(e) from None
        finally:
            if os.path.lexists(tmp):
                shutil.rmtree(tmp, ignore_errors=True)
        return summary

    def _extract_into(self, dest: str, body: Iterable[bytes], max_bytes: int,
                       max_file: int, max_members: int) -> Dict[str, Any]:
        n = d = total = members = omitted = conflicts = 0
        dates = []
        dest_root = os.path.realpath(dest) + os.sep
        try:
            with tarfile.open(fileobj=_Reader(body), mode="r|*", tarinfo=_BoundedInfo) as tf:
                for m in tf:
                    members += 1
                    if members > max_members:
                        raise Refusal(413, "too_large", "too many entries", limit="count",
                                    max=max_members)
                    parts = [x for x in m.name.split("/") if x not in ("", ".")]
                    if (not parts or ".." in parts or m.name.startswith("/")
                            or "\x00" in m.name or not (m.isfile() or m.isdir())):
                        omitted += 1                        # link, special file, name outside dest
                        continue
                    try:
                        m.name.encode("utf-8")
                    except UnicodeEncodeError:
                        omitted += 1
                        continue
                    p = os.path.join(dest, *parts)
                    if m.isdir():
                        try:
                            _make_dir(p)
                        except OSError:
                            conflicts += 1                # a file already has this name
                            continue
                        dates.append((p, m.mtime))
                        d += 1
                        continue
                    if m.size < 0:
                        raise Refusal(400, "bad_archive", "negative member size")
                    if m.size > max_file:
                        raise Refusal(413, "too_large", "file too large", limit="member",
                                    max=max_file)
                    total += m.size
                    if total > max_bytes:
                        raise Refusal(413, "too_large", "archive too large", limit="total",
                                    max=max_bytes)
                    try:
                        _make_dir(os.path.dirname(p))
                        # A folder of the temporary tree swapped for a link from the sandbox does not take the write elsewhere.
                        if not (os.path.realpath(os.path.dirname(p)) + os.sep).startswith(dest_root):
                            raise FileExistsError(p)
                        fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW
                                     | os.O_CLOEXEC, 0o600)
                    except OSError:
                        conflicts += 1
                        continue
                    try:
                        src = tf.extractfile(m)
                        while src is not None:
                            b = src.read(_BLOCK)
                            if not b:
                                break
                            view = memoryview(b)
                            while view:
                                view = view[os.write(fd, view):]
                        # Whatever the umask; executable: all x bits.
                        os.fchmod(fd, _FILE_MODE | (0o111 if m.mode & 0o111 else 0))
                        try:
                            os.utime(fd, (m.mtime, m.mtime))
                        except (OverflowError, ValueError):
                            pass
                    finally:
                        os.close(fd)
                    n += 1
        except (tarfile.TarError, EOFError, zlib.error) as e:
            raise Refusal(400, "bad_archive", f"unreadable archive: {e}"[:300]) from None
        for p, t in reversed(dates):                     # folders after their content
            try:
                os.utime(p, (t, t))
            except (OSError, OverflowError, ValueError):
                pass
        return {"files": n, "dirs": d, "bytes": total, "omitted": omitted, "conflicts": conflicts}

    def _replace(self, target: str, tmp: str, keep: str, leave: str) -> list:
        """Content of ``target`` replaced by that of ``tmp``, entry by entry without stopping; an old entry is deleted or set aside, a new one is never lost; returns what could not be done as is."""
        tmp_name = os.path.basename(tmp)
        old_entries = [n for n in os.listdir(target)
                   if n != tmp_name and not (leave and fnmatch.fnmatchcase(n, leave))]
        if keep:
            folder = os.path.join(target, keep)
            _make_dir(folder, parents=False)       # already there: refusal, nothing touched
        moved: list = []
        for n in old_entries:
            p = os.path.join(target, n)
            try:
                if keep:
                    os.rename(p, os.path.join(folder, n))
                else:
                    _delete_insistently(p)
            except FileNotFoundError:
                pass
            except OSError:
                if os.path.lexists(p):                   # the rest frees the name
                    aside = _free_name(target, n, "elpis-ancien")
                    try:
                        os.rename(p, aside)
                        moved.append(f"{n} → {os.path.basename(aside)}")
                    except OSError:
                        moved.append(n)
        for n in os.listdir(tmp):
            src, dst = os.path.join(tmp, n), os.path.join(target, n)
            try:
                if os.path.lexists(dst):
                    raise FileExistsError(n)
                os.rename(src, dst)
            except OSError:
                aside = _free_name(target, n, "elpis-restaure")
                try:
                    os.rename(src, aside)               # never lost with the temporary folder
                    moved.append(f"{n} → {os.path.basename(aside)}")
                except OSError:
                    moved.append(n)
        return moved


# Keys forced on every agent git (command scope): no hook, monitor, signing or prompts, host-created repos allowed, and executable settings a hostile ``.git/config`` could set are emptied.
_GIT_CONFIG = (("core.hooksPath", "/dev/null"), ("core.fsmonitor", "false"),
               ("credential.helper", ""), ("core.askPass", ""), ("core.pager", "cat"),
               ("commit.gpgsign", "false"), ("tag.gpgsign", "false"),
               ("core.sshCommand", ""), ("core.editor", ""), ("sequence.editor", ""),
               ("gpg.program", ""), ("gpg.ssh.program", ""),
               ("safe.directory", "*"), ("safe.bareRepository", "explicit"),
               # Repositories created by the host's former git may carry ``core.sharedRepository = 0666``, which reopened .git to everyone.
               ("core.sharedRepository", "false"))
# An empty ``diff.external`` breaks every diff, so ``--no-ext-diff --no-textconv`` are injected after diff subcommands; named filter drivers remain, as writing into ``.git`` is refused.
_GIT_DIFF_SUBCOMMANDS = frozenset({"diff", "log", "show", "whatchanged", "format-patch",
                                "range-diff", "diff-tree", "diff-index", "diff-files"})
_GIT_GLOBALS_WITH_VALUE = frozenset({"-c", "-C", "--git-dir", "--work-tree", "--namespace",
                                  "--exec-path", "--config-env"})


#: Subcommands that store no file of the work tree: they compare it, commit what is staged, or write files back.
_GIT_STORES_NOTHING = frozenset({
    "status", "diff", "diff-files", "diff-index", "ls-files", "blame", "hash-object", "commit", "checkout",
    "checkout-index", "switch", "restore", "reset", "merge", "rebase", "cherry-pick", "revert"})


def _split_subcommand(args: list) -> Tuple[list, str, list]:
    """Options of git itself, its subcommand ("" without one), the arguments of this one."""
    i = 0
    while i < len(args) and args[i].startswith("-"):
        i += 2 if args[i] in _GIT_GLOBALS_WITH_VALUE else 1
    return args[:i], args[i] if i < len(args) else "", args[i + 1:]


def _disable_external_diff(args: list) -> list:
    """``--no-ext-diff --no-textconv`` after the subcommand that renders a diff (``diff.external`` cannot be disabled in config)."""
    options, name, rest = _split_subcommand(args)
    return [*options, name, "--no-ext-diff", "--no-textconv", *rest] if name in _GIT_DIFF_SUBCOMMANDS else args
# "system" scope (the lowest): default commit identity, then the image config.
_GIT_SYSTEM = "[user]\n\tname = Elpis\n\temail = elpis@localhost\n[include]\n\tpath = /etc/gitconfig\n"
_GIT_ENV_ALLOWED = frozenset({"GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_AUTHOR_DATE",
                             "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL", "GIT_COMMITTER_DATE"})
_GIT_OUTPUT_MAX = 16 << 20                # kept output, per stream
_GIT_TIMEOUT_MAX_S = 590.0                  # below the client's total timeout (600 s)
RELAY_DIR = "/run/elpis-relay"       # sockets of the host Git relay (read only)
_RELAY_CONNECTIONS = 8                    # connections relayed at once, per command
_RELAY_SOCKET_NAME = re.compile(r"[0-9]{1,10}\.sock")
_TICKET = re.compile(r"[A-Za-z0-9_-]{20,128}")
_ORIGIN = re.compile(r"https?://([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(:[0-9]{1,5})?/")


def _git_env(extra: Any, system_config: str, root: str) -> Dict[str, str]:
    # HOME: the root, as in the container (global config /work/.gitconfig).
    env = {k: v for k, v in os.environ.items()
           if not k.startswith("GIT_") and k != "XDG_CONFIG_HOME"}
    env["HOME"] = root
    # The file tools can write under /work: only the guarded ``.gitconfig`` is read there, and git comes from the system.
    env["GIT_CONFIG_GLOBAL"] = f"{root}/.gitconfig"
    env["PATH"] = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
    if extra:
        if not isinstance(extra, dict):
            raise Refusal(400, "bad_request", "env: object expected")
        for k, v in extra.items():
            if k not in _GIT_ENV_ALLOWED or not isinstance(v, str) or "\0" in v:
                raise Refusal(400, "bad_request", f"env: {k} refused")
            env[k] = v
    env.update(GIT_TERMINAL_PROMPT="0", GIT_EDITOR="true", GIT_PAGER="cat")
    if system_config:
        env["GIT_CONFIG_SYSTEM"] = system_config
    return env


def _without_programs(cwd: str, env: Dict[str, str], stores: bool) -> list:
    """Settings that keep git from running the filters and merge drivers a repository names, which the assistant may have written: a merge leaves a conflict, a filtered file is refused to a command that ``stores`` it, and compared or written back without them by the others; those of the image stay."""
    r = _run(["git", "-c", "safe.directory=*", "config", "--show-scope", "--name-only", "--get-regexp",
              r"^(filter|merge)\..*\.(clean|smudge|process|driver)$"],
             cwd, {**env, "LC_ALL": "C"}, 10.0, 1 << 20)   # "." is any byte in this locale
    if r["truncated"] or "\ufffd" in r["stdout"]:
        raise Refusal(400, "bad_request", "unreadable Git configuration")
    keys = (line.partition("\t") for line in r["stdout"].split("\n") if line)
    named = sorted({key.rpartition(".")[0] for scope, _, key in keys if scope != "system"})
    return [x for n in named for x in ([(f"{n}.process", ""), (f"{n}.required", str(stores).lower())]
                                       if n.startswith("filter.") else [(f"{n}.driver", "false")])]


def _run(argv: list, cwd: str, env: Dict[str, str], timeout_s: float,
              maxi: int) -> Dict[str, Any]:
    """``argv`` without a shell; ``maxi`` bytes kept per stream (the rest is read and dropped); what remains of the process group is killed."""
    start = time.monotonic()
    try:
        p = subprocess.Popen(argv, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                             start_new_session=True, umask=0o022)
    except OSError as e:
        raise Refusal(500, "exec_failed", f"{argv[0]}: {e.strerror or e}") from None
    kept_streams: Dict[str, Tuple[bytes, bool]] = {}

    def read(name: str, f: Any) -> None:
        kept, total = bytearray(), 0
        with f:
            for b in iter(lambda: f.read1(1 << 16), b""):
                total += len(b)
                if len(kept) < maxi:
                    kept += b[:maxi - len(kept)]
        kept_streams[name] = (bytes(kept), total > maxi)

    threads = [threading.Thread(target=read, args=(n, f), daemon=True)
            for n, f in (("stdout", p.stdout), ("stderr", p.stderr))]
    for t in threads:
        t.start()
    try:
        rc, expired = p.wait(timeout=timeout_s), False
    except subprocess.TimeoutExpired:
        rc, expired = 124, True
        # git removes its lock files when it is asked to stop; killed outright, it leaves them.
        with contextlib.suppress(OSError, subprocess.TimeoutExpired):
            os.killpg(p.pid, signal.SIGTERM)
            p.wait(timeout=2)
    with contextlib.suppress(OSError):
        os.killpg(p.pid, signal.SIGKILL)
    p.wait()
    for t in threads:
        t.join(5)
    out, t1 = kept_streams.get("stdout", (b"", False))
    err, t2 = kept_streams.get("stderr", (b"", False))
    return {"returncode": rc, "timed_out": expired, "truncated": t1 or t2,
            "stdout": out.decode("utf-8", "replace"), "stderr": err.decode("utf-8", "replace"),
            "duration_ms": int((time.monotonic() - start) * 1000)}


class _Relay:
    """Network of ONE git command: a loopback port piped to the host relay socket, each connection preceded by the operation ticket; the host only allows the Git traffic that ticket permits."""

    def __init__(self, folder: str, spec: Any) -> None:
        if not isinstance(spec, dict):
            raise Refusal(400, "bad_request", "relay: object expected")
        name, ticket, origin = (str(spec.get(k) or "") for k in ("socket", "ticket", "origin"))
        if (not _RELAY_SOCKET_NAME.fullmatch(name) or not _TICKET.fullmatch(ticket)
                or not _ORIGIN.fullmatch(origin)):
            raise Refusal(400, "bad_request", "relay: invalid socket, ticket or origin")
        self._folder, self._name, self.origin = folder, name, origin
        self._header = f"ELPIS-RELAY/1 {ticket}\r\n".encode()
        self._open_sockets: set = set()
        self._active = 0
        self._lock = threading.Lock()
        self._listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self._listener.bind(("127.0.0.1", 0))
        self._listener.listen(16)
        self.prefix = "http://127.0.0.1:%d/" % self._listener.getsockname()[1]
        threading.Thread(target=self._accept, daemon=True).start()

    def __enter__(self) -> "_Relay":
        return self

    def __exit__(self, *exc: Any) -> None:
        with self._lock:
            for s in (self._listener, *self._open_sockets):
                with contextlib.suppress(OSError):
                    s.shutdown(socket.SHUT_RDWR)          # wakes accept and recv
        self._listener.close()

    def _accept(self) -> None:
        while True:
            try:
                c, _ = self._listener.accept()
            except OSError:
                return
            with self._lock:
                free = self._active < _RELAY_CONNECTIONS
                self._active += free
            if not free:
                c.close()
                continue
            try:
                threading.Thread(target=self._relay, args=(c,), daemon=True).start()
            except RuntimeError:                         # no thread left: slot given back
                self._release()
                c.close()

    def _release(self) -> None:
        with self._lock:
            self._active -= 1

    def _relay(self, c: socket.socket) -> None:
        try:
            h = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        except OSError:                                  # no descriptor left
            self._release()
            c.close()
            return
        with c, h:
            with self._lock:
                self._open_sockets.update((c, h))
            try:
                # Short path whatever the folder's length.
                fd = os.open(self._folder, os.O_PATH | os.O_DIRECTORY | os.O_CLOEXEC)
                try:
                    h.connect(f"/proc/self/fd/{fd}/{self._name}")
                finally:
                    os.close(fd)
                h.sendall(self._header)
                t = threading.Thread(target=_pump, args=(c, h), daemon=True)
                t.start()
                _pump(h, c)
                t.join()
            except OSError:
                pass
            finally:
                with self._lock:
                    self._open_sockets.difference_update((c, h))
                    self._active -= 1


def _pump(src_sock: socket.socket, dst_sock: socket.socket) -> None:
    with contextlib.suppress(OSError):
        for b in iter(lambda: src_sock.recv(1 << 16), b""):
            dst_sock.sendall(b)
    with contextlib.suppress(OSError):
        dst_sock.shutdown(socket.SHUT_WR)


def _write_git_config(folder: str) -> str:
    """"system" config of the agent's gits, in its socket folder."""
    path = os.path.join(folder, "gitconfig")
    tmp = _temp_name(folder)
    try:
        with open(tmp, "x", encoding="utf-8") as f:
            f.write(_GIT_SYSTEM)
        os.replace(tmp, path)
        return path
    except OSError:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        return ""


# ── background jobs (shell_job) ────────────────────────────────────────────
_JOB_ID = re.compile(r"j-[0-9a-f]{8}")
_JOB_RECORD = re.compile(r"job-(j-[0-9a-f]{8})\.json")
_JOBS_BG = ".bg"                          # job files, flat
_JOBS_EVENTS = "jobs-events.ndjson"
_JOBS_ALIVE_MAX = 16                    # alive jobs per container
_JOBS_DEPTH_MAX = 1000               # highest chain_depth accepted from the host
_JOBS_TICK_S = 0.5                        # supervisor: one tick every 0.5 s
_JOBS_HEARTBEAT_S = 600.0                 # record touched while the job runs (idle GC)
_JOBS_LOG_MAX = 512 << 20             # beyond: log cut back to its head
_JOBS_LOG_HEAD = 1 << 20
_JOBS_BUDGET_S = 0.05                     # log reading: time per job per tick
_JOBS_CHUNK = 1 << 20                   # chunk read when lines are only counted
_JOBS_SLOW_CHUNK = 64 << 10             # chunk read when each line goes through Python
_JOBS_REGEX_BATCH = 40 << 10                # evaluator batch: its request fits an empty pipe
_JOBS_REGEX_SEEN = 1024                    # characters of a line tested by a regex
_JOBS_REGEX_UNBOUNDED = 2                    # unbounded quantifiers per regex
_JOBS_REGEX_MAX_S = 2.0                   # batch without a reply: evaluator killed, regexes disarmed
_JOBS_EVALUATORS_MAX = 16                    # live regex processes
_JOBS_RESUME_TEST = 16 << 20             # resume: end of the log tested again (match, regex)
_JOBS_LINE_TEST = 4096                   # line cut before match / regex
_JOBS_LINE_SHOWN = 200                     # line cut for display
_JOBS_TAIL = 20                          # tail lines in an event
_JOBS_CONTEXT = 5                        # match / regex: lines before and after
_JOBS_AFTER_S = 1.0                       # wait for the following lines
_JOBS_EVENT_MAX = 4096                # serialized event, in bytes
_JOBS_KEPT = 1000                       # events kept (memory and file)
_JOBS_WATCH_BATCH = 256                    # events per watch reply
_JOBS_WATCH_MAX_S = 25.0
_JOBS_GROUP_S = 0.2                      # watch: grouping window
_JOBS_GRACE_MAX_S = 30.0
_JOBS_COMMAND_MAX = 100_000
_JOBS_TRIGGERS_MAX = 6
_JOBS_PATTERN_MAX = 2000
_JOBS_ENV_MAX = 128
_JOBS_BOUNDS = {"port": (1, 65535), "idle": (10, 3600), "timeout": (1, 86400)}
_ENV_KEY = re.compile(r"[A-Z_][A-Z0-9_]*")
_REDOS = re.compile(r"\([^()]*[+*][^()]*\)[+*]")   # verifierRegexSure of the tool host
_TERMINAL_STATES = frozenset({"exited", "killed", "lost", "failed"})
_SIGNALS = {"TERM": signal.SIGTERM, "KILL": signal.SIGKILL, "INT": signal.SIGINT}
_PROC = "/proc"
_BASH = shutil.which("bash") or "/bin/bash"
# The command comes in $0 and the .exit file in $1: neither is interpolated.
_WRAPPER = ('"$BASH" -c -- "$0"; rc=$?; printf \'%s\\n\' "$rc" > "$1.tmp" '
              '&& PATH=/usr/local/bin:/usr/bin:/bin mv -f -- "$1.tmp" "$1"; exit "$rc"')
# Evaluator: per request, the index of the first line each pattern matches (-1: none).
_EVALUATOR = """
import base64, json, re, sys
for requete in iter(sys.stdin.buffer.readline, b""):
    d = json.loads(requete)
    lignes = [x[:d["t"]].rstrip(b"\\r").decode("utf-8", "replace")[:d["v"]]
              for x in base64.b64decode(d["l"]).split(b"\\n")]
    rendu = []
    for motif in d["p"]:
        r = re.compile(motif)
        rendu.append(next((i for i, t in enumerate(lignes) if r.search(t)), -1))
    sys.stdout.buffer.write(json.dumps(rendu).encode() + b"\\n")
    sys.stdout.buffer.flush()
"""


def _read_small(p: str, maxi: int, end: bool = False) -> Optional[bytes]:
    """Start (or end, whole lines) of a regular file, link not followed; ``None`` otherwise."""
    try:
        fd = os.open(p, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    except OSError:
        return None
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            return None
        start = max(0, st.st_size - maxi) if end else 0
        chunks, pos = [], start
        while pos - start < maxi:
            b = os.pread(fd, min(maxi - (pos - start), _BLOCK), pos)
            if not b:
                break
            chunks.append(b)
            pos += len(b)
        raw = b"".join(chunks)
        return raw[raw.find(b"\n") + 1:] if start else raw
    except OSError:
        return None
    finally:
        os.close(fd)


def _process_stat(pid: int) -> Optional[Tuple[str, int, int]]:
    """(state, group, starttime) from /proc/<pid>/stat; ``None`` if the process does not exist."""
    try:
        with open(f"{_PROC}/{pid}/stat", "rb") as f:
            b = f.read()
        fields = b[b.rindex(b")") + 2:].split()
        return fields[0].decode("ascii", "replace"), int(fields[2]), int(fields[19])
    except (OSError, ValueError, IndexError):
        return None


def _processes() -> Iterator[Tuple[int, int]]:
    """(pid, group) of live processes, zombies excluded."""
    try:
        names = os.listdir(_PROC)
    except OSError:
        return
    for name in names:
        if name.isdigit():
            s = _process_stat(int(name))
            if s is not None and s[0] not in ("Z", "X", "x"):
                yield int(name), s[1]


def _has_marker(pid: int, marker: bytes) -> bool:
    try:
        with open(f"{_PROC}/{pid}/environ", "rb") as f:
            return marker in b"\0" + f.read(1 << 20)
    except OSError:
        return False


def _listening_ports() -> frozenset:
    """Listening TCP ports (state 0A) from /proc/net/tcp and tcp6."""
    ports = set()
    for name in ("tcp", "tcp6"):
        try:
            with open(f"{_PROC}/net/{name}", "rb") as f:
                lines = f.read(16 << 20).splitlines()[1:]
        except OSError:
            continue
        for line in lines:
            c = line.split()
            if len(c) > 3 and c[3] == b"0A":
                with contextlib.suppress(ValueError, IndexError):
                    ports.add(int(c[1].rsplit(b":", 1)[1], 16))
    return frozenset(ports)


def _shown(raw: bytes) -> str:
    """Line for display: what follows the last carriage return, 200 characters at most."""
    raw = raw.rstrip(b"\r")
    s = raw[raw.rfind(b"\r") + 1:][:_JOBS_LINE_SHOWN * 4].decode("utf-8", "replace")
    return s if len(s) <= _JOBS_LINE_SHOWN else s[:_JOBS_LINE_SHOWN - 1] + "…"


def _signal_name(code: Optional[int]) -> Optional[str]:
    try:
        return signal.Signals(code - 128).name if code is not None and code > 128 else None
    except ValueError:
        return None


_SEQ_MAX = 1 << 52                   # a read-back seq stays below 2^52: the events after it stay safe integers for the host


def _safe_int(v: Any) -> Optional[int]:
    return v if isinstance(v, int) and not isinstance(v, bool) else None


def _safe_float(v: Any) -> Optional[float]:
    if not isinstance(v, (int, float)) or isinstance(v, bool):
        return None
    try:
        r = float(v)
    except OverflowError:                                # integer beyond the float range
        return None
    return r if math.isfinite(r) else None


def _reject_non_finite(text: str) -> float:
    """parse_constant/parse_float hook: a non-finite number makes the whole JSON text invalid (ValueError)."""
    r = float(text)
    if not math.isfinite(r):
        raise ValueError("non-finite number")
    return r


def _finite_json(raw: Any) -> Any:
    """json.loads that refuses NaN, Infinity and out-of-range floats such as 1e999."""
    return json.loads(raw, parse_constant=_reject_non_finite, parse_float=_reject_non_finite)


def _job_env(extra: Any, root: str, ident: str) -> Dict[str, str]:
    """Agent environment, HOME, checked ``env`` (execute_shell rules), ELPIS_JOB_ID marker."""
    env = dict(os.environ)
    env["HOME"] = root
    if extra is not None:
        if not isinstance(extra, dict) or len(extra) > _JOBS_ENV_MAX:
            raise Refusal(400, "bad_request", f"env: object of at most {_JOBS_ENV_MAX} variables")
        for k, v in extra.items():
            if (not _ENV_KEY.fullmatch(k) or len(k) > 64 or not isinstance(v, str)
                    or len(v) > 4000 or "\0" in v):
                raise Refusal(400, "bad_request", f"env: {k[:64]} refused")
            env[k] = v
    env["ELPIS_JOB_ID"] = ident
    return env


def _bound_event(e: Dict[str, Any]) -> None:
    """Serialized event kept under ``_JOBS_EVENT_MAX``: the log tail, then the context, are shortened."""
    def size() -> int:
        return len(json.dumps(e, separators=(",", ":"))) + 16      # seq to come
    while size() > _JOBS_EVENT_MAX and e["tail"]:
        e["tail"].pop(0)
    while size() > _JOBS_EVENT_MAX and e["context"]:
        e["context"].pop(0 if len(e["context"]) % 2 else -1)
    if size() > _JOBS_EVENT_MAX and e["line"]:
        e["line"] = e["line"][:_JOBS_LINE_SHOWN // 4]


def _unbounded_quantifiers(pattern: str) -> int:
    """Unbounded quantifiers (*, +, {n,}) of a regex, outside classes and escapes; *? or *+ counts once."""
    n = i = 0
    while i < len(pattern):
        c = pattern[i]
        if c == "\\":
            i += 2
            continue
        if c == "[":
            i += 2 if pattern[i + 1:i + 2] == "^" else 1
            i += 1 if pattern[i:i + 1] == "]" else 0      # "]" at the head of a class: literal
            while i < len(pattern) and pattern[i] != "]":
                i += 2 if pattern[i] == "\\" else 1
            i += 1
            continue
        m = re.match(r"\{[0-9]*,\}", pattern[i:]) if c == "{" else None
        if c in "*+" or m:
            n += 1
            i += m.end() if m else 1
            i += 1 if pattern[i:i + 1] in ("?", "+") else 0
            continue
        i += 1
    return n


class _Evaluator:
    """Separate process (``python3 -I -S``) evaluating a job's regexes: a slow one only freezes itself."""

    def __init__(self) -> None:
        self.proc = subprocess.Popen([sys.executable or "python3", "-I", "-S", "-c", _EVALUATOR],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                     env={"PATH": os.environ.get("PATH", "/usr/bin:/bin")})
        self._buffer = b""
        for f in (self.proc.stdin, self.proc.stdout):
            if f is not None:
                os.set_blocking(f.fileno(), False)

    def ask(self, patterns: list, nbytes: bytes) -> None:
        """One request written at once into the empty pipe (never waits); OSError otherwise."""
        query = json.dumps({"p": patterns, "t": _JOBS_LINE_TEST, "v": _JOBS_REGEX_SEEN,
                              "l": base64.b64encode(nbytes).decode("ascii")}).encode() + b"\n"
        if self.proc.stdin is None or os.write(self.proc.stdin.fileno(), query) != len(query):
            raise OSError(errno.EAGAIN, "truncated sorter request")

    def reply(self, wait_s: float) -> Optional[list]:
        """Reply to the current request, or ``None`` if not there after ``wait_s`` seconds."""
        if self.proc.stdout is None:
            raise OSError(errno.EPIPE, "sorter without output")
        fd = self.proc.stdout.fileno()
        end = time.monotonic() + wait_s
        poller = select.poll()                           # poll: no limit on the descriptor number
        poller.register(fd, select.POLLIN)
        while b"\n" not in self._buffer:
            if not poller.poll(max(0, int((end - time.monotonic()) * 1000))):
                return None
            b = os.read(fd, 1 << 16)
            if not b:
                raise OSError(errno.EPIPE, "sorter stopped")
            self._buffer += b
        line, _, self._buffer = self._buffer.partition(b"\n")
        result = json.loads(line)
        if not isinstance(result, list):
            raise ValueError("invalid sorter response")
        return result

    def close(self) -> None:
        with contextlib.suppress(OSError):
            self.proc.kill()
        with contextlib.suppress(OSError, subprocess.TimeoutExpired):
            self.proc.wait(2)
        for f in (self.proc.stdin, self.proc.stdout):
            if f is not None:
                with contextlib.suppress(OSError):
                    f.close()



# Searcher: a grep regex compiled here, then [index, start, end] of the matched lines of each [[index, text]…] batch.
_SEARCHER = """
import json, re, sys
d = json.loads(sys.stdin.buffer.readline())
try:
    r, rendu = re.compile(d["p"], re.IGNORECASE if d["i"] else 0), {"ok": True}
except (re.error, RecursionError, OverflowError) as e:
    r, rendu = None, {"error": str(e)[:200]}
sys.stdout.buffer.write(json.dumps(rendu).encode() + b"\\n")
sys.stdout.buffer.flush()
for requete in iter(sys.stdin.buffer.readline, b"") if r is not None else ():
    trouvees = []
    for i, texte in json.loads(requete):
        m = r.search(texte)
        if m:
            trouvees.append([i, m.start(), m.end()])
    sys.stdout.buffer.write(json.dumps(trouvees).encode() + b"\\n")
    sys.stdout.buffer.flush()
"""


class _Searcher:
    """Separate process (``python3 -I -S``) compiling and applying a grep regex: a slow one only freezes itself."""

    def __init__(self, pattern: str, ignore_case: bool) -> None:
        self.proc = subprocess.Popen([sys.executable or "python3", "-I", "-S", "-c", _SEARCHER],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                     env={"PATH": os.environ.get("PATH", "/usr/bin:/bin")})
        self._buffer = b""
        for f in (self.proc.stdin, self.proc.stdout):
            if f is not None:
                os.set_blocking(f.fileno(), False)
        deadline = time.monotonic() + _GREP_COMPILE_S
        try:
            result = self._receive(deadline) if self._send({"p": pattern, "i": ignore_case}, deadline) else None
        except (OSError, ValueError):
            result = None
        if not isinstance(result, dict) or result.get("ok") is not True:
            self.close()
            error_code = result.get("error") if isinstance(result, dict) else None
            raise Refusal(400, "bad_regex", str(error_code or "regex not compiled in time")[:200])

    def search(self, batch: Dict[int, str], deadline: float) -> Optional[list]:
        """[index, start, end] of the lines of ``batch`` the regex matches; ``None`` at the deadline or on failure (searcher killed)."""
        try:
            if self._send(list(batch.items()), deadline):
                result = self._receive(deadline)
                if isinstance(result, list) and all(
                        isinstance(x, list) and len(x) == 3 and x[0] in batch
                        and all(_safe_int(v) is not None for v in x) for x in result):
                    return result
        except (OSError, ValueError):
            pass
        self.close()
        return None

    def _send(self, obj: Any, deadline: float) -> bool:
        """``obj`` as one JSON line to the searcher input; false if the pipe stays full until the deadline."""
        if self.proc.stdin is None:
            raise OSError(errno.EPIPE, "searcher without input")
        fd = self.proc.stdin.fileno()
        data = json.dumps(obj).encode() + b"\n"
        poller = select.poll()
        poller.register(fd, select.POLLOUT)
        while data:
            if not poller.poll(max(0, int((deadline - time.monotonic()) * 1000))):
                return False
            with contextlib.suppress(BlockingIOError):
                data = data[os.write(fd, data):]
        return True

    def _receive(self, deadline: float) -> Any:
        """Next JSON line from the searcher, or ``None`` if not there by the deadline."""
        if self.proc.stdout is None:
            raise OSError(errno.EPIPE, "searcher without output")
        fd = self.proc.stdout.fileno()
        poller = select.poll()
        poller.register(fd, select.POLLIN)
        while b"\n" not in self._buffer:
            if not poller.poll(max(0, int((deadline - time.monotonic()) * 1000))):
                return None
            with contextlib.suppress(BlockingIOError):
                b = os.read(fd, 1 << 16)
                if not b:
                    raise OSError(errno.EPIPE, "searcher stopped")
                self._buffer += b
        line, _, self._buffer = self._buffer.partition(b"\n")
        return json.loads(line)

    def close(self) -> None:
        with contextlib.suppress(OSError):
            self.proc.kill()
        with contextlib.suppress(OSError, subprocess.TimeoutExpired):
            self.proc.wait(2)
        for f in (self.proc.stdin, self.proc.stdout):
            if f is not None:
                with contextlib.suppress(OSError):
                    f.close()


class _Job:
    """A background job: its record (``job-<id>.json``) and watch state."""

    FIELDS = ("id", "pid", "starttime", "command", "cwd", "label", "wake_on", "created_at",
              "started_at", "state", "ended_at", "exit_code", "signal", "fired", "chain_depth")

    def __init__(self, ident: str) -> None:
        self.id = ident
        self.pid = self.starttime = 0
        self.command = self.cwd = self.label = ""
        self.wake_on: list = []
        self.created_at = self.started_at = 0.0
        self.ended_at: Optional[float] = None
        self.state = "running"
        self.exit_code: Optional[int] = None
        self.signal: Optional[str] = None
        self.fired: list = []
        self.chain_depth: Optional[int] = None           # depth of the turn that launched it (host)
        self.triggers: list = []                     # (entry, kind, value)
        self.proc: Optional[subprocess.Popen] = None     # launched by THIS agent
        self.fd: Optional[int] = None                    # log, open for reading
        self.pos = self.size = self.lines = self.test_from = 0
        self.partial = self.partial_end = b""            # line in progress: head (tests), end (display)
        self.recent: deque = deque(maxlen=_JOBS_TAIL)
        self.pending: list = []                         # match / regex waiting for their following lines
        self.disarmed: list = []                         # removed regexes: {"spec", "reason"}
        self.evaluator: Optional[_Evaluator] = None            # process of its regexes
        self.batch: Optional[tuple] = None                 # (bytes, sent_at, entries) waiting on the evaluator
        self.end: Optional[tuple] = None                 # end observed, log not caught up yet
        self.end_pos = 0
        self.t0 = self.output = self.heartbeat = time.monotonic()
        self.stopping = False

    @classmethod
    def from_record(cls, d: Dict[str, Any]) -> "_Job":
        """Record read back with types checked: code in /work may have rewritten it."""
        j = cls(d["id"])
        j.pid, j.starttime = _safe_int(d.get("pid")) or 0, _safe_int(d.get("starttime")) or 0
        j.command, j.cwd, j.label = (str(d.get(k) or "")[:_JOBS_COMMAND_MAX]
                                     for k in ("command", "cwd", "label"))
        for k in ("wake_on", "fired"):
            v = d.get(k)
            setattr(j, k, [s for s in v if isinstance(s, str)][:16] if isinstance(v, list) else [])
        j.created_at = _safe_float(d.get("created_at")) or 0.0
        j.started_at = _safe_float(d.get("started_at")) or j.created_at
        j.ended_at = _safe_float(d.get("ended_at"))
        j.state = d["state"] if isinstance(d.get("state"), str) and d["state"] in _TERMINAL_STATES else "running"
        j.exit_code = _safe_int(d.get("exit_code"))
        j.signal = d["signal"] if isinstance(d.get("signal"), str) else None
        p = _safe_int(d.get("chain_depth"))
        j.chain_depth = p if p is not None and 0 <= p <= _JOBS_DEPTH_MAX else None
        j.lines, j.size = _safe_int(d.get("log_lines")) or 0, _safe_int(d.get("log_bytes")) or 0
        v = d.get("disarmed")
        j.disarmed = [{"spec": x["spec"], "reason": str(x.get("reason") or "")[:80]} for x in v
                      if isinstance(x, dict) and isinstance(x.get("spec"), str)][:16] if isinstance(v, list) else []
        j.t0 = time.monotonic() - max(0.0, time.time() - j.started_at)
        return j

    def record(self) -> Dict[str, Any]:
        return {**{k: getattr(self, k) for k in self.FIELDS},
                "log_lines": self.line_count(), "log_bytes": self.size, "disarmed": self.disarmed}

    def duration(self) -> float:
        d = max(0.0, (self.ended_at - self.started_at) if self.ended_at is not None else time.monotonic() - self.t0)
        return d if math.isfinite(d) else 0.0           # stored values may overflow the subtraction

    def line_count(self) -> int:
        return self.lines + (1 if self.partial else 0)

    def queue(self) -> list:
        """End of the log (line in progress included), 20 lines at most."""
        q = list(self.recent)
        if self.partial:
            q.append(_shown(self.partial_end))
        return q[-_JOBS_TAIL:]


class _Jobs:
    """Background jobs of the container (shell_job): launch, supervisor, events, stop, resume."""

    def __init__(self, agent: Agent) -> None:
        self.agent = agent
        self._jv = threading.RLock()                     # the jobs and their state
        self._ev = threading.Condition()                 # the events; wakes the watches
        self._jobs: Dict[str, _Job] = {}
        self._events: deque = deque(maxlen=_JOBS_KEPT)
        self._seq = self._file_lines = 0
        self._thread: Optional[threading.Thread] = None
        self._stopping = threading.Event()

    # ── paths and entries ──────────────────────────────────────────────────
    def _bg(self, create: bool = False) -> str:
        """The .bg folder, a real folder under the root, created if asked."""
        p = os.path.join(self.agent.root, _JOBS_BG)
        if create:
            try:
                os.mkdir(p, _DIR_MODE)
            except FileExistsError:
                pass
            except OSError as e:
                raise _os_refusal(e) from None
        if not _is_real_dir(p):
            raise Refusal(409, "not_dir", ".bg missing, or not a folder")
        return p

    def _file(self, ident: str, ext: str) -> str:
        return os.path.join(self.agent.root, _JOBS_BG, f"job-{ident}.{ext}")

    def _ident(self, v: Any) -> str:
        if not isinstance(v, str) or not _JOB_ID.fullmatch(v):
            raise Refusal(400, "bad_request", "id: 'j-' followed by 8 hexadecimal digits")
        return v

    def _confined_rel(self, v: Any) -> str:
        """Path relative to the root; "..", absolute outside /work or an escaping link: outside_root."""
        if isinstance(v, str) and (".." in v.split("/") or (
                v.startswith("/") and v != "/work" and not v.startswith("/work/"))):
            raise Refusal(403, "outside_root", "path outside /work")
        rel = normalize(v)
        self.agent.resolve(rel)
        return rel

    def _trigger(self, s: str) -> Tuple[str, str, Any]:
        """(entry, kind, value) of a checked wake_on entry (grammar of SPEC §1)."""
        if s == "exit":
            return s, s, None
        kind, _, val = s.partition(":")
        if kind == "match" and val and len(val) <= _JOBS_PATTERN_MAX:
            return s, kind, val
        if kind == "regex" and val:
            if len(val) > _JOBS_PATTERN_MAX or _REDOS.search(val):
                raise Refusal(400, "bad_request", "regex: too long, or nested quantifier (catastrophic backtracking)")
            if _unbounded_quantifiers(val) > _JOBS_REGEX_UNBOUNDED:
                raise Refusal(400, "bad_request",
                            f"regex: at most {_JOBS_REGEX_UNBOUNDED} unbounded quantifiers (*, +, {{n,}})")
            try:
                return s, kind, re.compile(val)
            except (re.error, RecursionError, OverflowError) as e:
                raise Refusal(400, "bad_request", f"invalid regex: {str(e)[:200]}") from None
        if kind in _JOBS_BOUNDS and re.fullmatch(r"[0-9]{1,6}", val):
            minimum, maxi = _JOBS_BOUNDS[kind]
            if minimum <= int(val) <= maxi:
                return s, kind, int(val)
        if kind == "file" and val:
            rel = self._confined_rel(val)
            if rel:
                return s, kind, rel
        raise Refusal(400, "bad_request", f"wake_on: invalid entry '{s[:80]}'")

    def _triggers(self, v: Any) -> list:
        """Checked wake_on without duplicates, "exit" always armed and first."""
        if v is None:
            v = []
        if not isinstance(v, list) or not all(isinstance(s, str) and "\0" not in s for s in v):
            raise Refusal(400, "bad_request", "wake_on: list of strings expected")
        entries = list(dict.fromkeys(["exit", *v]))
        if len(entries) > _JOBS_TRIGGERS_MAX + 1:
            raise Refusal(400, "bad_request", f"wake_on: at most {_JOBS_TRIGGERS_MAX} entries")
        return [self._trigger(s) for s in entries]

    def _exists(self, rel: str) -> bool:
        try:
            return os.path.exists(self.agent.resolve(rel))
        except Refusal:
            return False

    # ── records and logs ───────────────────────────────────────────────────
    def _write_record(self, job: _Job) -> None:
        """``job-<id>.json`` written atomically; a failure is ignored (memory is authoritative)."""
        try:
            bg = self._bg(create=True)
        except Refusal:
            return
        tmp = _temp_name(bg)
        try:
            with open(tmp, "x", encoding="ascii") as f:
                json.dump(job.record(), f, separators=(",", ":"))
            os.replace(tmp, os.path.join(bg, f"job-{job.id}.json"))
            job.heartbeat = time.monotonic()
        except (OSError, ValueError):
            with contextlib.suppress(OSError):
                os.unlink(tmp)

    def _touch(self, job: _Job) -> None:
        """Heartbeat: a running job's record stays recent for the idle GC."""
        job.heartbeat = time.monotonic()
        with contextlib.suppress(OSError, Refusal):
            self._bg()
            os.utime(self._file(job.id, "json"), follow_symlinks=False)

    def _job_from_disk(self, ident: str) -> Optional[_Job]:
        """Record read back and checked; ``None`` if missing or invalid."""
        b = _read_small(self._file(ident, "json"), 1 << 20)
        try:
            d = _finite_json(b) if b else None
        except (ValueError, RecursionError):
            return None
        if not isinstance(d, dict) or d.get("id") != ident:
            return None
        job = _Job.from_record(d)
        for s in job.wake_on:
            with contextlib.suppress(Refusal):
                job.triggers.append(self._trigger(s))
        return job

    def _open_log(self, job: _Job) -> None:
        try:
            fd = os.open(self._file(job.id, "log"), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
        except OSError:
            return
        if stat.S_ISREG(os.fstat(fd).st_mode):
            job.fd = fd
        else:
            os.close(fd)

    def _close_log(self, job: _Job) -> None:
        if job.fd is not None:
            with contextlib.suppress(OSError):
                os.close(job.fd)
            job.fd = None

    def _tail_from_disk(self, job: _Job) -> None:
        """Finished job read back: size and last lines of the log (the line count comes from the record)."""
        with contextlib.suppress(OSError):
            job.size = os.stat(self._file(job.id, "log"), follow_symlinks=False).st_size
        b = _read_small(self._file(job.id, "log"), 16 << 10, end=True) or b""
        for raw in b.rstrip(b"\n").split(b"\n")[-_JOBS_TAIL:] if b else []:
            job.recent.append(_shown(raw))

    def _read_log(self, job: _Job, budget_s: Optional[float], test_lines: bool = True) -> None:
        """Log read within the tick budget (``None``: to the end); regexes go to the job's evaluator."""
        if job.fd is None:
            return
        if budget_s is None:
            with contextlib.suppress(OSError):
                job.size = os.fstat(job.fd).st_size
        if job.size < job.pos:                         # truncated by code in /work
            self._close_evaluator(job)
            job.pos, job.partial, job.partial_end = job.size, b"", b""
        if not test_lines:
            self._close_evaluator(job)                     # stop: the current batch is read again without regexes
        deadline = None if budget_s is None else time.monotonic() + budget_s
        limit = min(job.size, job.end_pos) if job.end is not None else job.size
        while deadline is None or time.monotonic() < deadline:
            if job.batch is not None and not self._receive(job, deadline):
                return
            if job.pos >= limit:
                return
            armed = self._armed(job) if test_lines else []
            regex = [x for x in armed if x[1] == "regex"]
            chunk = (_JOBS_REGEX_BATCH if regex else
                       _JOBS_SLOW_CHUNK if armed or self._awaits_after(job) else _JOBS_CHUNK)
            try:
                b = os.pread(job.fd, min(limit - job.pos, chunk), job.pos)
            except OSError:
                return
            if not b:
                return
            last = b.rfind(b"\n")
            if regex and last >= 0 and job.pos + len(b) > job.test_from:
                if not self._send(job, regex, b, last):
                    return                               # no evaluator free: the chunk waits
                continue
            job.pos += len(b)
            self._append(job, b, {}, test_lines)

    def _armed(self, job: _Job) -> list:
        """match / regex still armed: neither fired nor disarmed."""
        inactive = set(job.fired) | {d["spec"] for d in job.disarmed}
        return [(s, g, v) for s, g, v in job.triggers if g in ("match", "regex") and s not in inactive]

    def _awaits_after(self, job: _Job) -> bool:
        return any(len(a["apres"]) < _JOBS_CONTEXT for a in job.pending)

    def _send(self, job: _Job, regex: list, b: bytes, last: int) -> bool:
        """Sends the chunk's complete lines to the job's evaluator; ``False`` if none is free."""
        specs = [x[0] for x in regex]
        try:
            if job.evaluator is None:
                if sum(j.evaluator is not None for j in self._jobs.values()) >= _JOBS_EVALUATORS_MAX:
                    return False
                job.evaluator = _Evaluator()
            job.evaluator.ask([x[2].pattern for x in regex], job.partial + b[:last])
        except (OSError, ValueError, subprocess.SubprocessError):
            self._disarm(job, specs, "regex disarmed: evaluator failed")
            return True                                  # the chunk is read again without these regexes
        job.batch = (b, time.monotonic(), specs)
        return True

    def _receive(self, job: _Job, deadline: Optional[float]) -> bool:
        """Evaluator reply to the current batch, lines processed; ``False`` while not there."""
        assert job.batch is not None
        b, sent_at, specs = job.batch
        failure = None
        try:
            wait_s = 0.0 if deadline is None else max(0.0, deadline - time.monotonic())
            result = job.evaluator.reply(wait_s) if job.evaluator is not None else None
        except (OSError, ValueError):
            result, failure = None, "regex disarmed: evaluator failed"
        if result is None:
            if failure is None and time.monotonic() - sent_at < _JOBS_REGEX_MAX_S:
                return False
            self._disarm(job, specs, failure or "regex disarmed: too slow")
            return True                                  # the batch is read again without these regexes: no line lost
        job.batch = None
        touched = {s: k for s, k in zip(specs, result) if _safe_int(k) is not None and k >= 0}
        job.pos += len(b)
        self._append(job, b, touched, True)
        if not any(g == "regex" for _, g, _ in self._armed(job)):
            self._close_evaluator(job)
        return True

    def _disarm(self, job: _Job, specs: list, reason: str) -> None:
        """Regexes removed from the job (evaluator slow or broken), reason kept in record and state."""
        for spec in specs:
            if all(d["spec"] != spec for d in job.disarmed):
                job.disarmed.append({"spec": spec, "reason": reason})
        self._close_evaluator(job)
        self._write_record(job)

    def _close_evaluator(self, job: _Job) -> None:
        """Job's evaluator killed; a pending batch will be read again (its position did not move)."""
        if job.evaluator is not None:
            job.evaluator.close()
            job.evaluator = None
        job.batch = None

    def _append(self, job: _Job, b: bytes, touched: Dict[str, int], test_lines: bool) -> None:
        """A log chunk: lines processed one by one if there is something to test, else only counted."""
        literals = ([(s, v) for s, g, v in self._armed(job) if g == "match"]
                     if test_lines and job.pos > job.test_from else [])
        last = b.rfind(b"\n")
        if last < 0:
            self._extend_line(job, b)
            return
        if literals and all("\ufffd" not in v for _, v in literals):
            seen = job.partial + b                         # no searched text in the chunk: counting only
            if not any(v.encode() in seen for _, v in literals):
                literals = []
        if literals or touched or self._awaits_after(job):
            by_line: Dict[int, list] = {}
            for spec, k in touched.items():
                by_line.setdefault(k, []).append(spec)
            lines = b[:last].split(b"\n")
            lines[0] = job.partial + lines[0][:_JOBS_LINE_TEST]
            for k, raw in enumerate(lines):
                self._line(job, raw[:_JOBS_LINE_TEST], literals, by_line.get(k, []))
        else:
            job.lines += b.count(b"\n")
            start = last
            for _ in range(_JOBS_TAIL):
                start = b.rfind(b"\n", 0, start)
                if start < 0:
                    break
            bloc = job.partial + b[:last] if start < 0 else b[start + 1:last]
            for raw in bloc.split(b"\n")[-_JOBS_TAIL:]:
                job.recent.append(_shown(raw[:_JOBS_LINE_TEST]))
        job.partial = job.partial_end = b""
        self._extend_line(job, b[last + 1:])

    def _extend_line(self, job: _Job, b: bytes) -> None:
        if len(job.partial) < _JOBS_LINE_TEST:
            job.partial += b[:_JOBS_LINE_TEST - len(job.partial)]
        job.partial_end = (job.partial_end + b[-1024:])[-1024:]

    def _line(self, job: _Job, raw: bytes, literals: list, regex: list) -> None:
        """A complete line: following lines of pending matches, then match (here) and regex (evaluator)."""
        job.lines += 1
        view = _shown(raw)
        for a in job.pending:
            if len(a["apres"]) < _JOBS_CONTEXT:
                a["apres"].append(view)
        hits = list(regex)
        if literals:
            text = raw.rstrip(b"\r").decode("utf-8", "replace")
            hits += [s for s, v in literals if v in text]
        for spec in hits:
            if spec not in job.fired:
                job.fired.append(spec)
                job.pending.append({"spec": spec, "genre": spec.partition(":")[0], "ligne": view, "apres": [],
                                     "avant": list(job.recent)[-_JOBS_CONTEXT:],
                                     "echeance": time.monotonic() + _JOBS_AFTER_S})
        job.recent.append(view)

    def _flush_pending(self, job: _Job, force: bool) -> None:
        """Match/regex events whose following lines are there, or whose wait expired."""
        now = time.monotonic()
        remaining_items: list = []
        ready_items: list = []
        for a in job.pending:
            ready = force or len(a["apres"]) >= _JOBS_CONTEXT or now >= a["echeance"]
            (ready_items if ready else remaining_items).append(a)
        job.pending = remaining_items
        for a in ready_items:
            self._event(job, a["genre"], a["spec"], still=job.state == "running" and job.end is None,
                            line=a["ligne"],
                            context=[*a["avant"], a["ligne"], *a["apres"]])
        if ready_items:
            self._write_record(job)

    def _rotate(self, job: _Job) -> None:
        """A log over 512 MB is cut back to its head (1 MB), followed by a line saying so."""
        read_fd = job.fd
        try:
            st = os.fstat(read_fd) if read_fd is not None else None
            if read_fd is None or st is None or st.st_size <= _JOBS_LOG_MAX:
                return
            fd = os.open(self._file(job.id, "log"), os.O_WRONLY | os.O_APPEND | os.O_NOFOLLOW | os.O_CLOEXEC)
        except OSError:
            return
        self._close_evaluator(job)                         # a current batch no longer holds: read again later
        try:
            seen = os.fstat(fd)
            if (seen.st_dev, seen.st_ino) != (st.st_dev, st.st_ino):
                return                                   # replaced: no longer the job's log
            head = os.pread(read_fd, _JOBS_LOG_HEAD, 0)
            mark = b"" if not head or head.endswith(b"\n") else b"\n"
            mark += b"[elpis: log truncated, %d bytes dropped]\n" % (st.st_size - len(head))
            os.ftruncate(fd, len(head))
            os.write(fd, mark)
        except OSError:
            return
        finally:
            os.close(fd)
        job.pos = job.size = len(head) + len(mark)
        job.lines = (head + mark).count(b"\n")
        job.partial = job.partial_end = b""
        job.recent.clear()
        job.recent.append(_shown(mark.strip(b"\n")))

    # ── events ─────────────────────────────────────────────────────────────
    def _event(self, job: _Job, trigger: str, spec: Optional[str], still: bool,
                   line: Optional[str] = None, context: Optional[list] = None,
                   by: Optional[str] = None) -> None:
        e = {"seq": 0, "job_id": job.id, "ts": round(time.time(), 3), "trigger": trigger, "spec": spec,
             "state": job.state, "exit_code": job.exit_code, "signal": job.signal,
             "duration_s": round(job.duration(), 1), "line": line, "context": context, "tail": job.queue(),
             "log_lines": job.line_count(), "log_bytes": job.size, "by": by, "still_running": still}
        if job.chain_depth is not None:
            e["chain_depth"] = job.chain_depth
        _bound_event(e)
        with self._ev:
            self._seq += 1
            e["seq"] = self._seq
            self._events.append(e)
            self._log_event(e)
            self._ev.notify_all()

    def _log_event(self, e: Dict[str, Any]) -> None:
        """Line appended to jobs-events.ndjson, rewritten with the last kept ones when it overflows."""
        try:
            bg = self._bg(create=True)
            path = os.path.join(bg, _JOBS_EVENTS)
            if self._file_lines < _JOBS_KEPT + _JOBS_KEPT // 5:
                fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC,
                             _FILE_MODE)
                try:
                    os.write(fd, json.dumps(e, separators=(",", ":")).encode() + b"\n")
                finally:
                    os.close(fd)
                self._file_lines += 1
                return
            tmp = _temp_name(bg)
            try:
                with open(tmp, "x", encoding="ascii") as f:
                    f.writelines(json.dumps(x, separators=(",", ":")) + "\n" for x in self._events)
                os.replace(tmp, path)
            finally:
                with contextlib.suppress(FileNotFoundError):
                    os.unlink(tmp)
            self._file_lines = len(self._events)
        except (OSError, Refusal):
            pass                                         # kept in memory: watch still returns it

    def _reload_events(self, bg: str) -> Tuple[Dict[str, Dict[str, Any]], Dict[str, list]]:
        """jobs-events.ndjson read back: seq continued, last ones kept; ends and firings per job."""
        events = []
        for line in (_read_small(os.path.join(bg, _JOBS_EVENTS), 8 << 20, end=True) or b"").split(b"\n"):
            try:
                e = _finite_json(line)
            except (ValueError, RecursionError):
                continue
            if (isinstance(e, dict) and 0 < (_safe_int(e.get("seq")) or 0) < _SEQ_MAX
                    and isinstance(e.get("job_id"), str) and _JOB_ID.fullmatch(e["job_id"])):
                events.append(e)
        ends: Dict[str, Dict[str, Any]] = {}
        fired_by_job: Dict[str, list] = {}
        for e in events:
            if e.get("trigger") in ("exit", "lost", "killed"):
                ends[e["job_id"]] = e
            if isinstance(e.get("spec"), str):
                fired_by_job.setdefault(e["job_id"], []).append(e["spec"])
        with self._ev:
            self._seq = max([self._seq, *(e["seq"] for e in events)])
            self._events.extend(events[-_JOBS_KEPT:])
            self._file_lines = len(events)
        return ends, fired_by_job

    # ── supervisor ─────────────────────────────────────────────────────────
    def _start_supervisor(self) -> None:
        if self._thread is None and not self._stopping.is_set():
            self._thread = threading.Thread(target=self._supervise, name="elpis-jobs", daemon=True)
            self._thread.start()

    def _supervise(self) -> None:
        """Every 0.5 s: end and triggers of ALL jobs, then their logs, each within its budget."""
        reported: set = set()                            # (job, phase) already reported while still failing
        while not self._stopping.wait(_JOBS_TICK_S):
            failures: list = []
            with self._jv:
                watched = [j for j in self._jobs.values() if j.state == "running" and not j.stopping]
                if not watched and not any(j.stopping for j in self._jobs.values()):
                    self._thread = None
                    return
                ports = _listening_ports() if any(
                    g == "port" and s not in j.fired for j in watched for s, g, _ in j.triggers) else frozenset()
                for phase in ("evaluate", "advance"):
                    for job in watched:
                        try:
                            if phase == "evaluate":
                                self._evaluate(job, ports)
                            else:
                                self._advance(job)
                        except Exception as e:  # noqa: BLE001 — one failing job must not stop the others; reported below
                            failures.append((job.id, phase, e))
                        else:
                            reported.discard((job.id, phase))
            for ident, phase, err in failures:               # logged outside the jobs lock, once per failure streak
                if (ident, phase) not in reported:
                    reported.add((ident, phase))
                    _log.warning("[agent] job %s: %s failed: %s: %s", ident, phase, type(err).__name__, err)

    def _alive(self, job: _Job) -> bool:
        if job.proc is not None:
            return job.proc.poll() is None
        s = _process_stat(job.pid) if job.pid > 0 else None
        return s is not None and s[2] == job.starttime and s[0] not in ("Z", "X", "x")

    def _end(self, job: _Job) -> Optional[Tuple[str, Optional[int], Optional[str]]]:
        """(state, code, signal) of a finished job, ``None`` while it runs; no .exit nor known code: lost."""
        if self._alive(job):
            return None
        b = _read_small(self._file(job.id, "exit"), 32)
        code = int(b) if b and re.fullmatch(rb"[0-9]{1,3}\s*", b) else None
        if code is None and job.proc is not None and job.proc.returncode is not None:
            rc = job.proc.returncode
            code = rc if rc >= 0 else 128 - rc
        if code is None:
            return "lost", None, None
        return "exited", code, _signal_name(code)

    def _evaluate(self, job: _Job, ports: frozenset) -> None:
        """Phase 1, without reading the log: end, size (idle), port, file, idle, timeout, heartbeat."""
        end = self._end(job) if job.end is None else None
        if job.fd is not None:
            with contextlib.suppress(OSError):
                size = os.fstat(job.fd).st_size
                if size > job.size:                  # idle: output seen growing
                    job.output = time.monotonic()
                job.size = size
        if end is not None:
            job.end, job.end_pos = end, job.size       # closed once the log is read up to there
        if job.end is not None:
            return
        now = time.monotonic()
        for spec, kind, val in job.triggers:
            if spec not in job.fired and (
                    (kind == "port" and val in ports)
                    or (kind == "file" and self._exists(val))
                    or (kind == "idle" and now - job.output >= val)
                    or (kind == "timeout" and now - job.t0 >= val)):
                job.fired.append(spec)
                self._event(job, kind, spec, still=True)
                self._write_record(job)
        if now - job.heartbeat >= _JOBS_HEARTBEAT_S:
            self._touch(job)

    def _advance(self, job: _Job) -> None:
        """Phase 2: log read within budget, ripe matches emitted, then end or rotation."""
        self._read_log(job, _JOBS_BUDGET_S)
        self._flush_pending(job, force=False)
        if job.end is None:
            self._rotate(job)
        elif job.batch is None and job.pos >= min(job.size, job.end_pos):
            self._close(job, *job.end)

    def _close(self, job: _Job, state: str, code: Optional[int], sig: Optional[str]) -> None:
        """Observed end: state, pending matches, exit or lost event, record, log closed."""
        end = time.time()
        if state == "exited":
            with contextlib.suppress(OSError):
                end = min(end, os.stat(self._file(job.id, "exit"), follow_symlinks=False).st_mtime)
            if "exit" not in job.fired:
                job.fired.append("exit")
        job.state, job.exit_code, job.signal, job.ended_at = state, code, sig, round(end, 3)
        self._flush_pending(job, force=True)
        self._close_evaluator(job)
        self._rotate(job)
        self._event(job, "exit" if state == "exited" else "lost", "exit" if state == "exited" else None,
                        still=False)
        self._write_record(job)
        self._close_log(job)

    # ── routes ─────────────────────────────────────────────────────────────
    def launch(self, d: Dict[str, Any]) -> Dict[str, Any]:
        """POST /v1/jobs/start: the command, as a watched background task."""
        ident = self._ident(d.get("id"))
        command = d.get("command")
        if (not isinstance(command, str) or not command.strip() or "\0" in command
                or len(command) > _JOBS_COMMAND_MAX):
            raise Refusal(400, "bad_request", f"command: not empty, without NUL, at most {_JOBS_COMMAND_MAX} characters")
        rel = self._confined_rel(d.get("cwd"))
        cwd = self.agent.resolve(rel)
        if not os.path.isdir(cwd):
            raise Refusal(404, "not_found", "working folder missing")
        env = _job_env(d.get("env"), self.agent.root, ident)
        label_text = d.get("label")
        if not isinstance(label_text, str) or not label_text:
            label_text = command[:40]
        triggers = self._triggers(d.get("wake_on"))
        depth = d.get("chain_depth")
        if depth is not None and not (_safe_int(depth) is not None
                                           and 0 <= depth <= _JOBS_DEPTH_MAX):
            raise Refusal(400, "bad_request", f"chain_depth: integer from 0 to {_JOBS_DEPTH_MAX}")
        with self._jv:
            bg = self._bg(create=True)
            if ident in self._jobs or any(os.path.lexists(self._file(ident, x)) for x in ("json", "log")):
                raise Refusal(409, "job_exists", "job already known")
            if sum(j.state == "running" for j in self._jobs.values()) >= _JOBS_ALIVE_MAX:
                raise Refusal(429, "too_many_jobs", f"at most {_JOBS_ALIVE_MAX} live jobs",
                            max=_JOBS_ALIVE_MAX)
            for ext in ("exit", "exit.tmp"):
                with contextlib.suppress(OSError):
                    os.unlink(self._file(ident, ext))
            log_path = os.path.join(bg, f"job-{ident}.log")
            try:
                writer = os.open(log_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_APPEND | os.O_NOFOLLOW
                                   | os.O_CLOEXEC, _FILE_MODE)
            except OSError as e:
                raise _os_refusal(e) from None
            job = _Job(ident)
            job.created_at = round(time.time(), 3)
            try:
                job.fd = os.open(log_path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
                job.proc = subprocess.Popen(
                    [_BASH, "-c", _WRAPPER, command, os.path.join(bg, f"job-{ident}.exit")],
                    cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=writer, stderr=writer,
                    start_new_session=True, umask=0o022)
            except (OSError, ValueError) as e:
                self._close_log(job)
                with contextlib.suppress(OSError):
                    os.unlink(log_path)
                raise Refusal(500, "exec_failed", f"job launch: {e}"[:300]) from None
            finally:
                os.close(writer)
            job.t0 = job.output = time.monotonic()
            job.started_at = round(time.time(), 3)
            job.pid = job.proc.pid
            job.starttime = (_process_stat(job.pid) or ("", 0, 0))[2]
            job.command, job.cwd, job.label = command, rel, label_text[:60].replace("\0", "")
            job.triggers = triggers
            job.wake_on = [x[0] for x in triggers]
            job.chain_depth = depth
            self._jobs[ident] = job
            self._write_record(job)
            self._start_supervisor()
            return {"id": ident, "pid": job.pid, "state": "running", "log": f"{_JOBS_BG}/job-{ident}.log",
                    "started_at": job.started_at, "wake_on": list(job.wake_on)}

    def stop(self, d: Dict[str, Any]) -> Dict[str, Any]:
        """POST /v1/jobs/kill: group and marked processes stopped, killed event; purge if asked."""
        ident = self._ident(d.get("id"))
        name = str(d.get("signal") or "TERM").upper()
        by = d.get("by") or "agent"
        if name not in _SIGNALS or by not in ("agent", "user", "core"):
            raise Refusal(400, "bad_request", "signal: TERM, KILL or INT; by: agent, user or core")
        grace = max(0.0, min(float(d.get("grace_s", 5)), _JOBS_GRACE_MAX_S))
        purge = _truthy(d.get("purge"))
        with self._jv:
            job = self._jobs.get(ident)
            if job is None:
                with contextlib.suppress(Refusal):
                    self._bg()
                    job = self._job_from_disk(ident)
            if job is None and purge:                    # record gone: marked processes swept, files removed
                job = _Job(ident)
                job.state = "lost"
            if job is None:
                raise Refusal(404, "job_not_found", "unknown job")
            if job.stopping:
                raise Refusal(409, "busy", "stop already in progress")
            active = job.state == "running"
            group = job.pid if active and self._alive(job) else 0
            job.stopping = True
        try:
            killed = self._kill(job, group, _SIGNALS[name], grace)
        except BaseException:
            with self._jv:
                job.stopping = False
            raise
        with self._jv:
            job.stopping = False                            # under the lock: the supervisor does not close it
            if active:
                end = self._end(job) or ("", None, None)
                self._read_log(job, None, test_lines=False)
                job.state, job.ended_at = "killed", round(time.time(), 3)
                job.exit_code, job.signal = end[1], end[2] or "SIG" + name
                self._flush_pending(job, force=True)
                self._event(job, "killed", None, still=False, by=by)
                self._write_record(job)
                self._close_log(job)
            elif not killed and not purge:
                raise Refusal(409, "job_not_running", "job already finished", state=job.state)
            result = {"id": job.id, "killed_pids": killed, "state": job.state, "exit_code": job.exit_code,
                     "signal": job.signal}
            if purge:
                self._purge(job)
            return result

    def _kill(self, job: _Job, group: int, sig: int, grace: float) -> list:
        """Signal to the group and the marked processes (left the group via setsid), KILL after the grace."""
        marker = b"\0ELPIS_JOB_ID=" + job.id.encode() + b"\0"
        me = os.getpid()

        def members() -> Dict[int, int]:
            return {pid: g for pid, g in _processes()
                    if pid != me and ((group and g == group) or _has_marker(pid, marker))}

        def notify(targets: Dict[int, int], s: int) -> None:
            if group:
                with contextlib.suppress(OSError):
                    os.killpg(group, s)
            for pid, g in targets.items():
                if not group or g != group:
                    with contextlib.suppress(OSError):
                        os.kill(pid, s)

        left_procs = members()
        touched = set(left_procs)
        notify(left_procs, sig)
        deadline, attempts = time.monotonic() + grace, 0
        while left_procs and attempts < 40:
            time.sleep(0.05)
            if job.proc is not None:
                job.proc.poll()                          # the wrapper, child of the agent: reaped
            left_procs = members()
            touched.update(left_procs)
            if left_procs and time.monotonic() >= deadline:
                notify(left_procs, signal.SIGKILL)
                attempts += 1
        return sorted(touched)

    def _purge(self, job: _Job) -> None:
        """``.bg/job-<id>.*`` removed, job forgotten (conversation deleted)."""
        self._close_evaluator(job)
        self._close_log(job)
        with contextlib.suppress(Refusal):
            self._bg()
            for ext in ("log", "json", "exit", "exit.tmp"):
                with contextlib.suppress(OSError):
                    os.unlink(self._file(job.id, ext))
        self._jobs.pop(job.id, None)

    def _summary(self, job: _Job) -> Dict[str, Any]:
        return {"id": job.id, "state": job.state, "pid": job.pid,
                "alive": job.state == "running" and self._alive(job), "runtime_s": round(job.duration(), 1),
                "log_bytes": job.size, "log_lines": job.line_count(), "last_line": (job.queue() or [""])[-1],
                "wake_on": list(job.wake_on), "fired": list(job.fired), "exit_code": job.exit_code,
                "signal": job.signal, "started_at": job.started_at, "ended_at": job.ended_at,
                "disarmed": [dict(d) for d in job.disarmed]}

    def status(self, ident: str) -> Dict[str, Any]:
        """GET /v1/jobs/status: one job, or all those the agent follows."""
        with self._jv:
            if not ident:
                return {"jobs": [self._summary(j) for j in self._jobs.values()]}
            job = self._jobs.get(self._ident(ident))
            if job is None:
                raise Refusal(404, "job_not_found", "unknown job")
            return {"jobs": [self._summary(job)]}

    def list_jobs(self) -> Dict[str, Any]:
        """GET /v1/jobs/list: the watched jobs, plus the .bg records it does not know."""
        with self._jv:
            result = [self._summary(j) for j in self._jobs.values()]
            known = set(self._jobs)
        try:
            names = sorted(n for n in os.listdir(self._bg()) if _JOB_RECORD.fullmatch(n))[:_JOBS_KEPT]
        except (OSError, Refusal):
            names = []
        for name in names:
            m = _JOB_RECORD.fullmatch(name)
            job = self._job_from_disk(m.group(1)) if m and m.group(1) not in known else None
            if job is not None:
                self._tail_from_disk(job)
                result.append(self._summary(job))
        return {"jobs": result}

    def _since(self, since: int) -> Tuple[list, int]:
        """Events with seq > since (one batch at most) and the last seq they cover; under ``_ev``."""
        fresh = [e for e in self._events if e["seq"] > since][:_JOBS_WATCH_BATCH]
        return fresh, fresh[-1]["seq"] if len(fresh) == _JOBS_WATCH_BATCH else self._seq

    def watch(self, since: int, wait_s: float) -> Iterator[Dict[str, Any]]:
        """POST /v1/jobs/watch: events with seq > since as soon as any, signs of life, summary."""
        deadline = last_tick = time.monotonic()
        deadline += wait_s
        with self._ev:
            reset = since > self._seq
            fresh, last = self._since(0 if reset else since)
        if reset:
            since = 0
        expected = False
        while not fresh and not self._stopping.is_set() and time.monotonic() < deadline:
            if time.monotonic() - last_tick >= _TICK_S:
                last_tick = time.monotonic()
                yield {"tick": True}
            with self._ev:
                self._ev.wait(max(0.0, min(deadline, last_tick + _TICK_S) - time.monotonic()))
                fresh, last = self._since(since)
            expected = True
        if fresh and expected:
            time.sleep(_JOBS_GROUP_S)                   # close events leave together
            with self._ev:
                fresh, last = self._since(since)
        yield from fresh
        with self._jv:
            alive = sum(j.state == "running" for j in self._jobs.values())
        yield {"done": True, "last_seq": last, "running": alive, "reset": reset}

    # ── life cycle ─────────────────────────────────────────────────────────
    def resume(self) -> None:
        """Agent (re)started: seq continued; a live job (starttime checked) is followed, otherwise exit (.exit) or lost."""
        try:
            bg = self._bg()
            names = sorted(n for n in os.listdir(bg) if _JOB_RECORD.fullmatch(n))[:_JOBS_KEPT]
        except (OSError, Refusal):
            return
        ends, fired_by_job = self._reload_events(bg)
        with self._jv:
            for name in names:
                m = _JOB_RECORD.fullmatch(name)
                job = self._job_from_disk(m.group(1)) if m and m.group(1) not in self._jobs else None
                if job is None:
                    continue
                self._jobs[job.id] = job
                job.fired += [s for s in dict.fromkeys(fired_by_job.get(job.id, ())) if s not in job.fired]
                end = ends.get(job.id)
                if job.state == "running" and end is not None:     # event emitted, record behind
                    job.state = end["state"] if isinstance(end.get("state"), str) and end["state"] in _TERMINAL_STATES \
                        else "lost"
                    job.exit_code, job.ended_at = _safe_int(end.get("exit_code")), _safe_float(end.get("ts"))
                    job.signal = end["signal"] if isinstance(end.get("signal"), str) else None
                    self._write_record(job)
                if job.state != "running":
                    self._tail_from_disk(job)
                    continue
                self._open_log(job)                # read again from the start: lines recounted
                job.lines = 0
                if job.fd is not None:
                    st = os.fstat(job.fd)
                    job.size, job.test_from = st.st_size, max(0, st.st_size - _JOBS_RESUME_TEST)
                    job.output = time.monotonic() - max(0.0, time.time() - st.st_mtime)
            if any(j.state == "running" for j in self._jobs.values()):
                self._start_supervisor()

    def close(self) -> None:
        """Agent stop: supervisor and watches stopped; the jobs go on."""
        self._stopping.set()
        with self._ev:
            self._ev.notify_all()
        worker = self._thread
        if worker is not None:
            worker.join(5)
        with self._jv:
            for job in self._jobs.values():
                self._close_evaluator(job)
                self._close_log(job)


_FORWARDER_UID = "10003"                             # network forwarder (egress.py), no server of the user


def _command_name(pid: str) -> str:
    """Program and first arguments of a process, folders removed (``node vite``)."""
    with open(f"/proc/{pid}/cmdline", "rb") as f:
        argv = f.read(4096).decode("utf-8", "replace").split("\0")[:3]
    return " ".join(os.path.basename(a) for a in argv if a)[:60]


def _socket_owners(inodes: Dict[str, int]) -> Dict[int, str]:
    """Port → command, for the listening sockets this account may look at."""
    names: Dict[int, str] = {}
    for pid in filter(str.isdigit, os.listdir("/proc")):
        with contextlib.suppress(OSError):               # process gone, or of another account
            for fd in os.listdir(f"/proc/{pid}/fd"):
                target = os.readlink(f"/proc/{pid}/fd/{fd}")
                port = inodes.get(target[8:-1]) if target.startswith("socket:[") else None
                if port is not None:
                    names.setdefault(port, _command_name(pid))
    return names


def listening_ports() -> list:
    """TCP servers of the container, by port."""
    inodes: Dict[str, int] = {}
    for table in ("/proc/net/tcp", "/proc/net/tcp6"):
        with contextlib.suppress(FileNotFoundError), open(table, encoding="ascii") as f:
            for row in list(f)[1:]:
                cols = row.split()
                if cols[3] == "0A" and cols[7] != _FORWARDER_UID:
                    inodes[cols[9]] = int(cols[1].rsplit(":", 1)[1], 16)
    names = _socket_owners(inodes)
    return [{"port": p, "name": names.get(p, "")} for p in sorted(set(inodes.values()))]


def _connect_local(port: int) -> socket.socket:
    """Connection to a server of the container, whichever loopback it listens on."""
    for host in ("127.0.0.1", "::1"):
        with contextlib.suppress(OSError):
            s = socket.create_connection((host, port), timeout=3)
            s.settimeout(None)
            return s
    raise Refusal(502, "no_server", f"nothing answers on port {port}")


class _Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 600                                        # idle connection
    server: "_Server"
    _headers_sent = False
    _body_read = False

    # unix socket: no client address; no per-request log.
    def address_string(self) -> str:
        return "host"

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        pass

    def end_headers(self) -> None:
        self._headers_sent = True
        super().end_headers()

    def do_GET(self) -> None:
        self._handle()

    def do_POST(self) -> None:
        self._handle()

    def do_PUT(self) -> None:
        self._handle()

    def do_CONNECT(self) -> None:
        """Tunnel to a server of the container (editor web preview)."""
        self._headers_sent, self._body_read, self.close_connection = False, True, True
        host, _, port = self.path.rpartition(":")
        if host != "localhost" or not (port.isascii() and port.isdigit() and 1 <= int(port) <= 65535):
            return self._fail(Refusal(400, "bad_request", "CONNECT localhost:PORT expected"))
        if not self.server.tunnels.acquire(blocking=False):
            return self._fail(Refusal(503, "busy", "too many preview connections"))
        try:
            with _connect_local(int(port)) as upstream:
                self.wfile.write(b"HTTP/1.1 200 Connection established\r\n\r\n")
                self.connection.settimeout(None)
                self.server.agent.mark_activity()
                back = threading.Thread(target=_pump, args=(upstream, self.connection), daemon=True)
                back.start()
                _pump(self.connection, upstream)
                # The browser is gone: a server that does not notice must not keep the tunnel.
                with contextlib.suppress(OSError):
                    upstream.shutdown(socket.SHUT_RDWR)
                back.join()
        except Refusal as r:
            self._fail(r)
        finally:
            self.server.tunnels.release()

    def _handle(self) -> None:
        self._headers_sent = False
        self._body_read = self.command == "GET"
        agent = self.server.agent
        if self.headers.get("X-Elpis-Passive") != "1":
            agent.mark_activity()
        try:
            url = urlsplit(self.path)
            q = {k: v[-1] for k, v in parse_qs(url.query, keep_blank_values=True,
                                                errors="surrogateescape").items()}
            self._route(agent, url.path, q)
        except Refusal as r:
            self._fail(r)
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
        except (ValueError, TypeError) as e:             # malformed parameter
            self._fail(Refusal(400, "bad_request", str(e)))
        except Exception as e:  # noqa: BLE001 — never kill the agent: logged, answered as a 500
            _log.error("[agent] %s %s: %s: %s", self.command, self.path.split("?")[0], type(e).__name__, e, exc_info=True)
            self._fail(Refusal(500, "internal", f"{type(e).__name__}: {e}"))

    def _route(self, agent: Agent, route: str, q: Dict[str, str]) -> None:
        key = (self.command, route)
        if key == ("GET", "/v1/hello"):
            self._json(200, {"agent": "elpis", "version": VERSION, "pid": os.getpid(),
                             "uid": os.getuid(), "root": agent.root,
                             "python": sys.version.split()[0]})
        elif key == ("POST", "/v1/stat"):
            d = self._json_body()
            paths = d.get("paths") or []
            if not isinstance(paths, list) or len(paths) > 10000:
                raise Refusal(400, "bad_request", "paths: list of at most 10,000 paths")
            self._json(200, {"entries": agent.stat_batch(
                paths, _truthy(d.get("hash")), int(d.get("hash_max") or 64 << 20))})
        elif key == ("GET", "/v1/read"):
            self._read(agent, q)
        elif key == ("POST", "/v1/list"):
            d = self._json_body()
            prune, exclude = d.get("prune") or [], d.get("exclude") or []
            kinds = d.get("kinds") or []
            if not all(isinstance(x, list) for x in (prune, exclude, kinds)):
                raise Refusal(400, "bad_request", "prune, exclude, kinds: lists expected")
            lines = agent.list_entries(
                normalize(d.get("path")), max(1, min(int(d.get("depth") or 1), _DEPTH_MAX)),
                max(1, min(int(d.get("max_entries") or 20000), 200000)),
                _truthy(d.get("hidden", True)), [str(x) for x in prune],
                float(d.get("deadline_s") or 30), [str(x) for x in exclude],
                str(d.get("name_contains") or ""), [str(x) for x in kinds],
                str(d.get("name_glob") or ""))
            first_row = next(lines)                      # a refusal leaves BEFORE the 200 header
            self._ndjson(first_row, lines)
        elif key == ("POST", "/v1/tree"):
            d = self._json_body()
            paths, known = d.get("paths") or [], d.get("known") or {}
            if not isinstance(paths, list) or not isinstance(known, dict) or len(paths) + len(known) > 20000:
                raise Refusal(400, "bad_request", "paths: list, known: object, at most 20,000 paths")
            lines = agent.folders(
                [normalize(c) for c in paths], {normalize(k): str(v) for k, v in known.items()},
                _truthy(d.get("hidden", True)), max(0, int(d.get("budget") or 0)),
                max(1, min(int(d.get("max_dir") or 20000), 200000)),
                max(0.1, min(float(d.get("deadline_s") or 10), 60.0)))
            self._ndjson(next(lines), lines)
        elif key == ("POST", "/v1/grep"):
            d = self._json_body()
            paths = d.get("paths") or []
            if not isinstance(paths, list) or len(paths) > 100000:
                raise Refusal(400, "bad_request", "paths: list of at most 100,000 files")
            needle = str(d.get("needle") or "")
            if not needle:
                raise Refusal(400, "bad_request", "needle required")
            match_case = not _truthy(d.get("ignore_case", True))
            searcher = _Searcher(needle, not match_case) if _truthy(d.get("regex")) else None
            self._ndjson({"started": True}, agent.grep(
                paths, needle, match_case,
                int(d.get("max_file_bytes") or 20 << 20), max(1, int(d.get("max_hits") or 2000)),
                width=max(40, min(int(d.get("width") or 260), 4096)),
                files_only=_truthy(d.get("files_only")),
                timeout_s=max(0.1, min(float(d.get("deadline_s") or 600), 600.0)),
                searcher=searcher, context=max(0, min(int(d.get("context") or 0), 1000)),
                max_line=max(1, int(d.get("max_line") or 20000))))
        elif key == ("POST", "/v1/readmany"):
            d = self._json_body()
            paths = d.get("paths") or []
            if not isinstance(paths, list) or len(paths) > 10000:
                raise Refusal(400, "bad_request", "paths: list of at most 10,000 files")
            self._ndjson({"started": True}, agent.read_many(
                paths, max(0, int(d.get("max_file") or 1 << 20)),
                max(0, int(d.get("max_total") or 32 << 20))))
        elif key == ("PUT", "/v1/write"):
            self._json(200, agent.write(
                normalize(q.get("path")), self._body(_int_param(q, "max", _MAX_WRITE)),
                mode=q.get("mode"), parents=_truthy(q.get("parents")),
                if_absent=_truthy(q.get("if_absent")), if_sha256=q.get("if_sha256") or "",
                if_mtime_ns=_int_param(q, "if_mtime_ns", minimum=None)))
        elif key == ("PUT", "/v1/append"):
            self._json(200, agent.append(
                normalize(q.get("path")), self._body(_int_param(q, "max", _MAX_WRITE)),
                parents=_truthy(q.get("parents")), truncate=_truthy(q.get("truncate"))))
        elif key == ("POST", "/v1/fsop"):
            self._json(200, agent.fsop(self._json_body()))
        elif key == ("POST", "/v1/changes/begin"):
            d = self._json_body()
            skipped = d.get("skip") or []
            if not isinstance(skipped, list):
                raise Refusal(400, "bad_request", "skip: list expected")
            self._json(200, agent.snapshot_begin(
                [str(x) for x in skipped], max(1, min(int(d.get("max_entries") or 20000), 200000)),
                max(0.1, min(float(d.get("deadline_s") or 1.5), 30.0)), _truthy(d.get("all_kinds"))))
        elif key == ("POST", "/v1/changes/end"):
            d = self._json_body()
            lines = agent.snapshot_end(
                str(d.get("id") or ""), max(0, min(int(d.get("max_files") or 200), 5000)),
                max(0, int(d.get("max_bytes") or 32 << 20)), max(0, int(d.get("max_file") or 5 << 20)))
            first_row = next(lines)                      # unknown snapshot: refusal BEFORE the 200 header
            self._ndjson(first_row, lines)
        elif key == ("POST", "/v1/git"):
            self._json(200, agent.git(self._json_body()))
        elif key == ("POST", "/v1/archive"):
            a = _archive_args(self._json_body())
            plan = agent.plan_archive(a)                 # a refusal leaves BEFORE the 200 header
            self._frames(plan, lambda output: agent.write_archive(output, a, plan))
        elif key == ("PUT", "/v1/extract"):
            body = self._body(_int_param(q, "max"))
            try:
                self._json(200, agent.extract(
                    normalize(q.get("path")), body, keep=_plain_name(q.get("keep")),
                    leave=q.get("leave") or "", max_bytes=_int_param(q, "max_bytes", 1 << 30) or 0,
                    max_file=_int_param(q, "max_file", 1 << 30) or 0,
                    max_members=_int_param(q, "max_members", 100000) or 0))
            except Refusal:
                for _block in body:                      # read to the end: the error goes out
                    pass                                 # on a synchronized connection
                raise
        elif key == ("POST", "/v1/jobs/start"):
            self._json(200, agent.jobs.launch(self._json_body()))
        elif key == ("POST", "/v1/jobs/kill"):
            self._json(200, agent.jobs.stop(self._json_body()))
        elif key == ("GET", "/v1/jobs/status"):
            self._json(200, agent.jobs.status(q.get("id") or ""))
        elif key == ("GET", "/v1/jobs/list"):
            self._json(200, agent.jobs.list_jobs())
        elif key == ("POST", "/v1/jobs/watch"):
            d = self._json_body()
            since = d.get("since_seq") or 0
            if isinstance(since, bool) or not isinstance(since, int) or since < 0:
                raise Refusal(400, "bad_request", "since_seq: positive integer")
            wait_s = max(0.0, min(float(d.get("wait_s", _JOBS_WATCH_MAX_S)), _JOBS_WATCH_MAX_S))
            self._ndjson({"tick": True}, agent.jobs.watch(since, wait_s))
        elif key == ("GET", "/v1/ports"):
            self._json(200, {"ports": listening_ports()})
        elif key == ("POST", "/v1/shutdown"):
            wanted = self._json_body().get("if_version")
            if wanted and wanted != VERSION:         # already replaced by another one
                raise Refusal(409, "changed", "different version", version=VERSION)
            threading.Thread(target=self.server.shutdown, daemon=True).start()   # before the reply: a client that hangs up early must not cancel the stop
            self._json(200, {"ok": True})
        else:
            raise Refusal(404, "unknown_route", f"{self.command} {route}")

    # ── body ───────────────────────────────────────────────────────────────
    def _body(self, limit: Optional[int]) -> Iterator[bytes]:
        """Request body in blocks; Content-Length required."""
        if self.headers.get("Transfer-Encoding"):
            raise Refusal(411, "length_required", "Content-Length required")
        raw = (self.headers.get("Content-Length") or "0").strip()
        if not (raw.isascii() and raw.isdigit()):
            raise Refusal(400, "bad_request", "Content-Length: positive integer expected")
        reste = int(raw)
        if limit is not None and reste > limit:
            raise Refusal(413, "too_large", "body too large", max=limit)
        while reste:
            b = self.rfile.read(min(reste, _BLOCK))
            if not b:
                raise Refusal(400, "bad_request", "truncated body")
            reste -= len(b)
            yield b
        self._body_read = True

    def _json_body(self) -> Dict[str, Any]:
        raw = b"".join(self._body(_MAX_JSON))
        try:
            d = json.loads(raw or b"{}")
        except (ValueError, RecursionError):
            raise Refusal(400, "bad_request", "invalid JSON") from None
        if not isinstance(d, dict):
            raise Refusal(400, "bad_request", "JSON object expected")
        return d

    # ── replies ────────────────────────────────────────────────────────────
    def _json(self, statut: int, obj: Dict[str, Any]) -> None:
        try:
            raw = json.dumps(obj, separators=(",", ":"), allow_nan=False).encode()
        except ValueError as e:                          # never a non-JSON literal: a 500 instead
            _log.error("[agent] reply not serialisable: %s", e)
            statut, raw = 500, b'{"error":"internal","message":"reply not serialisable"}'
        self.send_response(statut)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        if not self._body_read:
            self.send_header("Connection", "close")      # unread body: stream out of sync
            self.close_connection = True
        self.end_headers()
        self.wfile.write(raw)

    def _fail(self, r: Refusal) -> None:
        if self._headers_sent:                         # a reply has already left:
            self.close_connection = True                 # the client will see a cut stream
            return
        self._json(r.statut, {"error": r.code, "message": r.message, **r.extra})

    def _ndjson(self, first_row: Dict[str, Any], rest: Iterator[Dict[str, Any]]) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()
        buffered: list = []
        size = 0

        def flush_buffer() -> None:
            nonlocal buffered, size
            if buffered:
                b = b"".join(buffered)
                self.wfile.write(b"%x\r\n%s\r\n" % (len(b), b))
                buffered, size = [], 0

        def lines() -> Iterator[Dict[str, Any]]:
            yield first_row
            try:
                yield from rest
            except Refusal as r:                           # mid-stream: last line
                yield {"error": r.code, "message": r.message}
            except Exception as e:  # noqa: BLE001 — mid-stream: logged, reported as the last frame
                _log.error("[agent] stream: %s: %s", type(e).__name__, e, exc_info=True)
                yield {"error": "internal", "message": f"{type(e).__name__}: {e}"}
        last_flush = time.monotonic()
        for obj in lines():
            try:
                b = json.dumps(obj, separators=(",", ":"), allow_nan=False).encode() + b"\n"
            except ValueError as e:                      # never a non-JSON literal: last line is an error
                _log.error("[agent] stream line not serialisable: %s", e)
                b = b'{"error":"internal","message":"reply not serialisable"}\n'
                buffered.append(b)
                break
            buffered.append(b)
            size += len(b)
            if size >= 65536 or time.monotonic() - last_flush >= 1.0:
                flush_buffer()
                last_flush = time.monotonic()
        flush_buffer()
        self.wfile.write(b"0\r\n\r\n")

    def _frames(self, start: Dict[str, Any], write: Any) -> None:
        """Framed reply (``_Output``): ``start``, what ``write(output)`` writes, then its summary or a last ``{"error"}`` frame."""
        self.send_response(200)
        self.send_header("Content-Type", "application/x-elpis-frames")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()
        output = _Output(self.wfile)
        output.json(start)
        try:
            end = write(output)
        except (BrokenPipeError, ConnectionResetError):
            output.abandon()                          # nothing more on this socket
            raise
        except Refusal as r:
            end = {"error": r.code, "message": r.message}
        except OSError as e:
            refusal = _os_refusal(e)
            end = {"error": refusal.code, "message": refusal.message}
        except Exception as e:  # noqa: BLE001 — logged, reported as the final frame
            _log.error("[agent] frames: %s: %s", type(e).__name__, e, exc_info=True)
            end = {"error": "internal", "message": f"{type(e).__name__}: {e}"}
        output.json(end)
        output.finish()

    def _read(self, agent: Agent, q: Dict[str, str]) -> None:
        fd = _open_file(agent.resolve(normalize(q.get("path"))))
        try:
            st = os.fstat(fd)
            info = {"size": str(st.st_size), "mtime_ns": str(st.st_mtime_ns), "ino": str(st.st_ino),
                     "dev": st.st_dev, "mode": stat.S_IMODE(st.st_mode)}
            if (_int_param(q, "expect_size") not in (None, st.st_size)
                    or _int_param(q, "expect_mtime_ns", minimum=None) not in (None, st.st_mtime_ns)
                    or _int_param(q, "expect_ino") not in (None, st.st_ino)):
                raise Refusal(412, "changed", "file changed in the meantime", stat=info)
            start = min(_int_param(q, "offset", 0) or 0, st.st_size)
            n = st.st_size - start
            length = _int_param(q, "length")
            if length is not None:
                n = min(n, length)
            maxi = _int_param(q, "max", _MAX_READ)
            if maxi is not None and n > maxi:
                raise Refusal(413, "too_large", "file too large", stat=info, max=maxi)
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(n))
            self.send_header("X-Elpis-Stat", json.dumps(info, allow_nan=False))
            self.end_headers()
            os.lseek(fd, start, os.SEEK_SET)
            while n:
                b = os.read(fd, min(n, _BLOCK))
                if not b:                                # cut short meanwhile: the client
                    self.close_connection = True         # sees an incomplete body
                    return
                self.wfile.write(b)
                n -= len(b)
        finally:
            os.close(fd)


_MAX_TUNNELS = 96                                         # preview connections at most
_MAX_CONNECTIONS = 128 + _MAX_TUNNELS                     # simultaneous connections at most


def _drain_request(request: Any) -> None:
    """Reads and drops the header and announced body (bounded, short timeout) so the refusal is not an RST."""
    limit = time.monotonic() + 0.5
    buffered = b""
    try:
        while b"\r\n\r\n" not in buffered and len(buffered) < 16384:
            request.settimeout(max(limit - time.monotonic(), 0.01))
            bloc = request.recv(4096)
            if not bloc:
                return
            buffered += bloc
        head, sep, reste = buffered.partition(b"\r\n\r\n")
        m = re.search(rb"(?im)^content-length:[ \t]*(\d+)[ \t]*$", head)
        if not sep or not m or int(m.group(1)) > _MAX_JSON:
            return
        left = int(m.group(1)) - len(reste)
        while left > 0 and time.monotonic() < limit:
            request.settimeout(max(limit - time.monotonic(), 0.01))
            bloc = request.recv(min(left, 65536))
            if not bloc:
                return
            left -= len(bloc)
    except (OSError, ValueError):
        return


class _Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True
    block_on_close = False
    request_queue_size = 128                          # a page opens many tunnels at once

    def __init__(self, socket_path: str, agent: Agent) -> None:
        self.agent = agent
        self._slots = threading.BoundedSemaphore(_MAX_CONNECTIONS)
        self.tunnels = threading.BoundedSemaphore(_MAX_TUNNELS)
        super().__init__(socket_path, _Handler)
        # Only the host reaches the socket: the protection is <P>/.elpis-agent under the private SANDBOX_DIR (privateRoot, packages/sandbox/src/container.ts).
        os.chmod(socket_path, 0o666)                   # the host does not have the container UID

    def process_request(self, request: Any, client_address: Any) -> None:
        if not self._slots.acquire(blocking=False):
            body = b'{"error":"busy","message":"too many connections"}'
            _drain_request(request)
            with contextlib.suppress(OSError):
                request.sendall(b"HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\n"
                                b"Connection: close\r\nContent-Length: %d\r\n\r\n%s" % (len(body), body))
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self._slots.release()
            raise

    def process_request_thread(self, request: Any, client_address: Any) -> None:
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._slots.release()

    def server_close(self) -> None:
        super().server_close()
        self.agent.jobs.close()


def serve(root: str, socket_path: str, relay: str = "", own: bool = False) -> _Server:
    """Server bound to ``socket_path`` (replaces an orphan socket), run by ``serve_forever``; the caller holds the instance lock; ``relay``: host Git relay sockets folder; ``own``: see ``main``."""
    try:
        os.unlink(socket_path)
    except FileNotFoundError:
        pass
    config_git = _write_git_config(os.path.dirname(socket_path) or ".")
    server = _Server(socket_path, Agent(root, relay, config_git, own))
    if not own:
        server.agent.jobs.resume()                   # jobs of a previous agent: watched, finished or lost
    return server


def _instance_lock(folder: str, wait_s: float) -> Optional[int]:
    """fd of the instance lock, or ``None`` if another agent keeps it; a stopping one holds it until it exits, so wait."""
    path = os.path.join(folder, "agent.lock")
    try:
        fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_CLOEXEC, 0o666)
    except PermissionError:                              # left by another UID
        os.unlink(path)
        fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_CLOEXEC, 0o666)
    deadline = time.monotonic() + wait_s
    while True:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return fd
        except BlockingIOError:
            if time.monotonic() > deadline:
                os.close(fd)
                return None
            time.sleep(0.05)


def main(argv: Optional[list] = None) -> int:
    ap = argparse.ArgumentParser(description="Agent de la sandbox Elpis")
    ap.add_argument("--root", default="/work")
    ap.add_argument("--socket", default="/run/elpis/agent.sock")
    ap.add_argument("--relay-dir", default=RELAY_DIR)
    ap.add_argument("--lock-wait", type=float, default=10.0,
                    help="wait for the instance lock (s): an agent that is stopping still holds it")
    ap.add_argument("--own", action="store_true",
                    help="agent of the account's own pages, next to the assistant's: leaves it the background jobs")
    args = ap.parse_args(argv)
    logging.basicConfig(stream=sys.stderr, level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    os.umask(0o022)                                      # a single UID writes into /work
    if _instance_lock(os.path.dirname(args.socket), args.lock_wait) is None:
        return 0
    # The socket stays in place on stop: the next one replaces it (serve).
    server = serve(args.root, args.socket, args.relay_dir, args.own)
    try:
        server.serve_forever(poll_interval=0.2)
    finally:
        server.server_close()                           # supervisor stopped between two ticks
    return 0


if __name__ == "__main__":
    sys.exit(main())
