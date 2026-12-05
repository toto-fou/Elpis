# SPDX-License-Identifier: MIT
"""The sandbox agent's grep numbers lines as the host's tools do: a line ends
at ``\\r\\n``, ``\\r`` or ``\\n``; other separators (``\\v``, ``\\f``,
``\\x1c``, U+0085, U+2028…) stay inside their line."""
from __future__ import annotations

import pytest

from tests.agent_bac import S

TEXT = "a1\r\nb2\rc3\nd4\ve5\ff6\x1cg7\x85h8 i9\r\r\nj10\r"


def _hits(tmp_path, needle: str, regex: bool) -> list[tuple[int, str]]:
    work = tmp_path / "work"
    work.mkdir()
    (work / "f.txt").write_bytes(TEXT.encode("utf-8"))
    agent = S.Agent(str(work))
    searcher = S._Chercheur(needle, False) if regex else None
    found = agent.grep(["f.txt"], needle, True, 1 << 20, 100, chercheur=searcher)
    return [(h["line"], h["text"]) for h in found if "line" in h]


@pytest.mark.parametrize("regex", [False, True])
@pytest.mark.parametrize(
    ("needle", "expected"),
    [
        ("a1", [(1, "a1")]),
        ("b2", [(2, "b2")]),
        ("c3", [(3, "c3")]),
        ("i9", [(4, "d4\ve5\ff6\x1cg7\x85h8 i9")]),
        ("j10", [(6, "j10")]),
    ],
)
def test_grep_line_numbers(tmp_path, needle, expected, regex):
    assert _hits(tmp_path, needle, regex) == expected


def test_text_lines_split():
    lines = list(S._text_lines([b"a\r\n", b"b\rc\n", b"\r\r\n", b"d\r"]))
    assert lines == [b"a", b"b", b"c", b"", b"", b"d"]
