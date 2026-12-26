# SPDX-License-Identifier: MIT
"""tests/deploy/test_racine_repli_2026_11_22.py — quatrième relecture : jamais de repli sur un compte (services arrêtés et ptrace limité avant les sondes, refus avec unités et services remis), PID d'un service vers son seul compte ; chaque attaque rejouée, rien ne se passe."""
from __future__ import annotations

from pathlib import Path

from tests.deploy import test_comptes_separes_2026_11_21 as _cs
from tests.deploy.test_comptes_separes_2026_11_21 import INSTALLE_SEPARE, MOI, _harnais, _sys, _trace, _unite

depot = _cs.depot


def _separe_en_place(depot: Path) -> None:
    for s in ("main", "admin", "toolhost"):
        _unite(depot, s, f"elpis-{s}", "separes")
    with (_sys(depot) / "etc/passwd").open("a", encoding="utf-8") as f:
        f.write("elpis-main:x:990:990::/nonexistent:/usr/sbin/nologin\n")


# D — main tue la sonde lancée sous son compte : jamais de repli silencieux une fois un compte par service en place.
def test_d_sonde_tuee_refus_et_services_remis(depot):
    _separe_en_place(depot)
    _cs._etat(depot)
    r = _harnais(depot, INSTALLE_SEPARE, FAUX_REFUS=str(depot / "elpis"))
    assert r.returncode != 0 and "One account per service is not possible" in r.stderr, r.stdout + r.stderr
    t = _trace(depot)
    assert not [l for l in t if l.startswith("render")] and "systemctl start elpis.target" in t
    # Services arrêtés et ptrace limité avant la première commande lancée sous un compte des services.
    premier = next(i for i, l in enumerate(t) if l.startswith("runuser"))
    assert t.index("systemctl stop elpis.target elpis-*.service") < premier


def test_d_ptrace_limite_avant_la_premiere_sonde(depot):
    yama = _sys(depot) / "proc/sys/kernel/yama"
    yama.mkdir(parents=True)
    (yama / "ptrace_scope").write_text("0\n", encoding="utf-8")
    (_sys(depot) / "etc/sysctl.d").mkdir(parents=True)
    _separe_en_place(depot)
    _cs._etat(depot)
    assert _harnais(depot, INSTALLE_SEPARE).returncode == 0
    t = _trace(depot)
    sysctl = next(i for i, l in enumerate(t) if l.startswith("sysctl -q -p"))
    assert sysctl < next(i for i, l in enumerate(t) if l.startswith("runuser"))


# PID d'un service sous un compte par service : seulement un processus de son compte (et des comptes quittés pendant service install).
def test_pid_d_un_service_vers_son_seul_compte(depot):
    _separe_en_place(depot)
    talons = 'id() { [ "$*" = -u ] && echo 0 || command id "$@"; }'
    r = _harnais(depot, 'pid_signalable "$$" main && echo oui || echo non', talons=talons)
    assert r.stdout.strip() == "non", r.stdout + r.stderr
    r = _harnais(depot, 'STOP_ACCOUNTS="$MOI" pid_signalable "$$" main && echo oui || echo non', talons=talons)
    assert r.stdout.strip() == "oui"
