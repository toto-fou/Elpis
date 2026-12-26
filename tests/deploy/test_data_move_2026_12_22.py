# SPDX-License-Identifier: MIT
"""tests/deploy/test_data_move_2026_12_22.py — ./elpis data-dir FOLDER on an instance whose data are still in the code folder: moved with the paths of config.json, refused or put back whole."""
from __future__ import annotations

import json
import os
import shutil

import pytest

from tests.deploy.test_comptes_separes_2026_11_21 import (
    INSTALLE_SEPARE,
    REPO,
    TALONS,
    _harnais,
    _sys,
    _trace,
    _unite_bloc4,
    depot as depot,
)
from tests.deploy.test_data_dir_2026_12_21 import _elpis

FOLDERS = ("user_db", "user_sandboxes", "backups", "logs")


@pytest.fixture
def instance(depot):
    """An instance with its data in the code folder, and a config.json that names them."""
    shutil.copy2(REPO / "deploy/configure.py", depot / "deploy/configure.py")
    for f, text in (("user_db/app.db", "db"), ("user_sandboxes/alice/work/notes.md", "notes"), ("backups/b.zip", "zip")):
        (depot / f).parent.mkdir(parents=True, exist_ok=True)
        (depot / f).write_text(text, encoding="utf-8")
    cfg = {
        "app": {"sandbox_dir": f"{depot}/user_sandboxes", "context_config_path": "packages/config/context_config.json",
                "system_prompts": {"chat": "user_db/systems/chat.md", "title": "apps/core/systems/title.md"},
                "memory_dir": "user_db/memoire", "db_path": "data/app.db"},
        "backup": {"remote": {"key_path": f"{depot}/user_db/.backup_ssh_key"}},
        "other": f"{depot}/user_dbx/kept",
    }
    (depot / "config.json").write_text(json.dumps(cfg), encoding="utf-8")
    return depot, _sys(depot) / "var/lib/elpis"


def test_the_data_and_the_paths_of_config_json_follow(instance):
    root, data = instance
    r = _elpis(root, "data-dir", str(data))
    assert (r.returncode, r.stdout) == (0, f"{data}\n"), r.stderr
    assert not any((root / f).exists() for f in FOLDERS)
    assert (data / "user_sandboxes/alice/work/notes.md").read_text(encoding="utf-8") == "notes"
    assert (root / ".env").read_text(encoding="utf-8") == (REPO / ".env.example").read_text(encoding="utf-8") + f"ELPIS_DATA_DIR={data}\n"
    assert json.loads((root / "config.json").read_text(encoding="utf-8")) == {
        "app": {"sandbox_dir": f"{data}/user_sandboxes", "context_config_path": "packages/config/context_config.json",
                "system_prompts": {"chat": f"{data}/user_db/systems/chat.md", "title": "apps/core/systems/title.md"},
                "memory_dir": "user_db/memoire", "db_path": f"{root}/data/app.db"},
        "backup": {"remote": {"key_path": f"{data}/user_db/.backup_ssh_key"}},
        "other": f"{root}/user_dbx/kept",
    }
    assert _elpis(root, "data-dir").stdout == f"{data}\n"


@pytest.mark.parametrize("prepare, told", [
    (lambda root: (root / ".env").write_text(f"APP_SANDBOX_DIR={root}/user_sandboxes/\n", encoding="utf-8"), "write this path relative to the data folder"),
    (lambda root: (root / ".env").write_text("APP_DB_PATH=data/app.db\n", encoding="utf-8"), "names a relative path outside the folders the move takes along"),
    (lambda root: ((root.parent / "skins").mkdir(), (root / "user_skins").symlink_to(root.parent / "skins")), "is a link"),
    (lambda root: (root / "user_db/run/main.pid").write_text(str(os.getpid()), encoding="utf-8"), "Elpis is still running"),
    (lambda root: (_sys(root) / "etc/systemd/system/elpis-main.service").write_text("[Service]\n", encoding="utf-8"), "service install"),
])
def test_refused_before_anything_moves(instance, prepare, told):
    root, data = instance
    prepare(root)
    r = _elpis(root, "data-dir", str(data))
    assert r.returncode == 1 and told in r.stderr, r.stderr
    assert all((root / f).is_dir() for f in FOLDERS) and not (data / "user_db").exists()


@pytest.mark.parametrize("prepare, told", [
    (lambda root, data: (root / ".env").write_text("APP_DB_PATH=data/app.db\n", encoding="utf-8"), "relative path outside the folders"),
    (lambda root, data: ((data / "user_db").mkdir(parents=True), (data / "user_db/app.db").write_text("other", encoding="utf-8")), "already holds files"),
])
def test_service_install_refuses_before_stopping_the_services(instance, prepare, told):
    root, data = instance
    _unite_bloc4(root)
    prepare(root, data)
    r = _harnais(root, INSTALLE_SEPARE, TALONS.replace("move_allowed() { :; }", ""))
    assert r.returncode == 1 and told in r.stderr, r.stdout + r.stderr
    assert not [t for t in _trace(root) if t.startswith(("systemctl stop", "useradd", "cmd_stop", "render"))], _trace(root)


def test_put_back_whole_when_config_json_cannot_follow(instance):
    root, data = instance
    (root / "config.json").write_text("{", encoding="utf-8")
    r = _elpis(root, "data-dir", str(data))
    assert r.returncode == 1 and "everything is put back into" in r.stderr, r.stderr
    assert all((root / f).is_dir() for f in FOLDERS) and (root / "user_sandboxes/alice/work/notes.md").exists()
    assert not any((data / f).exists() for f in FOLDERS) and not (root / ".env").exists()
