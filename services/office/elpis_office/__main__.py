# SPDX-License-Identifier: MIT
"""services/office/elpis_office/__main__.py — `python -m elpis_office` : worker des outils Office lancé par l'hôte d'outils."""
from __future__ import annotations

from .canal import main

if __name__ == "__main__":
    main()
