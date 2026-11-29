# SPDX-License-Identifier: MIT
"""services/office/elpis_office/_chart/__init__.py — garde-fou anti-boucle des refus d'outils Office."""
from __future__ import annotations

import hashlib
import json
from collections import OrderedDict
from typing import Any, Dict, Optional

# ── Garde-fou anti-boucle ─────────────────────────────────────────────────
# Les petits modèles renvoient souvent EXACTEMENT le même appel après un refus
# (mesuré : ornith-9B, 4 appels identiques de suite). On mémorise, par
# conversation, l'empreinte des appels refusés ; au 2e envoi identique, le
# retour le dit en toutes lettres. Mémoire bornée, par processus.
_REFUS: "OrderedDict[str, int]" = OrderedDict()
_REFUS_MAX = 4096


def _empreinte(session: str, args: Any) -> str:
    canon = json.dumps(args, ensure_ascii=False, sort_keys=True, default=str)
    return hashlib.sha1(f"{session}\x00{canon}".encode()).hexdigest()


def _refus(session: Optional[str], args: Any, out: Dict[str, Any],
           next_action: Optional[str] = None) -> Dict[str, Any]:
    """Note un refus ; au 2e envoi identique, le dit en toutes lettres.
    ``next_action`` : la consigne propre à l'outil (graphiques par défaut).
    Partagé avec les outils Office (``elpis_office``)."""
    if not session:
        return out
    k = _empreinte(session, args)
    n = _REFUS.pop(k, 0) + 1
    _REFUS[k] = n
    while len(_REFUS) > _REFUS_MAX:
        _REFUS.popitem(last=False)
    if n >= 2:
        out["error"] = "repeated_call"
        out["repeated"] = n
        out["message"] = (f"SAME call as before, already refused {n - 1} time(s) for the same "
                          f"reason: do not send it again unchanged. {out.get('message', '')}")
        out["next_action"] = next_action or (
            "Change the call as `fix` says (use `example` as a model), or tell the user what is "
            "missing and answer without a chart.")
    return out
