# SPDX-License-Identifier: MIT
"""tests/deploy/test_paths_in_env_2026_12_22.py — data folder paths taken out of config.json into .env (configure.py --migrer-mcp, ./elpis start and upgrade), and a new .env written from .env.example."""
from __future__ import annotations

import importlib.util
import json
import shutil

import pytest

from tests.deploy.test_comptes_separes_2026_11_21 import REPO, _harnais, depot as depot

VARIABLES = ("APP_DB_PATH", "APP_MEMORY_DIR", "APP_SANDBOX_DIR", "APP_SKILLS_DIR", "APP_USER_SKILLS_DIR",
             "APP_SKINS_DIR", "APP_OFFICE_CACHE_DIR")


@pytest.fixture
def conf(tmp_path, monkeypatch):
    spec = importlib.util.spec_from_file_location("elpis_configure_paths", REPO / "deploy/configure.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    monkeypatch.setattr(mod, "ROOT", tmp_path)
    monkeypatch.setattr(mod, "CONFIG", tmp_path / "config.json")
    monkeypatch.setattr(mod, "ENV_FILE", tmp_path / ".env")
    for var in VARIABLES:
        monkeypatch.delenv(var, raising=False)
    return mod


def _write(conf, cfg):
    conf.CONFIG.write_text(json.dumps(cfg), encoding="utf-8")


def _read(conf):
    return json.loads(conf.CONFIG.read_text(encoding="utf-8"))


def _out(capsys):
    o = capsys.readouterr()
    return o.out + o.err


def test_defaults_removed_other_values_moved_to_env(conf):
    _write(conf, {"app": {"db_path": "user_db/app.db", "sandbox_dir": "/srv/bacs", "session_secret": "s"},
                  "skills": {"dir": "user_db/global_skills", "user_dir": "perso"},
                  "office_preview": {"cache_dir": "", "slots": 2}})
    assert conf.main(["--migrer-mcp"]) == 0
    assert _read(conf) == {"app": {"session_secret": "s"}, "skills": {}, "office_preview": {"slots": 2}}
    env = conf.ENV_FILE.read_text(encoding="utf-8")
    assert env == (REPO / ".env.example").read_text(encoding="utf-8") + "APP_SANDBOX_DIR=/srv/bacs\nAPP_USER_SKILLS_DIR=perso\n"
    assert conf.main(["--migrer-mcp"]) == 0
    assert conf.ENV_FILE.read_text(encoding="utf-8") == env


def test_a_variable_of_env_wins_and_the_key_goes(conf, capsys):
    conf.ENV_FILE.write_text("APP_SANDBOX_DIR=/srv/env\nAPP_SKINS_DIR=/srv/skins\n", encoding="utf-8")
    _write(conf, {"app": {"sandbox_dir": "/srv/autre"}, "skins": {"dir": "/srv/skins"}})
    assert conf.main(["--migrer-mcp"]) == 0
    assert _read(conf) == {"app": {}, "skins": {}}
    assert conf.ENV_FILE.read_text(encoding="utf-8") == "APP_SANDBOX_DIR=/srv/env\nAPP_SKINS_DIR=/srv/skins\n"
    out = _out(capsys)
    assert "app.sandbox_dir (/srv/autre) retiré" in out and "skins.dir" not in out


@pytest.mark.parametrize("value", ["/srv/mes bacs", "/srv/bacs-é"])
def test_a_value_env_cannot_hold_stays_in_config(conf, capsys, value):
    _write(conf, {"app": {"sandbox_dir": value, "db_path": "user_db/app.db"}})
    assert conf.main(["--migrer-mcp"]) == 0
    assert _read(conf) == {"app": {"sandbox_dir": value}}
    assert not conf.ENV_FILE.exists()
    assert f"écrivez APP_SANDBOX_DIR={value} dans .env" in _out(capsys)


def test_an_exported_variable_of_env_counts(conf):
    conf.ENV_FILE.write_text("export APP_SANDBOX_DIR=/srv/mine\n", encoding="utf-8")
    _write(conf, {"app": {"sandbox_dir": "/srv/old"}})
    assert conf.main(["--migrer-mcp"]) == 0
    assert _read(conf) == {"app": {}} and conf.ENV_FILE.read_text(encoding="utf-8") == "export APP_SANDBOX_DIR=/srv/mine\n"


def test_start_reads_env_again_after_the_migration(depot):
    shutil.copy2(REPO / "deploy/configure.py", depot / "deploy/configure.py")
    (depot / "config.json").write_text(json.dumps({"skins": {"dir": "/srv/skins"}}), encoding="utf-8")
    r = _harnais(depot, 'charger_env; migrer_mcp; printf "%s\\n" "${APP_SKINS_DIR:-vide}"', talons="")
    assert r.stdout.splitlines()[-1] == "/srv/skins", r.stdout + r.stderr
    assert json.loads((depot / "config.json").read_text(encoding="utf-8")) == {"skins": {}}


def test_console_account_removes_what_the_units_fix(conf, monkeypatch, capsys):
    # One account per service: .env is the operator's (unreadable here, the environment stands for it).
    monkeypatch.setattr(conf, "ecrit_fichiers_operateur", lambda: False)
    conf.ENV_FILE.mkdir()
    monkeypatch.setenv("APP_SANDBOX_DIR", "/var/lib/elpis/user_sandboxes")
    _write(conf, {"app": {"sandbox_dir": "/srv/old"}, "skins": {"dir": "/srv/skins"}})
    assert conf.main(["--migrer-mcp"]) == 0
    assert _read(conf) == {"app": {}, "skins": {"dir": "/srv/skins"}}
    assert "skins.dir gardé" in _out(capsys)


def test_unreadable_config_is_left_as_it_is(conf):
    conf.CONFIG.write_text("{pas du json", encoding="utf-8")
    assert conf.main(["--migrer-mcp"]) == 1
    assert conf.CONFIG.read_text(encoding="utf-8") == "{pas du json"


def test_new_env_starts_from_the_template(conf):
    conf.update_env_file({"SSL_CERT_FILE": "/etc/ssl/certs/ca-certificates.crt"})
    texte = conf.ENV_FILE.read_text(encoding="utf-8")
    assert texte == (REPO / ".env.example").read_text(encoding="utf-8") + "SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt\n"
    assert conf.ENV_FILE.stat().st_mode & 0o777 == 0o600
