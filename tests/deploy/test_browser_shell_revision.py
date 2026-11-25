# SPDX-License-Identifier: MIT
"""tests/deploy/test_browser_shell_revision.py — browser modules and the matching Chromium headless shell: installer action, upgrade trigger, doctor revision check."""
from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from tests.deploy import test_comptes_separes_2026_11_21 as _cs, test_installation_hors_ligne_core as _ih
from tests.deploy.test_comptes_separes_2026_11_21 import TALONS, _executable, _harnais
from tests.deploy.test_doctor_comptes_separes_2026_11_24 import CHECK, SANS_COULEUR

depot = _cs.depot
installer_depot = _ih.depot
pytestmark = pytest.mark.skipif(not _ih.CIBLE, reason="no official Node.js archive for this architecture")

SHELL = "chromium_headless_shell-{}/chrome-headless-shell-linux64/chrome-headless-shell"


def _browser_service(root: Path, revision: str = "1255") -> Path:
    bs = root / "browser-service"
    (bs / "node_modules/playwright-core").mkdir(parents=True)
    (bs / "dist").mkdir()
    (bs / "dist/main.mjs").write_text("", encoding="utf-8")
    (bs / "node_modules/playwright-core/browsers.json").write_text(
        json.dumps({"browsers": [{"name": "chromium", "revision": "9"},
                                 {"name": "chromium-headless-shell", "revision": revision}]}), encoding="utf-8")
    return bs


def _lock(path: Path, version: str) -> None:
    path.write_text(json.dumps({"packages": {"": {"name": "b"}, "node_modules/playwright": {"version": version}}}),
                    encoding="utf-8")


# Installer actions: npm ci and the shell install are separate; each dies loudly on failure and prints success only on success.
def _installer_tree(depot, tmp_path, failing):
    v = _ih._version(tmp_path, "24.21.0", npm=f'echo "npm $* in $(pwd)" >> "{tmp_path}/calls"; [ "{failing}" = npm ] && exit 1; exit 0')
    _ih._node_env(depot, v)
    bs = depot / "browser-service"
    (bs / "node_modules/.bin").mkdir(parents=True)
    (bs / "package-lock.json").write_text("{}", encoding="utf-8")
    _executable(bs / "node_modules/.bin/playwright",
                f'#!/bin/sh\necho "playwright $* in $(pwd)" >> "{tmp_path}/calls"; [ "{failing}" = playwright ] && exit 1; exit 0\n')
    return bs


@pytest.mark.parametrize("failing", [None, "npm"])
def test_installer_modules_action_runs_npm_ci(installer_depot, tmp_path, failing):
    bs = _installer_tree(installer_depot, tmp_path, failing)
    r = _ih._installer(installer_depot, "navigateur-modules", PATH=_ih._faux_curl(tmp_path), ELPIS_NODE=str(_ih._faux_node(installer_depot)))
    assert (tmp_path / "calls").read_text(encoding="utf-8").splitlines() == [f"npm ci --no-audit --no-fund in {bs}"]
    if failing is None:
        assert r.returncode == 0 and "Modules du service navigateur installés" in r.stdout, r.stdout + r.stderr
    else:
        assert r.returncode == 1 and "npm ci du service navigateur échoué" in r.stderr and "installés" not in r.stdout
    assert _ih._restes(installer_depot) == []


@pytest.mark.parametrize("failing", [None, "playwright"])
def test_installer_shell_action_runs_playwright_install(installer_depot, tmp_path, failing):
    bs = _installer_tree(installer_depot, tmp_path, failing)
    r = _ih._installer(installer_depot, "navigateur-shell", ELPIS_NODE=str(_ih._faux_node(installer_depot)))
    assert (tmp_path / "calls").read_text(encoding="utf-8").splitlines() == [f"playwright install --only-shell chromium in {bs}"]
    if failing is None:
        assert r.returncode == 0 and "Headless shell de Chromium prêt" in r.stdout, r.stdout + r.stderr
    else:
        assert r.returncode == 1 and "Installation de Chromium échouée" in r.stderr and "prêt" not in r.stdout


# Upgrade: the action runs only when the installed modules differ from the lock.
def _upgrade(depot, installed: str | None, wanted: str, mode: str = "separes", fail: str = "", pw: str = "/nonexistent"):
    bs = _browser_service(depot)
    _lock(bs / "package-lock.json", wanted)
    if installed is not None:
        _lock(bs / "node_modules/.package-lock.json", installed)
    _executable(depot / "deploy/node/installer.sh", f'#!/bin/sh\necho "installer $*" >> "{depot}/calls"\n[ "$1" = navigateur-{fail or "none"} ] && exit 1\nexit 0\n')
    talons = TALONS + ('git() { :; }\nensure_sandbox_image() { :; }\nmigrer_mcp() { :; }\nsystemd_installed() { return 0; }\n'
                       'wait_port() { return 0; }\nnode_ok() { return 0; }\nsudo() { :; }\ncore_cmd() { echo "à jour"; }\n'
                       f'cmd_doctor() {{ :; }}\nmode_installe() {{ echo {mode}; }}\noperateur_separe() {{ return 1; }}\nPY=/bin/true\n')
    return _harnais(depot, "cmd_upgrade --no-backup", talons, FAUX_UID="1000", ELPIS_NODE="/bin/true", PLAYWRIGHT_BROWSERS_PATH=pw)


def _calls(depot) -> list[str]:
    f = depot / "calls"
    return [c for c in f.read_text(encoding="utf-8").splitlines() if c.split()[1].startswith("navigateur")] if f.exists() else []


@pytest.mark.parametrize("installed,wanted,modules", [("1.65.0", "1.65.1", True), ("1.65.1", "1.65.1", False), (None, "1.65.1", True)])
def test_upgrade_reinstalls_modules_only_when_the_lock_changed(depot, installed, wanted, modules):
    # Expected shell revision present: the shell step follows the modules step only.
    pw = depot.parent / "pw"
    (pw / SHELL.format(1255)).parent.mkdir(parents=True)
    (pw / SHELL.format(1255)).write_text("", encoding="utf-8")
    r = _upgrade(depot, installed, wanted, pw=str(pw))
    calls = [c.split()[1] for c in _calls(depot)]
    assert r.returncode == 0, r.stdout + r.stderr
    assert calls == (["navigateur-modules", "navigateur", "navigateur-shell"] if modules else ["navigateur"]), calls
    assert ("service install les copie" in r.stdout + r.stderr) is modules


def test_upgrade_installs_the_shell_when_its_revision_is_missing(depot, tmp_path):
    pw = tmp_path / "pw"
    (pw / SHELL.format(1254)).parent.mkdir(parents=True)
    (pw / SHELL.format(1254)).write_text("", encoding="utf-8")
    r = _upgrade(depot, "1.65.1", "1.65.1", pw=str(pw))
    assert r.returncode == 0 and [c.split()[1] for c in _calls(depot)] == ["navigateur", "navigateur-shell"], r.stdout + r.stderr


def test_upgrade_stops_when_the_shell_cannot_be_installed(depot):
    r = _upgrade(depot, "1.65.1", "1.65.1", fail="shell")
    assert r.returncode != 0 and "Chromium du service navigateur non installé" in r.stderr, r.stdout + r.stderr


def test_upgrade_stops_when_the_modules_cannot_be_installed(depot):
    r = _upgrade(depot, "1.65.0", "1.65.1", fail="modules")
    assert r.returncode != 0 and "Modules du service navigateur non installés" in r.stderr, r.stdout + r.stderr
    assert not any(c.endswith(" navigateur") for c in _calls(depot))


# Doctor: the exact revision read from browsers.json must be present.
def _doctor(depot, pw: Path):
    corps = (CHECK + 'mode_installe() { echo unique; }; conf_json() { echo 200; }\n'
             f'PLAYWRIGHT_BROWSERS_PATH="{pw}"\ndoctor_navigateur_bac')
    return _harnais(depot, corps, FAUX_UID="1000")


def test_doctor_requires_the_exact_shell_revision(depot, tmp_path):
    _browser_service(depot, "1255")
    pw = tmp_path / "pw"
    old = pw / SHELL.format(1254)
    old.parent.mkdir(parents=True)
    old.write_text("", encoding="utf-8")
    out = SANS_COULEUR.sub("", (r := _doctor(depot, pw)).stdout + r.stderr)
    assert f"headless shell de Chromium révision 1255 ({pw}) : NON" in out, out
    assert "playwright install --only-shell chromium" in out and "sudo ./elpis service install" in out
    right = pw / SHELL.format(1255)
    right.parent.mkdir(parents=True)
    right.write_text("", encoding="utf-8")
    out = SANS_COULEUR.sub("", (r := _doctor(depot, pw)).stdout + r.stderr)
    assert re.search(rf"\[ ok  \] navigateur dans le bac : headless shell de Chromium révision 1255 \({re.escape(str(pw))}\)", out), out
