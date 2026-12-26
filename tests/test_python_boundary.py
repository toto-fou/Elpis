# SPDX-License-Identifier: MIT
"""tests/test_python_boundary.py — boundary of the remaining Python (configuration, agents): the packages rewritten in TypeScript are gone, nothing imports or launches them, and the entry points kept really start."""
from __future__ import annotations

import ast
import importlib.util
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
GONE = {"chatbot_app", "llm_core", "server", "shared_infra", "toolhost", "elpis_office"}
SOURCES = [*sorted((ROOT / "deploy").rglob("*.py")), ROOT / "desktop-agent/server.py",
           *sorted((ROOT / "desktop-agent/backends").glob("*.py")), ROOT / "services/sandbox-agent/server.py"]
SCRIPTS = ["elpis", "install.sh", "make_release.sh"] + sorted(
    str(p.relative_to(ROOT)) for p in (ROOT / "deploy").rglob("*.sh"))


def _imports(path: Path) -> list[tuple[int, str]]:
    """(line, top package) of every absolute import of a file."""
    found: list[tuple[int, str]] = []
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.Import):
            found += [(node.lineno, alias.name.split(".")[0]) for alias in node.names]
        elif isinstance(node, ast.ImportFrom) and not node.level:
            found.append((node.lineno, (node.module or "").split(".")[0]))
    return found


def _missing_modules(script: str) -> list[str]:
    """Gone packages a shell script launches (`-m`) or imports, and modules imported right after a `sys.path` that nothing provides."""
    text = (ROOT / script).read_text(encoding="utf-8")
    folders = [ROOT / d for d in re.findall(r"\$\{?ROOT\}?/([\w./-]+)", text) if (ROOT / d).is_dir()]
    lines = text.splitlines()
    missing = []
    for number, line in enumerate(lines, 1):
        launched = re.findall(r"\s-m\s+([\w.]+)", line)
        imported = [a or b for a, b in re.findall(r"(?:^|[\s;'\"])(?:from\s+([\w.]+)\s+import\s|import\s+([\w.]+))", line)]
        for module in launched + imported:
            top = module.split(".")[0]
            if top in GONE:
                missing.append(f"{script}:{number} {module}")
            elif module in imported and "sys.path" in "".join(lines[max(0, number - 4):number]):
                if not (top in sys.stdlib_module_names or importlib.util.find_spec(top) is not None
                        or any((d / f"{top}.py").is_file() or (d / top).is_dir() for d in folders)):
                    missing.append(f"{script}:{number} {module}")
    return missing


def test_the_packages_rewritten_in_typescript_are_gone():
    tracked = subprocess.run(["git", "ls-files", "*.py"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
    assert [f for f in tracked if GONE & set(Path(f).parts[:-1])] == []


def test_nothing_imports_a_package_that_is_gone():
    assert [f"{p.relative_to(ROOT)}:{line} {top}" for p in SOURCES for line, top in _imports(p) if top in GONE] == []


@pytest.mark.parametrize("script", SCRIPTS)
def test_scripts_launch_no_module_that_is_gone(script):
    assert _missing_modules(script) == []


@pytest.mark.parametrize("code", [
    "import sys\nsys.path.insert(0, 'services/sandbox-agent')\nimport server\n",
    "import sys\nsys.path.insert(0, 'deploy')\nimport configure, tui, wizard\n",
], ids=["sandbox-agent", "configuration"])
def test_the_entry_points_kept_start(tmp_path, code):
    env = {k: v for k, v in os.environ.items() if not k.startswith(("APP_", "LOCAL_MCP_", "TOOLHOST_"))}
    env.update(PYTHONPATH=str(ROOT), PYTHONDONTWRITEBYTECODE="1", APP_CONFIG_PATH=str(tmp_path / "config.json"),
               APP_SANDBOX_DIR=str(tmp_path / "sb"), ELPIS_AUDIT_DIR=str(tmp_path / "audit"))
    done = subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env, capture_output=True, text=True, timeout=300)
    assert done.returncode == 0, done.stderr
