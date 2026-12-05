# SPDX-License-Identifier: MIT
"""tests/sandbox/test_agent_finite_numbers.py — the sandbox agent never emits NaN/Infinity, whatever job files hold."""
from __future__ import annotations

import io
import json
import shutil
import tempfile
import threading
from pathlib import Path

import httpx
import pytest

from tests.agent_bac import S


def _strict(text: str):
    def refuse(c):
        raise AssertionError(f"non-JSON literal {c}")
    return json.loads(text, parse_constant=refuse)


def _card(ident: str, **extra) -> str:
    base = {"id": ident, "pid": 0, "starttime": 0, "command": "true", "cwd": "", "label": "", "wake_on": [],
            "created_at": 1.0, "started_at": 1.0, "state": "exited", "ended_at": 2.0, "exit_code": 0,
            "signal": None, "fired": [], "chain_depth": None}
    base.update(extra)
    return json.dumps(base)


def _event(seq: int, ident: str, tail: str = "0") -> str:
    return ('{"seq":%d,"job_id":"%s","ts":%s,"trigger":"exit","spec":null,"state":"exited","exit_code":0,'
            '"signal":null,"duration_s":1.0,"line":null,"context":null,"tail":[],"log_lines":0,"log_bytes":0,'
            '"by":null,"still_running":false}' % (seq, ident, tail))


class _Agent:
    def __init__(self, cartes: dict, evenements: list) -> None:
        self.dossier = Path(tempfile.mkdtemp(prefix="fn-"))
        work = self.dossier / "w"
        (work / ".bg").mkdir(parents=True)
        for ident, texte in cartes.items():
            (work / ".bg" / f"job-{ident}.json").write_text(texte)
        if evenements:
            (work / ".bg" / "jobs-events.ndjson").write_text("\n".join(evenements) + "\n")
        self.socket = str(self.dossier / "a.sock")
        self.srv = S.servir(str(work), self.socket)
        threading.Thread(target=self.srv.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()

    def client(self) -> httpx.Client:
        return httpx.Client(transport=httpx.HTTPTransport(uds=self.socket), base_url="http://agent", timeout=30)

    def close(self) -> None:
        self.srv.shutdown()
        self.srv.server_close()
        shutil.rmtree(self.dossier, ignore_errors=True)


_BON, _B1, _B2, _B3, _B4, _B5 = ("j-0000000%d" % i for i in range(6))
_LITTERAUX = ("1e999", "NaN", "Infinity", "-Infinity")


@pytest.fixture
def agent():
    cartes = {_BON: _card(_BON)}
    for ident, lit in zip((_B1, _B2, _B3, _B4), _LITTERAUX):
        cartes[ident] = _card(ident).replace('"created_at": 1.0', f'"created_at": {lit}')
    # finite values whose difference overflows: the derived runtime must stay finite
    cartes[_B5] = _card(_B5, started_at=-1e308, ended_at=1e308)
    evenements = [_event(1, _BON)] + [_event(i + 2, _BON, lit) for i, lit in enumerate(_LITTERAUX)]
    evenements.append(_event(6, _BON))
    a = _Agent(cartes, evenements)
    yield a
    a.close()


def test_card_with_non_finite_number_is_invalid_like_any_bad_card(agent):
    with agent.client() as c:
        for route in ("/v1/jobs/list", "/v1/jobs/status"):
            r = c.get(route)
            jobs = _strict(r.text)["jobs"]
            assert {j["id"] for j in jobs} == {_BON, _B5}, route
        for bad in (_B1, _B2, _B3, _B4):
            r = c.get("/v1/jobs/status", params={"id": bad})
            assert _strict(r.text)["error"] == "job_not_found"
        derived = {j["id"]: j for j in _strict(c.get("/v1/jobs/list").text)["jobs"]}[_B5]
        assert derived["runtime_s"] == 0.0


def test_event_with_non_finite_number_is_skipped_like_any_bad_line(agent):
    with agent.client() as c:
        r = c.post("/v1/jobs/watch", json={"since_seq": 0, "wait_s": 0.1}, headers={"X-Elpis-Passive": "1"})
        lignes = [_strict(x) for x in r.text.splitlines() if x]
    assert [x["seq"] for x in lignes if "seq" in x] == [1, 6]
    assert all("error" not in x for x in lignes)


def test_no_reply_path_emits_a_non_json_literal(agent):
    inf = float("inf")
    agent.srv.agent.jobs.liste = lambda: {"jobs": [{"x": inf}]}
    agent.srv.agent.jobs.veiller = lambda depuis, attente: iter([{"v": float("nan")}])
    with agent.client() as c:
        r = c.get("/v1/jobs/list")
        assert r.status_code == 500 and _strict(r.text)["error"] == "internal"
        r = c.post("/v1/jobs/watch", json={"since_seq": 0, "wait_s": 0.1}, headers={"X-Elpis-Passive": "1"})
        lignes = [_strict(x) for x in r.text.splitlines() if x]
        assert lignes[-1]["error"] == "internal"
        assert c.get("/v1/hello").status_code == 200       # the agent is still alive
    tampon = io.BytesIO()
    sortie = S._Sortie(tampon)
    sortie.json({"x": -inf})
    sortie.fermer()
    assert b"Infinity" not in tampon.getvalue() and b"internal" in tampon.getvalue()


def test_event_seq_read_back_leaves_room_for_the_events_after_it_as_safe_integers():
    top = (1 << 53) - 1                               # the largest integer a JSON reader keeps exact
    room = 1 << 52                                    # a read-back seq stays below it
    a = _Agent({_BON: _card(_BON)}, [_event(x, _BON) for x in (1, room - 1, room, top - 1, top, top + 1)])
    try:
        jobs = a.srv.agent.jobs
        for _ in range(3):
            jobs._evenement(jobs._jobs[_BON], "exit", "exit", False)
        with a.client() as c:
            r = c.post("/v1/jobs/watch", json={"since_seq": 0, "wait_s": 0.1}, headers={"X-Elpis-Passive": "1"})
            lignes = [_strict(x) for x in r.text.splitlines() if x]
        seqs = [x["seq"] for x in lignes if "seq" in x]
        assert seqs == [1, room - 1, room, room + 1, room + 2] and max(seqs) <= top
    finally:
        a.close()
