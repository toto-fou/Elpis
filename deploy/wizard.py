# SPDX-License-Identifier: MIT
"""deploy/wizard.py — paged installation and configuration wizard of install.sh and ./elpis configure (standard library only, runs before the venv)."""
from __future__ import annotations

import argparse
import json
import os
import secrets
import shlex
import shutil
import socket
import sqlite3
import sys
import textwrap
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parent))
import configure as C  # noqa: E402  (constants, probes, config reading)
import tui as T  # noqa: E402

ROOT = C.ROOT
State = Dict[str, Any]

COMPONENTS = [
    ("browser", "Browser", "Chromium, in each account's sandbox: web browsing for the assistant"),
    ("caddy", "Caddy (HTTPS)", "TLS front end in front of the application"),
]
ROOT_COMPONENTS = {"caddy"}
DB_MODES = [
    ("sqlite", "SQLite", "local file, nothing to install (up to a few dozen users)"),
    ("postgres-local", "PostgreSQL on this machine", "prepared (postgresql package installed by apt)"),
    ("external", "Existing server", "PostgreSQL already running"),
]
LOCAL_DB = {"postgres-local": ("postgres", "psql")}


# ─────────────────────────────────────────────────────────────────────────────
#  Context: what the machine allows
# ─────────────────────────────────────────────────────────────────────────────

class Ctx:
    def __init__(self, mode: str):
        self.mode = mode
        self.admin = os.environ.get("ELPIS_WIZ_ADMIN", "0") == "1"
        self.offline = os.environ.get("ELPIS_WIZ_OFFLINE", "")
        self.os_name = os.environ.get("ELPIS_WIZ_OS", "")
        self.reinstall = C.CONFIG.exists()
        self.have = {t: shutil.which(t) is not None
                     for t in ("docker", "caddy", "psql", "systemctl")}
        self.voice_local = Path("/etc/systemd/system/elpis-whisper.service").exists()
        self.tts_local = Path("/etc/systemd/system/elpis-tts.service").exists()
        self.db_password_stored = C.DB_PASSWORD_FILE.is_file()
        # Missing apt packages per group of deploy/apt-prerequisites.txt, and whether install.sh will install them.
        self.apt: Dict[str, Any] = json.loads(os.environ.get("ELPIS_WIZ_APT") or "{}")

    def offline_has(self, *parts: str) -> bool:
        return bool(self.offline) and Path(self.offline, *parts).exists()

    def component_reason(self, key: str) -> Optional[str]:
        if key in ROOT_COMPONENTS and not self.admin:
            return "admin rights required"
        if self.offline and key == "browser" and not self.offline_has("browser"):
            return "offline: browser missing from the package"
        return None

    def db_reason(self, mode: str) -> Optional[str]:
        if mode not in LOCAL_DB:
            return None
        if self.mode == "configure":
            return "installation only (./install.sh --db)"
        if not self.admin:
            return "admin rights required"
        return None

    def sandbox_reason(self, mode: str) -> Optional[str]:
        if mode == "none":
            return None
        if mode == "pull" and self.offline:
            return "offline"
        return None


# ─────────────────────────────────────────────────────────────────────────────
#  Initial state: defaults, existing configuration, command-line options
# ─────────────────────────────────────────────────────────────────────────────

def _sqlite_admins(path: Path) -> Optional[List[str]]:
    if not path.is_file():
        return []
    if not C.sqlite_db_is_safe(path):
        return None
    try:
        c = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        try:
            return [r[0] for r in c.execute("SELECT username FROM users WHERE is_admin = 1")]
        finally:
            c.close()
    except sqlite3.Error:
        return None


def initial_state(ctx: Ctx) -> State:
    cfg = C.read_json(C.CONFIG) if ctx.reinstall else C.read_json(ROOT / "config.example.json")
    env = C.read_env_file()
    llama = cfg.get("llama") or {}
    db = cfg.get("database") or {}
    voice = cfg.get("voice") or {}
    ex = cfg.get("executors") or {}
    st: State = {
        "language": _language_default(cfg, ctx),
        "components": [k for k in ("browser",) if not ctx.component_reason(k)],
        "sandbox": "build", "pull_ref": os.environ.get("ELPIS_SANDBOX_PULL_REF", ""),
        "sandbox_memory": str((ex.get("limits") or {}).get("memory_mb") or 2048),
        "sandbox_image": str(ex.get("image") or ""),
        "engine": C.canon_engine(llama.get("engine")), "llm_url": C.llm_base(llama),
        "llm_api_key": str(llama.get("api_key") or "").strip(),
        "llm_model": str(llama.get("model") or ""), "llm_model_name": str(llama.get("model") or ""),
        "cloud": False, "cloud_provider": "anthropic", "cloud_key": "", "cloud_model": "",
        "https": env.get("ELPIS_HTTPS_MODE") or ("local" if (cfg.get("security") or {}).get(
            "https", {}).get("enabled") else "off"),
        "listen": _listen_default(cfg, ctx),
        "public_host": env.get("ELPIS_PUBLIC_HOST", ""), "domain": env.get("ELPIS_DOMAIN", ""),
        "acme_email": env.get("ELPIS_ACME_EMAIL", ""),
        "voice": bool(voice.get("enabled", ctx.voice_local or ctx.tts_local)),
        "stt_url": str((voice.get("stt") or {}).get("endpoint_url") or "") or (
            "http://127.0.0.1:8090" if ctx.voice_local else ""),
        "tts_url": str((voice.get("tts") or {}).get("endpoint_url") or "") or (
            "http://127.0.0.1:8091" if ctx.tts_local else ""),
        "db_mode": "sqlite", "db_engine": "postgres", "db_host": "", "db_port": "",
        "db_name": str(db.get("name") or "elpis"), "db_user": str(db.get("user") or "elpis"),
        "db_password": "", "db_tls": str(db.get("tls") or "off"), "db_transfer": True,
        "admin_user": "admin", "admin_password": "", "admin_password2": "",
        "after": "service" if ctx.admin and ctx.have["systemctl"] else "start",
    }
    backend = str(db.get("backend") or "sqlite")
    if backend == "postgres":
        st["db_mode"] = "external"
        st["db_engine"] = backend
        st["db_host"] = str(db.get("host") or "127.0.0.1")
        st["db_port"] = str(db.get("port") or C.DB_PORTS[backend])
    if st["https"] not in ("off", "local", "acme"):
        st["https"] = "off"
    if st["listen"] not in ("local", "lan"):
        st["listen"] = "local"
    if ctx.reinstall and ctx.mode == "install":
        _detect_installed(st, ctx, backend, db)
    llm_url_auto(st)
    _apply_presets(st, ctx)
    # Database read at the path of db_path: never the one of config.json under root (a file the services write).
    st["_admins"] = _sqlite_admins(C.db_path(cfg)) if backend == "sqlite" else None
    st["_sqlite_data"] = C._sqlite_has_data(C.db_path(cfg))
    st["_current_db"] = backend
    return st


def llm_url_auto(st: State) -> None:
    """The address follows the port of the chosen type while it is the default local address of the current type."""
    st["_llm_engine_seen"] = st.get("engine")
    url = C.norm_base(str(st.get("llm_url") or ""))
    st["_llm_url_auto"] = url if url == C.default_llm_url(str(st.get("engine"))) else None


def _language_default(cfg: Dict[str, Any], ctx: Ctx) -> str:
    """Interface language proposed: the one in place for an existing configuration ("fr" without an i18n section), else the default of a new one."""
    return C.effective_language(cfg) if ctx.reinstall else C.NEW_CONFIG_LANGUAGE


def _listen_default(cfg: Dict[str, Any], ctx: Ctx) -> str:
    """Proposed ``security.listen``: the value in place; key missing from an existing config → "lan" (behavior before the setting); else "local"."""
    sec = cfg.get("security") or {}
    if "listen" in sec:
        return str(sec.get("listen") or "local").strip().lower()
    return "lan" if ctx.reinstall else "local"


def _detect_installed(st: State, ctx: Ctx, backend: str, db: Dict[str, Any]) -> None:
    """Reinstall: start from what is IN PLACE, not from first-install defaults (else a component unchecked once would be reinstalled)."""
    comps = set()
    if any((ROOT / d / "node_modules").is_dir() for d in ("services/browser", "browser-service")):
        comps.add("browser")
    if ctx.have["caddy"]:
        comps.add("caddy")
    st["components"] = sorted(c for c in comps if not ctx.component_reason(c))
    image, in_use = "", False
    try:
        import subprocess
        image = subprocess.run([str(ROOT / "deploy/docker/sandbox/build_offline.sh"), "--print-image"],
                               capture_output=True, text=True, timeout=10).stdout.strip()
        for argv in (["docker", "images", "-q", image.rpartition(":")[0]],
                     ["docker", "ps", "-aq", "--filter", "name=^elpis-sb-"]):
            if image and subprocess.run(argv, capture_output=True, text=True,
                                        timeout=20).stdout.strip():
                in_use = True
                break
    except (OSError, subprocess.SubprocessError) as e:  # docker absent or slow: no sandbox in use
        C.log.warning("[wizard] sandbox usage probe failed, sandbox set to none: %s", e)
        in_use = False
    st["sandbox"] = "build" if in_use else "none"
    if C.is_official_image(st["sandbox_image"], image):
        st["sandbox_image"] = ""
    st["after"] = ("service" if Path("/etc/systemd/system/elpis.target").exists() and ctx.admin
                   else st["after"])
    host = str(db.get("host") or "127.0.0.1")
    local = {"postgres": ("postgres-local", "psql")}.get(backend)
    if local and host in ("127.0.0.1", "localhost") and db.get("name", "elpis") == "elpis" \
            and db.get("user", "elpis") == "elpis" and ctx.have[local[1]] and not ctx.db_reason(local[0]):
        st["db_mode"] = local[0]


def _apply_presets(st: State, ctx: Ctx) -> None:
    """Options already given to install.sh (``ELPIS_WIZ_PRESET``, JSON) and configure options after "--" (``ELPIS_WIZ_CONFIGURE_ARGS``)."""
    try:
        pre = json.loads(os.environ.get("ELPIS_WIZ_PRESET") or "{}")
    except ValueError:
        pre = {}
    comps = set(st["components"])
    for k, _l, _d in COMPONENTS:
        if f"with_{k}" in pre:
            (comps.add if str(pre[f"with_{k}"]) == "1" else comps.discard)(k)
    st["components"] = sorted(comps)
    for key in ("sandbox", "pull_ref", "db_mode", "after"):
        if pre.get(key):
            st[key] = str(pre[key])
    try:
        extra = json.loads(os.environ.get("ELPIS_WIZ_CONFIGURE_ARGS") or "[]")
        a, _ = C.build_parser().parse_known_args(extra)
    except (ValueError, SystemExit):
        return
    simple = {"language": "language", "engine": "engine", "llm_url": "llm_url", "llm_model": "llm_model",
              "public_host": "public_host", "domain": "domain", "acme_email": "acme_email",
              "sandbox_image": "sandbox_image", "sandbox_memory": "sandbox_memory",
              "stt_url": "stt_url", "tts_url": "tts_url", "admin_user": "admin_user",
              "db_host": "db_host", "db_port": "db_port", "db_name": "db_name", "db_user": "db_user",
              "db_tls": "db_tls"}
    for attr, key in simple.items():
        v = getattr(a, attr, None)
        if v is not None:
            st[key] = str(v)
    st["engine"] = C.canon_engine(st.get("engine"))
    key = a.llm_api_key if a.llm_api_key is not None else os.environ.get("ELPIS_CFG_LLM_API_KEY")
    if key is not None:
        st["llm_api_key"] = key.strip()
    if a.llm_model:
        st["llm_model_name"] = a.llm_model
    if a.https:
        st["https"] = a.https
    if a.listen:
        st["listen"] = a.listen
    if a.voice is not None:
        st["voice"] = C.as_bool(a.voice) or a.voice == "on"
    if a.cloud_provider:
        st["cloud"], st["cloud_provider"] = True, a.cloud_provider
        st["cloud_model"] = a.cloud_model or ""
    if a.db:
        d = {"postgresql": "postgres"}.get(a.db, a.db)
        if d == "postgres":
            st["db_mode"], st["db_engine"] = "external", d
        elif d in ("sqlite", "external", "postgres-local"):
            st["db_mode"] = d


# ─────────────────────────────────────────────────────────────────────────────
#  Validations and probes
# ─────────────────────────────────────────────────────────────────────────────

def v_url(v: str, _st: State) -> Optional[str]:
    return C.valid_url(v)


def v_port(v: str, _st: State) -> Optional[str]:
    return None if v.isdigit() and 0 < int(v) < 65536 else "Invalid port"


def v_mem(v: str, _st: State) -> Optional[str]:
    return None if v.isdigit() and 256 <= int(v) <= 262144 else "Between 256 and 262144"


def v_password(v: str, _st: State) -> Optional[str]:
    return None if len(v) >= 8 else "At least 8 characters"


def v_confirm(v: str, st: State) -> Optional[str]:
    return None if v == st.get("admin_password") else "The two entries differ"


def v_username(v: str, _st: State) -> Optional[str]:
    import re
    return None if re.fullmatch(r"[A-Za-z0-9._-]{2,64}", v) else "2 to 64 characters: letters, digits, . _ -"


def probe_models(prefix: str):
    """Background ``GET /v1/models`` probe (loads nothing), with the API key of the LLM server."""
    def target(st: State) -> Tuple[str, Dict[str, str]]:
        url = C.norm_base(str(st.get(f"{prefix}_url") or ""))
        return url, C.llm_headers(str(st.get("llm_api_key") or "").strip())

    def start(st: State, wiz: T.Wizard) -> None:
        st[f"_{prefix}_probe"] = "busy"

        def run() -> None:
            while True:                     # address or key changed during the probe: run it again
                url, headers = target(st)
                models, err = C.list_models(url, headers) if url else ([], "empty address")
                if target(st) == (url, headers):
                    break
            st[f"_{prefix}_models"] = models[:30]
            st[f"_{prefix}_probe"] = (f"ok:{len(models)}" if models else f"err:{err}")
            if models and st.get(f"{prefix}_model") not in models:
                st[f"{prefix}_model"] = models[0]
        wiz.run_async(prefix, run)
    return start


def probe_note(prefix: str, what: str):
    def text(st: State) -> Optional[str]:
        p = str(st.get(f"_{prefix}_probe") or "")
        if p.startswith("ok:"):
            n = int(p[3:])
            return f"✓ {st.get(prefix + '_url')} responds: {n} model{'' if n == 1 else 's'}."
        if p.startswith("err:API key") and prefix == "llm":
            return f"✗ {p[4:]}: enter the value of the server's --api-key."
        if p.startswith("err:"):
            return (f"✗ {what} does not respond ({p[4:]}): address kept, "
                    "check it later with ./elpis doctor.")
        if p == "busy":
            return "Checking…"
        return None
    return text


def _wrap(text: str) -> Optional[str]:
    return textwrap.fill(text, 74, break_on_hyphens=False) if text else None


def probe_db(st: State, wiz: T.Wizard) -> None:
    host = str(st.get("db_host") or "")
    try:
        port = int(st.get("db_port") or C.DB_PORTS.get(st.get("db_engine"), 0))
    except ValueError:
        st["_db_probe"] = "err:invalid port"
        return
    st["_db_probe"] = "busy"

    def run() -> None:
        try:
            with socket.create_connection((host, port), timeout=3):
                st["_db_probe"] = f"ok:{host}:{port}"
        except OSError as exc:
            st["_db_probe"] = f"err:{host}:{port} — {exc.strerror or exc}"
    wiz.run_async("db", run)


def db_note(st: State) -> Optional[str]:
    p = str(st.get("_db_probe") or "")
    if p.startswith("ok:"):
        return f"✓ Port {p[3:]} open. Credentials are tested during the installation, before the long steps."
    if p.startswith("err:"):
        return f"✗ Port {p[4:]}: unreachable."
    return "Credentials are tested during the installation, before the long steps."


# ─────────────────────────────────────────────────────────────────────────────
#  Pages
# ─────────────────────────────────────────────────────────────────────────────

class PortSync(T.Field):
    """Default port of the chosen engine, while the user has not typed one."""

    def normalize(self, st: State) -> None:
        if not str(st.get("db_port") or ""):
            st["db_port"] = str(C.DB_PORTS.get(st.get("db_engine"), 5432))


@dataclass
class EngineRadio(T.Radio):
    """LLM server type; the proposed address follows its port while the user has not typed one."""
    wiz: Optional[T.Wizard] = None

    def normalize(self, st: State) -> None:
        super().normalize(st)
        engine = str(st.get("engine"))
        if engine == st.get("_llm_engine_seen"):
            return
        st["_llm_engine_seen"] = engine
        url = C.norm_base(str(st.get("llm_url") or ""))
        if url and url != st.get("_llm_url_auto"):
            return
        st["llm_url"] = st["_llm_url_auto"] = C.default_llm_url(engine)
        st["_llm_probe"], st["_llm_models"] = "", []
        if self.wiz is not None:
            probe_models("llm")(st, self.wiz)


def _has(st: State, comp: str) -> bool:
    return comp in (st.get("components") or ())


def build_pages(ctx: Ctx) -> List[T.Page]:
    install = ctx.mode == "install"
    caddy_ok = (lambda st: _has(st, "caddy") or ctx.have["caddy"]) if install else (lambda st: ctx.have["caddy"])
    no_caddy = ("check Caddy (Components page)" if install
                else "Caddy not installed (caddy package, then ./install.sh --with-caddy)")
    pages: List[T.Page] = []

    pages.append(T.Page("language", "Language", "Interface language", [
        T.Radio("language", "", options=[T.Opt(code, name, code) for code, name in C.interface_languages()]),
    ]))

    if install:
        pages.append(T.Page("components", "Components", "What should be installed on this machine?", [
            T.Checks("components", "Components", options=[
                T.Opt(k, lab, desc, disabled=(lambda st, k=k: ctx.component_reason(k)))
                for k, lab, desc in COMPONENTS]),
            T.Radio("sandbox", "Sandbox image (terminal, code execution)", options=[
                T.Opt("build", "Load the image from the package" if ctx.offline else "Build the image here",
                      "offline" if ctx.offline else "10 to 20 min, recommended",
                      disabled=lambda st: ctx.sandbox_reason("build")),
                T.Opt("pull", "Pull from a registry", "image already published",
                      disabled=lambda st: ctx.sandbox_reason("pull")),
                T.Opt("none", "None", "no terminal, no code execution"),
            ]),
            T.Text("pull_ref", "Image to pull", placeholder="registry/image:tag", required=True,
                   visible=lambda st: st.get("sandbox") == "pull"),
            T.Text("sandbox_memory", "Memory per sandbox", hint="MB", validate=v_mem, required=True,
                   visible=lambda st: st.get("sandbox") != "none"),
        ]))
    else:
        pages.append(T.Page("sandbox", "Sandbox", "Sandbox (terminal and code execution)", [
            T.Text("sandbox_image", "Docker image", placeholder="default image"),
            T.Text("sandbox_memory", "Memory per sandbox", hint="MB", validate=v_mem, required=True),
        ], visible=lambda st: ctx.have["docker"]))

    pages.append(T.Page("database", "Database", "Where should the data be stored (accounts, chats, history)?", [
        T.Radio("db_mode", "", options=[T.Opt(v, lab, desc, disabled=(lambda st, v=v: ctx.db_reason(v)))
                                        for v, lab, desc in DB_MODES]),
        PortSync("_port_sync", visible=lambda st: st.get("db_mode") == "external"),
        T.Note("_db_local", text=lambda st: (
            'Database "elpis", user "elpis", random password (user_db/.db_password).\n'
            "Nothing to enter: the installation prepares everything.")
            if st.get("db_mode") in LOCAL_DB else None),
        T.Text("db_host", "Host", required=True, placeholder="db.example.lan",
               visible=lambda st: st.get("db_mode") == "external"),
        T.Text("db_port", "Port", required=True, validate=v_port,
               visible=lambda st: st.get("db_mode") == "external"),
        T.Text("db_name", "Database", required=True, visible=lambda st: st.get("db_mode") == "external"),
        T.Text("db_user", "User", required=True, visible=lambda st: st.get("db_mode") == "external"),
        T.Text("db_password", "Password", secret=True,
               placeholder="unchanged" if ctx.db_password_stored else "",
               visible=lambda st: st.get("db_mode") == "external", on_commit=probe_db),
        T.Radio("db_tls", "TLS", options=[T.Opt("off", "None", "same machine or trusted network"),
                                          T.Opt("require", "Encrypted"),
                                          T.Opt("verify", "Encrypted, certificate verified")],
                visible=lambda st: st.get("db_mode") == "external"),
        T.Note("_db_note", text=db_note, visible=lambda st: st.get("db_mode") == "external"),
        T.Toggle("db_transfer", "Copy the current SQLite data",
                 desc="accounts, chats, history",
                 visible=lambda st: bool(st.get("_sqlite_data")) and st.get("_current_db") == "sqlite"
                 and st.get("db_mode") != "sqlite"),
    ]))

    pages.append(T.Page("llm", "LLM", "Which language model server should be used?", [
        EngineRadio("engine", "Server type", options=[T.Opt(k, v) for k, v in C.ENGINES.items()]),
        T.Text("llm_url", "Address (without /v1)", required=True, validate=v_url,
               on_commit=probe_models("llm"), placeholder=lambda st: C.default_llm_url(str(st.get("engine")))),
        T.Text("llm_api_key", "Server key", secret=True, placeholder="none",
               hint="optional: the server's --api-key", on_commit=probe_models("llm")),
        T.Note("_llm_note", text=probe_note("llm", "The server")),
        T.Note("_llm_flags", text=lambda st: _wrap(C.launch_short(str(st.get("engine"))))),
        T.Radio("llm_model", "Default model",
                options=lambda st: [T.Opt(m, m) for m in st.get("_llm_models") or []],
                visible=lambda st: bool(st.get("_llm_models"))),
        T.Text("llm_model_name", "Model name", required=True,
               visible=lambda st: not st.get("_llm_models")),
        T.Toggle("cloud", "Add a cloud provider", desc="API key: Anthropic, OpenAI, Mistral…"),
        T.Radio("cloud_provider", "Provider", options=[T.Opt(p, p) for p in C.CLOUD_PROVIDERS],
                visible=lambda st: bool(st.get("cloud"))),
        T.Text("cloud_key", "API key", secret=True, required=True, visible=lambda st: bool(st.get("cloud"))),
        T.Text("cloud_model", "Cloud model", placeholder="first one listed",
               visible=lambda st: bool(st.get("cloud"))),
    ]))

    pages.append(T.Page("access", "Access", "How do people access Elpis?", [
        T.Radio("https", "HTTPS", options=[
            T.Opt("off", "Direct HTTP", "trusted network, ports 8001 and 8002"),
            T.Opt("local", "HTTPS, local certificate", "internal network, no domain name",
                  disabled=lambda st: None if caddy_ok(st) else no_caddy),
            T.Opt("acme", "HTTPS, public domain", "Let's Encrypt certificate",
                  disabled=lambda st: None if caddy_ok(st) else no_caddy),
        ]),
        # Not applicable with HTTPS: the application listens on loopback behind Caddy.
        T.Radio("listen", "Listening", options=[
            T.Opt("local", "This server only", "127.0.0.1, nothing open on the network"),
            T.Opt("lan", "Local network", "0.0.0.0, ports 8001 and 8002 unencrypted"),
        ], visible=lambda st: st.get("https") == "off"),
        T.Text("public_host", "Host name or IP", placeholder="automatic",
               visible=lambda st: st.get("https") != "acme"),
        T.Text("domain", "Domain name", required=True, placeholder="elpis.example.org",
               visible=lambda st: st.get("https") == "acme"),
        T.Text("acme_email", "Let's Encrypt email", placeholder="optional",
               visible=lambda st: st.get("https") == "acme"),
    ]))

    pages.append(T.Page("voice", "Voice", "Dictation and read-aloud", [
        T.Toggle("voice", "Enable voice", desc="speech recognition and synthesis servers"),
        T.Text("stt_url", "Speech to text", placeholder="http://host:8090", validate=v_url,
               visible=lambda st: bool(st.get("voice"))),
        T.Text("tts_url", "Text to speech", placeholder="http://host:8091", validate=v_url,
               visible=lambda st: bool(st.get("voice"))),
    ]))

    def admin_intro(st: State) -> Optional[str]:
        admins = st.get("_admins")
        if admins:
            return f"Existing administrator accounts: {', '.join(admins)}. Empty password = unchanged."
        if ctx.reinstall and admins is None:
            return "Empty password = unchanged if the account exists."
        return "Empty password = generated, shown once at the end (change it at first sign-in)."

    pages.append(T.Page("admin", "Admin", "Administrator account", [
        T.Note("_admin_note", text=admin_intro),
        T.Text("admin_user", "Account name", required=True, validate=v_username),
        T.Text("admin_password", "Password", secret=True, validate=v_password,
               placeholder="unchanged" if ctx.reinstall else "generated"),
        T.Text("admin_password2", "Confirm password", secret=True, validate=v_confirm, required=True,
               visible=lambda st: bool(st.get("admin_password"))),
    ]))

    after_fields: List[T.Field] = []
    mode = os.environ.get("ELPIS_WIZ_MODE", "")         # standard | trial: chosen by install.sh before the wizard
    if install:
        after_fields.append(T.Radio("after", "Startup", options=[
            T.Opt("service", "systemd services", "start at boot (recommended)",
                  disabled=lambda st: "chosen mode: Trial in this folder" if mode == "trial" else
                  None if ctx.admin and ctx.have["systemctl"] else "admin rights and systemd required"),
            T.Opt("start", "Start now", "./elpis start, no service",
                  disabled=lambda st: "chosen mode: Standard installation" if mode == "standard" else None),
            T.Opt("none", "Later", "nothing starts"),
        ]))
    after_fields.append(T.Buttons("_action", "", options=[
        T.Opt("ok", "Install" if install else "Save"),
        T.Opt("cancel", "Cancel"),
    ]))
    pages.append(T.Page("summary", "Summary", "Review, then start." if install else "Review, then save.",
                        after_fields, summary=lambda st: summary(st, ctx)))
    return pages


def apt_groups(st: State, ctx: Ctx) -> List[str]:
    """Groups of deploy/apt-prerequisites.txt the choices require, as install.sh computes them."""
    groups = ["base", "fonts"] + (["sandbox"] if st.get("sandbox") != "none" else [])
    groups += ["https"] if _has(st, "caddy") else []
    groups += (["postgresql-local"] if st.get("db_mode") == "postgres-local" else [])
    return groups + ([] if ctx.offline else ["host-build"])


def summary(st: State, ctx: Ctx) -> List[Tuple[str, List[Tuple[str, str]]]]:
    yes = lambda b: "yes" if b else "no"  # noqa: E731
    languages = dict(C.interface_languages())
    out: List[Tuple[str, List[Tuple[str, str]]]] = [
        ("Language", [("Interface language", languages.get(st["language"], st["language"]))])]
    if ctx.mode == "install":
        comps = [lab for k, lab, _d in COMPONENTS if _has(st, k)]
        sb = {"build": "built", "pull": f"pulled ({st.get('pull_ref')})", "none": "none"}[st["sandbox"]]
        out.append(("Components", [("Installed", ", ".join(comps) or "none"), ("Sandbox", sb)]
                    + ([("Memory per sandbox", f"{st['sandbox_memory']} MB")] if st["sandbox"] != "none" else [])))
        if ctx.apt:
            missing = ctx.apt.get("missing") or {}
            names = list(dict.fromkeys(n for g in apt_groups(st, ctx) for n in missing.get(g, ())))
            label = "To install (apt-get)" if ctx.apt.get("install") else "Missing (install first)"
            out.append(("System packages", [(label, f"{len(names)}: {', '.join(names)}" if names else "none")]))
    mode = st.get("db_mode")
    rows = [("Type", dict((v, lab) for v, lab, _d in DB_MODES)[mode])]
    if mode == "external":
        rows.append(("Server", f"{st['db_engine']}://{st['db_user']}@{st['db_host']}:{st['db_port']}/"
                               f"{st['db_name']} (TLS {st['db_tls']})"))
    if mode != "sqlite" and st.get("_sqlite_data") and st.get("_current_db") == "sqlite":
        rows.append(("Copy of SQLite data", yes(st.get("db_transfer"))))
    out.append(("Database", rows))
    model = st.get("llm_model") if st.get("_llm_models") else st.get("llm_model_name")
    rows = [("Server", f"{C.engine_name(st['engine'])} — {st['llm_url']}"),
            ("Server key", "set (hidden)" if str(st.get("llm_api_key") or "").strip() else "none"),
            ("Model", model or "?")]
    rows.append(("Cloud provider", f"{st['cloud_provider']} (key entered)" if st.get("cloud") else "none"))
    out.append(("LLM", rows))
    https = {"off": "no (direct HTTP)", "local": "local certificate", "acme": f"Let's Encrypt ({st.get('domain')})"}
    listen = ("Caddy front end (127.0.0.1)" if st["https"] != "off" else
              {"local": "this server only (127.0.0.1)", "lan": "local network (0.0.0.0)"}[st["listen"]])
    out.append(("Access", [("HTTPS", https[st["https"]]), ("Listening", listen),
                           ("Host", st.get("domain") if st["https"] == "acme" else (st.get("public_host") or "automatic"))]))
    if st.get("voice"):
        out.append(("Voice", [("Speech to text", st.get("stt_url") or "—"), ("Text to speech", st.get("tts_url") or "—")]))
    else:
        out.append(("Voice", [("Voice", "disabled")]))
    pw = "entered" if st.get("admin_password") else ("unchanged" if ctx.reinstall else "generated")
    out.append(("Administrator", [("Account", st.get("admin_user", "")), ("Password", pw)]))
    return out


# ─────────────────────────────────────────────────────────────────────────────
#  Outputs: install.sh variables, configure options
# ─────────────────────────────────────────────────────────────────────────────

def public_answers(st: State) -> State:
    return {k: v for k, v in st.items() if not k.startswith("_")}


def build_outputs(ans: State, mode: str, reinstall: bool) -> Dict[str, Any]:
    comps = set(ans.get("components") or ())
    install = {
        "WITH_BROWSER": int("browser" in comps),
        "WITH_CADDY": int("caddy" in comps),
        "SANDBOX_MODE": ans.get("sandbox", "build"),
        "PULL_REF": ans.get("pull_ref", "") if ans.get("sandbox") == "pull" else "",
        "DB_MODE": ans.get("db_mode", "sqlite"), "AFTER": ans.get("after", "none"),
    }
    argv: List[str] = ["--yes", "--language", ans["language"], "--engine", ans["engine"], "--llm-url", C.norm_base(ans["llm_url"]),
                       "--llm-model", ans.get("llm_model_final") or ans.get("llm_model_name", "")]
    # LLM server key through the environment, never on the command line (ps); empty = none.
    env: Dict[str, str] = {"ELPIS_CFG_LLM_API_KEY": str(ans.get("llm_api_key") or "").strip()}
    if ans.get("cloud"):
        argv += ["--cloud-provider", ans["cloud_provider"]]
        if ans.get("cloud_model"):
            argv += ["--cloud-model", ans["cloud_model"]]
        env["ELPIS_CFG_CLOUD_API_KEY"] = ans["cloud_key"]
    argv += ["--https", ans["https"]]
    if ans["https"] == "off" and ans.get("listen") in ("local", "lan"):
        argv += ["--listen", ans["listen"]]
    if ans["https"] == "acme":
        argv += ["--domain", ans["domain"], "--acme-email", ans.get("acme_email", "")]
    else:
        argv += ["--public-host", ans.get("public_host", "")]
    argv += ["--sandbox-memory", str(ans.get("sandbox_memory") or 2048)]
    if ans.get("sandbox_image"):
        argv += ["--sandbox-image", ans["sandbox_image"]]
    argv += ["--voice", "on" if ans.get("voice") else "off"]
    if ans.get("voice"):
        argv += ["--stt-url", ans.get("stt_url", ""), "--tts-url", ans.get("tts_url", "")]
    dbm = ans.get("db_mode", "sqlite")
    if dbm == "sqlite":
        argv += ["--db", "sqlite"]
    else:
        if dbm in LOCAL_DB:
            engine = LOCAL_DB[dbm][0]
            argv += ["--db", engine, "--db-host", "127.0.0.1", "--db-port", str(C.DB_PORTS[engine]),
                     "--db-name", "elpis", "--db-user", "elpis", "--db-tls", "off"]
        else:
            argv += ["--db", ans["db_engine"], "--db-host", ans["db_host"], "--db-port", str(ans["db_port"]),
                     "--db-name", ans["db_name"], "--db-user", ans["db_user"], "--db-tls", ans["db_tls"]]
            if ans.get("db_password"):
                env["ELPIS_CFG_DB_PASSWORD"] = ans["db_password"]
        argv += ["--db-transfer", "on" if ans.get("db_transfer") else "off"]
    argv += ["--admin-user", ans["admin_user"]]
    generated = ""
    if ans.get("admin_password"):
        env["ELPIS_CFG_ADMIN_PASSWORD"] = ans["admin_password"]
    elif not reinstall:
        generated = ans.get("_generated") or secrets.token_urlsafe(12)
        env["ELPIS_CFG_ADMIN_PASSWORD"] = generated
        env["ELPIS_CFG_ADMIN_PASSWORD_GENERATED"] = "1"
    return {"install": install, "configure": {"argv": argv, "env": env}, "admin_generated": generated}


def finalize(st: State) -> State:
    """Final choices of the fields with two forms (probed list or typed value)."""
    ans = public_answers(st)
    if st.get("_generated"):
        ans["_generated"] = st["_generated"]
    ans["llm_model_final"] = st.get("llm_model") if st.get("_llm_models") else st.get("llm_model_name", "")
    if ans.get("db_mode") == "external" and not ans.get("db_port"):
        ans["db_port"] = str(C.DB_PORTS[ans["db_engine"]])
    return ans


def write_answers(path: Path, ans: State, mode: str, reinstall: bool) -> None:
    out = build_outputs(ans, mode, reinstall)
    if out["admin_generated"]:
        ans["_generated"] = out["admin_generated"]
    data = {"version": 1, "mode": mode, "reinstall": reinstall, "answers": ans, **out}
    # Under root, no directory is created or changed by path: write_private opens the directory without following links.
    if os.geteuid() != 0:
        path.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(path.parent, 0o700)
        except OSError:
            pass
    C.write_private(path, json.dumps(data, ensure_ascii=False, indent=1) + "\n", mode=0o600)


def load(path: Path) -> Dict[str, Any]:
    return json.loads(C.read_text(path))


# ─────────────────────────────────────────────────────────────────────────────
#  Commands
# ─────────────────────────────────────────────────────────────────────────────

def merge_previous(st: State, prev: State) -> None:
    """Takes over the answers of a previous run; a component no longer offered is dropped."""
    st.update({k: v for k, v in prev.items() if not k.endswith("_final")})
    known = {k for k, _l, _d in COMPONENTS}
    st["components"] = [c for c in st.get("components") or () if c in known]


def run_wizard(mode: str, out: Path, previous: Optional[Path], start: Optional[str], banner: str) -> int:
    ctx = Ctx(mode)
    st = initial_state(ctx)
    if previous and previous.exists():
        merge_previous(st, load(previous).get("answers") or {})
        llm_url_auto(st)
    if not st.get("db_port"):
        st["db_port"] = str(C.DB_PORTS.get(st.get("db_engine"), 5432))
    title = "Elpis installation" if mode == "install" else "Elpis configuration"
    rights = ("root" if os.geteuid() == 0 else ("sudo ✓" if ctx.admin else "no admin rights"))
    context = " · ".join(x for x in (ctx.os_name, rights if mode == "install" else "",
                                     "reinstall" if ctx.reinstall else "") if x)
    pages = build_pages(ctx)
    wiz = T.Wizard(title, pages, st, context=context, start=start, banner=banner)
    for f in (f for p in pages for f in p.fields if isinstance(f, EngineRadio)):
        f.wiz = wiz
    # Probes of the addresses already known: model lists ready on arrival.
    if st.get("llm_url"):
        probe_models("llm")(st, wiz)
    try:
        res = wiz.run()
    except T.TuiUnavailable as exc:
        print(f"Wizard unavailable: {exc}", file=sys.stderr)
        return 3
    except KeyboardInterrupt:
        return 1
    if res is None:
        return 1
    write_answers(out, finalize(res), mode, ctx.reinstall)
    return 0


def cmd_export_sh(path: Path) -> int:
    data = load(path)
    for k, v in data["install"].items():
        print(f"{k}={shlex.quote(str(v))}")
    # Administrator password known in advance (typed, or generated and shown at the end); otherwise configure may create one.
    known = (data.get("answers") or {}).get("admin_password") or data.get("admin_generated")
    print(f"ADMIN_PASSWORD_KNOWN={1 if known else 0}")
    return 0


def cmd_set(path: Path, pairs: List[str]) -> int:
    data = load(path)
    ans = data["answers"]
    for pair in pairs:
        k, _, v = pair.partition("=")
        ans[k] = v
    write_answers(path, ans, data["mode"], data.get("reinstall", False))
    return 0


def cmd_final_note(path: Path) -> int:
    try:
        data = load(path)
    except (OSError, ValueError):
        return 0
    pw = data.get("admin_generated")
    if pw:
        user = data["answers"].get("admin_user", "admin")
        print(f'\n  Initial password of "{user}": {pw}')
        print("  (shown once, not logged — change it at first sign-in)\n")
    return 0


def cmd_ask(title: str, question: str, opts: List[str]) -> int:
    parsed = []
    for o in opts:
        v, _, rest = o.partition(":")
        lab, _, desc = rest.partition(":")
        parsed.append((v, lab or v, desc))
    try:
        res = T.ask_choice(title, question, parsed)
    except T.TuiUnavailable:
        return 3
    except KeyboardInterrupt:
        return 1
    if res is None:
        return 1
    print(res)
    return 0


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(prog="deploy/wizard.py")
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("install", "configure"):
        s = sub.add_parser(name)
        s.add_argument("--out", required=True)
        s.add_argument("--in", dest="previous")
        s.add_argument("--start")
        s.add_argument("--banner", default="")
    s = sub.add_parser("export-sh")
    s.add_argument("file")
    s = sub.add_parser("set")
    s.add_argument("file")
    s.add_argument("pairs", nargs="+")
    s = sub.add_parser("final-note")
    s.add_argument("file")
    s = sub.add_parser("ask")
    s.add_argument("--title", default="Elpis")
    s.add_argument("--question", required=True)
    s.add_argument("options", nargs="+")
    a = ap.parse_args(argv)
    if a.cmd in ("install", "configure"):
        try:
            C.refuse_retired_db()
        except SystemExit as exc:
            return int(exc.code or 2)
        return run_wizard(a.cmd, Path(a.out), Path(a.previous) if a.previous else None, a.start, a.banner)
    if a.cmd == "export-sh":
        return cmd_export_sh(Path(a.file))
    if a.cmd == "set":
        return cmd_set(Path(a.file), a.pairs)
    if a.cmd == "final-note":
        return cmd_final_note(Path(a.file))
    return cmd_ask(a.title, a.question, a.options)


if __name__ == "__main__":
    sys.exit(main())
