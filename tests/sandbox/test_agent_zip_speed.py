# SPDX-License-Identifier: MIT
"""tests/sandbox/test_agent_zip_speed.py — zip of the sandbox agent: a member whose head does not compress is stored, the rest is deflated at level 1, and frames carry the archive without being copied."""
from __future__ import annotations

import errno
import io
import os
import shutil
import struct
import tempfile
import threading
import zipfile
import zlib
from pathlib import Path

import httpx
import pytest

from tests.agent_bac import S

TEXT = b"".join(b"const value_%d = compute(%d);\n" % (i, i) for i in range(8000))   # about 230 KiB, compresses well


class _Agent:
    def __init__(self) -> None:
        self.folder = Path(tempfile.mkdtemp(prefix="zs-"))
        self.work = self.folder / "w"
        (self.work / "d").mkdir(parents=True)
        (self.work / "d" / "random.bin").write_bytes(os.urandom(3 * 1024 * 1024 + 123))
        (self.work / "d" / "text.ts").write_bytes(TEXT)
        (self.work / "d" / "small-random.bin").write_bytes(os.urandom(10_000))
        (self.work / "d" / "empty.txt").write_bytes(b"")
        self.socket = str(self.folder / "a.sock")
        self.srv = S.servir(str(self.work), self.socket)
        threading.Thread(target=self.srv.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()

    def client(self) -> httpx.Client:
        return httpx.Client(transport=httpx.HTTPTransport(uds=self.socket), base_url="http://agent", timeout=30)

    def close(self) -> None:
        self.srv.shutdown()
        self.srv.server_close()
        shutil.rmtree(self.folder, ignore_errors=True)


@pytest.fixture
def agent():
    a = _Agent()
    yield a
    a.close()


def _frames(body: bytes) -> list:
    out, i = [], 0
    while i < len(body):
        kind, n = body[i:i + 1].decode(), struct.unpack(">I", body[i + 1:i + 5])[0]
        out.append((kind, body[i + 5:i + 5 + n]))
        i += 5 + n
    assert i == len(body)
    return out


def _zip_of(agent: _Agent) -> tuple:
    with agent.client() as c:
        r = c.post("/v1/archive", json={"paths": ["d"], "base": "d", "format": "zip"})
    assert r.status_code == 200
    frames = _frames(r.content)
    data = b"".join(body for kind, body in frames if kind == "D")
    return zipfile.ZipFile(io.BytesIO(data)), frames


def test_incompressible_head_stored_rest_deflated_level_1(agent):
    z, _ = _zip_of(agent)
    assert z.testzip() is None
    infos = {i.filename: i for i in z.infolist()}
    assert infos["random.bin"].compress_type == zipfile.ZIP_STORED
    assert infos["text.ts"].compress_type == zipfile.ZIP_DEFLATED
    level_1 = zlib.compressobj(1, zlib.DEFLATED, -15)
    assert infos["text.ts"].compress_size == len(level_1.compress(TEXT) + level_1.flush())
    # Below the sample size a member is deflated without a test, and an empty one stays empty.
    assert infos["small-random.bin"].compress_type == zipfile.ZIP_DEFLATED
    assert infos["empty.txt"].file_size == 0
    for name in ("random.bin", "text.ts", "small-random.bin", "empty.txt"):
        assert z.read(name) == (agent.work / "d" / name).read_bytes()


def test_frames_stay_bounded_and_whole_blocks_pass_as_is(agent):
    _, frames = _zip_of(agent)
    sizes = [len(body) for kind, body in frames if kind == "D"]
    assert max(sizes) <= 2 * S._BLOC
    assert sizes.count(S._BLOC) >= 2                     # stored 1 MiB blocks sent on their own
    assert frames[0][0] == "J" and frames[-1][0] == "J"


class _Sink:
    """Non-seekable output, like the agent's reply."""

    def __init__(self) -> None:
        self.data = bytearray()

    def write(self, b) -> int:
        self.data += b
        return len(b)

    def flush(self) -> None:
        pass

    def tell(self) -> int:
        raise OSError(errno.ESPIPE, "not seekable")


def _member(tmp_path: Path, content: bytes, announced: int) -> tuple:
    p = tmp_path / "f.bin"
    p.write_bytes(content)
    st = os.stat(p)
    fake = os.stat_result((st.st_mode, st.st_ino, st.st_dev, st.st_nlink, st.st_uid, st.st_gid, announced,
                           st.st_atime, st.st_mtime, st.st_ctime))
    sink = _Sink()
    w = S._Zip(sink)
    fd = os.open(p, os.O_RDONLY)
    try:
        result = w.fichier("f.bin", fake, fd)
    finally:
        os.close(fd)
    w.fermer()
    return result, zipfile.ZipFile(io.BytesIO(bytes(sink.data)))


def test_file_shortened_since_the_walk_is_reported_and_the_zip_stays_valid(tmp_path):
    (n, error), z = _member(tmp_path, b"abc", 10)
    assert (n, error) == (3, "changed")
    assert z.testzip() is None and z.read("f.bin") == b"abc"
    (n, error), z = _member(tmp_path, b"", 10)
    assert (n, error) == (0, "changed")
    assert z.read("f.bin") == b""


def test_unreadable_head_is_reported_and_the_zip_stays_valid(tmp_path, monkeypatch):
    real_read = os.read

    def failing_read(fd: int, n: int) -> bytes:
        if n > 0:
            raise OSError(errno.EIO, "I/O error")
        return real_read(fd, n)

    monkeypatch.setattr(S.os, "read", failing_read)
    (n, error), z = _member(tmp_path, b"x" * 100, 100)
    monkeypatch.setattr(S.os, "read", real_read)
    assert n == 0 and error == S._refus_os(OSError(errno.EIO, "I/O error")).code
    assert z.testzip() is None and z.read("f.bin") == b""


class _Wfile:
    def __init__(self) -> None:
        self.writes: list = []

    def write(self, b) -> int:
        self.writes.append(bytes(b))
        return len(b)


def _dechunk(raw: bytes) -> bytes:
    out, i = bytearray(), 0
    while True:
        j = raw.index(b"\r\n", i)
        n = int(raw[i:j], 16)
        if n == 0:
            assert raw[j:] == b"\r\n\r\n"
            return bytes(out)
        out += raw[j + 2:j + 2 + n]
        assert raw[j + 2 + n:j + 4 + n] == b"\r\n"
        i = j + 4 + n


def test_small_frame_in_one_write_large_body_written_without_copy():
    wfile = _Wfile()
    out = S._Sortie(wfile)
    out.json({"start": True})
    big = os.urandom(S._BLOC)
    out.write(big)
    out.write(b"tail")
    out.fermer()
    assert len(wfile.writes[0]) < 64                    # the JSON frame: one write
    assert big in wfile.writes                          # the whole block: written as is
    frames = _frames(_dechunk(b"".join(wfile.writes)))
    assert frames == [("J", b'{"start":true}'), ("D", big), ("D", b"tail")]
