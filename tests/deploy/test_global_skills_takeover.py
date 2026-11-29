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
    assert f"Laissés dans {old} (livrés par les versions précédentes, à retirer) : README.md, apparence, creer-un-skill." in r.stdout


def test_name_taken_in_the_library_is_left_and_reported_never_overwritten(tmp_path):
    old, library = _old_folder(tmp_path), tmp_path / "library"
    (library / "mine").mkdir(parents=True)
    (library / "mine/SKILL.md").write_text("kept", encoding="utf-8")
    (library / "learned").mkdir()
    (library / "learned/note.md").write_text("kept note", encoding="utf-8")
    r = _droits("global-skills", str(old), str(library))
    assert r.returncode == 1, r.stdout + r.stderr
    assert f"{old}/mine laissé : {library}/mine existe déjà (à fusionner à la main)." in r.stdout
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
    assert f"{old}/linked laissé (lien ou fichier spécial)" in r.stdout
    assert f"{old}/learned laissé (lien ou fichier, pas un dossier)" in r.stdout
    assert (old / "linked").is_symlink() and (old / "learned").is_symlink() and _tree(library) == []
    assert _tree(outside) == ["secret/", "secret/SKILL.md"]
    linked_root = tmp_path / "linked-root"
    linked_root.symlink_to(old)
    r = _droits("global-skills", str(linked_root), str(library))
    assert r.returncode == 1 and "lien symbolique" in r.stderr, r.stdout + r.stderr


def test_only_towards_the_default_library_custom_skills_dir_left_alone(tmp_path):
    root, log = tmp_path / "elpis", tmp_path / "log"
    (root / "skills").mkdir(parents=True)
    text = (REPO / "elpis").read_text(encoding="utf-8").splitlines()
    start = next(i for i, line in enumerate(text) if line.startswith("adopt_global_skills() {"))
    end = next(i for i in range(start + 1, len(text)) if text[i] == "}")
    script = "\n".join([f'poser_droits() {{ printf "%s\\n" "$*" >> "{log}"; }}', 'warn() { :; }', *text[start:end + 1],
                        f'ROOT="{root}"', f'adopt_global_skills "{tmp_path}/custom"', 'adopt_global_skills ""',
                        f'adopt_global_skills "{root}/user_db/global_skills/"'])
    subprocess.run(["bash", "-c", script], check=True, timeout=60, env={"PATH": os.environ.get("PATH", "/usr/bin:/bin")})
    assert log.read_text(encoding="utf-8") == f"global-skills {root}/skills {root}/user_db/global_skills/\n"
