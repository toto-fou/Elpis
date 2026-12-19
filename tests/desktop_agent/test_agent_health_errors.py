# SPDX-License-Identifier: MIT
"""tests/desktop_agent/test_agent_health_errors.py — the open health page answers with fixed texts; the cause of an error goes to the agent's log."""
from __future__ import annotations

import importlib.util
import logging
import os
import sys

import pytest
from fastapi.testclient import TestClient

_AGENT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "desktop-agent"))
_CAUSE = "cannot open /srv/private/display.auth"


@pytest.fixture
def agent(monkeypatch):
    """The agent's modules, loaded fresh and dropped afterwards."""
    before = set(sys.modules)
    monkeypatch.syspath_prepend(_AGENT)
    spec = importlib.util.spec_from_file_location("agent_health_test", os.path.join(_AGENT, "server.py"))
    server = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(server)
    yield server
    for name in set(sys.modules) - before:
        if name.split(".")[0] in ("backends", "normalize", "agent_health_test"):
            sys.modules.pop(name, None)


def test_failing_driver_fixed_text_and_cause_in_the_log(agent, monkeypatch, caplog):
    class Failing:
        name = "failing"

        def health(self):
            raise RuntimeError(_CAUSE)

    monkeypatch.setattr(agent, "backend", Failing())
    with caplog.at_level(logging.ERROR, logger="desktop-agent"):
        answer = TestClient(agent.app).get("/health")
    assert answer.status_code == 200
    body = answer.json()
    assert (body["ok"], body["error"]) == (False, "backend check failed, see the agent log")
    assert "private" not in answer.text and "RuntimeError" not in answer.text
    lines = [r for r in caplog.records if r.name == "desktop-agent"]
    assert len(lines) == 1 and f"RuntimeError: {_CAUSE}" in lines[0].getMessage()
    assert lines[0].exc_info is None  # one line per call: the page is open to anyone on the network


@pytest.fixture
def windows_driver(agent, monkeypatch):
    from backends import windows

    driver = object.__new__(windows.WindowsBackend)
    driver._input_impl = driver._screenshot_impl = "none"
    monkeypatch.setattr(windows.WindowsBackend, "_screen_size", lambda self: (800, 600))
    monkeypatch.setattr(windows, "_automation", lambda: None)
    monkeypatch.delitem(sys.modules, "pywinauto", raising=False)
    return driver


def _package(folder, name, source):
    (folder / name).mkdir()
    (folder / name / "__init__.py").write_text(source, encoding="utf-8")


@pytest.mark.parametrize(("source", "cause"), [
    (f"raise OSError({_CAUSE!r})", f"OSError: {_CAUSE}"),
    ("import comtypes_that_is_missing", "ModuleNotFoundError: No module named 'comtypes_that_is_missing'"),
])
def test_pywinauto_installed_but_broken_cause_in_the_log(windows_driver, monkeypatch, tmp_path, caplog, source, cause):
    _package(tmp_path, "pywinauto", source)
    monkeypatch.syspath_prepend(tmp_path)
    with caplog.at_level(logging.WARNING, logger="desktop-agent"):
        health = windows_driver.health()
    assert (health["pywinauto"], health["pywinauto_error"]) == (False, "import failed, see the agent log")
    assert [cause in r.getMessage() for r in caplog.records if r.name == "desktop-agent"] == [True]


def test_pywinauto_absent_said_as_such(windows_driver, monkeypatch, caplog):
    monkeypatch.setitem(sys.modules, "pywinauto", None)
    health = windows_driver.health()
    assert (health["pywinauto"], health["pywinauto_error"]) == (False, "not installed")
    assert not [r for r in caplog.records if r.name == "desktop-agent"]


def test_pywinauto_present_no_error(windows_driver, monkeypatch, tmp_path):
    _package(tmp_path, "pywinauto", "")
    monkeypatch.syspath_prepend(tmp_path)
    health = windows_driver.health()
    assert health["pywinauto"] is True and "pywinauto_error" not in health
