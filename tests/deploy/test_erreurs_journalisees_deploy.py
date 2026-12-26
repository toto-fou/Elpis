# SPDX-License-Identifier: MIT
"""tests/deploy/test_erreurs_journalisees_deploy.py — zero silent failure in deploy/*.py: narrowed fallbacks keep their answer and leave a trace; unexpected errors are not swallowed."""
from __future__ import annotations

import contextlib
import importlib.util
import logging
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]


def _charger(nom: str, fichier: str):
    sys.path.insert(0, str(REPO / "deploy"))
    try:
        spec = importlib.util.spec_from_file_location(nom, REPO / "deploy" / fichier)
        mod = importlib.util.module_from_spec(spec)
        sys.modules[nom] = mod                  # dataclasses resolve annotations through sys.modules
        spec.loader.exec_module(mod)
        return mod
    finally:
        sys.path.remove(str(REPO / "deploy"))


@pytest.fixture(scope="module")
def conf():
    return _charger("elpis_configure_err", "configure.py")


def test_read_json_missing_or_corrupt_gives_empty_and_traces(conf, tmp_path, caplog):
    (tmp_path / "bad.json").write_text("{nope", encoding="utf-8")
    assert conf.read_json(tmp_path / "bad.json") == {}
    assert conf.read_json(tmp_path / "absent.json") == {}
    assert conf.read_config_strict(tmp_path / "bad.json") is None
    assert conf.read_config_strict(tmp_path / "absent.json") is None
    # default logger level: a corrupt file is reported at WARNING, a missing one is expected and quiet
    warnings = [r for r in caplog.records if r.levelno == logging.WARNING and "bad.json" in r.getMessage()]
    assert len(warnings) == 2 and "absent.json" not in caplog.text


def test_read_json_does_not_swallow_unexpected_errors(conf, tmp_path, monkeypatch):
    def boom(_p):
        raise RuntimeError("bug")
    monkeypatch.setattr(conf, "read_text", boom)
    with pytest.raises(RuntimeError):
        conf.read_json(tmp_path / "x.json")
    with pytest.raises(RuntimeError):
        conf.read_config_strict(tmp_path / "x.json")


def test_http_json_reports_connection_error_as_text(conf):
    data, err = conf.http_json("http://127.0.0.1:1/x", timeout=1)
    assert data is None and err


def test_primary_ip_falls_back_and_traces(conf, monkeypatch, caplog):
    def boom(*a, **k):
        raise FileNotFoundError("hostname")
    monkeypatch.setattr(conf.subprocess, "run", boom)
    with caplog.at_level(logging.DEBUG, logger="elpis.deploy"):
        assert conf.primary_ip() == conf.socket.gethostname()
    assert "hostname -I failed" in caplog.text


def test_check_db_error_is_returned_and_logged(conf, monkeypatch, caplog):
    def boom(*a, **k):
        raise subprocess.TimeoutExpired("node", 90)
    monkeypatch.setattr(conf.subprocess, "run", boom)
    monkeypatch.setattr(conf, "node_bin", lambda: "node")
    monkeypatch.setattr(conf, "_db_url", lambda t: "postgres://x")
    monkeypatch.setattr(conf, "CORE_CLI", conf.Path(__file__))
    with caplog.at_level(logging.WARNING, logger="elpis.deploy"):
        r = conf._db_check({"password": "p"})
    assert r["ok"] is False and r["error"] and "database check failed" in caplog.text


def test_sqlite_has_data_false_when_unreadable_and_traces(conf, tmp_path, caplog):
    (tmp_path / "x.db").write_bytes(b"not sqlite")
    with caplog.at_level(logging.DEBUG, logger="elpis.deploy"):
        assert conf._sqlite_has_data(tmp_path / "x.db") is False
    assert "not readable as SQLite" in caplog.text


def test_suivi_drawing_failure_falls_back_to_copy_and_logs(tmp_path, monkeypatch, caplog):
    suivi = _charger("elpis_suivi_err", "progress.py")
    s = suivi.Progress(str(tmp_path / "j"), str(tmp_path))
    out: list = []
    monkeypatch.setattr(s, "emit", lambda d: out.append(d))
    monkeypatch.setattr(s, "leave_screen", lambda: None)

    class Cassé:
        resized = False

        def size(self):
            raise RuntimeError("draw bug")
    s.term = Cassé()
    with caplog.at_level(logging.WARNING, logger="elpis.deploy"):
        s.draw()
    assert s.fallback is True and out
    assert "[progress] drawing failed" in caplog.text and "draw bug" in caplog.text


def test_suivi_no_terminal_goes_to_fallback_and_traces(tmp_path, monkeypatch, caplog):
    suivi = _charger("elpis_suivi_err2", "progress.py")
    s = suivi.Progress(str(tmp_path / "j"), str(tmp_path))

    def indisponible():
        raise suivi.T.TuiUnavailable("pas de tty")
    monkeypatch.setattr(suivi.T, "Terminal", indisponible)
    with caplog.at_level(logging.DEBUG, logger="elpis.deploy"):
        s.enter_screen()
    assert s.fallback is True and "[progress] no progress screen" in caplog.text


def test_suivi_terminal_restore_failure_is_logged(tmp_path, caplog):
    suivi = _charger("elpis_suivi_err3", "progress.py")
    s = suivi.Progress(str(tmp_path / "j"), str(tmp_path))

    class T:
        fd = 0     # not a terminal under pytest: tcflush raises termios.error

        def __exit__(self, *a):
            raise OSError("tty gone")
    s.term = T()
    with caplog.at_level(logging.DEBUG, logger="elpis.deploy"):
        s.leave_screen()
    assert s.term is None and "[progress] terminal not restored" in caplog.text and "[progress] keyboard buffer not flushed" in caplog.text


def test_default_sandbox_image_probe_failure_warns(conf, monkeypatch, caplog):
    import argparse

    def boom(*a, **k):
        raise subprocess.TimeoutExpired("build_offline.sh", 10)
    monkeypatch.setattr(conf.subprocess, "run", boom)
    monkeypatch.setattr(conf, "title", lambda s: None)
    monkeypatch.setattr(conf, "section", lambda cfg, name: {})

    def stop(*a, **k):
        raise StopIteration
    monkeypatch.setattr(conf, "pick", stop)
    with pytest.raises(StopIteration):
        conf.step_sandbox(None, argparse.Namespace(sandbox_image=None), {})
    assert any(r.levelno == logging.WARNING and "default sandbox image unknown" in r.getMessage()
               for r in caplog.records)


def test_wizard_docker_probe_failure_warns(monkeypatch, caplog):
    from types import SimpleNamespace
    wiz = _charger("elpis_wizard_err", "wizard.py")

    def boom(*a, **k):
        raise OSError("docker missing")
    monkeypatch.setattr(subprocess, "run", boom)
    st = {"sandbox_image": "x"}
    ctx = SimpleNamespace(have={"caddy": False}, component_reason=lambda c: "", admin=False,
                          reinstall=True)
    with contextlib.suppress(Exception):    # only the probe's trace matters; later steps need a real context
        wiz._detect_installed(st, ctx, "sqlite", {})
    assert st["sandbox"] == "none"
    assert any(r.levelno == logging.WARNING and "sandbox usage probe failed" in r.getMessage()
               for r in caplog.records)
