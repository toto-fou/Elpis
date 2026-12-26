# SPDX-License-Identifier: MIT
"""tests/deploy/test_configure_language.py — interface language chosen at installation: ./elpis configure --language and the wizard's first page."""
from __future__ import annotations

import argparse
import importlib.util
import json
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]


@pytest.fixture
def conf(monkeypatch):
    monkeypatch.delenv("ELPIS_CFG_LANGUAGE", raising=False)
    spec = importlib.util.spec_from_file_location("elpis_configure_language", REPO / "deploy/configure.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _apply(conf, cfg: dict, language: str | None = None, fresh: bool = False) -> dict:
    """The i18n section written by the step when it asks nothing (--yes)."""
    conf.step_language(conf.Prompter(False), argparse.Namespace(language=language), cfg, fresh)
    return cfg.get("i18n", {})


def test_the_languages_offered_are_those_of_the_registry(conf):
    registry = json.loads((REPO / "packages/i18n/languages.json").read_text(encoding="utf-8"))
    offered = [(e["code"], e["name"]) for e in registry if e["status"] != "pseudo"]
    assert conf.interface_languages() == offered
    assert {conf.NEW_CONFIG_LANGUAGE, conf.LEGACY_LANGUAGE} <= {code for code, _name in offered}


def test_a_new_configuration_is_in_english_an_existing_one_keeps_its_language(conf):
    assert _apply(conf, {}, fresh=True) == {"default_language": "en"}
    assert _apply(conf, {"llama": {}}) == {}                              # no i18n section: French, nothing written
    assert _apply(conf, {"i18n": {"default_language": "en"}}) == {"default_language": "en"}


@pytest.mark.parametrize("fresh", [True, False])
def test_the_option_or_the_variable_wins(conf, monkeypatch, fresh):
    assert _apply(conf, {}, "FR", True) == {"default_language": "fr"}
    assert _apply(conf, {}, "en", fresh) == {"default_language": "en"}
    monkeypatch.setenv("ELPIS_CFG_LANGUAGE", "fr")
    assert _apply(conf, {"i18n": {"default_language": "en", "preview": True}}, None, fresh) == {
        "default_language": "fr", "preview": True}


@pytest.mark.parametrize("code", ["xx", "en-XA"])
def test_an_unknown_language_stops_before_anything_is_written(conf, capsys, code):
    cfg: dict = {}
    with pytest.raises(SystemExit) as stop:
        _apply(conf, cfg, code, True)
    assert stop.value.code == 2 and cfg == {}
    offered = ", ".join(code for code, _name in conf.interface_languages())
    assert f'Unknown interface language "{code}": choose one of {offered}.' in "".join(capsys.readouterr())


def test_the_wizard_proposes_the_language_in_place_and_passes_it_on(conf, monkeypatch):
    monkeypatch.syspath_prepend(str(REPO / "deploy"))
    sys.modules.pop("wizard", None)
    import wizard

    class Context:
        reinstall = False

    context = Context()
    assert wizard._language_default({}, context) == "en"
    context.reinstall = True
    assert wizard._language_default({}, context) == "fr"
    assert wizard._language_default({"i18n": {"default_language": "en"}}, context) == "en"
    state = {"engine": "llama.cpp", "llm_url": "http://127.0.0.1:8080", "llm_api_key": "", "llm_model_final": "m",
             "https": "off", "listen": "local", "admin_user": "admin", "language": "fr"}
    argv = wizard.build_outputs(state, "configure", True)["configure"]["argv"]
    assert argv[argv.index("--language") + 1] == "fr"
