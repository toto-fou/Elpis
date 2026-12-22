# SPDX-License-Identifier: MIT
"""tests/deploy/test_data_dir_2026_12_21.py — ELPIS_DATA_DIR in ./elpis, deploy/configure.py and install.sh: choice at the first installation, refusals, units, folders."""
from __future__ import annotations

import importlib.util
import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from tests.deploy.test_comptes_separes_2026_11_21 import MOI, REPO, _env, _sys, _unites, depot as depot

STATE = ("user_db", "user_sandboxes", "user_skills", "user_skins", "backups", "logs")


def _elpis(root: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["bash", str(root / "elpis"), *args], env=_env(root), capture_output=True, text=True, timeout=60,
                          cwd=str(root), stdin=subprocess.DEVNULL)


@pytest.fixture
def fresh(depot):
    """Installation before its first configuration: no data, no config.json."""
    for d in ("user_db/run", "user_db", "logs"):
        (depot / d).rmdir()
    (depot / "config.json").unlink()
    return depot


@pytest.fixture
def moved(fresh):
    """Fresh installation with its data in /var/lib/elpis (of the simulated system), then configured."""
    data = _sys(fresh) / "var/lib/elpis"
    r = _elpis(fresh, "data-dir", str(data))
    assert (r.returncode, r.stdout) == (0, f"{data}\n"), r.stderr
    (fresh / "config.json").write_text("{}", encoding="utf-8")
    return fresh, data


def test_the_folder_is_created_and_kept(moved):
    root, data = moved
    assert (root / ".env").read_text(encoding="utf-8") == (REPO / ".env.example").read_text(encoding="utf-8") + f"ELPIS_DATA_DIR={data}\n"
    assert (root / ".env").stat().st_mode & 0o777 == 0o600
    assert sorted(p.name for p in data.iterdir()) == sorted(STATE)
    assert all((data / d).stat().st_mode & 0o777 == 0o700 for d in STATE) and data.stat().st_mode & 0o005 == 0o005
    for args in ((), (str(data),), (f"{data}/",)):
        r = _elpis(root, "data-dir", *args)
        assert (r.returncode, r.stdout) == (0, f"{data}\n"), r.stderr
    r = _elpis(root, "data-dir", str(root.parent / "other"))
    assert r.returncode == 1 and "déjà choisi" in r.stderr and not (root.parent / "other").exists()


def test_without_the_setting_the_code_folder(depot):
    assert _elpis(depot, "data-dir").stdout == f"{depot}\n"


@pytest.mark.parametrize("path", ["relative", "/", "/etc/elpis-data", "/var/log/elpis-data", "/home", "/srv/a b", "/srv/../etc", "{root}/user_db/data", "{parent}"])
def test_refused_paths(fresh, path):
    r = _elpis(fresh, "data-dir", path.format(root=fresh, parent=fresh.parent))
    assert r.returncode == 1 and "refusé" in r.stderr and not (fresh / ".env").exists()


def test_only_an_empty_folder_the_security_journal_aside(fresh):
    data = _sys(fresh) / "var/lib/elpis"
    (data / "audit").mkdir(parents=True)
    (data / "lost+found").mkdir(mode=0)
    (data / "audit/audit-1.jsonl").write_text("", encoding="utf-8")
    assert _elpis(fresh, "data-dir", str(data), "--dry-run").stdout == f"{data}\n" and not (data / "user_db").exists()
    for name, create in (("backups/theirs", lambda p: (p.parent.mkdir(), p.write_text("", encoding="utf-8"))), ("user_sandboxes", lambda p: p.symlink_to(fresh))):
        create(data / name)
        for args in ((), ("--dry-run",)):
            r = _elpis(fresh, "data-dir", str(data), *args)
            assert r.returncode == 1 and "contient déjà des fichiers" in r.stderr and not (fresh / ".env").exists()
        (data / name).unlink()
    assert _elpis(fresh, "data-dir", str(data)).returncode == 0


def test_a_link_is_replaced_by_its_folder_and_the_last_line_of_env_is_kept(fresh):
    real = _sys(fresh) / "var/lib/elpis"
    real.mkdir()
    (fresh.parent / "link").symlink_to(real)
    (fresh / ".env").write_text("HTTPS_PROXY=http://proxy.lan:3128", encoding="utf-8")
    assert _elpis(fresh, "data-dir", f"{fresh.parent}/link/").stdout == f"{real}\n"
    assert (fresh / ".env").read_text(encoding="utf-8") == f"HTTPS_PROXY=http://proxy.lan:3128\nELPIS_DATA_DIR={real}\n"


def test_never_an_empty_instance(depot):
    """Missing folder, folder without data (disk not mounted, data left in the code folder) or link: every command stops, configure included."""
    data = _sys(depot) / "var/lib/elpis"
    (depot / ".env").write_text(f'ELPIS_DATA_DIR="{data}"\n', encoding="utf-8")
    for prepare, message in ((lambda: None, "absent"), (data.mkdir, "aucune donnée ici"),
                             (lambda: (data.rmdir(), data.symlink_to(depot.parent)), "passe par un lien")):
        prepare()
        for command in ("status", "stop", "configure"):
            r = _elpis(depot, command)
            assert r.returncode == 1 and message in r.stderr, (command, r.stderr)
    assert not (data / "user_db").exists()


@pytest.mark.parametrize(("line", "read"), [("{}", True), ("{}/", True), ('"{}"', True), ("'{}'", True), ("{} # note", False), (" {}", False)])
def test_a_line_systemd_reads_otherwise_is_refused(moved, line, read):
    root, data = moved
    (root / ".env").write_text(f"ELPIS_DATA_DIR={line.format(data)}\n", encoding="utf-8")
    r = _elpis(root, "data-dir")
    assert (r.returncode, r.stdout) == ((0, f"{data}\n") if read else (1, "")) and (read or "systemd" in r.stderr)
    (root / ".env").write_text(f"export ELPIS_DATA_DIR={data}\n", encoding="utf-8")
    assert _elpis(root, "status").returncode == 1


def test_the_console_account_takes_the_folder_from_root(moved):
    """app_console runs `elpis configure` under the console's account, which cannot read .env: the value of .env as written, final slash included."""
    root, data = moved
    (root / ".env").unlink()
    (root / "deploy/configure.py").write_text("import os; print(os.environ['ELPIS_DATA_DIR'])", encoding="utf-8")
    fake = root / "fake/id"
    fake.parent.mkdir()
    fake.write_text('#!/bin/sh\n[ "$*" = -un ] && echo elpis-admin || exec /usr/bin/id "$@"\n', encoding="utf-8")
    fake.chmod(0o755)
    env = _env(root, ELPIS_DATA_DIR=f"{data}/", PATH=f"{fake.parent}:{os.environ['PATH']}")
    r = subprocess.run(["bash", str(root / "elpis"), "configure", "--yes"], env=env, capture_output=True, text=True, timeout=60, stdin=subprocess.DEVNULL)
    assert r.stdout == f"{data}\n", r.stderr


def test_the_environment_alone_changes_nothing(depot):
    r = subprocess.run(["bash", str(depot / "elpis"), "data-dir"], env=_env(depot, ELPIS_DATA_DIR="/srv/other"), capture_output=True, text=True, timeout=60)
    assert r.stdout == f"{depot}\n"


def test_logs_are_read_in_the_data_folder(moved):
    root, data = moved
    (data / "logs/main.log").write_text("line of main\n", encoding="utf-8")
    assert _elpis(root, "logs").stdout == "line of main\n"


@pytest.mark.parametrize("single", ["0", "1"])
def test_units_write_only_in_the_data_folder(moved, single):
    root, data = moved
    units = _unites(root, ELPIS_PREFIXE_SYSTEME=str(_sys(root)), ELPIS_COMPTE_UNIQUE=single)
    for s in ("main", "admin", "toolhost"):
        lines = units[f"elpis-{s}.service"].splitlines()
        assert {f"RequiresMountsFor={data}", f"AssertPathIsDirectory={data}/user_db", f"ReadWritePaths=-{data}/user_db"} <= set(lines), s
        assert not [line for line in lines if re.search(rf"{re.escape(str(root))}/({'|'.join(STATE)})\b", line)], s
        assert f"ReadWritePaths=-{data}" not in lines, s
    assert f'Environment="ELPIS_CHAT_RUNS_DIR={data}/user_db/run/chat_runs"' in units["elpis-main.service"]


def test_units_without_the_setting_do_not_wait_for_a_mount(depot):
    assert "RequiresMountsFor" not in "".join(_unites(depot).values())


def test_configure_follows_the_setting(moved, monkeypatch):
    root, data = moved
    (root / "deploy/configure.py").write_text("import os; print(os.environ['ELPIS_DATA_DIR'])", encoding="utf-8")
    assert _elpis(root, "configure", "--yes").stdout == f"{data}\n"
    monkeypatch.delenv("APP_DB_PATH", raising=False)
    monkeypatch.setenv("ELPIS_DATA_DIR", str(data))
    spec = importlib.util.spec_from_file_location("configure_data_dir", REPO / "deploy/configure.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.DB_PASSWORD_FILE == data / "user_db/.db_password" and mod.chemin_base({}) == data / "user_db/app.db"


def test_installer_gives_the_data_back_to_the_operator_only(tmp_path):
    """chown_depot: code and state folders; never the rest of the data folder (security journal), nor the inside of the sandboxes."""
    root, data = tmp_path / "code", tmp_path / "data"
    for d in ("apps", *(f"../data/{s}" for s in STATE), "../data/audit", "../data/user_sandboxes/alice/work"):
        (root / d).mkdir(parents=True, exist_ok=True)
    text = (REPO / "install.sh").read_text(encoding="utf-8")
    body = re.search(r"^chown_depot\(\) \{.*?^\}", text, re.S | re.M)[0]
    fake = tmp_path / "bin/chown"
    fake.parent.mkdir()
    fake.write_text('#!/bin/sh\n[ "$1" != -h ] || shift\nshift\nfor f; do echo "$f"; done >> "$TRACE"\n', encoding="utf-8")
    fake.chmod(0o755)
    trace = tmp_path / "trace"
    subprocess.run(["bash", "-c", f"unites_separees() {{ return 1; }}\n{body}\nchown_depot"], check=True,
                   env={"PATH": f"{fake.parent}:{os.environ['PATH']}", "TRACE": str(trace), "ROOT": str(root), "DATA_DIR": str(data), "APP_USER": MOI})
    seen = {os.path.relpath(line, tmp_path) for line in trace.read_text(encoding="utf-8").splitlines()}
    assert {"code/apps", *(f"data/{s}" for s in STATE), "data/user_sandboxes/alice"} <= seen
    assert not seen & {"data", "data/audit", "data/user_sandboxes/alice/work"}


def test_installer_plan_names_the_folder(fresh):
    shutil.copy2(REPO / "install.sh", fresh / "install.sh")
    data = _sys(fresh) / "var/lib/elpis"
    for option, expected in ((f"--data-dir={data}/", f"dossier des données : {data}"), ("--data-dir=/etc/x", "Dossier des données refusé"), ("--data-dir=", "attend un dossier")):
        r = subprocess.run(["bash", str(fresh / "install.sh"), "--dry-run", "--yes", option], capture_output=True, text=True, timeout=60, env=_env(fresh), stdin=subprocess.DEVNULL)
        assert expected in r.stdout + r.stderr, r.stderr
    assert not data.exists() and not (fresh / ".env").exists()


@pytest.mark.parametrize("asked, env, logs, expected", [("", "", True, "logs/install.log"), ("", "", False, ".install.log"),
                                                     ("/var/lib/elpis", "", True, ".install.log"), ("", "ELPIS_DATA_DIR=/var/lib/elpis\n", True, ".install.log")])
def test_the_installer_log_leaves_no_data_folder_in_the_code(tmp_path, asked, env, logs, expected):
    (tmp_path / ".env").write_text(env, encoding="utf-8")
    if logs:
        (tmp_path / "logs").mkdir()
    text = (REPO / "install.sh").read_text(encoding="utf-8")
    body = "\n".join(re.search(rf"^{name}\(\) \{{.*?\}}$", text, re.M | (re.S if name == "journal_install" else 0))[0] for name in ("env_pose", "data_elsewhere", "journal_install"))
    r = subprocess.run(["bash", "-c", f"unites_separees() {{ return 1; }}\n{body}\njournal_install"], capture_output=True, text=True, timeout=60,
                       env={"PATH": os.environ["PATH"], "ROOT": str(tmp_path), "NEW_DATA_DIR": asked})
    assert r.stdout.strip() == str(tmp_path / expected), r.stderr
    assert (tmp_path / "logs").exists() == logs
