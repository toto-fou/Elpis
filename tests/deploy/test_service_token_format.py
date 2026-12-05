# SPDX-License-Identifier: MIT
"""tests/deploy/test_service_token_format.py — the service token generators (configure.py, install_toolhost.sh) produce the format the readers accept."""
from __future__ import annotations

import importlib.util
import re
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
TOKEN_FORMAT = re.compile(r"ELPIS_[0-9a-f]{64}")


def _load(name: str):
    spec = importlib.util.spec_from_file_location(f"elpis_{name}_token", REPO / "deploy" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _accepted_by_readers(text: str) -> bool:
    """Readers (toolhost, core): stripped ASCII value, 32 characters at least."""
    token = text.strip()
    return bool(token) and token.isascii() and len(token) >= 32 and token == text.rstrip("\n")


@pytest.fixture
def conf(tmp_path, monkeypatch):
    mod = _load("configure")
    monkeypatch.setattr(mod, "ROOT", tmp_path)
    monkeypatch.setattr(mod, "CONFIG", tmp_path / "config.json")
    monkeypatch.setattr(mod, "USER_DB", tmp_path / "user_db")
    for name in ("APP_DB_PATH", "APP_SESSION_SECRET"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("ELPIS_PREFIXE_SYSTEME", str(tmp_path / "sys"))
    (tmp_path / "user_db").mkdir()
    return mod


def test_configure_token_has_documented_format(conf, tmp_path):
    conf.step_secrets({}, False)
    text = (tmp_path / "user_db" / ".local_mcp_token").read_text(encoding="utf-8")
    assert TOKEN_FORMAT.fullmatch(text.strip()) and _accepted_by_readers(text)


def test_old_token_kept_then_replaced_with_force(conf, tmp_path):
    db = tmp_path / "user_db"
    old = "A" * 43
    (db / ".local_mcp_token").write_text(old + "\n", encoding="utf-8")
    conf.step_secrets({}, False)
    assert (db / ".local_mcp_token").read_text(encoding="utf-8").strip() == old
    conf.step_secrets({}, True)
    assert TOKEN_FORMAT.fullmatch((db / ".local_mcp_token").read_text(encoding="utf-8").strip())


def test_install_toolhost_generator_has_documented_format():
    script = (REPO / "deploy" / "toolhost" / "install_toolhost.sh").read_text(encoding="utf-8")
    line = next(ln for ln in script.splitlines() if ".local_mcp_token" in ln and "python3 -c" in ln)
    code = re.search(r"python3 -c '([^']+)'", line).group(1)
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True).stdout
    assert TOKEN_FORMAT.fullmatch(out.strip()) and _accepted_by_readers(out)
