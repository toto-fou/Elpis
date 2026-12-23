# SPDX-License-Identifier: MIT
"""tests/deploy/test_sandbox_dir_2026_12_22.py — ./elpis sandbox-dir: every account's sandbox moved to another folder, APP_SANDBOX_DIR written in .env, refusals where nothing moves, and the way back on a failure."""
from __future__ import annotations

import os
import re
import subprocess

import pytest

from tests.deploy.test_comptes_separes_2026_11_21 import REPO, _sys, depot as depot
from tests.deploy.test_data_dir_2026_12_21 import _elpis


@pytest.fixture
def instance(depot):
    """An instance with two entries in its sandboxes folder (the code folder's), and the folder they go to: a mount point."""
    (_sys(depot) / "srv/bacs/lost+found").mkdir(parents=True)
    for f, text in (("user_sandboxes/alice/work/notes.md", "notes"), ("user_sandboxes/.office-cache/a.pdf", "pdf")):
        (depot / f).parent.mkdir(parents=True, exist_ok=True)
        (depot / f).write_text(text, encoding="utf-8")
    (depot / "user_sandboxes").chmod(0o700)
    return depot, _sys(depot) / "srv/bacs"


def _kept(root, target):
    return (root / "user_sandboxes/alice/work/notes.md").exists() and not (target / "alice").exists()


def test_the_sandboxes_move_and_env_names_them(instance):
    root, target = instance
    r = _elpis(root, "sandbox-dir", str(target))
    assert (r.returncode, r.stdout) == (0, ""), r.stderr
    assert not (root / "user_sandboxes").exists()
    assert sorted(p.name for p in target.iterdir()) == [".office-cache", "alice", "lost+found"]
    assert (target / "alice/work/notes.md").read_text(encoding="utf-8") == "notes" and target.stat().st_mode & 0o777 == 0o700
    assert (root / ".env").read_text(encoding="utf-8") == (REPO / ".env.example").read_text(encoding="utf-8") + f"APP_SANDBOX_DIR={target}\n"
    assert _elpis(root, "sandbox-dir").stdout == f"{target}\n"


@pytest.mark.parametrize("prepare, told", [
    (lambda root, t: (t / "x").write_text("x", encoding="utf-8"), "contient déjà des fichiers"),
    (lambda root, t: (root / ".env").write_text("APP_SANDBOX_DIR=/etc\n", encoding="utf-8"), "Dossier actuel des sandboxes /etc refusé"),
    (lambda root, t: (root / ".env").write_text("APP_OFFICE_CACHE_DIR=user_sandboxes/.office-cache\n", encoding="utf-8"),
     "que le déplacement emporte"),
    (lambda root, t: (root / "user_db/run/main.pid").write_text(str(os.getpid()), encoding="utf-8"), "tourne encore"),
    (lambda root, t: (_sys(root) / "etc/systemd/system/elpis-main.service").write_text("[Service]\n", encoding="utf-8"),
     "sudo ./elpis sandbox-dir"),
])
def test_refused_before_anything_moves(instance, prepare, told):
    root, target = instance
    prepare(root, target)
    r = _elpis(root, "sandbox-dir", str(target))
    assert r.returncode == 1 and told in r.stderr, r.stderr
    assert _kept(root, target)


@pytest.mark.parametrize("inside", ["bacs", "user_sandboxes/sub"])
def test_never_into_the_code_nor_into_itself(instance, inside):
    root, target = instance
    r = _elpis(root, "sandbox-dir", str(root / inside))
    assert r.returncode == 1 and "refusé" in r.stderr, r.stderr
    assert _kept(root, root / inside)


@pytest.mark.skipif(os.geteuid() == 0, reason="root reads and writes whatever the modes")
@pytest.mark.parametrize("unwritable, env", [("root", None), ("env", "SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt\n")])
def test_put_back_whole_when_env_cannot_be_written(instance, unwritable, env):
    root, target = instance
    if env is not None:
        (root / ".env").write_text(env, encoding="utf-8")
    closed = root if unwritable == "root" else root / ".env"
    closed.chmod(0o555 if unwritable == "root" else 0o000)
    try:
        r = _elpis(root, "sandbox-dir", str(target))
    finally:
        closed.chmod(0o755 if unwritable == "root" else 0o600)
    assert r.returncode == 1 and "tout est remis" in r.stderr, r.stderr
    assert _kept(root, target) and (root / "user_sandboxes/.office-cache/a.pdf").exists()
    assert [p.name for p in target.iterdir()] == ["lost+found"]
    assert (root / ".env").read_text(encoding="utf-8") == env if env else not (root / ".env").exists()


def test_a_relative_folder_of_env_is_read_from_the_data_folder(instance):
    root, target = instance
    (root / ".env").write_text("APP_SANDBOX_DIR=user_sandboxes\n", encoding="utf-8")
    assert _elpis(root, "sandbox-dir").stdout == f"{root}/user_sandboxes\n"
    r = _elpis(root, "sandbox-dir", str(target))
    assert r.returncode == 0, r.stderr
    assert (target / "alice/work/notes.md").exists() and not (root / "user_sandboxes").exists()


def test_the_lost_and_found_of_a_mount_point_stays(instance):
    root, target = instance
    (root / "user_sandboxes/lost+found").mkdir()
    r = _elpis(root, "sandbox-dir", str(target))
    assert r.returncode == 0 and "laissé en place" in r.stderr, r.stderr
    assert [p.name for p in (root / "user_sandboxes").iterdir()] == ["lost+found"]
    assert (target / "alice/work/notes.md").exists()


def _move_entry(src, folder):
    """deplacer_entree of ./elpis with SRC on another disk than FOLDER (stat answers two devices)."""
    body = re.search(r"^deplacer_entree\(\) \{.*?^\}", (REPO / "elpis").read_text(encoding="utf-8"), re.M | re.S)[0]
    script = f'stat() {{ [ "$4" = "$SRC" ] && echo 1 || echo 2; }}\nwarn() {{ printf "%s\\n" "$*" >&2; }}\n{body}\ndeplacer_entree "$SRC" "$DIR"'
    return subprocess.run(["bash", "-c", script], capture_output=True, text=True, timeout=60,
                          env={"PATH": os.environ["PATH"], "SRC": str(src), "DIR": str(folder)})


@pytest.mark.skipif(os.geteuid() == 0, reason="root reads and removes whatever the modes")
def test_from_another_disk_a_source_not_fully_removed_keeps_the_whole_copy(tmp_path):
    src, folder = tmp_path / "bacs", tmp_path / "ailleurs"
    (src / "u1").mkdir(parents=True)
    (src / "u1/f").write_text("f", encoding="utf-8")
    (src / "u2/locked").mkdir(parents=True)
    (src / "u2/locked/g").write_text("g", encoding="utf-8")
    folder.mkdir()
    (src / "u2/locked").chmod(0o555)
    try:
        r = _move_entry(src, folder)
    finally:
        for p in (src / "u2/locked", folder / "bacs/u2/locked"):
            if p.exists():
                p.chmod(0o755)
    assert r.returncode == 0 and "pas entièrement effacé" in r.stderr, r.stderr
    assert [(folder / "bacs" / f).read_text(encoding="utf-8") for f in ("u1/f", "u2/locked/g")] == ["f", "g"]


@pytest.mark.skipif(os.geteuid() == 0, reason="root reads whatever the modes")
def test_from_another_disk_a_failed_copy_alone_is_removed(tmp_path):
    src, folder = tmp_path / "bacs", tmp_path / "ailleurs"
    src.mkdir()
    (src / "a").write_text("a", encoding="utf-8")
    (src / "b").write_text("b", encoding="utf-8")
    folder.mkdir()
    (src / "b").chmod(0o000)
    try:
        r = _move_entry(src, folder)
    finally:
        (src / "b").chmod(0o600)
    assert r.returncode == 1
    assert sorted(p.name for p in src.iterdir()) == ["a", "b"] and list(folder.iterdir()) == []
