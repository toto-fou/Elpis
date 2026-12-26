# SPDX-License-Identifier: MIT
"""tests/deploy/test_upgrade_steps.py — ./elpis upgrade: steps done as root, hand-over to the new version's script, offline package as the source, run by the operator or by root; upgrade.sh of the package, on real git repositories."""
from __future__ import annotations

import hashlib
import os
import platform
import shutil
import subprocess
import tarfile
from pathlib import Path

import pytest

from tests.deploy.test_comptes_separes_2026_11_21 import (
    REPO,
    TALONS,
    _executable,
    _harnais,
    _sys,
    _trace,
    depot as depot,
)

STUBS = TALONS + """
git() { echo "GIT $*" >&2; case "$*" in *"rev-parse"*) if [ -f "$ROOT/pulled" ]; then echo new; else echo old; fi ;; *pull*) [ -z "${NEW_CODE:-}" ] || touch "$ROOT/pulled" ;; esac; }
python3() { case "$*" in *venv*) echo "PYTHON3 $*" ;; *) command python3 "$@" ;; esac; }
ensure_sandbox_image() { return "${IMAGE_RC:-0}"; }
migrer_mcp() { :; }
systemd_installed() { return 0; }
wait_port() { return 0; }
node_ok() { return 0; }
load_runtime() { DATA_DIR="${DATA_IN:-$ROOT}"; }
relancer_unites() { echo "RESTART"; }
sudo() { echo "SUDO $*"; case "$*" in *"service install"*) return "${SERVICE_RC:-0}" ;; true) return "${SUDO_RC:-0}" ;; esac; }
prerequis_os_connu() { return "${OS_RC:-0}"; }
apt_installer() { echo "APT $*"; [ "${APT_RC:-0}" != 0 ] || MISSING=""; return "${APT_RC:-0}"; }
apt_from_package() { echo "FONTS $1"; MISSING="${AFTER_FONTS:-}"; }
prerequis_manquants() { echo "GROUPS $*" >&2; [ -z "${MISSING:-}" ] || echo "$MISSING"; }
prerequis_commande() { echo "apt install $*"; }
core_cmd() { echo "à jour"; }
cmd_doctor() { :; }
mode_installe() { echo "${MODE:-separes}"; }
operateur_separe() { [ "$(mode_installe)" = separes ]; }
exec() { echo "EXEC from=${ELPIS_UPGRADE_FROM:-} $*"; exit 0; }
PY="$ROOT/py"
"""


def _upgrade(depot: Path, args: str, before: str = "", **env: str) -> subprocess.CompletedProcess:
    _executable(depot / "deploy/node/installer.sh", '#!/bin/sh\necho "INSTALLER $*"\n')
    _executable(depot / "py", '#!/bin/sh\necho "PY $*"\n[ "$3" != -V ] || exit "${PIP_RC:-0}"\n')
    return _harnais(depot, f"{before}\ncmd_upgrade {args}", STUBS, **{"FAUX_UID": "1000", "ELPIS_NODE": "/bin/true", **env})


@pytest.fixture
def unpacked(tmp_path) -> Path:
    (tmp_path / "package").mkdir()
    (tmp_path / "package/upgrade.sh").write_text("", encoding="utf-8")
    return tmp_path / "package"


def test_yes_installs_the_packages_and_writes_the_old_units_again(depot):
    r = _upgrade(depot, "--no-backup --yes", MISSING="fonts-symbola")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "APT fonts-symbola" in r.stdout and f"SUDO {depot}/elpis service install" in r.stdout
    assert "RESTART" not in r.stdout and "non installés" not in r.stderr


def test_without_a_terminal_nothing_is_done_and_the_commands_are_shown(depot):
    r = _upgrade(depot, "--no-backup", MISSING="fonts-symbola")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "APT" not in r.stdout and f"SUDO {depot}/elpis service install" not in r.stdout and "RESTART" in r.stdout
    assert "apt install fonts-symbola" in r.stdout and "sudo ./elpis service install" in r.stdout and "Non fait" in r.stderr


def test_nothing_is_asked_when_nothing_is_missing(depot):
    r = _upgrade(depot, "--no-backup", DATA_IN="/var/lib/elpis")
    assert r.returncode == 0 and "À faire par root" not in r.stdout and "RESTART" in r.stdout, r.stdout + r.stderr


@pytest.mark.parametrize("env", [{"MODE": "unique", "DATA_IN": "/var/lib/elpis"}, {"DATA_IN": ""}])
def test_older_units_are_written_again_unless_the_folder_is_closed(depot, env):
    r = _upgrade(depot, "--no-backup --yes", **env)
    assert r.returncode == 0 and f"SUDO {depot}/elpis service install" in r.stdout, r.stdout + r.stderr
    assert "RESTART" not in r.stdout and "APT" not in r.stdout
    depot.chmod(0o700)
    r = _upgrade(depot, "--no-backup --yes", **env)
    assert r.returncode == 0 and "À faire par root" not in r.stdout and "RESTART" in r.stdout, r.stdout + r.stderr


def test_a_failed_step_is_reported_and_elpis_restarts(depot):
    r = _upgrade(depot, "--no-backup --yes", MISSING="fonts-symbola", APT_RC="1", SERVICE_RC="1")
    assert r.returncode == 0 and "RESTART" in r.stdout, r.stdout + r.stderr
    assert "Paquets système non installés" in r.stderr and "Services non réinstallés" in r.stderr


@pytest.mark.parametrize("env,groups", [({}, "socle polices construction-hote"), ({"OS_RC": "1"}, "socle")])
def test_packages_looked_at_never_include_docker(depot, env, groups):
    r = _upgrade(depot, "--no-backup", **env)
    assert [x for x in r.stderr.splitlines() if x.startswith("GROUPS")] == [f"GROUPS {groups}"], r.stderr


def test_new_code_is_handed_to_its_own_script(depot):
    r = _upgrade(depot, "--no-backup --yes", NEW_CODE="1", MISSING="fonts-symbola")
    assert f"EXEC from=old {depot}/elpis upgrade --no-backup --yes" in r.stdout and "APT" not in r.stdout, r.stdout + r.stderr


def test_the_new_script_neither_backs_up_nor_pulls_nor_hands_over_again(depot):
    r = _upgrade(depot, "--yes", ELPIS_UPGRADE_FROM="old", NEW_CODE="1", DATA_IN="/var/lib/elpis")
    assert r.returncode == 0 and "EXEC" not in r.stdout and " pull " not in r.stderr and "backup" not in r.stdout, r.stdout + r.stderr


def test_without_administrator_rights_nothing_starts(depot):
    r = _upgrade(depot, "--yes", SUDO_RC="1")
    assert r.returncode == 1 and "lancez cette commande en root (su -)" in r.stderr, r.stdout + r.stderr
    assert "GIT" not in r.stderr and r.stdout.splitlines() == ["SUDO true"]


def test_root_does_the_upgrade_and_the_code_stays_its_owner_s(depot):
    passwd = _sys(depot) / "etc/passwd"
    passwd.write_text(passwd.read_text(encoding="utf-8") + "operator:x:1234:1234::/srv/operator:/bin/bash\n", encoding="utf-8")
    tools = depot.parent / "tools"
    tools.mkdir()
    _executable(tools / "git", "#!/bin/sh\necho abcd123\n")
    fake = '#!/bin/sh\\necho "ELPIS $* for $ELPIS_USER"\\n'
    before = f"""unset -f exec
stat() {{ if [ "$*" = "-c %U -- $ROOT" ]; then echo operator; else command stat "$@"; fi; }}
printf '{fake}' > "$ROOT/elpis"
"""
    r = _upgrade(depot, "--yes", before, FAUX_UID="0", MODE="unique", PATH=f"{tools}:{os.environ['PATH']}")
    assert r.returncode == 0 and "SUDO" not in r.stdout, r.stdout + r.stderr
    prefix = "runuser -u operator -- env HOME=/srv/operator "
    owned = [t.removeprefix(prefix).replace(str(depot), "ROOT") for t in _trace(depot) if t.startswith("runuser")]
    assert owned[:3] == ["git -C ROOT diff --quiet HEAD --", "ROOT/elpis backup full", "git -C ROOT rev-parse --short HEAD"], owned
    assert "git -C ROOT pull --ff-only" in owned and "ROOT/py -m pip install -q -r ROOT/requirements.txt" in owned, owned
    assert [o.split("installer.sh ")[1] for o in owned if "installer.sh " in o] == ["bundles", "web"], owned
    assert "ELPIS service install for operator" in r.stdout and "ELPIS doctor for operator" in r.stdout, r.stdout


def test_offline_needs_an_unpacked_package(depot, tmp_path, unpacked):
    r = _upgrade(depot, f"--no-backup --offline {tmp_path}")
    assert r.returncode == 1 and "upgrade.sh absent" in r.stderr
    r = _upgrade(depot, f"--no-backup --yes --offline {unpacked}")
    assert f"bash {unpacked}/upgrade.sh --dir {depot} --no-backup --yes" in r.stdout, r.stdout + r.stderr
    r = _upgrade(depot, "--offline package", f"OLDPWD={tmp_path}")
    assert f"bash {unpacked}/upgrade.sh --dir {depot}" in r.stdout, r.stdout + r.stderr


def test_offline_the_package_replaces_the_network(depot, unpacked):
    r = _upgrade(depot, f"--yes --offline {unpacked}", ELPIS_UPGRADE_FROM="old", MISSING="fonts-symbola", PIP_RC="1", MODE="unique")
    out = r.stdout.splitlines()
    assert r.returncode == 0 and f"FONTS {unpacked}" in out and not any(x.startswith("APT") for x in out), r.stdout + r.stderr
    assert "GROUPS socle polices" in r.stderr.splitlines()
    # The venv of another version of Python has no pip: made again.
    assert f"PYTHON3 -m venv --clear {depot}/venv" in out
    assert f"PY -m pip install -q --no-index --find-links {unpacked}/wheels -r {depot}/requirements.txt" in out
    assert [x for x in out if x.startswith("INSTALLER")] == [f"INSTALLER {s} --offline {unpacked}" for s in ("bundles", "web")]
    assert f"SUDO {depot}/elpis service install" in out


def test_offline_the_packages_that_are_not_in_it_come_from_apt_or_are_reported(depot, unpacked):
    r = _upgrade(depot, f"--yes --offline {unpacked}", ELPIS_UPGRADE_FROM="old", MISSING="fonts-symbola", AFTER_FONTS="python3-venv", APT_RC="1")
    assert "APT python3-venv" in r.stdout and "non installés (voir ci-dessus) : apt install python3-venv" in r.stderr, r.stdout + r.stderr


def test_an_image_that_does_not_load_stops_the_upgrade_before_the_restart(depot, unpacked):
    r = _upgrade(depot, f"--yes --offline {unpacked}", ELPIS_UPGRADE_FROM="old", IMAGE_RC="1")
    assert r.returncode == 1 and f"relancez ./elpis upgrade --no-backup --offline {unpacked}" in r.stderr, r.stdout + r.stderr
    assert "RESTART" not in r.stdout and "service install" not in r.stdout.replace("sudo ./elpis service install", "")


# ── upgrade.sh ───────────────────────────────────────────────────────────────
def _git(folder: Path, *args: str) -> str:
    return subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.org", "-C", str(folder), *args],
                          check=True, capture_output=True, text=True).stdout.strip()


# elpis of each version: every call noted in $TRACE.
FAKE = """#!/bin/bash
echo "elpis-@VERSION@ $*${ELPIS_UPGRADE_FROM:+ from=$ELPIS_UPGRADE_FROM}" >> "$TRACE"
umask >> "$TRACE.umask"
[ "$1" != backup ] || exit "${BACKUP_RC:-0}"
"""


def _version(folder: Path, version: str) -> None:
    (folder / "package.json").write_text(f'{{\n  "name": "elpis-workspace",\n  "version": "{version}",\n  "x": {{\n    "version": "9.9.9"\n  }}\n}}\n', encoding="utf-8")
    _executable(folder / "elpis", FAKE.replace("@VERSION@", version))
    (folder / f"new-in-{version}").write_text(version, encoding="utf-8")
    _git(folder, "add", "-A")
    _git(folder, "commit", "-qm", version)
    _git(folder, "tag", f"v{version}")


def _seal(package: Path, arch: str = platform.machine()) -> None:
    sums = "".join(f"{hashlib.sha256(f.read_bytes()).hexdigest()}  ./{f.relative_to(package)}\n"
                   for f in sorted(package.rglob("*")) if f.is_file() and f != package / "MANIFEST.txt")
    (package / "MANIFEST.txt").write_text(f"Elpis — paquet hors-ligne 0.5.0 ({arch})\npython  : Python 3.13.5\n\n{sums}", encoding="utf-8")


@pytest.fixture
def offline(tmp_path):
    source = tmp_path / "source"
    source.mkdir()
    _git(source, "init", "-q", "-b", "main")
    (source / ".gitignore").write_text("venv/\n", encoding="utf-8")
    for version in ("0.2.0", "0.3.0", "0.4.18", "0.5.0"):
        _version(source, version)
    package = tmp_path / "elpis offline"
    for folder in ("code", "browser"):
        (package / folder).mkdir(parents=True)
    (package / "browser/MANIFEST.txt").write_text("sub-manifest", encoding="utf-8")
    _git(source, "archive", "--format=tar.gz", "-o", str(package / "code/elpis.tar.gz"), "HEAD")
    _git(source, "bundle", "create", "-q", str(package / "code/elpis.bundle"), "HEAD")
    shutil.copy2(REPO / "deploy/offline/upgrade.sh", package / "upgrade.sh")
    _seal(package)
    return source, package


def _installed(source: Path, version: str, kind: str = "clone", python: str = "3.13.1") -> Path:
    folder = source.parent / "installed"
    shutil.rmtree(folder, ignore_errors=True)
    if kind == "clone":
        subprocess.run(["git", "clone", "-q", str(source), str(folder)], check=True, capture_output=True)
        _git(folder, "reset", "-q", "--hard", f"v{version}")
    elif kind == "shallow":
        subprocess.run(["git", "clone", "-q", "--depth", "1", "--branch", f"v{version}", source.as_uri(), str(folder)], check=True, capture_output=True)
    else:
        folder.mkdir()
        archive = source.parent / "old.tar"
        _git(source, "archive", "-o", str(archive), f"v{version}")
        with tarfile.open(archive) as t:
            t.extractall(folder, filter="data")
    (folder / "venv/bin").mkdir(parents=True)
    _executable(folder / "venv/bin/python", f"#!/bin/sh\necho Python {python}\n")
    return folder


def _run(package: Path, folder: Path, *args: str, umask: int = -1, **env: str) -> tuple[subprocess.CompletedProcess, list[str]]:
    trace = package.parent / "trace"
    trace.write_text("", encoding="utf-8")
    r = subprocess.run(["bash", str(package / "upgrade.sh"), "--dir", str(folder), *args], capture_output=True, text=True, timeout=60, umask=umask,
                       stdin=subprocess.DEVNULL, env={"PATH": os.environ["PATH"], "HOME": str(package.parent), "LANG": "C.UTF-8", "TRACE": str(trace), "ELPIS_PREFIXE_SYSTEME": str(package.parent / "sys"), **env})
    return r, trace.read_text(encoding="utf-8").splitlines()


@pytest.mark.parametrize("version", ["0.3.0", "0.4.18", "0.5.0"])
@pytest.mark.parametrize("kind", ["clone", "shallow", "archive"])
def test_upgrade_from_any_version_since_0_3_0(offline, version, kind):
    source, package = offline
    folder = _installed(source, version, kind)
    before = version if kind == "archive" else _git(folder, "rev-parse", "--short", "HEAD")
    r, trace = _run(package, folder, "--yes")
    assert r.returncode == 0, r.stdout + r.stderr
    assert trace == [f"elpis-{version} backup full", f"elpis-0.5.0 upgrade --offline {package} --yes from={before}"]
    if kind != "archive":
        assert _git(folder, "rev-parse", "HEAD") == _git(source, "rev-parse", "HEAD") and _git(folder, "status", "--porcelain") == ""


def test_without_git_the_replaced_files_are_kept(offline):
    source, package = offline
    folder = _installed(source, "0.4.18", "archive")
    (folder / "elpis").write_text((folder / "elpis").read_text(encoding="utf-8") + "# mine\n", encoding="utf-8")
    assert _run(package, folder)[0].returncode == 0
    [kept] = folder.glob("code-0.4.18-*.tar.gz")
    with tarfile.open(kept) as t:
        assert t.extractfile("elpis").read().endswith(b"# mine\n") and "new-in-0.5.0" not in t.getnames()
    assert "elpis-0.5.0" in (folder / "elpis").read_text(encoding="utf-8")


def test_check_alone_changes_nothing(offline):
    source, package = offline
    folder = _installed(source, "0.4.18")
    r, trace = _run(package, folder, "--check")
    assert r.returncode == 0 and trace == [], r.stdout + r.stderr
    assert _git(folder, "rev-parse", "HEAD") == _git(source, "rev-parse", "v0.4.18")


@pytest.mark.parametrize("rc,goes_on", [("3", True), ("1", False)])
def test_backup_result(offline, rc, goes_on):
    source, package = offline
    r, trace = _run(package, _installed(source, "0.4.18"), BACKUP_RC=rc)
    assert (r.returncode == 0) is goes_on and any("upgrade" in t for t in trace) is goes_on, r.stdout + r.stderr


def _refused(package: Path, folder: Path, message: str) -> None:
    r, trace = _run(package, folder, "--yes")
    assert r.returncode == 1 and message in r.stderr and trace == [], r.stdout + r.stderr


def test_refusals_come_before_any_change(offline):
    source, package = offline
    _refused(package, source.parent, "n'est pas une installation d'Elpis")
    _refused(package, _installed(source, "0.2.0"), "Version installée : 0.2.0")
    _refused(package, _installed(source, "0.4.18", python="3.11.2"), "Python 3.11.2 ici, Python 3.13.5 dans le paquet")
    folder = _installed(source, "0.4.18")
    (folder / "new-in-0.5.0").write_text("mine", encoding="utf-8")
    _refused(package, folder, "Fichiers ajoutés dans")
    (folder / "new-in-0.5.0").unlink()
    (folder / "elpis").write_text("changed", encoding="utf-8")
    _refused(package, folder, "Modifications locales")
    _git(folder, "commit", "-qam", "mine")
    _refused(package, folder, "commits absents de la version 0.5.0")
    _version(source, "0.6.0")
    _refused(package, _installed(source, "0.6.0"), "plus récente que celle du paquet")


def test_a_package_is_refused_unless_it_is_whole_and_for_this_machine(offline):
    source, package = offline
    folder = _installed(source, "0.4.18")
    (package / "browser/other").write_text("", encoding="utf-8")
    _refused(package, folder, "Fichiers absents de MANIFEST.txt")
    _seal(package, "other")
    _refused(package, folder, "Paquet d'une autre architecture")
    (package / "code/elpis.bundle").write_bytes(b"cut")
    _refused(package, folder, "Paquet abîmé")


@pytest.mark.parametrize("account,backup", [("someone", ""), ("elpis-main", "sudo ")])
def test_under_systemd_administrator_rights_are_asked_first(offline, account, backup):
    source, package = offline
    unit, tools = package.parent / "sys/etc/systemd/system/elpis-main.service", package.parent / "tools"
    unit.parent.mkdir(parents=True)
    unit.write_text(f"[Service]\nUser={account}\n", encoding="utf-8")
    tools.mkdir()
    _executable(tools / "sudo", '#!/bin/sh\n[ "$1" != true ] || exit "$SUDO_RC"\nprintf "sudo " >> "$TRACE"\nexec "$@"\n')
    folder, path = _installed(source, "0.4.18"), f"{tools}:{os.environ['PATH']}"
    r, trace = _run(package, folder, SUDO_RC="1", PATH=path)
    assert r.returncode == 1 and "lancez cette commande en root (su -)" in r.stderr and trace == [], r.stdout + r.stderr
    r, trace = _run(package, folder, SUDO_RC="0", PATH=path)
    assert r.returncode == 0 and trace[0] == f"{backup}elpis-0.4.18 backup full" and trace[1].startswith("elpis-0.5.0 upgrade"), r.stdout + r.stderr


@pytest.mark.parametrize("kind", ["clone", "archive"])
def test_root_leaves_the_code_to_its_owner_and_the_services_can_read_it(offline, kind):
    source, package = offline
    tools = package.parent / "tools"
    tools.mkdir()
    _executable(tools / "id", '#!/bin/sh\n[ "$1" = -u ] && echo 0 || exec /usr/bin/id "$@"\n')
    _executable(tools / "runuser", '#!/bin/sh\nshift 3; shift 2\necho "owner: $*" >> "$TRACE.owner"\nexec "$@"\n')
    folder = _installed(source, "0.4.18", kind)
    r, trace = _run(package, folder, umask=0o077, PATH=f"{tools}:{os.environ['PATH']}")
    assert r.returncode == 0 and len(trace) == 2, r.stdout + r.stderr
    owned = Path(f"{package.parent}/trace.owner").read_text(encoding="utf-8")
    assert "owner: ./elpis backup full" in owned and ("merge -q --ff-only" if kind == "clone" else "owner: tar -xzf") in owned, owned
    assert oct((folder / "new-in-0.5.0").stat().st_mode & 0o777) == "0o644" and oct((folder / "elpis").stat().st_mode & 0o777) == "0o755"
    # The backup and the restart keep the umask of the session.
    assert Path(f"{package.parent}/trace.umask").read_text(encoding="utf-8").split() == ["0077", "0077"]
