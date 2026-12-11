# SPDX-License-Identifier: MIT
"""tests/sandbox/test_agent_tree.py — folders of the editor's tree read by the agent: one level each, breadth first within a budget, known folders read again only when they changed, gone folders said."""
from __future__ import annotations

import json
import os
import shutil
import tempfile
import threading
from pathlib import Path

import httpx
import pytest

from tests.agent_bac import S


class _Agent:
    def __init__(self) -> None:
        self.folder = Path(tempfile.mkdtemp(prefix="tr-"))
        self.work = self.folder / "w"
        for d in ("a/b/c", "a/d", "e", ".cache"):
            (self.work / d).mkdir(parents=True)
        for f in ("a/1.txt", "a/b/2.txt", "a/b/c/3.txt", "e/4.txt", ".cache/x", "top.txt"):
            (self.work / f).write_text("x")
        os.symlink("top.txt", self.work / "link")
        self.socket = str(self.folder / "a.sock")
        self.srv = S.servir(str(self.work), self.socket)
        threading.Thread(target=self.srv.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()

    def tree(self, **body: object) -> list:
        with httpx.Client(transport=httpx.HTTPTransport(uds=self.socket), base_url="http://agent", timeout=30) as c:
            r = c.post("/v1/tree", json=body)
        assert r.status_code == 200, r.text
        lines = [json.loads(x) for x in r.text.splitlines() if x]
        assert lines[-1] == {"done": True}
        return lines[:-1]

    def close(self) -> None:
        self.srv.shutdown()
        self.srv.server_close()
        shutil.rmtree(self.folder, ignore_errors=True)


@pytest.fixture
def agent():
    a = _Agent()
    yield a
    a.close()


def _dirs(lines: list) -> dict:
    return {x["dir"]: sorted(map(tuple, x["entries"])) for x in lines if "dir" in x}


def test_one_level_each_links_and_hidden_left_out(agent):
    lines = agent.tree(paths=["", "a"], hidden=False)
    assert _dirs(lines) == {
        "": [("a", "dir"), ("e", "dir"), ("top.txt", "file")],
        "a": [("1.txt", "file"), ("b", "dir"), ("d", "dir")],
    }
    assert all(x["truncated"] is False and x["mtime_ns"].isdigit() for x in lines)
    assert [x["dir"] for x in agent.tree(paths=[""], hidden=True)] == [""]
    assert (".cache", "dir") in _dirs(agent.tree(paths=[""], hidden=True))[""]


def test_breadth_first_within_the_budget(agent):
    assert list(_dirs(agent.tree(paths=[""], hidden=False, budget=1))) == ["", "a"]
    assert list(_dirs(agent.tree(paths=[""], hidden=False, budget=100))) == ["", "a", "e", "a/b", "a/d", "a/b/c"]


def test_known_folders_read_again_only_when_changed(agent):
    first = {x["dir"]: x["mtime_ns"] for x in agent.tree(paths=["", "a", "e"], hidden=False)}
    assert agent.tree(known=first, hidden=False) == []
    (agent.work / "a" / "new.txt").write_text("n")
    shutil.rmtree(agent.work / "e")
    again = agent.tree(known=first, hidden=False)
    assert {"gone": "e"} in again
    assert _dirs(again) == {
        "": [("a", "dir"), ("top.txt", "file")],
        "a": [("1.txt", "file"), ("b", "dir"), ("d", "dir"), ("new.txt", "file")],
    }


def test_a_folder_cut_at_its_cap_and_a_file_is_gone(agent):
    (line,) = agent.tree(paths=["a"], hidden=False, max_dir=2)
    assert len(line["entries"]) == 2 and line["truncated"] is True
    assert agent.tree(paths=["top.txt", "absent"], hidden=False) == [{"gone": "top.txt"}, {"gone": "absent"}]
