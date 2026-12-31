# SPDX-License-Identifier: MIT
"""tests/deploy/test_doctor_comptes_separes_2026_11_24.py — doctor avec un compte par service : config.json lu sous sudo (unité de la console), Docker et navigateurs de l'hôte d'outils signalés non vérifiables sous l'opérateur au lieu d'être en défaut, aucun contrôle de Docker tiré d'un `docker info` injoignable."""
from __future__ import annotations

import re

from tests.deploy import test_comptes_separes_2026_11_21 as _cs
from tests.deploy.test_comptes_separes_2026_11_21 import _harnais, _sys

depot = _cs.depot
SANS_COULEUR = re.compile(r"\x1b\[[0-9;]*m")
CHECK = ('bad=0; check() { local lib="$1" conseil="$2"; shift 2; if "$@" >/dev/null 2>&1; then ok "$lib"; '
         'else warn "$lib: NO ($conseil)"; bad=$((bad+1)); fi; }\n')


# Sous sudo, le code de lecture tourne dans l'unité transitoire de la console, à l'environnement neuf : le lien attendu lui est passé.
def test_config_lue_sous_root_dans_l_unite_de_la_console(depot):
    conf = _sys(depot) / "etc/elpis/config"
    conf.mkdir(parents=True)
    (conf / "config.json").write_text('{"executors": {"allow_sudo": false}}', encoding="utf-8")
    (depot / "config.json").unlink()
    (depot / "config.json").symlink_to(conf / "config.json")
    corps = (f'CONFIG_SYS="{conf}"; root_separate() {{ return 0; }}; app_console() {{ env -i PATH="$PATH" "$@"; }}\n'
             'conf_json \'print((conf(sys.argv[1]).get("executors") or {}).get("allow_sudo"))\' "$ROOT/config.json"')
    r = _harnais(depot, corps)
    assert r.stdout.strip() == "False", r.stdout + r.stderr


# Sans démon joignable, `docker info --format` rend 0 et des valeurs vides (version) ou nulles (SwapLimit) : les contrôles tirés de Docker s'arrêtent, sans fausse alerte ; joignable sans options de sécurité, ils ont lieu.
def test_isolation_sans_docker_joignable(depot):
    (depot / "services/sandbox-agent").mkdir(parents=True)
    for name in ("start.sh", "egress.py"):
        (depot / "services/sandbox-agent" / name).write_text("", encoding="utf-8")
    corps = ('bad=0; docker() { case " $* " in *ServerVersion*|*SecurityOptions*) echo; return 0 ;; *" --format "*) echo false; return 0 ;; *) return 1 ;; esac; }\n'
             'doctor_sandbox_isolation; echo "bad=$bad"')
    r = _harnais(depot, corps)
    assert "swap" not in r.stderr and "bad=0" in r.stdout, r.stdout + r.stderr
    r = _harnais(depot, corps.replace("*ServerVersion*|*SecurityOptions*) echo;", "*ServerVersion*) echo 27.1.1; return 0 ;; *SecurityOptions*) echo;"))
    assert "kernel without container swap limit" in r.stderr, r.stdout + r.stderr


# Opérateur sans accès à Docker sous un compte par service : non vérifiable, pas en défaut, sauf service Docker arrêté ; en compte unique ou sous root, toujours vérifié.
def test_docker_sous_l_operateur_non_verifiable(depot):
    corps = (CHECK + 'installed_mode() { echo separes; }; docker() { return 1; }\n'
             'systemctl() { [ "$*" = "is-active --quiet docker" ]; }\ndoctor_docker; echo "bad=$bad"')
    r = _harnais(depot, corps, FAUX_UID="1000")
    assert "not verifiable by this account (doctor with sudo)" in r.stdout and "bad=0" in r.stdout, r.stdout + r.stderr
    r = _harnais(depot, corps.replace('[ "$*" = "is-active --quiet docker" ]', "return 3"), FAUX_UID="1000")
    assert "Docker: NO (service stopped" in r.stderr and "bad=1" in r.stdout and "not verifiable by this account" not in r.stdout, r.stdout + r.stderr
    # Démarré à la demande par son socket (docker.socket) ou installé en snap : pas en défaut.
    for unite in ("docker.socket", "snap.docker.dockerd"):
        r = _harnais(depot, corps.replace('[ "$*" = "is-active --quiet docker" ]', f'[ "$*" = "is-active --quiet {unite}" ]'), FAUX_UID="1000")
        assert "not verifiable by this account" in r.stdout and "bad=0" in r.stdout, r.stdout + r.stderr
    r = _harnais(depot, corps.replace("echo separes", "echo unique"), FAUX_UID="1000")
    assert "Docker reachable: NO" in r.stderr and "bad=2" in r.stdout, r.stdout + r.stderr
    r = _harnais(depot, corps, FAUX_UID="0")
    assert "Docker reachable: NO" in r.stderr and "bad=2" in r.stdout, r.stdout + r.stderr


# Navigateurs des bacs : ceux que lit l'hôte d'outils (son unité), jamais le cache de root ; hors de portée de l'opérateur, non vérifiables.
def test_navigateurs_de_l_hote_d_outils(depot, tmp_path):
    for d in ("services/browser/node_modules", "services/browser/dist"):
        (depot / d).mkdir(parents=True)
    (depot / "services/browser/dist/main.mjs").write_text("", encoding="utf-8")
    (depot / "services/browser/node_modules/playwright-core").mkdir()
    (depot / "services/browser/node_modules/playwright-core/browsers.json").write_text(
        '{"browsers": [{"name": "chromium-headless-shell", "revision": "1"}]}', encoding="utf-8")
    pw = tmp_path / "toolhost/ms-playwright"
    shell = pw / "chromium_headless_shell-1/chrome-headless-shell-linux64/chrome-headless-shell"
    shell.parent.mkdir(parents=True)
    shell.write_text("#!/bin/sh\n", encoding="utf-8")
    shell.chmod(0o755)
    (pw / "chromium_headless_shell-1/INSTALLATION_COMPLETE").write_text("", encoding="utf-8")
    corps = (CHECK + 'installed_mode() { echo separes; }; conf_json() { echo 200; }\n'
             f'systemctl() {{ [ "$1 $2 $3" = "show -p Environment" ] && echo "A=1 PLAYWRIGHT_BROWSERS_PATH={pw}"; }}\n'
             'doctor_sandbox_browser')
    r = _harnais(depot, corps, FAUX_UID="0")
    assert f"[ ok  ] sandbox browser: Chromium headless shell revision 1 ({pw})" in SANS_COULEUR.sub("", r.stdout), r.stdout + r.stderr
    (tmp_path / "toolhost").chmod(0o000)
    try:
        r = _harnais(depot, corps, FAUX_UID="1000")
    finally:
        (tmp_path / "toolhost").chmod(0o755)
    assert f"tool host browsers ({pw}) not verifiable by this account" in r.stdout, r.stdout + r.stderr
    assert "Chromium headless shell" not in r.stdout + r.stderr


# Sous sudo hors d'un compte par service (compte unique), les navigateurs du propriétaire du dépôt, jamais le cache de root.
def test_navigateurs_sous_sudo_en_compte_unique(depot):
    for d in ("services/browser/node_modules", "services/browser/dist"):
        (depot / d).mkdir(parents=True)
    corps = (CHECK + 'installed_mode() { echo unique; }; conf_json() { echo 200; }\n'
             '_browsers() { echo "/srv/navigateurs-de-$1"; }\ndoctor_sandbox_browser')
    r = _harnais(depot, corps, FAUX_UID="0")
    proprio = depot.owner()
    assert f"Chromium headless shell (/srv/navigateurs-de-{proprio})" in r.stdout + r.stderr, r.stdout + r.stderr
