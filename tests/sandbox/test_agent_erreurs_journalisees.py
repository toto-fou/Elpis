# SPDX-License-Identifier: MIT
"""tests/sandbox/test_agent_erreurs_journalisees.py — zero silent failure in the sandbox agent: unexpected errors are logged."""
from __future__ import annotations

import logging
import shutil
import tempfile
import threading
import time
from pathlib import Path

import httpx

from tests.agent_bac import S


def test_unexpected_handler_error_is_logged_and_answered_500(monkeypatch, caplog):
    def boom(self, agent, route, q):
        raise ZeroDivisionError("kaput")
    monkeypatch.setattr(S._Gestionnaire, "_router", boom)
    dossier = Path(tempfile.mkdtemp(prefix="er-"))
    try:
        (dossier / "w").mkdir()
        sock = str(dossier / "a.sock")
        srv = S.servir(str(dossier / "w"), sock)
        threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
        try:
            with caplog.at_level(logging.ERROR, logger="elpis.agent"):
                with httpx.Client(transport=httpx.HTTPTransport(uds=sock), base_url="http://agent") as c:
                    r = c.get("/v1/hello")
            assert r.status_code == 500 and "ZeroDivisionError" in r.text
            assert "ZeroDivisionError: kaput" in caplog.text and "/v1/hello" in caplog.text
        finally:
            srv.shutdown()
            srv.server_close()
    finally:
        shutil.rmtree(dossier, ignore_errors=True)


def test_failing_job_is_logged_once_and_does_not_stop_the_others(monkeypatch, caplog):
    jobs = S._Jobs(agent=None)
    sains: list = []
    for ident in ("j-bad", "j-ok"):
        j = S._Job(ident)
        j.state = "running"
        jobs._jobs[ident] = j

    def evaluer(job, ports):
        if job.id == "j-bad":
            raise RuntimeError("evaluate broke")
        sains.append(job.id)
    monkeypatch.setattr(jobs, "_evaluer", evaluer)
    monkeypatch.setattr(jobs, "_avancer", lambda job: None)
    monkeypatch.setattr(S, "_JOBS_TOUR_S", 0.01)
    monkeypatch.setattr(S, "_ports_en_ecoute", lambda: frozenset())
    with caplog.at_level(logging.WARNING, logger="elpis.agent"):
        t = threading.Thread(target=jobs._superviser, daemon=True)
        t.start()
        time.sleep(0.2)
        jobs._arret.set()
        t.join(2)
    msgs = [r.getMessage() for r in caplog.records if "j-bad" in r.getMessage()]
    assert len(msgs) == 1 and "evaluate broke" in msgs[0]
    assert "j-ok" in sains
