# SPDX-License-Identifier: MIT
"""tests/sandbox/test_agent_closed_write.py — a file closed to the assistant, saved by the account's own pages: written in place, so that its owner and its rights stay."""
import os
import stat

import pytest

from tests.agent_bac import S


@pytest.fixture
def closed(tmp_path, monkeypatch):
    """Agent of the account, and a file whose owner has the number of its group, as what is closed."""
    p = tmp_path / "secret.env"
    p.write_bytes(b"A=1\nB=2\n")
    p.chmod(0o1606)
    monkeypatch.setattr(S.os, "getegid", lambda: p.stat().st_uid)
    return S.Agent(str(tmp_path), own=True), p


@pytest.mark.parametrize("content", [b"A=1\nB=2\nC=3\n", b"A=1\n", b""])
def test_the_file_keeps_its_inode_and_its_rights(closed, content):
    agent, p = closed
    before = p.stat()
    r = agent.write("secret.env", [content], if_mtime_ns=before.st_mtime_ns)
    after = p.stat()
    assert p.read_bytes() == content
    assert (after.st_ino, stat.S_IMODE(after.st_mode)) == (before.st_ino, 0o1606)
    assert (r["size"], r["created"], r["mtime_ns"]) == (str(len(content)), False, str(after.st_mtime_ns))
    assert os.listdir(p.parent) == ["secret.env"]


def test_no_room_left_changes_nothing(closed, monkeypatch):
    agent, p = closed

    def full(fd, _start, size):
        os.ftruncate(fd, size)  # as ext4 does for the blocks it could take
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(S.os, "posix_fallocate", full)
    with pytest.raises(S.Refusal) as e:
        agent.write("secret.env", [b"longer than before\n"])
    assert e.value.code == "no_space"
    assert p.read_bytes() == b"A=1\nB=2\n"
    assert os.listdir(p.parent) == ["secret.env"]


@pytest.mark.parametrize("own", [True, False])
def test_any_other_file_is_replaced(tmp_path, monkeypatch, own):
    """One of root left by `sudo` among them: nobody else could write in it."""
    p = tmp_path / "a.txt"
    p.write_text("one")
    before = p.stat()
    monkeypatch.setattr(S.os, "getegid", lambda: before.st_uid + (1 if own else 0))
    S.Agent(str(tmp_path), own=own).write("a.txt", [b"two"])
    assert (p.read_text(), p.stat().st_ino != before.st_ino) == ("two", True)
