# SPDX-License-Identifier: MIT
"""tests/deploy/test_global_skills_takeover.py — the repository's old skills/ folder taken into the instance library at service install."""
from __future__ import annotations

import os
import subprocess
from pathlib import Path

from tests.deploy.test_comptes_separes_2026_11_21 import REPO, _droits


def _tree(root: Path) -> list[str]:
    return sorted(str(p.relative_to(root)) + ("/" if p.is_dir() and not p.is_symlink() else "")
                  for p in root.rglob("*"))


def _old_folder(root: Path) -> Path:
    old = root / "skills"
    for d in ("apparence", "creer-un-skill", "learned/draft", "mine"):
        (old / d).mkdir(parents=True)
    for f, text in (("README.md", "r"), ("apparence/SKILL.md", "a"), ("creer-un-skill/SKILL.md", "c"),
                    ("learned/.gitkeep", ""), ("learned/draft/SKILL.md", "d"), ("learned/note.md", "n"),
                    ("mine/SKILL.md", "m"), ("legacy.md", "l")):
        (old / f).write_text(text, encoding="utf-8")
    return old


def test_missing_library_gets_learned_drafts_and_admin_skills_old_shipped_files_stay(tmp_path):
    old, library = _old_folder(tmp_path), tmp_path / "user_db/global_skills"
    (tmp_path / "user_db").mkdir()
    r = _droits("global-skills", str(old), str(library))
    assert r.returncode == 0, r.stdout + r.stderr
    assert _tree(library) == ["learned/", "learned/draft/", "learned/draft/SKILL.md", "learned/note.md", "legacy.md",
                              "mine/", "mine/SKILL.md"]
    assert (library / "mine/SKILL.md").read_text(encoding="utf-8") == "m"
    assert _tree(old) == ["README.md", "apparence/", "apparence/SKILL.md", "creer-un-skill/", "creer-un-skill/SKILL.md",
                          "learned/", "learned/.gitkeep"]
    assert f"[elpis] Left in {old} (shipped by earlier versions, remove them): README.md, apparence, creer-un-skill." in r.stdout


def test_name_taken_in_the_library_is_left_and_reported_never_overwritten(tmp_path):
    old, library = _old_folder(tmp_path), tmp_path / "library"
    (library / "mine").mkdir(parents=True)
    (library / "mine/SKILL.md").write_text("kept", encoding="utf-8")
    (library / "learned").mkdir()
    (library / "learned/note.md").write_text("kept note", encoding="utf-8")
    r = _droits("global-skills", str(old), str(library))
    assert r.returncode == 1, r.stdout + r.stderr
    assert f"{old}/mine left in place: {library}/mine already exists (merge them by hand)." in r.stdout
    assert (library / "mine/SKILL.md").read_text(encoding="utf-8") == "kept"
    assert (library / "learned/note.md").read_text(encoding="utf-8") == "kept note"
    assert (old / "mine/SKILL.md").read_text(encoding="utf-8") == "m" and (old / "learned/note.md").exists()
    assert (library / "learned/draft/SKILL.md").exists() and (library / "legacy.md").exists()


def test_links_are_left_and_never_followed(tmp_path):
    old, library, outside = tmp_path / "skills", tmp_path / "library", tmp_path / "outside"
    for d in (old, outside / "secret"):
        d.mkdir(parents=True)
    (outside / "secret/SKILL.md").write_text("s", encoding="utf-8")
    (old / "linked").symlink_to(outside / "secret")
    (old / "learned").symlink_to(outside)
    r = _droits("global-skills", str(old), str(library))
    assert r.returncode == 1, r.stdout + r.stderr
    assert f"{old}/linked left in place (link or special file)" in r.stdout
    assert f"{old}/learned left in place (a link or file, not a folder)" in r.stdout
    assert (old / "linked").is_symlink() and (old / "learned").is_symlink() and _tree(library) == []
    assert _tree(outside) == ["secret/", "secret/SKILL.md"]
    linked_root = tmp_path / "linked-root"
    linked_root.symlink_to(old)
    r = _droits("global-skills", str(linked_root), str(library))
    assert r.returncode == 1 and "symbolic link" in r.stderr, r.stdout + r.stderr


def test_only_towards_the_default_library_custom_skills_dir_left_alone(tmp_path):
    root, log = tmp_path / "elpis", tmp_path / "log"
    (root / "skills").mkdir(parents=True)
    text = (REPO / "elpis").read_text(encoding="utf-8").splitlines()
    start = next(i for i, line in enumerate(text) if line.startswith("adopt_global_skills() {"))
    end = next(i for i in range(start + 1, len(text)) if text[i] == "}")
    script = "\n".join([f'apply_permissions() {{ printf "%s\\n" "$*" >> "{log}"; }}', 'warn() { :; }', *text[start:end + 1],
                        f'ROOT="{root}"; DATA_DIR="$ROOT"', f'adopt_global_skills "{tmp_path}/custom"', 'adopt_global_skills ""',
                        f'adopt_global_skills "{root}/user_db/global_skills/"'])
    subprocess.run(["bash", "-c", script], check=True, timeout=60, env={"PATH": os.environ.get("PATH", "/usr/bin:/bin")})
    assert log.read_text(encoding="utf-8") == f"global-skills {root}/skills {root}/user_db/global_skills/\n"


def test_prompt_edits_copied_to_the_override_folder_never_overwritten_nor_followed(tmp_path):
    shipped, old, overrides = tmp_path / "apps/core/systems", tmp_path / "system_prompts", tmp_path / "user_db/systems"
    for d in (shipped, old, tmp_path / "user_db"):
        d.mkdir(parents=True, exist_ok=True)
    for name, text in (("CHATBOT_SYSTEM.md", "edited\n"), ("PLAN_MODE.md", "plan\n"), ("_TEMPLATE.md", "t\n"),
                       ("VISION_READ.md", "edited vision\n")):
        (shipped / name).write_text(text, encoding="utf-8")
    (old / "PLAN_MODE.md").write_text("plan\n", encoding="utf-8")
    (old / "FRAGMENT_WEB.md").write_text("old edit\n", encoding="utf-8")
    (tmp_path / "outside.md").write_text("secret\n", encoding="utf-8")
    (old / "AX_MEMORY_HEADER.md").symlink_to(tmp_path / "outside.md")
    files = [shipped / "CHATBOT_SYSTEM.md", shipped / "_TEMPLATE.md", old / "PLAN_MODE.md", old / "FRAGMENT_WEB.md",
             old / "AX_MEMORY_HEADER.md", shipped / "VISION_READ.md"]
    overrides.mkdir()
    (overrides / "VISION_READ.md").write_text("console\n", encoding="utf-8")
    (shipped / "CHATBOT_SYSTEM.md").write_text("edited\n", encoding="utf-8")
    (tmp_path / "shipped-new").mkdir()
    (tmp_path / "shipped-new/PLAN_MODE.md").write_text("plan\n", encoding="utf-8")
    r = _droits("prompt-edits", str(overrides), str(tmp_path / "shipped-new"), *map(str, files))
    assert r.returncode == 1, r.stdout + r.stderr
    assert sorted(p.name for p in overrides.iterdir()) == ["CHATBOT_SYSTEM.md", "FRAGMENT_WEB.md", "VISION_READ.md"]
    assert (overrides / "CHATBOT_SYSTEM.md").read_text(encoding="utf-8") == "edited\n"
    assert (overrides / "FRAGMENT_WEB.md").read_text(encoding="utf-8") == "old edit\n"
    assert (overrides / "VISION_READ.md").read_text(encoding="utf-8") == "console\n"
    assert oct((overrides / "CHATBOT_SYSTEM.md").stat().st_mode & 0o777) == "0o644"
    assert f"{old}/AX_MEMORY_HEADER.md left in place (link or special file)" in r.stdout
    assert f"{shipped}/VISION_READ.md left in place: {overrides}/VISION_READ.md already exists" in r.stdout
    assert "[elpis] Edited prompt taken over" in r.stdout and (tmp_path / "outside.md").read_text(encoding="utf-8") == "secret\n"


def test_an_old_shipped_prompt_is_not_taken_for_a_console_edit(tmp_path):
    old, shipped, overrides = tmp_path / "system_prompts", tmp_path / "shipped", tmp_path / "user_db/systems"
    for d in (old, shipped, tmp_path / "user_db"):
        d.mkdir(parents=True)
    text = 'Read and transcribe ALL the visible text in this image, exactly as shown, preserving the reading order and line breaks. Do not translate, summarize, or add any comment. If there is no readable text, reply exactly: (no text).\n'
    (shipped / "VISION_READ.md").write_text("new text\n", encoding="utf-8")
    (old / "VISION_READ.md").write_text(text, encoding="utf-8")
    (old / "FRAGMENT_WEB.md").write_text(text + "edited\n", encoding="utf-8")
    r = _droits("prompt-edits", str(overrides), str(shipped), str(old / "VISION_READ.md"), str(old / "FRAGMENT_WEB.md"))
    assert r.returncode == 0, r.stdout + r.stderr
    assert [p.name for p in overrides.iterdir()] == ["FRAGMENT_WEB.md"]
