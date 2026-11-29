# SPDX-License-Identifier: MIT
"""services/office/elpis_office/_chart/normalise.py — pliage de chaînes (fold) et notes de correction (Notes) des outils Office."""
from __future__ import annotations

import re
import unicodedata
from typing import Any


def fold(s: Any) -> str:
    """« Polar Area », « polarArea », « polar-area » → « polar_area »."""
    s = str(s or "")
    s = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", s)          # camelCase → snake
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r"[^0-9a-zA-Z]+", "_", s.lower())
    return s.strip("_")


class Notes:
    """Corrections (le modèle a écrit autre chose, on a compris) et
    avertissements (on a dû choisir ou ignorer quelque chose)."""

    def __init__(self) -> None:
        self.fixes: list[str] = []
        self.warnings: list[str] = []

    def fix(self, msg: str | None) -> None:
        if msg and msg not in self.fixes:
            self.fixes.append(msg)

    def warn(self, msg: str | None) -> None:
        if msg and msg not in self.warnings:
            self.warnings.append(msg)
