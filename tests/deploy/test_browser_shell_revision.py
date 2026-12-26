# SPDX-License-Identifier: MIT
"""tests/deploy/test_browser_shell_revision.py — browser modules and the matching Chromium headless shell: staged installer action, upgrade trigger and root/owner handling, toolhost copy, doctor revision check."""
from __future__ import annotations

import getpass
import json
import os
import re
import shutil
import tarfile
from pathlib import Path

import pytest

from tests.deploy import test_comptes_separes_2026_11_21 as _cs, test_installation_hors_ligne_core as _ih
from tests.deploy.test_comptes_separes_2026_11_21 import TALONS, _executable, _harnais
from tests.deploy.test_doctor_comptes_separes_2026_11_24 import CHECK, SANS_COULEUR

depot = _cs.depot
installer_depot = _ih.depot
needs_node = pytest.mark.skipif(not _ih.CIBLE, reason="no official Node.js archive for this architecture")

SHELL = "chromium_headless_shell-{}/chrome-headless-shell-linux64/chrome-headless-shell"
OWNER = getpass.getuser()


def _browser_service(root: Path, revision: str = "1255") -> Path:
    bs = root / "services/browser"
    (bs / "node_modules/playwright-core").mkdir(parents=True)
    (bs / "dist").mkdir()
    (bs / "dist/main.mjs").write_text("", encoding="utf-8")
    _browsers_json(bs, revision)
    return bs


def _browsers_json(bs: Path, revision) -> None:
    (bs / "node_modules/playwright-core/browsers.json").write_text(
        json.dumps({"browsers": [{"name": "chromium", "revision": "9"},
                                 {"name": "chromium-headless-shell", "revision": revision}]}), encoding="utf-8")


def _lock(path: Path, version: str) -> None:
    path.write_text(json.dumps({"packages": {"": {"name": "b"}, "node_modules/playwright": {"version": version}}}),
                    encoding="utf-8")


# Installer actions. Fake npm (runs in the staging folder) creates node_modules/.bin/playwright, a fake that logs its calls.
FAUX_NPM = """echo "npm $* in $(pwd)" >> "CALLS"; [ "FAILING" = npm ] && exit 1
mkdir -p node_modules/.bin
printf '#!/bin/sh\\necho "playwright $* in $(pwd)" >> "CALLS"; [ "FAILING" = playwright ] && exit 1; exit 0\\n' > node_modules/.bin/playwright
chmod +x node_modules/.bin/playwright"""


def _installer_tree(depot, tmp_path, failing):
    v = _ih._version(tmp_path, "24.21.0", npm=FAUX_NPM.replace("CALLS", f"{tmp_path}/calls").replace("FAILING", str(failing)))
    _ih._node_env(depot, v)
    bs = depot / "services/browser"
    (bs / "node_modules/.bin").mkdir(parents=True)
    (bs / "node_modules/marker").write_text("old", encoding="utf-8")
    (bs / "package.json").write_text("{}", encoding="utf-8")
    (bs / "package-lock.json").write_text("{}", encoding="utf-8")
    _executable(bs / "node_modules/.bin/playwright",
                f'#!/bin/sh\necho "playwright $* in $(pwd)" >> "{tmp_path}/calls"; [ "{failing}" = playwright ] && exit 1; exit 0\n')
    return bs


def _run(depot, tmp_path, *args):
    return _ih._installer(depot, *args, PATH=_ih._faux_curl(tmp_path), ELPIS_NODE=str(_ih._faux_node(depot)))


def _installer_calls(tmp_path) -> list[str]:
    f = tmp_path / "calls"
    return f.read_text(encoding="utf-8").splitlines() if f.exists() else []


def _leftovers(bs: Path) -> list[str]:
    return sorted(p.name for p in bs.iterdir() if p.name.startswith(".modules-"))


@needs_node
def test_modules_action_replaces_node_modules_from_a_staging_folder(installer_depot, tmp_path):
    bs = _installer_tree(installer_depot, tmp_path, None)
    r = _run(installer_depot, tmp_path, "browser-modules")
    assert r.returncode == 0 and "Browser service modules installed" in r.stdout, r.stdout + r.stderr
    calls = _installer_calls(tmp_path)
    assert len(calls) == 1 and re.fullmatch(rf"npm ci --no-audit --no-fund in {re.escape(str(bs))}/\.modules-neufs\.\w+", calls[0]), calls
    assert not (bs / "node_modules/marker").exists() and (bs / "node_modules/.bin/playwright").exists()
    assert _leftovers(bs) == [] and _ih._restes(installer_depot) == []


@needs_node
@pytest.mark.parametrize("failing,flag,message", [("npm", [], "Browser service npm ci failed"),
                                                  ("npm", ["--with-shell"], "Browser service npm ci failed"),
                                                  ("playwright", ["--with-shell"], "Chromium installation failed")])
def test_modules_action_failure_leaves_the_previous_node_modules(installer_depot, tmp_path, failing, flag, message):
    bs = _installer_tree(installer_depot, tmp_path, failing)
    r = _run(installer_depot, tmp_path, "browser-modules", *flag)
    assert r.returncode == 1 and message in r.stderr and "node_modules in place unchanged" in r.stderr, r.stdout + r.stderr
    assert sum(c.startswith("npm ci") for c in _installer_calls(tmp_path)) == (2 if failing == "npm" else 1)   # npm ci tried twice
    assert "installed" not in r.stdout
    assert (bs / "node_modules/marker").read_text(encoding="utf-8") == "old"
    assert _leftovers(bs) == [] and _ih._restes(installer_depot) == []


@needs_node
def test_modules_action_installs_the_shell_in_the_staging_folder_before_the_swap(installer_depot, tmp_path):
    bs = _installer_tree(installer_depot, tmp_path, None)
    r = _run(installer_depot, tmp_path, "browser-modules", "--with-shell")
    assert r.returncode == 0, r.stdout + r.stderr
    calls = _installer_calls(tmp_path)
    assert [c.split()[0] for c in calls] == ["npm", "playwright"]
    assert calls[1].startswith("playwright install --only-shell chromium in ") and ".modules-neufs." in calls[1]
    assert not (bs / "node_modules/marker").exists()


@needs_node
def test_modules_action_restores_the_old_modules_when_the_swap_fails(installer_depot, tmp_path):
    bs = _installer_tree(installer_depot, tmp_path, None)
    # npm ci "succeeds" without producing node_modules: the second move fails and the old folder must come back.
    v = _ih._version(tmp_path / "v2", "24.21.0", npm=f'echo "npm" >> "{tmp_path}/calls"')
    _ih._node_env(installer_depot, v)
    r = _ih._installer(installer_depot, "browser-modules", PATH=_ih._faux_curl(tmp_path / "v2"), ELPIS_NODE=str(_ih._faux_node(installer_depot)))
    assert r.returncode == 1 and "previous node_modules restored" in r.stderr, r.stdout + r.stderr
    assert (bs / "node_modules/marker").read_text(encoding="utf-8") == "old" and _leftovers(bs) == []


@needs_node
def test_build_action_installs_missing_modules_and_their_shell_first(installer_depot, tmp_path):
    bs = _installer_tree(installer_depot, tmp_path, None)
    shutil.rmtree(bs / "node_modules")
    r = _run(installer_depot, tmp_path, "browser")
    calls = _installer_calls(tmp_path)
    assert [c.split()[:2] for c in calls[:2]] == [["npm", "ci"], ["playwright", "install"]], r.stdout + r.stderr
    assert ".modules-neufs." in calls[1] and "Browser service modules installed" in r.stdout
    assert (bs / "node_modules/.bin/playwright").exists() and _leftovers(bs) == []


def _browser_package(tmp_path) -> Path:
    """The browser folder of the offline package: archives of node_modules and of the Playwright cache."""
    content, browser = tmp_path / "content", tmp_path / "package/browser"
    for f in ("node_modules/.bin/playwright", "chromium_headless_shell-1255/INSTALLATION_COMPLETE"):
        (content / f).parent.mkdir(parents=True)
        (content / f).write_text("from the package", encoding="utf-8")
    browser.mkdir(parents=True)
    for name, folder in (("node_modules", "node_modules"), ("ms-playwright", "chromium_headless_shell-1255")):
        with tarfile.open(browser / f"{name}.tar.gz", "w:gz") as t:
            t.add(content / folder, folder)
    return browser.parent


@needs_node
@pytest.mark.parametrize("present,action", [(True, ["browser-modules", "--with-shell"]), (False, ["browser"])])
def test_offline_the_modules_and_the_shell_come_from_the_package(installer_depot, tmp_path, present, action):
    bs, cache = _installer_tree(installer_depot, tmp_path, None), tmp_path / "ms-playwright"
    if not present:
        shutil.rmtree(bs / "node_modules")
    r = _ih._installer(installer_depot, *action, "--offline", str(_browser_package(tmp_path)), PLAYWRIGHT_BROWSERS_PATH=str(cache))
    assert "Browser service modules installed" in r.stdout, r.stdout + r.stderr
    assert (bs / "node_modules/.bin/playwright").read_text(encoding="utf-8") == "from the package" and not (bs / "node_modules/marker").exists()
    assert (cache / "chromium_headless_shell-1255/INSTALLATION_COMPLETE").exists()
    assert _installer_calls(tmp_path) == [] and _leftovers(bs) == []


@needs_node
def test_offline_a_package_without_the_browser_leaves_it_as_it_is(installer_depot, tmp_path):
    bs = _installer_tree(installer_depot, tmp_path, None)
    r = _ih._installer(installer_depot, "browser-modules", "--offline", str(tmp_path / "package"))
    assert r.returncode == 1 and "missing from the offline package" in r.stderr, r.stdout + r.stderr
    assert (bs / "node_modules/marker").exists() and _leftovers(bs) == []


@needs_node
@pytest.mark.parametrize("failing", [None, "playwright"])
def test_installer_shell_action_runs_playwright_install(installer_depot, tmp_path, failing):
    bs = _installer_tree(installer_depot, tmp_path, failing)
    r = _ih._installer(installer_depot, "browser-shell", ELPIS_NODE=str(_ih._faux_node(installer_depot)))
    assert _installer_calls(tmp_path) == [f"playwright install --only-shell chromium in {bs}"]
    if failing is None:
        assert r.returncode == 0 and "Chromium headless shell ready" in r.stdout, r.stdout + r.stderr
    else:
        assert r.returncode == 1 and "Chromium installation failed" in r.stderr and "ready" not in r.stdout


@needs_node
@pytest.mark.parametrize("old,new", [(["navigateur"], ["browser"]), (["navigateur-shell"], ["browser-shell"]),
                                     (["browser-modules", "--with-shell"], ["browser-modules", "--with-shell"])])
def test_the_words_of_an_older_elpis_do_the_same(installer_depot, tmp_path, old, new):
    # `./elpis upgrade` of 0.4.18 or older is still in memory when it calls the installer it has just received.
    _installer_tree(installer_depot, tmp_path, None)
    seen = []
    for words in (old, new):
        (tmp_path / "calls").unlink(missing_ok=True)
        r = _run(installer_depot, tmp_path, *words)
        seen.append((r.returncode, [c.split(" in ")[0] for c in _installer_calls(tmp_path)]))
    assert seen[0] == seen[1] and seen[0][1], seen


# Upgrade harness: stub installer logging every call (with the HOME it sees), stub sudo and runuser.
def _upgrade(depot, installed: str | None, wanted: str, mode: str = "separes", fail: str = "", pw: str = "/nonexistent",
             raw_lock: str | None = None, uid: str = "1000", sudo_rc: int = 0, revision="1255", args: str = "--no-backup", **env: str):
    bs = _browser_service(depot, revision)
    _lock(bs / "package-lock.json", wanted)
    if installed is not None:
        _lock(bs / "node_modules/.package-lock.json", installed)
    if raw_lock is not None:
        (bs / "node_modules/.package-lock.json").write_text(raw_lock, encoding="utf-8")
    _executable(depot / "deploy/node/installer.sh", f'#!/bin/sh\necho "installer $* CACHE=${{ELPIS_NODE_CACHE:-none}} KEEP=${{ELPIS_GARDER_MODULES:-0}}" >> "{depot}/calls"\n[ "$1" = browser-{fail or "none"} ] && exit 1\nexit 0\n')
    talons = TALONS + ('git() { :; }\nensure_sandbox_image() { :; }\nmigrate_mcp() { :; }\nsystemd_installed() { return 0; }\n'
                       f'wait_port() {{ return 0; }}\nnode_ok() {{ return 0; }}\nsudo() {{ echo "sudo $*" >> "{depot}/sudo"; [ "${{2:-}} ${{3:-}}" = "service browsers" ] && return {sudo_rc}; return 0; }}\n'
                       'core_cmd() { echo "up to date"; }\n'
                       f'runuser() {{ echo "runuser $*" >> "{depot}/runuser"; while [ "$1" != -- ]; do shift; done; shift; "$@"; }}\n'
                       'getent() { [ "$1" = passwd ] && echo "$2:x:1:1::/home/$2:/bin/sh"; }\n'
                       f'cmd_doctor() {{ :; }}\ninstalled_mode() {{ echo {mode}; }}\nseparate_operator() {{ [ "$(installed_mode)" = separes ]; }}\nPY=/bin/true\n')
    return _harnais(depot, f"cmd_upgrade {args}", talons, FAUX_UID=uid, ELPIS_NODE="/bin/true", PLAYWRIGHT_BROWSERS_PATH=pw, **env)


def _calls(depot) -> list[str]:
    f = depot / "calls"
    return [c.split()[1] for c in f.read_text(encoding="utf-8").splitlines() if c.split()[1].startswith("browser")] if f.exists() else []


def _log(depot, name) -> list[str]:
    f = depot / name
    lines = f.read_text(encoding="utf-8").splitlines() if f.exists() else []
    return [x for x in lines if name != "sudo" or x.endswith("service browsers")]


def _shell(pw: Path, revision: int) -> None:
    binary = pw / SHELL.format(revision)
    binary.parent.mkdir(parents=True, exist_ok=True)
    _executable(binary, "#!/bin/sh\n")
    (pw / f"chromium_headless_shell-{revision}/INSTALLATION_COMPLETE").write_text("", encoding="utf-8")


@pytest.mark.parametrize("installed,wanted,modules", [("1.65.0", "1.65.1", True), ("1.65.1", "1.65.1", False), (None, "1.65.1", True)])
def test_upgrade_reinstalls_modules_only_when_the_lock_changed(depot, installed, wanted, modules):
    pw = depot.parent / "pw"
    _shell(pw, 1255)
    r = _upgrade(depot, installed, wanted, pw=str(pw))
    assert r.returncode == 0, r.stdout + r.stderr
    assert _calls(depot) == (["browser-modules", "browser", "browser-shell"] if modules else ["browser"])
    if modules:
        assert "browser-modules --with-shell" in "\n".join(_log(depot, "calls"))
    assert (_log(depot, "sudo") == [f"sudo {depot}/elpis service browsers"]) is modules


def test_upgrade_installs_the_shell_when_its_revision_is_missing(depot, tmp_path):
    pw = tmp_path / "pw"
    _shell(pw, 1254)
    r = _upgrade(depot, "1.65.1", "1.65.1", pw=str(pw))
    assert r.returncode == 0 and _calls(depot) == ["browser", "browser-shell"], r.stdout + r.stderr


@pytest.mark.parametrize("revision", [None, "12; rm -rf /", "../x", "*", ""])
def test_upgrade_treats_an_unreadable_or_bad_revision_as_missing(depot, tmp_path, revision):
    pw = tmp_path / "pw"
    _shell(pw, 1255)
    r = _upgrade(depot, "1.65.1", "1.65.1", pw=str(pw), revision=revision)
    assert r.returncode == 0 and _calls(depot) == ["browser", "browser-shell"], r.stdout + r.stderr
    assert "Playwright browsers.json unreadable" in r.stderr


def test_upgrade_with_a_missing_browsers_json_runs_the_shell_step(depot, tmp_path):
    pw = tmp_path / "pw"
    _shell(pw, 1255)
    bs = _browser_service(depot)
    (bs / "node_modules/playwright-core/browsers.json").unlink()
    _lock(bs / "package-lock.json", "1")
    _lock(bs / "node_modules/.package-lock.json", "1")
    (depot / "deploy/node").mkdir(parents=True, exist_ok=True)
    # reuse the harness on the already prepared tree
    r = _upgrade_prepared(depot, str(pw))
    assert r.returncode == 0 and _calls(depot) == ["browser", "browser-shell"], r.stdout + r.stderr


def _upgrade_prepared(depot, pw):
    _executable(depot / "deploy/node/installer.sh", f'#!/bin/sh\necho "installer $* HOME=$HOME" >> "{depot}/calls"\nexit 0\n')
    talons = TALONS + ('git() { :; }\nensure_sandbox_image() { :; }\nmigrate_mcp() { :; }\nsystemd_installed() { return 0; }\n'
                       'wait_port() { return 0; }\nnode_ok() { return 0; }\nsudo() { :; }\ncore_cmd() { echo "up to date"; }\n'
                       'cmd_doctor() { :; }\ninstalled_mode() { echo unique; }\nseparate_operator() { return 1; }\nPY=/bin/true\n')
    return _harnais(depot, "cmd_upgrade --no-backup", talons, FAUX_UID="1000", ELPIS_NODE="/bin/true", PLAYWRIGHT_BROWSERS_PATH=pw)


@pytest.mark.parametrize("raw", ["not json", '{"packages": null}', '{"packages": {"node_modules/a": null}}', "[]"])
def test_upgrade_treats_an_unreadable_installed_lock_as_stale(depot, tmp_path, raw):
    pw = tmp_path / "pw"
    _shell(pw, 1255)
    r = _upgrade(depot, None, "1.65.1", pw=str(pw), raw_lock=raw)
    assert r.returncode == 0 and _calls(depot)[0] == "browser-modules", r.stdout + r.stderr
    assert "cannot be compared" in r.stderr


def test_upgrade_stops_when_the_modules_cannot_be_installed(depot):
    r = _upgrade(depot, "1.65.0", "1.65.1", fail="modules")
    assert r.returncode != 0 and "Browser service modules not installed" in r.stderr, r.stdout + r.stderr
    assert "the old browser stays in place" in r.stderr and _calls(depot) == ["browser-modules"]
    assert _log(depot, "sudo") == []


def test_upgrade_stops_when_the_shell_cannot_be_installed(depot):
    r = _upgrade(depot, "1.65.1", "1.65.1", fail="shell")
    assert r.returncode != 0 and "Chromium of the browser service not installed" in r.stderr, r.stdout + r.stderr
    assert _log(depot, "sudo") == []


def test_upgrade_in_a_single_account_never_asks_root_to_copy(depot):
    r = _upgrade(depot, "1.65.0", "1.65.1", mode="unique")
    assert r.returncode == 0 and _log(depot, "sudo") == [], r.stdout + r.stderr


def test_upgrade_warns_and_repeats_when_the_toolhost_copy_fails(depot):
    r = _upgrade(depot, "1.65.0", "1.65.1", sudo_rc=1)
    out = r.stdout + r.stderr
    assert r.returncode == 0 and out.count("not copied for elpis-toolhost") == 2, out


def test_upgrade_as_root_builds_the_browser_under_the_owner_of_the_code(depot, tmp_path):
    # Root runs git through runuser and env: the program, not the function of the harness.
    _executable(tmp_path / "git", "#!/bin/sh\n")
    r = _upgrade(depot, "1.65.0", "1.65.1", mode="unique", uid="0", PATH=f"{tmp_path}:{os.environ['PATH']}")
    assert r.returncode == 0 and _calls(depot) == ["browser-modules", "browser", "browser-shell"], r.stdout + r.stderr
    owned = [c for c in (depot / "runuser").read_text(encoding="utf-8").splitlines() if "installer.sh browser" in c]
    assert len(owned) == 3 and all(c.startswith(f"runuser -u {OWNER} -- env HOME=/home/{OWNER} ") for c in owned), owned


def test_upgrade_offline_from_a_package_without_the_browser_keeps_the_old_one(depot, tmp_path):
    (tmp_path / "upgrade.sh").write_text("", encoding="utf-8")
    r = _upgrade(depot, "1.65.0", "1.65.1", args=f"--offline {tmp_path}", ELPIS_UPGRADE_FROM="old")
    assert r.returncode == 0 and _calls(depot) == [] and r.stderr.count("missing from the offline package") == 2, r.stdout + r.stderr


def test_upgrade_passes_the_node_cache_and_keeps_the_old_modules_until_after_the_restart(depot):
    old = depot / "services/browser/.modules-anciens"
    old.mkdir(parents=True)
    r = _upgrade(depot, "1.65.0", "1.65.1")
    assert r.returncode == 0, r.stdout + r.stderr
    modules = next(c for c in _log(depot, "calls") if " browser-modules " in c)
    assert re.search(r"CACHE=/\S+ KEEP=1$", modules), modules
    assert not old.exists()


# service browsers: root copies the operator's Playwright cache only when a copy is in use (separated accounts).
@pytest.mark.parametrize("mode,copy,called", [("separes", True, True), ("separes", False, False), ("unique", True, False)])
def test_service_browsers_copies_only_when_a_copy_is_in_use(depot, mode, copy, called):
    sys_prefix = _cs._sys(depot)
    if copy:
        (sys_prefix / "var/lib/elpis-toolhost/ms-playwright").mkdir(parents=True)
    corps = (f'installed_mode() {{ echo {mode}; }}\nload_env_safe() {{ :; }}\nsystemctl() {{ :; }}\n'
             f'_browsers() {{ echo "{depot}"; }}\nsandbox_browsers() {{ echo "copied for $1" >> "{depot}/copies"; }}\ncmd_service browsers')
    r = _harnais(depot, corps, FAUX_UID="0", SUDO_USER="operateur")
    assert r.returncode == 0, r.stdout + r.stderr
    assert (_log(depot, "copies") == ["copied for operateur"]) is called


# Doctor: the exact revision read from browsers.json must be present; none readable is a failure, never a wildcard.
def _doctor(depot, pw: Path, mode: str = "unique", uid: str = "1000", extra: str = ""):
    corps = (CHECK + f'installed_mode() {{ echo {mode}; }}; conf_json() {{ echo 200; }}\n{extra}'
             f'PLAYWRIGHT_BROWSERS_PATH="{pw}"\ndoctor_sandbox_browser')
    return _harnais(depot, corps, FAUX_UID=uid)


def test_doctor_requires_the_exact_shell_revision(depot, tmp_path):
    _browser_service(depot, "1255")
    pw = tmp_path / "pw"
    _shell(pw, 1254)
    out = SANS_COULEUR.sub("", (r := _doctor(depot, pw)).stdout + r.stderr)
    assert f"Chromium headless shell revision 1255 ({pw}): NO" in out, out
    assert "playwright install --only-shell chromium" in out and "sudo ./elpis service install" in out
    _shell(pw, 1255)
    out = SANS_COULEUR.sub("", (r := _doctor(depot, pw)).stdout + r.stderr)
    assert re.search(rf"\[ ok  \] sandbox browser: Chromium headless shell revision 1255 \({re.escape(str(pw))}\)", out), out


@pytest.mark.parametrize("revision", [None, "*", "12*", "../1255", ""])
def test_doctor_fails_when_the_expected_revision_is_unreadable_or_invalid(depot, tmp_path, revision):
    bs = _browser_service(depot, "1255")
    if revision is None:
        (bs / "node_modules/playwright-core/browsers.json").unlink()
    else:
        _browsers_json(bs, revision)
    pw = tmp_path / "pw"
    _shell(pw, 1255)
    out = SANS_COULEUR.sub("", (r := _doctor(depot, pw)).stdout + r.stderr)
    assert "Chromium headless shell" in out and ": NO (expected revision unreadable" in out and "Playwright browsers.json unreadable" in out, out


def test_doctor_without_a_unit_variable_reads_the_toolhost_own_cache(depot, tmp_path):
    _browser_service(depot, "1255")
    home = tmp_path / "toolhost-home"
    _shell(home / ".cache/ms-playwright", 1255)
    corps = (CHECK + 'installed_mode() { echo separes; }; conf_json() { echo 200; }\nsystemctl() { :; }\n'
             f'getent() {{ echo "elpis-toolhost:x:1:1::{home}:/bin/false"; }}\nunset PLAYWRIGHT_BROWSERS_PATH\ndoctor_sandbox_browser')
    r = _harnais(depot, corps, FAUX_UID="0")
    out = SANS_COULEUR.sub("", r.stdout + r.stderr)
    assert f"Chromium headless shell revision 1255 ({home}/.cache/ms-playwright)" in out and "[ ok  ] sandbox browser: Chromium headless shell" in out, out


def test_service_browsers_fails_when_the_operator_cache_is_missing(depot):
    (_cs._sys(depot) / "var/lib/elpis-toolhost/ms-playwright").mkdir(parents=True)
    (depot / "services/browser/node_modules").mkdir(parents=True)
    corps = ('installed_mode() { echo separes; }\nload_env_safe() { :; }\nsystemctl() { :; }\n'
             f'_browsers() {{ echo "{depot}/absent"; }}\ncmd_service browsers')
    r = _harnais(depot, corps, FAUX_UID="0", SUDO_USER="operateur")
    assert r.returncode != 0 and "Playwright browsers of operateur not found" in r.stderr, r.stdout + r.stderr


def test_toolhost_copy_is_read_as_the_operator_and_never_follows_links(depot):
    (depot / "services/browser/node_modules").mkdir(parents=True)
    src = depot.parent / "cache"
    _shell(src, 1255)
    secret = depot.parent / "secret"
    secret.write_text("operator-only", encoding="utf-8")
    (src / "evil").symlink_to(secret)
    copy = _cs._sys(depot) / "var/lib/elpis-toolhost/ms-playwright"
    copy.parent.mkdir(parents=True)
    corps = (f'_browsers() {{ echo "{src}"; }}\npath_denied() {{ echo "{src}"; return 0; }}\nUNIT_PREFIX=elpis\n'
             f'sandbox_browsers "{_cs.MOI}" && echo "copied=$PLAYWRIGHT_BROWSERS_PATH"')
    r = _harnais(depot, corps, FAUX_UID="0")
    assert r.returncode == 0 and f"copied={copy}" in r.stdout, r.stdout + r.stderr
    assert (copy / "evil").is_symlink() and (copy / SHELL.format(1255)).is_file()
    trace = _cs._trace(depot)
    assert any(l.startswith(f"runuser -u {_cs.MOI} -- tar -C {src} -cf - .") for l in trace), trace


# Doctor: a complete shell is the marker, a regular executable non-empty binary; links, empty or non-executable files fail.
@pytest.mark.parametrize("damage", ["dangling-link", "zero-byte", "not-executable", "no-marker"])
def test_doctor_rejects_an_incomplete_shell(depot, tmp_path, damage):
    _browser_service(depot, "1255")
    pw = tmp_path / "pw"
    _shell(pw, 1255)
    binary = pw / SHELL.format(1255)
    if damage == "dangling-link":
        binary.unlink()
        binary.symlink_to(tmp_path / "nowhere")
    elif damage == "zero-byte":
        binary.write_text("", encoding="utf-8")
    elif damage == "not-executable":
        binary.chmod(0o644)
    else:
        (pw / "chromium_headless_shell-1255/INSTALLATION_COMPLETE").unlink()
    out = SANS_COULEUR.sub("", (r := _doctor(depot, pw)).stdout + r.stderr)
    assert f"Chromium headless shell revision 1255 ({pw}): NO" in out, out


def test_doctor_reads_the_shell_as_the_toolhost_account_in_separated_mode(depot, tmp_path):
    _browser_service(depot, "1255")
    pw = tmp_path / "pw"
    _shell(pw, 1255)
    corps = (CHECK + 'installed_mode() { echo separes; }; conf_json() { echo 200; }\nsystemctl() { :; }\n'
             'path_denied() { echo "as $1: $*" >> "$ROOT/refus"; return 1; }\n'
             f'PLAYWRIGHT_BROWSERS_PATH="{pw}"\ndoctor_sandbox_browser')
    r = _harnais(depot, corps, FAUX_UID="0")
    assert (depot / "refus").exists(), r.stdout + r.stderr
    line = (depot / "refus").read_text(encoding="utf-8").splitlines()[0]
    assert line.startswith("as elpis-toolhost: elpis-toolhost f ") and "INSTALLATION_COMPLETE" in line and " x " in line and " s " in line


def test_a_timeout_is_reported_not_silent(depot):
    _browser_service(depot, "1255")
    corps = 'timeout() { return 124; }\nexpected_shell_revision; browser_modules_stale && echo stale'
    r = _harnais(depot, corps, FAUX_UID="1000")
    assert "read timeout exceeded" in r.stderr and "comparison timeout exceeded" in r.stderr and "stale" in r.stdout, r.stdout + r.stderr


# Signal during the swap, undeletable old tree.
@needs_node
def test_signal_during_the_swap_restores_node_modules(installer_depot, tmp_path):
    bs = _installer_tree(installer_depot, tmp_path, None)
    fake = tmp_path / "fake-bin"
    fake.mkdir()
    # The move of the new modules kills the installer (TERM) and does nothing: the trap must put the old tree back.
    _executable(fake / "mv", '#!/bin/sh\ncase "$*" in *.modules-neufs.*/node_modules*) kill -TERM $PPID; exit 1 ;; esac\nexec /bin/mv "$@"\n')
    r = _ih._installer(installer_depot, "browser-modules", PATH=f"{fake}:{_ih._faux_curl(tmp_path)}", ELPIS_NODE=str(_ih._faux_node(installer_depot)))
    assert r.returncode == 143, r.stdout + r.stderr
    assert (bs / "node_modules/marker").read_text(encoding="utf-8") == "old" and _leftovers(bs) == []


@needs_node
def test_an_undeletable_old_tree_is_a_warning_and_the_next_run_works(installer_depot, tmp_path):
    bs = _installer_tree(installer_depot, tmp_path, None)
    locked = bs / "node_modules/locked"
    locked.mkdir()
    (locked / "f").write_text("x", encoding="utf-8")
    locked.chmod(0o000)
    try:
        r = _run(installer_depot, tmp_path, "browser-modules")
        assert r.returncode == 0 and "not removed" in r.stderr, r.stdout + r.stderr
        assert not (bs / "node_modules/marker").exists() and (bs / ".modules-anciens/locked").exists()
        r = _run(installer_depot, tmp_path, "browser-modules")
        assert r.returncode == 0, r.stdout + r.stderr
        assert [p.name for p in bs.iterdir() if p.name.startswith(".modules-restes.")] != []
    finally:
        for d in bs.rglob("locked"):
            d.chmod(0o755)
