# SPDX-License-Identifier: MIT
"""tests/desktop_agent/test_clics_gestes_2026_09_14.py — click gestures and Windows backend input, with fake objects (no COM here).

A DOUBLE / TRIPLE click, a RIGHT or MIDDLE click are GESTURES, never a Toggle / Select /
Invoke in their place (a double-click on a list item used to become a plain Select, a
right-click on a button an invocation). A plain left click keeps the patterns.
"""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

_AGENT = str(Path(__file__).resolve().parents[2] / "desktop-agent")
if _AGENT not in sys.path:
    sys.path.insert(0, _AGENT)

from backends import windows as W  # noqa: E402


# ── agent : gestes vs patterns ───────────────────────────────────────────────
class Ctrl:
    """Contrôle pywinauto factice : SelectionItem + Invoke + Toggle exposés, tout journalisé."""
    def __init__(self, rect=(100, 200, 140, 220)):
        self.calls = []
        self._r = rect
        me = self

        class _Sel:
            def Select(self): me.calls.append("Select")

        class _Tog:
            CurrentToggleState = 0
            def Toggle(self): me.calls.append("Toggle")

        self.iface_selection_item = _Sel()
        self.iface_toggle = _Tog()

    def invoke(self): self.calls.append("Invoke")
    def click_input(self, button="left", double=False): self.calls.append(("click_input", button, double))
    def rectangle(self):
        class R: pass
        r = R(); r.left, r.top, r.right, r.bottom = self._r
        return r


def _be(monkeypatch, ctrl, origin=(0, 0)):
    be = W.WindowsBackend.__new__(W.WindowsBackend)
    monkeypatch.setattr(be, "_find_ctrl", lambda **kw: ctrl)
    monkeypatch.setattr(be, "monitor_origin", lambda: origin)
    monkeypatch.setattr(W, "_retry_schedule", lambda *a, **k: [0.0])
    clicks = []
    monkeypatch.setattr(be, "click", lambda x, y, button="left", clicks_=1, **k: clicks.append((x, y, button, k.get("clicks", clicks_))))
    return be, clicks


def test_double_clic_est_un_geste_pas_un_select(monkeypatch):
    c = Ctrl()
    be, clicks = _be(monkeypatch, c)
    r = be.element_action(action="click", name="project_test", control_type="listitem", clicks=2)
    assert r["method"] == "click_input" and r["clicks"] == 2
    assert c.calls == [], "aucun Select/Toggle/Invoke, et pas le click_input de pywinauto (écran principal)"
    assert clicks == [(120, 210, "left", 2)], "double-clic RÉEL au centre COURANT du contrôle re-résolu"
    # /invoke: action double_click, same gesture
    clicks.clear()
    be.element_action(action="double_click", name="project_test", control_type="listitem")
    assert clicks == [(120, 210, "left", 2)] and c.calls == []


def test_clic_droit_et_milieu_sont_des_gestes(monkeypatch):
    c = Ctrl()
    be, clicks = _be(monkeypatch, c)
    r = be.element_action(action="click", name="OK", control_type="button", button="right")
    assert r["method"] == "click_input" and r["button"] == "right"
    assert c.calls == [] and clicks == [(120, 210, "right", 1)], "jamais Toggle/Select/Invoke pour un clic droit"
    clicks.clear()
    be.element_action(action="click", name="OK", control_type="button", button="middle")
    assert c.calls == [] and clicks == [(120, 210, "middle", 1)]


def test_clic_simple_gauche_garde_les_patterns(monkeypatch):
    c = Ctrl()
    be, _ = _be(monkeypatch, c)
    # Toggle d'abord (case / bouton bascule), comme avant
    assert be.element_action(action="click", name="Console Python", control_type="checkbox")["method"] == "toggle"
    assert c.calls == ["Toggle"]


def test_triple_clic_sendinput_au_centre_courant(monkeypatch):
    c = Ctrl(rect=(1000, 500, 1100, 540))       # écran réel ; écran capturé décalé de (800, 0)
    be, clicks = _be(monkeypatch, c, origin=(800, 0))
    r = be.element_action(action="click", name="Titre", control_type="text", x=1, y=1, clicks=3)
    assert r["method"] == "click_input" and r["clicks"] == 3
    assert clicks == [(250, 520, "left", 3)], "centre COURANT du contrôle, en coordonnées de l'écran capturé"
    assert c.calls == [], "ni pattern ni click_input (pywinauto ne sait pas le triple)"


def test_geste_sans_controle_retombe_aux_coordonnees(monkeypatch):
    be = W.WindowsBackend.__new__(W.WindowsBackend)
    monkeypatch.setattr(be, "_find_ctrl", lambda **kw: None)
    monkeypatch.setattr(W, "_retry_schedule", lambda *a, **k: [0.0])
    monkeypatch.setattr(W, "_uia_element_action", lambda **kw: (_ for _ in ()).throw(AssertionError("comtypes ne joue pas un geste")))
    seen = []
    monkeypatch.setattr(be, "click", lambda x, y, button="left", clicks=1: seen.append((x, y, button, clicks)))
    assert be.element_action(action="click", name="X", button="right", x=7, y=8)["method"] == "coords"
    assert be.element_action(action="click", name="X", x=7, y=8, clicks=2)["method"] == "coords"
    assert seen == [(7, 8, "right", 1), (7, 8, "left", 2)]
    with pytest.raises(W.NotSupported):
        be.element_action(action="click", name="X", button="right")   # ni contrôle ni point


def test_set_value_de_secours_efface_avant_de_taper(monkeypatch):
    be = W.WindowsBackend.__new__(W.WindowsBackend)
    seen = []

    class Field:
        def set_focus(self): seen.append("focus")
    monkeypatch.setattr(be, "_find_ctrl", lambda **kw: Field())
    monkeypatch.setattr(be, "key", lambda k: seen.append(("key", k)))
    monkeypatch.setattr(be, "type_text", lambda t: seen.append(("type", t)))
    assert be.set_value(name="Quantité", text="12") == {"method": "type"}
    assert seen == ["focus", ("key", "ctrl+a"), ("type", "12")]

    class NoFocus:
        def set_focus(self): raise RuntimeError("fenêtre en arrière-plan")
    seen.clear()
    monkeypatch.setattr(be, "_find_ctrl", lambda **kw: NoFocus())
    with pytest.raises(Exception, match="cannot focus"):
        be.set_value(name="Quantité", text="12")
    assert seen == [], "rien tapé à l'aveugle"


def test_point_de_l_arbre_traduit_pour_uia(monkeypatch):
    be = W.WindowsBackend.__new__(W.WindowsBackend)
    monkeypatch.setattr(be, "_find_ctrl", lambda **kw: None)
    monkeypatch.setattr(be, "monitor_origin", lambda: (1920, 0))
    got = {}
    monkeypatch.setattr(W, "_uia_element_action", lambda **kw: got.update(kw) or {"method": "invoke", "via": "uia"})
    be.element_action(action="click", name="OK", control_type="button", x=100, y=50)
    assert (got["x"], got["y"]) == (2020, 50), "écran capturé → écran absolu"


def test_clic_sur_item_cochable_selectionne_au_lieu_de_basculer(monkeypatch):
    c = Ctrl()                                   # expose Toggle ET SelectionItem
    be, _ = _be(monkeypatch, c)
    assert be.element_action(action="click", name="Couche A", control_type="treeitem")["method"] == "select"
    assert c.calls == ["Select"], "couche QGIS : un clic la choisit, il ne la masque pas"
    c.calls.clear()
    assert be.element_action(action="click", name="Accepter", control_type="checkbox")["method"] == "toggle"
    assert c.calls == ["Toggle"]
    # comtypes : même règle
    t, s_ = W_Pat(0), W_Pat()
    assert W._uia_action(W_Mod, W_El(50007, {W._UIA_PATTERN_IDS["toggle"]: t, W._UIA_PATTERN_IDS["selection_item"]: s_}), "click") == {"method": "select"}
    assert s_.calls == ["Select"] and t.calls == []


from test_uia_comtypes_fallback_2026_09_13 import El as W_El, Mod as W_Mod, Pat as W_Pat  # noqa: E402


# ── relecture agent Windows du 14/09 ─────────────────────────────────────────
class _Fn:
    def __init__(self, log, name, ret=1):
        self.log, self.name, self.ret = log, name, ret
        self.argtypes = None; self.restype = None
    def __call__(self, *a):
        self.log.append((self.name,) + tuple(a))
        return self.ret(*a) if callable(self.ret) else self.ret


class _Dll:
    def __init__(self, log, rets=None):
        self._log, self._rets = log, rets or {}
    def __getattr__(self, name):
        f = _Fn(self._log, name, self._rets.get(name, 1))
        setattr(self, name, f)
        return f


def _fake_windll(monkeypatch, user_rets=None, kernel_rets=None):
    import ctypes
    log = []
    wd = type("WinDLL", (), {})()
    wd.user32 = _Dll(log, user_rets); wd.kernel32 = _Dll(log, kernel_rets)
    monkeypatch.setattr(ctypes, "windll", wd, raising=False)
    return log


def test_activer_une_fenetre_agrandie_ne_la_restaure_pas(monkeypatch):
    fg = {"h": 0}
    def set_fg(h):
        fg["h"] = int(h); return 1
    log = _fake_windll(monkeypatch, user_rets={"IsIconic": 0, "GetForegroundWindow": lambda: fg["h"],
                                               "SetForegroundWindow": set_fg, "GetWindowThreadProcessId": 0,
                                               "IsHungAppWindow": 0},
                       kernel_rets={"GetCurrentThreadId": 1})
    assert W._win32_force_foreground(42) is True
    shows = [c for c in log if c[0] in ("ShowWindow", "ShowWindowAsync")]
    assert shows == [("ShowWindowAsync", 42, 5)], f"SW_SHOW, jamais SW_RESTORE sur une fenêtre non réduite : {shows}"
    log.clear(); fg["h"] = 0
    monkeypatch.setattr(__import__("ctypes").windll.user32, "IsIconic", _Fn(log, "IsIconic", 1))
    W._win32_force_foreground(42)
    assert ("ShowWindowAsync", 42, 9) in log, "réduite : SW_RESTORE"


def test_wait_input_idle_appelle_user32(monkeypatch):
    log = _fake_windll(monkeypatch, user_rets={"GetWindowThreadProcessId": 1}, kernel_rets={"OpenProcess": 99})
    be = W.WindowsBackend.__new__(W.WindowsBackend)
    import ctypes
    class FakeDW:                     # wintypes.DWORD() dont .value est non nul
        def __init__(self, v=0): self.value = 1234
    from ctypes import wintypes
    monkeypatch.setattr(wintypes, "DWORD", FakeDW)
    monkeypatch.setattr(ctypes, "byref", lambda x: x)
    be._wait_input_idle(7, 5000)
    names = [c[0] for c in log]
    assert "WaitForInputIdle" in names and names.index("WaitForInputIdle") > names.index("OpenProcess")
    assert "WaitForInputIdle" in vars(ctypes.windll.user32), "WaitForInputIdle vit dans user32"
    assert "WaitForInputIdle" not in vars(ctypes.windll.kernel32), "kernel32 ne l'exporte pas (AttributeError avalée)"
    assert "CloseHandle" in names


def test_role_vers_controltype_uia():
    assert W._role_ct_id("button") == 50000 and W._role_ct_id("Button") == 50000
    assert W._role_ct_id("textbox") == 50004 and W._role_ct_id("menu item") == 50011
    assert W._role_ct_id("radio") == 50013 and W._role_ct_id("") is None and W._role_ct_id("inconnu") is None


def test_uia_find_prefere_l_element_sous_le_point_toutes_portees(monkeypatch):
    from test_uia_comtypes_fallback_2026_09_13 import El, Found, Mod

    class Scope:
        def __init__(self, els): self.els = els
        def FindAll(self, scope, cond): return Found(self.els)

    class Auto:
        def __init__(self, fg, root): self.fg, self.root = fg, root
        def CreatePropertyCondition(self, pid, val): return (pid, val)
        def CreateAndCondition(self, a, b): return ("and", a, b)
        def ElementFromHandle(self, h): return self.fg
        def GetRootElement(self): return self.root
    ok_front = El(50000, {}, rect=(0, 0, 50, 20), name="OK")
    ok_dialog = El(50000, {}, rect=(900, 600, 50, 20), name="OK")
    auto = Auto(Scope([ok_front]), Scope([ok_front, ok_dialog]))
    monkeypatch.setattr(W, "_is_shell_window", lambda h: False)
    _fake_windll(monkeypatch, user_rets={"GetForegroundWindow": 5})
    assert W._uia_find(auto, Mod, name="OK", control_type="button", x=910, y=605) is ok_dialog, \
        "l'homonyme du premier plan ne vole pas le clic du dialogue"
    assert W._uia_find(auto, Mod, name="OK", control_type="button") is ok_front


def test_menuitem_pas_de_pattern_au_clic_et_tab_est_une_touche():
    class Ctl:
        class element_info:
            control_type = "MenuItem"
            class element:
                @staticmethod
                def SetFocus(): raise AssertionError("pas de focus forcé sur un menu")
    assert W._pattern_action(Ctl(), "click") is None
    d = W._text_key_descriptors("a\tb")
    assert d[2]["vk"] == 0x09 and d[2]["flags"] == 0 and d[3]["flags"] == W.KEYEVENTF_KEYUP


def test_find_ctrl_ignore_l_homonyme_qui_ne_contient_pas_le_point(monkeypatch):
    be = W.WindowsBackend.__new__(W.WindowsBackend)
    monkeypatch.setattr(be, "monitor_origin", lambda: (0, 0))

    class Rect:
        left, top, right, bottom = 0, 0, 50, 20

    class Wrapper:
        def rectangle(self): return Rect()

    class Spec:
        def __init__(self, kw): self.kw = kw
        def exists(self, timeout=None): return True
        def wrapper_object(self): return Wrapper()

    seen = []

    class Dlg:
        def child_window(self, **kw):
            seen.append(kw); return Spec(kw)
    monkeypatch.setattr(be, "_foreground_dialog", lambda: Dlg())
    assert be._find_ctrl(name="OK", control_type="button", x=900, y=600) is None, "hors du point : homonyme ignoré"
    assert isinstance(be._find_ctrl(name="OK", control_type="button", x=10, y=10), Wrapper)
    assert seen[0]["control_type"] == 50000 and seen[0]["visible_only"] is False


def test_clic_sendinput_survol_puis_appuis_et_modificateurs_relaches(monkeypatch):
    be = W.WindowsBackend.__new__(W.WindowsBackend)
    be._use_sendinput = True
    monkeypatch.setattr(be, "monitor_origin", lambda: (0, 0))
    monkeypatch.setattr(W, "_virtual_screen", lambda: (0, 0, 1920, 1080))
    monkeypatch.setattr(W.time, "sleep", lambda s: batches.append(("sleep", s)))
    batches = []
    monkeypatch.setattr(W, "_sendinput", lambda d: batches.append([x.get("flags") for x in d]) or len(d))
    be.click(100, 100, button="left", clicks=2, modifiers="ctrl")
    kinds = [b if isinstance(b, tuple) else len(b) for b in batches]
    assert kinds == [2, ("sleep", W._CLICK_HOVER_S), 2, ("sleep", W._CLICK_GAP_S), 2, 1], kinds
    assert batches[-1] == [W.KEYEVENTF_KEYUP], "Ctrl relâché en dernier"
    # SendInput refusé en cours de geste : erreur, pas de rejeu pyautogui (clics en trop)
    n = {"k": 0}
    def flaky(d):
        n["k"] += 1
        return len(d) if n["k"] <= 2 else 0
    monkeypatch.setattr(W, "_sendinput", flaky)
    monkeypatch.setattr(be, "_need", lambda: (_ for _ in ()).throw(AssertionError("pas de repli pyautogui")))
    with pytest.raises(Exception, match="partial click"):
        be.click(100, 100, clicks=2)


def test_touches_etendues():
    d = W._named_key_descriptors("shift+right")
    assert [x["vk"] for x in d] == [0x10, 0x27, 0x27, 0x10]
    assert d[0]["flags"] == 0, "Maj n'est pas une touche étendue"
    assert d[1]["flags"] == W.KEYEVENTF_EXTENDEDKEY and d[2]["flags"] == W.KEYEVENTF_KEYUP | W.KEYEVENTF_EXTENDEDKEY
    assert W._named_key_descriptors("ctrl+s")[1]["flags"] == 0
    assert W._named_key_descriptors("delete")[0]["flags"] == W.KEYEVENTF_EXTENDEDKEY


def test_element_d_arbre_sans_selection_vrai_clic():
    """VM 15/09, QGIS 3.44 : la couche (treeitem) expose Toggle sans SelectionItem ; Toggle y
    est muet. Le clic simple doit partir en VRAI clic (None → coordonnées)."""
    t = W_Pat(1)
    assert W._uia_action(W_Mod, W_El(50024, {W._UIA_PATTERN_IDS["toggle"]: t}), "click") is None
    assert t.calls == [], "pas de Toggle muet à la place du clic"
    assert W._uia_action(W_Mod, W_El(50002, {W._UIA_PATTERN_IDS["toggle"]: t}), "click") == {"method": "toggle"}, "une case reste basculée"
    s_ = W_Pat()
    assert W._uia_action(W_Mod, W_El(50024, {W._UIA_PATTERN_IDS["selection_item"]: s_}), "click") == {"method": "select"}

    class TreeItem:
        class element_info:
            control_type = "TreeItem"
            class element:
                @staticmethod
                def SetFocus(): pass
        iface_selection_item = None
        class iface_toggle:
            @staticmethod
            def Toggle(): raise AssertionError("pas de Toggle")
    assert W._pattern_action(TreeItem(), "click") is None



def test_premier_plan_sans_alt_si_deja_devant_puis_souris_avant_alt(monkeypatch):
    """VM 15/09 : l'ALT synthétique activait la barre de menus de la fenêtre déjà devant
    et la touche suivante était avalée (« xyz » → « yz »)."""
    fg = {"h": 42}
    log = _fake_windll(monkeypatch, user_rets={"IsIconic": 0, "GetForegroundWindow": lambda: fg["h"],
                                               "GetAncestor": lambda h, f: h, "GetWindowThreadProcessId": 0,
                                               "IsHungAppWindow": 0},
                       kernel_rets={"GetCurrentThreadId": 1})
    sent = []
    monkeypatch.setattr(W, "_sendinput", lambda d: sent.append(d) or len(d))
    assert W._win32_force_foreground(42) is True
    assert not [c for c in log if c[0] == "keybd_event"] and not sent, "déjà devant : aucune entrée synthétique"
    # pas devant, SetForegroundWindow refusé une fois : mouvement de souris nul AVANT tout ALT
    fg["h"] = 7
    calls = {"n": 0}
    def set_fg(h):
        calls["n"] += 1
        if calls["n"] >= 2:
            fg["h"] = int(h)
        return 1
    monkeypatch.setattr(__import__("ctypes").windll.user32, "SetForegroundWindow", _Fn(log, "SetForegroundWindow", set_fg))
    log.clear()
    assert W._win32_force_foreground(42) is True
    assert sent and sent[-1][0]["flags"] == W.MOUSEEVENTF_MOVE and not [c for c in log if c[0] == "keybd_event"]

