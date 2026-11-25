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


def _superviseur(monkeypatch, evaluer, avancer):
    jobs = S._Jobs(agent=None)
    for ident in ("j-bad", "j-ok"):
        j = S._Job(ident)
        j.state = "running"
        jobs._jobs[ident] = j
    monkeypatch.setattr(jobs, "_evaluer", evaluer)
    monkeypatch.setattr(jobs, "_avancer", avancer)
    monkeypatch.setattr(S, "_JOBS_TOUR_S", 0.01)
    monkeypatch.setattr(S, "_ports_en_ecoute", lambda: frozenset())
    return jobs


def _tourner(jobs, duree=0.15):
    t = threading.Thread(target=jobs._superviser, daemon=True)
    t.start()
    time.sleep(duree)
    return t


def _arreter(jobs, t):
    jobs._arret.set()
    t.join(2)


def _messages(caplog, ident="j-bad"):
    return [r.getMessage() for r in caplog.records if ident in r.getMessage()]


def test_failing_job_is_logged_once_and_does_not_stop_the_others(monkeypatch, caplog):
    sains: list = []

    def evaluer(job, ports):
        if job.id == "j-bad":
            raise RuntimeError("evaluate broke")
        sains.append(job.id)
    jobs = _superviseur(monkeypatch, evaluer, lambda job: None)
    with caplog.at_level(logging.WARNING, logger="elpis.agent"):
        t = _tourner(jobs, 0.2)
        _arreter(jobs, t)
    msgs = _messages(caplog)
    assert len(msgs) == 1 and "evaluate broke" in msgs[0] and "j-ok" in sains


def test_job_failure_is_logged_again_after_a_recovery(monkeypatch, caplog):
    etat = {"casse": True}

    def evaluer(job, ports):
        if job.id == "j-bad" and etat["casse"]:
            raise RuntimeError("first")
    jobs = _superviseur(monkeypatch, evaluer, lambda job: None)
    with caplog.at_level(logging.WARNING, logger="elpis.agent"):
        t = _tourner(jobs)
        assert len(_messages(caplog)) == 1
        etat["casse"] = False
        time.sleep(0.1)                                  # recovery clears the key
        etat["casse"] = True
        time.sleep(0.15)
        _arreter(jobs, t)
    assert len(_messages(caplog)) == 2


def test_advance_phase_failure_is_logged(monkeypatch, caplog):
    def avancer(job):
        if job.id == "j-bad":
            raise RuntimeError("advance broke")
    jobs = _superviseur(monkeypatch, lambda job, ports: None, avancer)
    with caplog.at_level(logging.WARNING, logger="elpis.agent"):
        t = _tourner(jobs)
        _arreter(jobs, t)
    msgs = _messages(caplog)
    assert len(msgs) == 1 and "advance failed" in msgs[0] and "advance broke" in msgs[0]
