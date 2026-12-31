# SPDX-License-Identifier: MIT
"""tests/deploy/test_doctor_isolation_bac_2026_11_18.py — « ./elpis doctor » : isolation des bacs (fichiers de démarrage, noyau, moteur, sudo, profils ouverts), fonction extraite du script et jouée avec un faux docker."""
from __future__ import annotations

import json
import os
import stat
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
STARTUP = ("start.sh", "egress.py")


def _fonction() -> str:
    texte = (REPO / "elpis").read_text(encoding="utf-8").splitlines()
    sortie = []
    for nom in ("py_read_json", "conf_json", "doctor_sandbox_isolation"):
        debut = next(i for i, l in enumerate(texte) if l.startswith(f"{nom}() {{"))
        fin = next(i for i in range(debut + 1, len(texte)) if texte[i] == "}")
        sortie.extend(texte[debut:fin + 1])
    return "\n".join(sortie)


def _jouer(tmp_path: Path, *, startup=STARTUP, config=None, secu="name=seccomp", swap="true", docker_ko=False):
    racine = tmp_path / "racine"
    (racine / "services/sandbox-agent").mkdir(parents=True, exist_ok=True)
    for name in startup:
        (racine / "services/sandbox-agent" / name).write_text("", encoding="utf-8")
    if config is not None:
        (racine / "config.json").write_text(config if isinstance(config, str) else json.dumps(config), encoding="utf-8")
    faux = tmp_path / "bin"
    faux.mkdir(exist_ok=True)
    docker = faux / "docker"
    docker.write_text(f"""#!/bin/sh
case "$*" in
  *ServerVersion*) [ "{int(docker_ko)}" = 1 ] && exit 1; echo 27.1.1 ;;
  *SecurityOptions*) [ "{int(docker_ko)}" = 1 ] && exit 1; echo '{secu}' ;;
  *SwapLimit*) echo '{swap}' ;;
  *) exit 1 ;;
esac
""", encoding="utf-8")
    docker.chmod(docker.stat().st_mode | stat.S_IXUSR)
    tete = """set -uo pipefail
info() { printf '[elpis] %s\\n' "$*"; }; ok() { printf '[ ok  ] %s\\n' "$*"; }
warn() { printf '[warn ] %s\\n' "$*" >&2; }
app_cmd() { "$@"; }
"""
    script = f'{tete}ROOT={racine}; bad=0\n{_fonction()}\ndoctor_sandbox_isolation; echo "bad=$bad"'
    env = {"PATH": f"{faux}:{os.environ.get('PATH', '/usr/bin:/bin')}", "LANG": "C.UTF-8", "HOME": str(tmp_path)}
    r = subprocess.run(["bash", "-c", script], env=env, capture_output=True, text=True, timeout=60,
                       stdin=subprocess.DEVNULL)
    bad = int(r.stdout.rsplit("bad=", 1)[1])
    return bad, r.stdout, r.stderr


@pytest.mark.parametrize("startup,bad", [(STARTUP, 0), (("start.sh",), 1), (("egress.py",), 1), ((), 1)])
def test_startup_files_present_or_missing(tmp_path, startup, bad):
    seen, out, err = _jouer(tmp_path, startup=startup, docker_ko=True)
    assert seen == bad
    assert ("sandbox startup files present" in out) == (bad == 0)
    assert ("sandbox startup files missing" in err) == (bad == 1)


def test_docker_illisible_s_arrete_sans_autre_verdict(tmp_path):
    bad, out, err = _jouer(tmp_path, docker_ko=True)
    assert bad == 0 and "sandbox isolation" not in out and "sudo" not in out + err


def test_limite_de_swap_du_noyau(tmp_path):
    _, _, err = _jouer(tmp_path, swap="false")
    assert "kernel without container swap limit" in err
    _, _, err = _jouer(tmp_path / "b", swap="true")
    assert "kernel without container swap limit" not in err


@pytest.mark.parametrize("secu,config,renforcee", [
    ("name=seccomp", {}, False),
    ("name=seccomp name=userns", {}, True),
    ("name=seccomp name=rootless", {}, True),
    ("name=seccomp", {"executors": {"runtime": "runsc"}}, True),
    ("name=seccomp", {"executors": {"runtime": "kata-runtime"}}, True),
    ("name=seccomp", {"executors": {"runtime": ""}}, False),
])
def test_isolation_renforcee_ou_non(tmp_path, secu, config, renforcee):
    bad, out, err = _jouer(tmp_path, secu=secu, config=config)
    assert ("sandbox isolation: reinforced" in out) == renforcee
    assert ("neither userns-remap, nor rootless Docker, nor gVisor" in out) == (not renforcee)
    runtime = config.get("executors", {}).get("runtime")
    assert ("only a network profile that blocks everything works" in err) == bool(runtime)
    assert bad == 0


@pytest.mark.parametrize("config,attendu", [
    (None, "sudo allowed in sandboxes"),
    ({}, "sudo allowed in sandboxes"),
    ({"executors": {}}, "sudo allowed in sandboxes"),
    ({"executors": {"allow_sudo": True}}, "sudo allowed in sandboxes"),
    ({"executors": {"allow_sudo": False}}, "hardened sandboxes: sudo refused"),
    ({"executors": {"allow_sudo": "false"}}, "hardened sandboxes: sudo refused"),
    ({"executors": {"allow_sudo": None}}, "hardened sandboxes: sudo refused"),
    ("{pas du json", "setting executors.allow_sudo not read"),
])
def test_sudo_permis_refuse_ou_illisible(tmp_path, config, attendu):
    bad, out, err = _jouer(tmp_path, config=config)
    assert attendu in out + err
    assert bad == 0
    assert sum(m in out + err for m in ("sudo allowed in sandboxes", "hardened sandboxes", "not read")) == 1


def _profil(pid, mode, **extra):
    return {"id": pid, "name": pid, "mode": mode, **extra}


def _open(pid, **extra):
    return _profil(pid, "bridge", **{"block_metadata": False, "block_lan": False, "block_host": False, **extra})


@pytest.mark.parametrize("profils,cites", [
    ([], ""),
    ([_profil("isolated", "none"), _profil("lan", "allowlist_ip", ips=["192.0.2.1"])], ""),
    ([_open("a")], "a"),
    ([_open("a"), _open("b")], "a b"),
    ([_open("a", block_metadata=True)], ""),
    ([_open("a", block_host=True), _open("b")], "b"),
    ([_profil("unset", "bridge")], ""),  # a protection that is not written is on
    ([_open("unset", block_lan=None)], ""),
])
def test_profils_ouverts_sans_protection_listes(tmp_path, profils, cites):
    bad, out, err = _jouer(tmp_path, config={"executors": {"network_profiles": profils}})
    assert bad == 0
    if cites:
        assert f"network profiles open without protection ({cites})" in out
    else:
        assert "network profiles open without protection" not in out


def test_profils_illisibles_ou_mal_formes_sans_conseil(tmp_path):
    for config in ("{pas du json", {"executors": {"network_profiles": "abc"}}, {"executors": {"network_profiles": ["x", 5]}}):
        bad, out, err = _jouer(tmp_path / str(abs(hash(str(config)))), config=config)
        assert bad == 0 and "network profiles open without protection" not in out
