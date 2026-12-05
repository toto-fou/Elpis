# SPDX-License-Identifier: MIT
"""tests/sandbox/test_agent_integer_text.py — the sandbox agent writes the integers of ``stat`` that can pass 2^53 (``size``, ``mtime_ns``, ``ino``, the ``du`` total) as decimal text, so no JSON reader rounds them; its own counts stay JSON numbers."""
from __future__ import annotations

import json
import os
import shutil
import struct
import tempfile
import threading
from pathlib import Path

import httpx
import pytest

from tests.agent_bac import S

MTIME_NS = 1764000000123456789                       # beyond 2^53: a JSON number would lose its last digits


class _Agent:
    def __init__(self) -> None:
        self.folder = Path(tempfile.mkdtemp(prefix="it-"))
        self.work = self.folder / "w"
        self.work.mkdir()
        (self.work / "a.txt").write_bytes(b"hello")
        os.utime(self.work / "a.txt", ns=(MTIME_NS, MTIME_NS))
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
    return out


def test_stat_read_and_list(agent):
    ino = str(os.stat(agent.work / "a.txt").st_ino)
    with agent.client() as c:
        e = c.post("/v1/stat", json={"paths": ["a.txt"]}).json()["entries"][0]
        assert (e["size"], e["mtime_ns"], e["ino"]) == ("5", str(MTIME_NS), ino)
        assert type(e["dev"]) is int and type(e["mode"]) is int
        r = c.get("/v1/read", params={"path": "a.txt", "expect_mtime_ns": e["mtime_ns"], "expect_ino": e["ino"],
                                      "expect_size": e["size"]})
        assert r.status_code == 200 and r.content == b"hello"
        st = json.loads(r.headers["x-elpis-stat"])
        assert (st["size"], st["mtime_ns"], st["ino"]) == ("5", str(MTIME_NS), ino)
        r = c.get("/v1/read", params={"path": "a.txt", "expect_mtime_ns": str(MTIME_NS + 1)})
        assert r.status_code == 412 and r.json()["stat"]["mtime_ns"] == str(MTIME_NS)
        lines = [json.loads(x) for x in c.post("/v1/list", json={"path": ""}).text.splitlines() if x]
        entry = next(x for x in lines if x.get("path") == "a.txt")
        assert (entry["size"], entry["mtime_ns"]) == ("5", str(MTIME_NS))
        assert type(lines[-1]["count"]) is int


def test_write_append_and_du(agent):
    with agent.client() as c:
        r = c.put("/v1/write", params={"path": "a.txt", "max": 3, "if_mtime_ns": str(MTIME_NS + 1)},
                  content=b"new")
        assert r.status_code == 412 and r.json()["mtime_ns"] == str(MTIME_NS)
        r = c.put("/v1/write", params={"path": "a.txt", "max": 3, "if_mtime_ns": str(MTIME_NS)}, content=b"new")
        w = r.json()
        assert r.status_code == 200 and w["size"] == "3" and w["written"] == 3
        assert w["mtime_ns"] == str(os.stat(agent.work / "a.txt").st_mtime_ns)
        r = c.put("/v1/append", params={"path": "b.part", "max": 2, "truncate": 1}, content=b"ab")
        assert r.json() == {"size": "2"}
        du = c.post("/v1/fsop", json={"op": "du", "path": ""}).json()
        assert du["bytes"] == "5" and type(du["entries"]) is int


def test_raw_archive_entry(agent):
    with agent.client() as c:
        r = c.post("/v1/archive", json={"paths": ["a.txt"], "format": "raw"})
        assert r.status_code == 200
        frames = [json.loads(b) for k, b in _frames(r.content) if k == "J"]
        entry = next(t for t in frames if "entry" in t)
        assert (entry["size"], entry["mtime_ns"]) == ("5", str(MTIME_NS))
        first, last = frames[0], frames[-1]
        assert type(first["bytes"]) is int and type(last["bytes"]) is int


def test_event_seq_beyond_2_53_not_continued(tmp_path):
    bg = tmp_path / ".bg"
    bg.mkdir()
    (bg / "jobs-events.ndjson").write_text(
        '{"seq":5,"job_id":"j-00000001","trigger":"exit"}\n'
        '{"seq":9007199254740993,"job_id":"j-00000002","trigger":"exit"}\n')
    jobs = S.Agent(str(tmp_path)).jobs
    jobs._relire_evenements(str(bg))
    assert jobs._seq == 5
