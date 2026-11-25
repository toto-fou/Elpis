# SPDX-License-Identifier: MIT
"""tests/deploy/test_format_jeton_service.py — les deux générateurs de jetons de service (configure.py, droits.py) produisent le format que les lecteurs acceptent."""
from __future__ import annotations

import importlib.util
import re
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
FORMAT = re.compile(r"ELPIS_[0-9a-f]{64}")


def _charger(nom: str):
    spec = importlib.util.spec_from_file_location(f"elpis_{nom}_jeton", REPO / "deploy" / f"{nom}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _accepte_par_les_lecteurs(texte: str) -> bool:
    """Lecteurs (RAG, toolhost, core) : valeur épurée, ASCII ; droits.py exige 32 caractères au moins."""
    jeton = texte.strip()
    return bool(jeton) and jeton.isascii() and len(jeton) >= 32 and jeton == texte.rstrip("\n")


@pytest.fixture
def conf(tmp_path, monkeypatch):
    mod = _charger("configure")
    monkeypatch.setattr(mod, "ROOT", tmp_path)
    monkeypatch.setattr(mod, "CONFIG", tmp_path / "config.json")
    monkeypatch.setattr(mod, "USER_DB", tmp_path / "user_db")
    for nom in ("APP_DB_PATH", "APP_SESSION_SECRET"):
        monkeypatch.delenv(nom, raising=False)
    monkeypatch.setenv("ELPIS_PREFIXE_SYSTEME", str(tmp_path / "sys"))
    (tmp_path / "user_db").mkdir()
    return mod


def test_jeton_de_configure_au_format_documente(conf, tmp_path):
    conf.step_secrets({}, False)
    for nom in (".local_mcp_token", ".rag_service_token"):
        texte = (tmp_path / "user_db" / nom).read_text(encoding="utf-8")
        assert FORMAT.fullmatch(texte.strip()) and _accepte_par_les_lecteurs(texte)


def test_jeton_de_droits_au_format_documente():
    texte = _charger("droits").GENRES["jeton"]().decode("ascii")
    assert FORMAT.fullmatch(texte.strip()) and _accepte_par_les_lecteurs(texte)
