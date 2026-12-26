# SPDX-License-Identifier: MIT
"""tests/deploy/test_image_sandbox_sudo_2026_12_07.py — image de la sandbox à la mise à jour : un compte sans accès à docker la vérifie par sudo, sans la reconstruire quand elle est là."""
from __future__ import annotations

from pathlib import Path

import pytest

from tests.deploy.test_comptes_separes_2026_11_21 import _executable, _harnais_simple

FAUX_BUILD = """#!/bin/bash
[ "${1:-}" = --print-image ] && { echo elpis/sandbox:1.8.1; exit 0; }
echo "build sudo=${SOUS_SUDO:-0}" >> "$T"; mkdir -p "$(dirname "$0")/build_assets"; exit "${ECHEC_BUILD:-0}"
"""
FAUX_LOAD = """#!/bin/bash
echo "load $(basename "$1") sudo=${SOUS_SUDO:-0}" >> "$T"; exit 0
"""


def _lancer(tmp_path: Path, *, acces: bool, demon: bool = True, presente: bool, archive: bool = False,
            uid: int = 1000, echec_build: int = 0, paquet: str = "") -> tuple[int, list[str], str]:
    sandbox = tmp_path / "depot/deploy/docker/sandbox"
    sandbox.mkdir(parents=True)
    _executable(sandbox / "build_offline.sh", FAUX_BUILD)
    _executable(sandbox / "load_image.sh", FAUX_LOAD)
    if archive:
        (sandbox / "elpis-sandbox-1.8.1.tar.gz").write_bytes(b"")
    trace = tmp_path / "trace"
    corps = f"""
export T="{trace}" ECHEC_BUILD={echec_build}
ROOT="{tmp_path / 'depot'}"
type ok >/dev/null 2>&1 || ok() {{ echo "[ok] $*"; }}
id() {{ case "$1" in -u) echo {uid} ;; -g) echo 1000 ;; -un) echo op ;; esac; }}
docker() {{
    echo "docker $* sudo=${{SOUS_SUDO:-0}}" >> "$T"
    [ "${{SOUS_SUDO:-0}}" = 1 ] || [ {int(acces)} = 1 ] || return 1
    [ {int(demon)} = 1 ] || return 1
    case "$1" in info) return 0 ;; image) [ {int(presente)} = 1 ] ;; esac
}}
sudo() {{ echo "sudo $*" >> "$T"; ( export SOUS_SUDO=1; "$@" ); }}
chown() {{ echo "chown $* sudo=${{SOUS_SUDO:-0}}" >> "$T"; }}
stat() {{ case "$*" in *%u:%g*) echo 1000:1000 ;; *) echo op ;; esac; }}
offline="{paquet}"
ensure_sandbox_image; echo "rc=$?"
"""
    r = _harnais_simple(corps)
    rc = int(r.stdout.strip().splitlines()[-1].removeprefix("rc="))
    lignes = trace.read_text(encoding="utf-8").splitlines() if trace.exists() else []
    return rc, lignes, r.stdout + r.stderr


def test_compte_sans_acces_image_presente_verifiee_par_sudo_sans_construction(tmp_path):
    rc, t, sortie = _lancer(tmp_path, acces=False, presente=True)
    assert rc == 0
    assert "sudo docker image inspect elpis/sandbox:1.8.1" in t
    assert not any(x.startswith(("build", "load")) for x in t)
    assert "sandbox image verified through sudo" in sortie and "present" in sortie


def test_compte_avec_acces_image_presente_sans_sudo(tmp_path):
    rc, t, _ = _lancer(tmp_path, acces=True, presente=True)
    assert rc == 0
    assert not any(x.startswith("sudo") for x in t)
    assert "docker image inspect elpis/sandbox:1.8.1 sudo=0" in t


def test_compte_sans_acces_image_absente_archive_chargee_par_sudo(tmp_path):
    rc, t, _ = _lancer(tmp_path, acces=False, presente=False, archive=True)
    assert rc == 0
    assert "load elpis-sandbox-1.8.1.tar.gz sudo=1" in t
    assert not any(x.startswith("build") for x in t)


def test_compte_sans_acces_image_absente_construite_par_sudo_puis_rendue(tmp_path):
    rc, t, _ = _lancer(tmp_path, acces=False, presente=False)
    assert rc == 0
    assert "build sudo=1" in t
    assert t[-1].startswith("chown -R 1000:1000 -- ") and t[-1].endswith("/build_assets sudo=1")


def test_compte_avec_acces_image_absente_construite_sans_sudo_ni_chown(tmp_path):
    rc, t, _ = _lancer(tmp_path, acces=True, presente=False)
    assert rc == 0
    assert "build sudo=0" in t
    assert not any(x.startswith(("sudo", "chown")) for x in t)


def test_image_built_by_root_gives_the_build_files_back_to_the_owner_of_the_code(tmp_path):
    rc, t, _ = _lancer(tmp_path, acces=True, presente=False, uid=0)
    assert rc == 0 and t[-1].startswith("chown -R 1000:1000 -- ") and not any(x.startswith("sudo") for x in t), t


@pytest.mark.parametrize("in_package", [True, False])
def test_offline_the_image_comes_from_the_package_and_is_never_built(tmp_path, in_package):
    package = tmp_path / "package"
    (package / "sandbox").mkdir(parents=True)
    if in_package:
        (package / "sandbox/elpis-sandbox-1.8.1.tar.gz").write_bytes(b"")
    rc, t, sortie = _lancer(tmp_path, acces=True, presente=False, archive=not in_package, paquet=str(package))
    assert (rc == 0) is in_package and [x for x in t if x.startswith(("load", "build"))] == (["load elpis-sandbox-1.8.1.tar.gz sudo=0"] if in_package else []), t
    assert ("missing from the offline package" in sortie) is not in_package


def test_construction_echouee_par_sudo_rend_un_echec_sans_chown(tmp_path):
    rc, t, _ = _lancer(tmp_path, acces=False, presente=False, echec_build=1)
    assert rc == 1
    assert "build sudo=1" in t
    assert not any(x.startswith("chown") for x in t)


@pytest.mark.parametrize("uid", [1000, 0])
def test_docker_injoignable_meme_par_sudo_aucune_construction(tmp_path, uid):
    rc, t, sortie = _lancer(tmp_path, acces=False, demon=False, presente=True, uid=uid)
    assert rc == 1
    assert "unreachable" in sortie
    assert not any(x.startswith(("build", "load", "chown")) for x in t)
    assert ("sudo docker info" in t) == (uid != 0)
