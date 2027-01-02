# SPDX-License-Identifier: MIT
"""tests/sandbox/test_git_config_executable_2026_10_17.py — the settings of a repository run no program through the git of the sandbox agent: external diff, SSH command and editors are emptied above them; the own agent leaves out named filters and merge drivers too."""
import shutil
import subprocess
from pathlib import Path

import pytest

from tests.agent_bac import S

Agent, _write_git_config = S.Agent, S._write_git_config

pytestmark = pytest.mark.skipif(
    shutil.which("git") is None, reason="requires git"
)


def _agent(tmp_path):
    work = tmp_path / "work"
    work.mkdir(parents=True)
    config = _write_git_config(str(tmp_path))
    return Agent(str(work), config_git=config), work


def _git(agent, *args):
    return agent.git({"cwd": "", "args": list(args), "timeout_s": 30, "max_out": 1 << 20})


def _init_repo(work):
    env = {"GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_SYSTEM": "/dev/null",
           "HOME": str(work), "PATH": "/usr/bin:/bin"}
    for cmd in (["git", "init", "-q"], ["git", "config", "user.email", "t@t"],
                ["git", "config", "user.name", "t"]):
        subprocess.run(cmd, cwd=work, check=True, env=env, capture_output=True)
    (work / "f.txt").write_text("v1\n")
    subprocess.run(["git", "add", "f.txt"], cwd=work, check=True, env=env, capture_output=True)
    subprocess.run(["git", "commit", "-qm", "a"], cwd=work, check=True, env=env, capture_output=True)
    return env


def test_a_hostile_external_diff_does_not_run(tmp_path):
    agent, work = _agent(tmp_path)
    env = _init_repo(work)
    ran = tmp_path / "ran-diff"
    subprocess.run(["git", "config", "diff.external", f"touch {ran}; true"],
                   cwd=work, check=True, env=env, capture_output=True)
    (work / "f.txt").write_text("v2\n")

    # The bare git of the host does run it.
    subprocess.run(["git", "diff"], cwd=work, check=True, env=env, capture_output=True)
    assert ran.exists(), "precondition: unhardened, diff.external runs"
    ran.unlink()

    # The agent adds --no-ext-diff: it does not run, and the diff is still given.
    for i, args in enumerate((("diff",), ("log", "-p", "-1"), ("show", "HEAD"),
                              ("-c", "core.quotePath=false", "diff"))):
        a2, w2 = _agent(tmp_path / f"c{i}")
        e2 = _init_repo(w2)
        subprocess.run(["git", "config", "diff.external", f"touch {ran}; true"],
                       cwd=w2, check=True, env=e2, capture_output=True)
        (w2 / "f.txt").write_text("v2\n")
        res = _git(a2, *args)
        assert res["returncode"] == 0, res["stderr"]
        assert "f.txt" in res["stdout"], f"no diff for {args}: {res['stdout']!r}"
        assert not ran.exists(), f"diff.external ran for {args}"


def test_settings_that_name_a_program_are_emptied_in_the_command_scope(tmp_path):
    agent, work = _agent(tmp_path)
    env = _init_repo(work)
    for key, value in (("core.sshCommand", "/bin/false"), ("core.editor", "/bin/false"),
                       ("sequence.editor", "/bin/false"), ("gpg.program", "/bin/false")):
        subprocess.run(["git", "config", key, value], cwd=work, check=True, env=env,
                       capture_output=True)
        res = _git(agent, "config", "--get", key)
        assert res["returncode"] == 0 and res["stdout"].strip() == "", (
            f"{key} not emptied: {res['stdout']!r}")


def test_a_commit_works_despite_a_hostile_editor(tmp_path):
    agent, work = _agent(tmp_path)
    env = _init_repo(work)
    ran = tmp_path / "ran-editor"
    subprocess.run(["git", "config", "core.editor", f"touch {ran}; false"],
                   cwd=work, check=True, env=env, capture_output=True)
    (work / "f.txt").write_text("v2\n")
    _git(agent, "add", "-A")
    res = _git(agent, "commit", "-m", "b")
    assert res["returncode"] == 0, res["stderr"]
    assert not ran.exists()


def test_only_the_guarded_global_config_is_read(tmp_path):
    agent, work = _agent(tmp_path)
    _init_repo(work)
    (work / ".config" / "git").mkdir(parents=True)
    (work / ".config" / "git" / "config").write_text("[elpis]\n\tprobe = xdg\n")
    assert _git(agent, "config", "--get", "elpis.probe")["stdout"].strip() == ""
    (work / ".gitconfig").write_text("[elpis]\n\tprobe = home\n")
    assert _git(agent, "config", "--get", "elpis.probe")["stdout"].strip() == "home"


def test_git_comes_from_the_system_path(tmp_path, monkeypatch):
    agent, work = _agent(tmp_path)
    _init_repo(work)
    fake = work / "bin"
    fake.mkdir()
    (fake / "git").write_text("#!/bin/sh\necho fake\n")
    (fake / "git").chmod(0o755)
    monkeypatch.setenv("PATH", f"{fake}:/usr/bin:/bin")
    assert "fake" not in _git(agent, "status")["stdout"]


def test_own_agent_reads_no_global_config_of_the_assistant(tmp_path):
    work = tmp_path / "work"
    work.mkdir()
    (work / ".gitconfig").write_text("[user]\n\tname = planted\n")
    for own, expected in ((False, "planted\n"), (True, "Elpis\n")):
        agent = Agent(str(work), config_git=_write_git_config(str(tmp_path)), own=own)
        assert _git(agent, "config", "--get", "user.name")["stdout"] == expected


@pytest.mark.parametrize("name", ["x", "a.b", "é \\x0c odd"])
def test_own_agent_runs_no_program_named_by_a_closed_repository(tmp_path, monkeypatch, name):
    """Written before the repository was closed: a filtered file is shown and put back but not staged, and does not hold back the others; a merge is left in conflict; the filters of the image stay."""
    work = tmp_path / "work"
    work.mkdir()
    env = _init_repo(work)
    ran = tmp_path / "ran"

    def git(*args):
        subprocess.run(["git", *args], cwd=work, check=True, env=env, capture_output=True)

    git("switch", "-qc", "topic")
    (work / "f.txt").write_text("topic\n")
    git("commit", "-qam", "topic")
    git("switch", "-q", "-")
    (work / "f.txt").write_text("v2\n")
    git("commit", "-qam", "v2")
    git("config", f"merge.{name}.driver", f"touch '{ran}'")
    git("config", "merge.m.driver", f"touch '{ran}'")
    (work / ".git" / "info" / "attributes").write_text("f.txt merge=m\n")
    image = tmp_path / "image"
    image.write_text("[filter \"image\"]\n\tclean = tr a-z A-Z\n")
    monkeypatch.setattr(S, "_GIT_SYSTEM", f"[include]\n\tpath = {image}\n[user]\n\tname = a\n\temail = a@a\n")
    # As in the sandbox, where the closed folder has another owner.
    monkeypatch.setattr(S, "_git_env", lambda *a, _env=S._git_env: {**_env(*a), "GIT_TEST_ASSUME_DIFFERENT_OWNER": "1"})
    agent = Agent(str(work), config_git=_write_git_config(str(tmp_path)), own=True)

    res = _git(agent, "merge", "--no-edit", "topic")
    assert "CONFLICT" in res["stdout"] and not ran.exists(), res
    _git(agent, "merge", "--abort")
    git("config", f"filter.{name}.clean", f"touch '{ran}'; cat")
    git("config", "filter.p.process", f"touch '{ran}'")
    for driver in ("p", *([name] if name == "x" else [])):
        (work / ".git" / "info" / "attributes").write_text(f"f.txt filter={driver}\n")
        (work / "f.txt").write_text(f"{driver}\n")
        status, diff, add = (_git(agent, *a) for a in (("status", "--porcelain"), ("-c", "x.y=z", "diff"), ("add", "f.txt")))
        assert status["stdout"] == " M f.txt\n" and f"+{driver}\n" in diff["stdout"], (driver, status, diff)
        assert add["returncode"] != 0 and "filter" in add["stderr"] and not ran.exists(), (driver, add)
        stash = _git(agent, "stash", "push")
        assert stash["returncode"] != 0 and (work / "f.txt").read_text() == f"{driver}\n", (driver, stash)
        (work / "free.txt").write_text(f"{driver}\n")
        for args in (("add", "free.txt"), ("commit", "-m", driver), ("checkout", "-q", "--", "f.txt")):
            res = _git(agent, *args)
            assert res["returncode"] == 0 and not ran.exists(), (driver, args, res)
        assert (work / "f.txt").read_text() == "v2\n" and _git(agent, "status", "--porcelain")["stdout"] == ""
    (work / ".git" / "info" / "attributes").write_text("f.txt filter=image\n")
    (work / "f.txt").write_text("image\n")
    assert _git(agent, "add", "f.txt")["returncode"] == 0
    assert _git(agent, "show", ":f.txt")["stdout"] == (work / "f.txt").read_text().upper()
    assert not ran.exists()


def test_own_agent_refuses_settings_it_cannot_read(tmp_path):
    agent, work = _agent(tmp_path)
    _init_repo(work)
    with open(work / ".git" / "config", "ab") as f:
        f.write(b'[filter "\xff"]\n\tsmudge = cat\n')
    assert _git(agent, "status")["returncode"] == 0
    own = Agent(str(work), config_git=_write_git_config(str(tmp_path)), own=True)
    with pytest.raises(S.Refusal):
        _git(own, "status")
