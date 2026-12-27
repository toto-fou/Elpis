# SPDX-License-Identifier: MIT
"""deploy/configure.py — Elpis configuration wizard, called by ``./elpis configure``."""
from __future__ import annotations

import argparse
import contextlib
import errno
import getpass
import http.client
import json
import logging
import os
import re
import secrets
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

ROOT = Path(__file__).resolve().parents[1]
log = logging.getLogger("elpis.deploy")
CONFIG = ROOT / "config.json"
ENV_FILE = ROOT / ".env"
ENV_EXAMPLE = ROOT / ".env.example"
# Data folder: checked and given by ./elpis.
USER_DB = Path(os.environ.get("ELPIS_DATA_DIR") or ROOT) / "user_db"
# Core commands (database, administrator account, cloud connector): bundle built by install.sh.
CORE_CLI = ROOT / "apps" / "core" / "dist" / "exploitation.mjs"
CORE_ABSENT = "core not built (apps/core/dist/exploitation.mjs missing): run ./install.sh"

# Cloud providers offered: those of PROVIDER_PRESETS (apps/core/src/llm/connecteurs.ts) with a fixed address.
CLOUD_PROVIDERS = ["anthropic", "openai", "mistral", "groq", "openrouter",
                   "deepseek", "moonshot"]
ENGINES = {"llamacpp": "llama.cpp", "vllm": "vLLM", "sglang": "SGLang",
           "generic": "other OpenAI-compatible server (Ollama, LM Studio, TGI…)"}
# Aliases of llama.engine, those of ALIAS_MOTEUR_LLAMA (packages/config/src/settings.ts); any other value is generic.
ENGINE_ALIASES = {"": "llamacpp", "llamacpp": "llamacpp", "llama.cpp": "llamacpp", "llama-cpp": "llamacpp",
                  "llama_cpp": "llamacpp", "llama": "llamacpp", "vllm": "vllm", "sglang": "sglang",
                  "generic": "generic", "openai": "generic", "openai_compat": "generic",
                  "openai-compatible": "generic", "tgi": "generic", "ollama": "generic", "lmstudio": "generic"}
# Default listening port of each server (llama-server, vllm serve, sglang.launch_server).
LLM_PORTS = {"llamacpp": 8080, "vllm": 8000, "sglang": 30000}
# (topic, options to add, detail): advised launch flags, those of the core profiles (apps/core/src/llm/profils.ts).
LAUNCH_FLAGS = {
    "vllm": [("reasoning", "--reasoning-parser <name>", "qwen3, deepseek_r1, openai_gptoss…"),
             ("tools", "--enable-auto-tool-choice --tool-call-parser <name>", "hermes, llama3_json, qwen3_coder…"),
             ("cached tokens", "--enable-prompt-tokens-details", ""),
             ("metrics", "", "on by default, do not pass --disable-log-stats")],
    "sglang": [("reasoning", "--reasoning-parser <name>", "qwen3, deepseek-r1, gpt-oss…"),
               ("tools", "--tool-call-parser <name>", "qwen25 for Qwen3, qwen3_coder for Qwen3-Coder, glm45, kimi_k2…"),
               ("cached tokens", "--enable-cache-report", ""),
               ("metrics", "--enable-metrics", "")],
}
APP_MCP_PORT = 8766
PORTS = {"application": 8001, "admin": 8002, "web preview": 8003, "MCP tool host": 8765}
LANGUAGES_FILE = Path("packages") / "i18n" / "languages.json"
NEW_CONFIG_LANGUAGE = "en"   # interface language of a new configuration
LEGACY_LANGUAGE = "fr"       # effective language of a config.json without an i18n section


# =============================================================================
#  Input / output
# =============================================================================

def is_official_image(image: str, shipped: str) -> bool:
    """Whether ``image`` is a version of the shipped image ``shipped`` (as ``configured_image`` in the app): an older ``elpis/sandbox`` tag does not pin the instance."""
    repo = shipped.rpartition(":")[0]
    image = (image or "").strip()
    return bool(repo) and (image == repo or image.startswith((repo + ":", repo + "@")))

def c(code: str, s: str) -> str:
    return f"\033[{code}m{s}\033[0m" if sys.stdout.isatty() else s


def info(s: str) -> None:
    print(c("1;34", "[elpis]"), s)


def ok(s: str) -> None:
    print(c("1;32", "[ ok  ]"), s)


def warn(s: str) -> None:
    print(c("1;33", "[warn ]"), s, file=sys.stderr)


def title(s: str) -> None:
    print()
    print(c("1", f"── {s} " + "─" * max(4, 60 - len(s))))


class Prompter:
    """Questions with a default, validation and a non-interactive mode."""

    def __init__(self, interactive: bool):
        self.interactive = interactive

    def _read(self, prompt: str) -> str:
        try:
            return input(prompt)
        except EOFError:
            # stdin exhausted (answers piped by a script): the defaults are kept.
            self.interactive = False
            return ""

    def ask(self, question: str, default: str = "", *,
            validate: Optional[Callable[[str], Optional[str]]] = None,
            allow_empty: bool = True) -> str:
        if not self.interactive:
            return default
        while True:
            shown = f" [{default}]" if default else ""
            ans = self._read(f"  {question}{shown}: ").strip()
            if not self.interactive:
                return default
            val = ans or default
            if not val and not allow_empty:
                print("    An answer is required.")
                continue
            err = validate(val) if (validate and val) else None
            if err:
                print(f"    {err}")
                continue
            return val

    def yes(self, question: str, default: bool) -> bool:
        if not self.interactive:
            return default
        hint = "Y/n" if default else "y/N"
        while True:
            ans = self._read(f"  {question} [{hint}]: ").strip().lower()
            if not self.interactive or not ans:
                return default
            if ans in ("o", "oui", "y", "yes"):
                return True
            if ans in ("n", "non", "no"):
                return False
            print("    Answer y or n.")

    def choose(self, question: str, options: Sequence[Tuple[str, str]], default: str) -> str:
        """``options`` = [(value, label)]; a number or a listed value (such as a model name) is accepted; returns the chosen value."""
        if not self.interactive:
            return default
        print(f"  {question}")
        for i, (val, label) in enumerate(options, 1):
            mark = c("1", " (current)") if val == default else ""
            print(f"    {i}) {label}{mark}")
        dflt_idx = next((str(i) for i, (v, _) in enumerate(options, 1) if v == default), "1")
        while True:
            ans = self._read(f"  Choice [{dflt_idx}]: ").strip()
            if not self.interactive or not ans:
                return options[int(dflt_idx) - 1][0]
            if ans.isdigit() and 1 <= int(ans) <= len(options):
                return options[int(ans) - 1][0]
            for val, _ in options:
                if ans == val:
                    return val
            print(f"    Enter a number between 1 and {len(options)}.")

    def secret(self, question: str, *, confirm: bool = False, min_len: int = 0) -> str:
        if not self.interactive:
            return ""
        while True:
            try:
                pw = getpass.getpass(f"  {question}: ")
            except EOFError:
                self.interactive = False
                return ""
            if not pw:
                return ""
            if min_len and len(pw) < min_len:
                print(f"    At least {min_len} characters.")
                continue
            if confirm:
                try:
                    pw2 = getpass.getpass("  Confirmation: ")
                except EOFError:
                    pw2 = ""
                if pw != pw2:
                    print("    The two entries differ.")
                    continue
            return pw


# =============================================================================
#  Utilities
# =============================================================================
def _permissions() -> Any:
    """deploy/droits.py (directories opened from "/" without following links), with the Elpis service accounts known."""
    os.environ.setdefault("ELPIS_DROITS_SERVICES", "elpis-main elpis-admin elpis-toolhost")
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    try:
        import droits
    finally:
        sys.path.pop(0)
    return droits


def _root_target(p: Path) -> Tuple[str, str]:
    """(directory, name) where root reads and writes P without following a link: P, or config.json behind the only accepted link (the one "service install" sets to /etc/elpis/config); any other link is refused."""
    p = Path(os.path.abspath(p))
    if os.path.islink(p):
        expected = Path(os.environ.get("ELPIS_PREFIXE_SYSTEME", "") + "/etc/elpis/config/config.json")
        if p == Path(os.path.abspath(CONFIG)) and os.readlink(p) == str(expected):
            return str(expected.parent), expected.name
        raise PermissionError(errno.ELOOP, "symbolic link refused as root", str(p))
    return str(p.parent), p.name


def _read_as_root(p: Path) -> str:
    """Text of P read by root without following links: directory opened from "/", ordinary file only."""
    d = _permissions()
    directory, name = _root_target(p)
    try:
        dfd = d.open_folder(d._clean(directory))
    except d.Refusal as e:
        raise PermissionError(errno.EPERM, str(e), directory) from None
    try:
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dfd)
        with os.fdopen(fd, "rb") as f:
            if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
                raise PermissionError(errno.EPERM, "special file refused as root", str(p))
            return f.read(64 * 1024 * 1024).decode("utf-8")
    except OSError as e:
        if e.errno == errno.ELOOP:
            raise PermissionError(errno.ELOOP, "symbolic link refused as root", str(p)) from None
        raise
    finally:
        os.close(dfd)


def _write_as_root(p: Path, content: str, mode: Optional[int]) -> None:
    """Root write without following links: directory opened from "/" (created when missing, owned by its parent's account), random-named O_EXCL|O_NOFOLLOW temporary file renamed over the target; owner and group of the replaced file (else of the directory), its permissions without setuid or world write (else 0600)."""
    d = _permissions()
    directory, name = _root_target(p)
    try:
        try:
            dfd = d.open_folder(d._clean(directory))
        except FileNotFoundError:
            parent = d.open_folder(d._clean(os.path.dirname(directory) or "/"))
            try:
                st_p = os.fstat(parent)
                os.mkdir(os.path.basename(directory), 0o700, dir_fd=parent)
                os.chown(os.path.basename(directory), st_p.st_uid, st_p.st_gid, dir_fd=parent, follow_symlinks=False)
            finally:
                os.close(parent)
            dfd = d.open_folder(d._clean(directory))
    except d.Refusal as e:
        raise PermissionError(errno.EPERM, str(e), directory) from None
    try:
        try:
            before: Optional[os.stat_result] = os.stat(name, dir_fd=dfd, follow_symlinks=False)
        except FileNotFoundError:
            before = None
        if before is not None and not stat.S_ISREG(before.st_mode):
            raise PermissionError(errno.ELOOP, "link or special file refused as root", os.path.join(directory, name))
        st_d = os.fstat(dfd)
        uid, gid = (before.st_uid, before.st_gid) if before is not None else (st_d.st_uid, st_d.st_gid)
        perms = (stat.S_IMODE(before.st_mode) & 0o755) if before is not None else 0o600
        tmp = f".{name}.{secrets.token_hex(8)}.tmp"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=dfd)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(content)
                fh.flush()
                os.fchown(fh.fileno(), uid, gid)
                os.fchmod(fh.fileno(), perms if mode is None else mode)
                os.fsync(fh.fileno())
            os.replace(tmp, name, src_dir_fd=dfd, dst_dir_fd=dfd)
        except BaseException:
            with contextlib.suppress(OSError):
                os.unlink(tmp, dir_fd=dfd)
            raise
    finally:
        os.close(dfd)


def read_text(p: Path) -> str:
    """Text of P (UTF-8); as root, without following links (_read_as_root)."""
    return _read_as_root(p) if os.geteuid() == 0 else p.read_text(encoding="utf-8")


def read_secret(p: Path) -> str:
    """Content of P without surrounding spaces, empty when missing; as root, without following links (a link or special file is reported, empty)."""
    try:
        return read_text(p).strip()
    except FileNotFoundError:
        return ""
    except PermissionError as e:
        warn(f"{p}: {e.strerror}: ignored (check it).")
        return ""


def writes_operator_files() -> bool:
    """This account writes the operator's files (.env, mcp.json): root, or the repository owner; false under the console account (sudo ./elpis configure, one account per service)."""
    return os.geteuid() == 0 or os.access(ROOT, os.W_OK)


def read_json(p: Path) -> Dict[str, Any]:
    try:
        d = json.loads(read_text(p))
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError) as e:  # absent, unreadable or not JSON: callers start from an empty config
        if not isinstance(e, FileNotFoundError):
            log.warning("[configure] %s unreadable, using {}: %s", p, e)
        return {}


def read_config_strict(p: Path) -> Optional[Dict[str, Any]]:
    """config.json reread without leniency: None unless it is a readable JSON object."""
    try:
        d = json.loads(read_text(p))
    except (OSError, ValueError) as e:  # the documented answer for "not a readable JSON object"
        if not isinstance(e, FileNotFoundError):
            log.warning("[configure] %s not readable as JSON: %s", p, e)
        return None
    return d if isinstance(d, dict) else None


def audit_settings_of(d: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """The security.audit section (retention and freeze of the security log), or None."""
    audit = ((d or {}).get("security") or {}).get("audit") if isinstance(d, dict) else None
    return audit if isinstance(audit, dict) else None


def auth_section_of(d: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """The auth section (OpenID Connect SSO), or None."""
    auth = d.get("auth") if isinstance(d, dict) else None
    return auth if isinstance(auth, dict) else None


def auth_disabled(auth: Dict[str, Any]) -> Dict[str, Any]:
    """Copy of the auth section with every provider switched off and the local password open to all."""
    out = json.loads(json.dumps(auth))
    for p in out.get("providers") or []:
        if isinstance(p, dict):
            p["enabled"] = False
    if isinstance(out.get("local"), dict):
        out["local"]["mode"] = "all"
    return out


def refuse_https_off_with_providers() -> None:
    """Refuses to switch HTTPS off while an identity provider is enabled in config.json (the exchanges with it would travel in clear text)."""
    auth = auth_section_of(read_config_strict(CONFIG) if CONFIG.exists() else None)
    enabled = [str(p.get("id") or "?") for p in (auth or {}).get("providers") or []
               if isinstance(p, dict) and p.get("enabled")]
    if enabled:
        warn("HTTPS cannot be switched off while an identity provider is enabled "
             f"({', '.join(enabled)}): disable it in the console first, or rerun with --force "
             "(which disables all providers).")
        raise SystemExit(2)


def write_config(cfg: Dict[str, Any], disable_auth: bool = False) -> None:
    """Writes config.json with the security.audit and auth sections reread just before, so a console setting changed during configure survives (auth is switched off with --force)."""
    existing = read_config_strict(CONFIG) if CONFIG.exists() else None
    audit = audit_settings_of(existing)
    if audit is not None:
        section(cfg, "security")["audit"] = audit
    auth = auth_section_of(existing)
    if auth is not None:
        cfg["auth"] = auth_disabled(auth) if disable_auth else auth
    else:
        cfg.pop("auth", None)
    write_json(CONFIG, cfg)


def keep_owner(fd: int, before: os.stat_result) -> None:
    """Takes the old file's owner and group as far as this account can (root: both), then its permissions; group not kept: no permission for group and others."""
    perms = stat.S_IMODE(before.st_mode)
    for uid, gid in ((before.st_uid, before.st_gid), (-1, before.st_gid)):
        try:
            os.fchown(fd, uid, gid)
            break
        except PermissionError:
            continue
    else:
        perms &= 0o700
    os.fchmod(fd, perms)


def write_private(p: Path, content: str, mode: Optional[int] = None) -> None:
    """Atomic write to the real path (a link is followed: config.json to /etc/elpis/config) through an exclusive random-named temporary file; an existing file keeps owner, group and permissions, else 0600 from creation; ``mode`` forces the permissions; as root, links are never followed (_write_as_root)."""
    if os.geteuid() == 0:
        _write_as_root(Path(p), content, mode)
        return
    target = Path(os.path.realpath(p))
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        before: Optional[os.stat_result] = os.stat(target)
    except FileNotFoundError:
        before = None
    fd, tmp = tempfile.mkstemp(dir=str(target.parent), prefix=f".{target.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(content)
            if before is not None:
                keep_owner(fh.fileno(), before)
            if mode is not None:
                os.fchmod(fh.fileno(), mode)
        os.replace(tmp, target)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def config_writable() -> bool:
    """This account can write config.json: root, missing file, or a real file and folder it can write."""
    if os.geteuid() == 0 or not (CONFIG.exists() or CONFIG.is_symlink()):
        return True
    real = Path(os.path.realpath(CONFIG))
    return os.access(real.parent, os.W_OK) and (not real.exists() or os.access(real, os.W_OK))


def mode_of(p: Path) -> str:
    """File permissions in octal ("0640"), for messages."""
    return f"{stat.S_IMODE(os.stat(p).st_mode):04o}"


def write_json(p: Path, data: Dict[str, Any]) -> None:
    write_private(p, json.dumps(data, indent=2, ensure_ascii=False) + "\n")


def section(d: Dict[str, Any], *path: str) -> Dict[str, Any]:
    for k in path:
        v = d.get(k)
        if not isinstance(v, dict):
            v = d[k] = {}
        d = v
    return d


# Priority of every setting: command-line option > ELPIS_CFG_* variable > current value (config.json) > default.
def pick(cli: Optional[str], env: str, current: Any, default: Any) -> str:
    if cli is not None:
        return str(cli)
    if os.environ.get(env) is not None:
        return os.environ[env]
    if current not in (None, ""):
        return str(current)
    return "" if default is None else str(default)


def as_bool(v: Any) -> bool:
    return str(v).strip().lower() in ("1", "true", "yes", "oui", "o", "on")


def valid_url(v: str) -> Optional[str]:
    if "://" not in v:
        v = "http://" + v
    host = v.split("://", 1)[1].split("/", 1)[0]
    return None if host else "Invalid URL."


_LABEL_DNS = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?")
_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+)")


def valid_domain(v: str) -> Optional[str]:
    """A DNS host name or an IP address, nothing else: the value goes into the Caddyfile."""
    import ipaddress
    try:
        if ipaddress.ip_address(v).version == 6:
            return f"IPv6 address {v!r} refused: the Caddyfile expects a host name or an IPv4 address."
        return None
    except ValueError:
        pass
    try:
        name = v.rstrip(".").encode("idna").decode("ascii")
    except UnicodeError:
        name = ""
    if name and len(name) <= 253 and all(_LABEL_DNS.fullmatch(x) for x in name.split(".")):
        return None
    return f"Domain {v!r} is invalid: expected a host name (letters, digits, hyphens, dots) or an IP address."


def valid_email(v: str) -> Optional[str]:
    """Plain ``name@domain`` form (no space, brace or line break): the value goes into the Caddyfile."""
    m = _EMAIL.fullmatch(v)
    if m and "." in m.group(1) and all(_LABEL_DNS.fullmatch(x) for x in m.group(1).split(".")):
        return None
    return f"Email {v!r} is invalid: expected the form name@domain, without spaces or braces."


def norm_base(url: str) -> str:
    """``http://h:8080/v1/chat/completions`` → ``http://h:8080``."""
    url = (url or "").strip().rstrip("/")
    if not url:
        return ""
    if "://" not in url:
        url = "http://" + url
    for suffix in ("/v1/chat/completions", "/chat/completions", "/v1"):
        if url.endswith(suffix):
            url = url[: -len(suffix)]
            break
    return url.rstrip("/")


def http_json(url: str, headers: Optional[Dict[str, str]] = None,
              timeout: float = 5.0) -> Tuple[Optional[Any], str]:
    """GET JSON; returns (data, readable error)."""
    req = urllib.request.Request(url, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 (URL given by the administrator)
            return json.loads(r.read().decode("utf-8", "replace") or "null"), ""
    except urllib.error.HTTPError as e:
        return None, f"HTTP {e.code}"
    except (OSError, ValueError, http.client.HTTPException) as e:  # URLError is an OSError; the reason goes to the caller
        return None, str(getattr(e, "reason", e)) or type(e).__name__


def list_models(base: str, headers: Optional[Dict[str, str]] = None) -> Tuple[List[str], str]:
    """Models announced by ``GET <base>/v1/models`` (loads nothing: never /props?model=, which makes a llama-server router load that model); a 401/403 says whether a key was sent."""
    data, err = http_json(base.rstrip("/") + "/v1/models", headers)
    if data is None:
        if err in ("HTTP 401", "HTTP 403"):
            sent = any(k.lower() in ("authorization", "x-api-key") for k in (headers or {}))
            err = f"API key rejected ({err})" if sent else f"API key required ({err})"
        return [], err
    items = data.get("data") if isinstance(data, dict) else data
    ids = []
    for it in items or []:
        mid = it.get("id") if isinstance(it, dict) else it
        if isinstance(mid, str) and mid and mid not in ids:
            ids.append(mid)
    return ids, "" if ids else "no model listed"


def canon_engine(value: Any) -> str:
    """Engine type of a ``llama.engine`` value, aliases included (``typeMoteurLlama`` in the core)."""
    return ENGINE_ALIASES.get(str(value if value is not None else "").strip().lower(), "generic")


def engine_name(engine: str) -> str:
    return "OpenAI-compatible" if engine == "generic" else ENGINES.get(engine, engine)


def default_llm_url(engine: str) -> str:
    return f"http://127.0.0.1:{LLM_PORTS.get(engine, 8080)}"


def llm_base(llama: Dict[str, Any]) -> str:
    """Base of the server in place: ``url`` (base, ``/v1`` or ``/v1/chat/completions``), else ``ip`` and ``port``, like the core."""
    return norm_base(str(llama.get("url") or "")) or (
        f"http://{llama.get('ip') or '127.0.0.1'}:{llama.get('port') or 8080}")


def llm_headers(key: str) -> Dict[str, str]:
    return {"Authorization": f"Bearer {key}"} if key else {}


def launch_advice(engine: str, key: bool = False) -> List[str]:
    """Launch flags advised for vLLM and SGLang (nothing for the others)."""
    flags = LAUNCH_FLAGS.get(engine)
    if not flags:
        return []
    lines = [f"{ENGINES[engine]}: recommended launch flags (docs/configuration/llm-engine.md)"]
    for what, opt, detail in flags:
        lines.append(f"  {what:<16}{opt}{' — ' if opt and detail else ''}{detail}")
    if key:
        lines.append(f"  {'API key':<16}--api-key <value of llama.api_key>")
    return lines


def launch_short(engine: str) -> str:
    """The options to add, in one sentence (wizard LLM page)."""
    opts = [opt.replace(" <name>", "") for _w, opt, _d in LAUNCH_FLAGS.get(engine, ()) if opt]
    if not opts:
        return ""
    return f"Start {ENGINES[engine]} with {', '.join(opts[:-1])} and {opts[-1]} (./elpis doctor lists them)."


def port_in_use(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", port)) == 0


def primary_ip() -> str:
    try:
        out = subprocess.run(["hostname", "-I"], capture_output=True, text=True, timeout=3).stdout
        for ip in out.split():
            if "." in ip and not ip.startswith("127.") and not ip.startswith("172.17."):
                return ip
    except (OSError, subprocess.SubprocessError) as e:  # no `hostname -I`: fall back to the host name
        log.debug("[configure] hostname -I failed: %s", e)
    return socket.gethostname()


def read_env_file() -> Dict[str, str]:
    """Pairs of .env; when it is unreadable (operator's file, wizard under the console account): those of the environment, where ./elpis put them."""
    out: Dict[str, str] = {}
    try:
        text = read_text(ENV_FILE)
    except FileNotFoundError:
        return out
    except (PermissionError, IsADirectoryError, UnicodeDecodeError):
        return dict(os.environ)
    for line in text.splitlines():
        k = env_key(line)
        if k is not None:
            out[k] = line.split("=", 1)[1].strip().strip('"')
    return out


def env_key(line: str) -> Optional[str]:
    """Key of a .env assignment line, with or without ``export`` as ./elpis reads it; None for a comment or another line."""
    if "=" not in line or line.lstrip().startswith("#"):
        return None
    return re.sub(r"^export\s+", "", line.split("=", 1)[0].strip())


def update_env_file(values: Dict[str, Optional[str]]) -> None:
    """Updates .env keeping the other lines; ``None`` removes the key; under the console account (operator's file) the changes are shown and nothing is written."""
    if not writes_operator_files():
        current = read_env_file()
        changes = [f"{k}={v}" if v is not None else f"(remove {k})" for k, v in values.items() if current.get(k) != v]
        if changes:
            warn(".env (operator's file) not written under the console account: copy these changes into it from the "
                 "operator account: " + "; ".join(changes) + ", then run sudo ./elpis service install.")
        return
    try:
        lines = read_text(ENV_FILE).splitlines()
    except FileNotFoundError:
        lines = read_text(ENV_EXAMPLE).splitlines()
    seen = set()
    out = []
    for line in lines:
        key = env_key(line)
        if key in values:
            seen.add(key)
            if values[key] is not None:
                out.append(f"{key}={values[key]}")
            continue
        out.append(line)
    for k, v in values.items():
        if k not in seen and v is not None:
            out.append(f"{k}={v}")
    write_private(ENV_FILE, "\n".join(out) + "\n")


def sudo_prefix() -> List[str]:
    return [] if os.geteuid() == 0 else ["sudo"]


# =============================================================================
#  Steps
# =============================================================================
def interface_languages() -> List[Tuple[str, str]]:
    """(code, name) of the languages offered for the interface (stable and preview, never the pseudo-language), in languages.json order."""
    entries = json.loads(read_text(ROOT / LANGUAGES_FILE))
    return [(e["code"], e["name"]) for e in entries if e.get("status") in ("stable", "preview")]


def requested_language(a: argparse.Namespace) -> str:
    """Code given by --language or ELPIS_CFG_LANGUAGE, in the case of languages.json; empty when none; an unknown code stops with exit code 2."""
    raw = pick(a.language, "ELPIS_CFG_LANGUAGE", None, "").strip()
    if not raw:
        return ""
    codes = [code for code, _name in interface_languages()]
    match = next((code for code in codes if code.lower() == raw.lower()), "")
    if not match:
        warn(f'Unknown interface language "{raw}": choose one of {", ".join(codes)}.')
        raise SystemExit(2)
    return match


def effective_language(cfg: Dict[str, Any]) -> str:
    """Language the instance really uses: i18n.default_language when it is a known code, else French (also without an i18n section)."""
    i18n = cfg.get("i18n")
    value = str(i18n.get("default_language") or "") if isinstance(i18n, dict) else ""
    return next((code for code, _name in interface_languages() if code.lower() == value.lower()), LEGACY_LANGUAGE)


def step_language(p: Prompter, a: argparse.Namespace, cfg: Dict[str, Any], fresh: bool) -> None:
    """Interface language (i18n.default_language): English for a new configuration; an existing one is written only when the choice differs from its effective language."""
    title("1/8  Interface language")
    languages = interface_languages()
    current = effective_language(cfg)
    default = requested_language(a) or (NEW_CONFIG_LANGUAGE if fresh else current)
    code = p.choose("Interface language", languages, default)
    name = dict(languages).get(code, code)
    if fresh or code != current:
        section(cfg, "i18n")["default_language"] = code
        ok(f"Interface language: {name}.")
    else:
        ok(f"Interface language: {name} (unchanged).")


def ask_llm_key(p: Prompter, key: str) -> str:
    """Server API key typed hidden: Enter keeps the key, "-" removes it."""
    hint = "Enter = unchanged, - = none" if key else "Enter = none"
    typed = p.secret(f"Server API key (--api-key, optional; {hint})").strip()
    return "" if typed == "-" else (typed or key)


def step_llm(p: Prompter, a: argparse.Namespace, cfg: Dict[str, Any]) -> None:
    """Type, address, key and model; only what changes is written (an old config without engine, ip/port or a full URL stays intact)."""
    title("2/8  Main LLM server")
    llama = section(cfg, "llama")
    cur_engine = canon_engine(llama.get("engine"))
    engine = canon_engine(pick(a.engine, "ELPIS_CFG_ENGINE", llama.get("engine"), "llamacpp"))
    engine = p.choose("Server type", list(ENGINES.items()), engine)

    cur_base = llm_base(llama)
    proposed = default_llm_url(engine) if cur_base == default_llm_url(cur_engine) else cur_base
    base = norm_base(pick(a.llm_url, "ELPIS_CFG_LLM_URL", proposed, default_llm_url(engine)))
    cur_key = str(llama.get("api_key") or "").strip()
    key = pick(a.llm_api_key, "ELPIS_CFG_LLM_API_KEY", cur_key, "").strip()
    key_given = a.llm_api_key is not None or os.environ.get("ELPIS_CFG_LLM_API_KEY") is not None
    while True:
        base = norm_base(p.ask("Server URL (without /v1)", base, validate=valid_url, allow_empty=False))
        if not key_given:
            key = ask_llm_key(p, key)
        models, err = list_models(base, llm_headers(key))
        if models:
            ok(f"{base} responds: {len(models)} model(s).")
            break
        if err.startswith("API key"):
            warn(f"{base}/v1/models: {err} — the API key is the value of the server's --api-key.")
        else:
            warn(f"{base}/v1/models does not respond ({err}).")
        if not p.interactive or not p.yes("Enter another URL or key?", False):
            info("URL kept: the server can be started later (./elpis doctor checks it).")
            break

    cur_model = str(llama.get("model") or "local-model")
    model = pick(a.llm_model, "ELPIS_CFG_LLM_MODEL", llama.get("model"), "")
    if models:
        default = model if model in models else models[0]
        if len(models) == 1:
            model = models[0]
        else:
            model = p.choose("Default model", [(m, m) for m in models[:30]], default)
    else:
        model = p.ask("Model name", model or "local-model", allow_empty=False)
    changes: Dict[str, Any] = {}
    if engine != cur_engine:
        changes["engine"] = engine
    if base != cur_base:
        changes["url"] = base
    if model != cur_model:
        changes["model"] = model
    if key != cur_key:
        changes["api_key"] = key
    llama.update(changes)
    ok(f'LLM: {engine_name(engine)} — {base} — model "{model}"' + (" — API key set" if key else "")
       + ("" if changes else " (unchanged)") + ".")


def step_cloud(p: Prompter, a: argparse.Namespace) -> Optional[Dict[str, str]]:
    """Shared cloud connector (optional), created later once the database is ready."""
    title("3/8  Cloud provider (optional)")
    provider = pick(a.cloud_provider, "ELPIS_CFG_CLOUD_PROVIDER", None, "")
    key = pick(a.cloud_api_key, "ELPIS_CFG_CLOUD_API_KEY", None, "")
    if not provider:
        if not p.yes("Add a cloud provider with an API key (Anthropic, OpenAI, Mistral…)?", False):
            info("No cloud provider (you can add one later: Admin console → Connections).")
            return None
        provider = p.choose("Provider", [(x, x) for x in CLOUD_PROVIDERS], "anthropic")
    if provider not in CLOUD_PROVIDERS:
        warn(f'Unknown provider "{provider}": ignored (known providers: {", ".join(CLOUD_PROVIDERS)}).')
        return None
    if not key:
        key = p.secret(f"{provider} API key (typed hidden)")
    if not key:
        warn("No API key: cloud provider ignored.")
        return None
    model = pick(a.cloud_model, "ELPIS_CFG_CLOUD_MODEL", None, "")
    return {"provider": provider, "api_key": key, "model": model}


def step_access(p: Prompter, a: argparse.Namespace, cfg: Dict[str, Any], env: Dict[str, str]) -> Dict[str, Any]:
    title("4/8  Access and HTTPS")
    for name, port in PORTS.items():
        if port_in_use(port):
            print(f"    port {port} ({name}) already in use — expected if Elpis is already running.")
    sec = section(cfg, "security")
    https = section(sec, "https")
    cur_mode = env.get("ELPIS_HTTPS_MODE") or ("local" if https.get("enabled") else "off")
    mode = pick(a.https, "ELPIS_CFG_HTTPS", None, cur_mode)
    mode = {"1": "local", "0": "off", "yes": "local", "no": "off", "true": "local", "false": "off"}.get(mode, mode)
    if mode not in ("off", "local", "acme"):
        mode = "off"
    caddy = shutil.which("caddy") is not None
    mode = p.choose("HTTPS", [
        ("off", "no — direct HTTP (trusted network, ports 8001/8002)"),
        ("local", "yes, local certificate (internal network, no domain name)"),
        ("acme", "yes, public domain with a Let's Encrypt certificate"),
    ], mode)
    if mode != "off" and not caddy:
        warn("Caddy is not installed: rerun ./install.sh --with-caddy, then ./elpis configure.")
        if not p.interactive:
            mode = "off"
        elif not p.yes("Keep HTTPS anyway (Caddy installed later)?", False):
            mode = "off"
    if mode == "off" and not a.force:
        refuse_https_off_with_providers()

    # security.listen outside HTTPS: a key missing from an existing config keeps the old network listening, a new config uses "local", with HTTPS the existing value is left as is.
    listen = pick(a.listen, "ELPIS_CFG_LISTEN", sec.get("listen") if "listen" in sec else "lan", "local")
    listen = listen.strip().lower()
    if listen not in ("local", "lan"):
        warn(f'Unknown listen mode "{listen}": using local (local | lan).')
        listen = "local"
    if mode == "off":
        listen = p.choose("Access", [
            ("local", "this server only (127.0.0.1)"),
            ("lan", "local network (0.0.0.0, plain HTTP)"),
        ], listen)
        sec["listen"] = listen
    elif a.listen is not None or os.environ.get("ELPIS_CFG_LISTEN") is not None:
        sec["listen"] = listen

    host = pick(a.public_host, "ELPIS_CFG_PUBLIC_HOST", env.get("ELPIS_PUBLIC_HOST"), "")
    domain = email = ""
    if mode == "acme":
        domain = p.ask("Domain name (DNS pointing to this machine)",
                       pick(a.domain, "ELPIS_CFG_DOMAIN", env.get("ELPIS_DOMAIN"), ""),
                       validate=valid_domain, allow_empty=False).strip()
        email = p.ask("Email for Let's Encrypt (optional)",
                      pick(a.acme_email, "ELPIS_CFG_ACME_EMAIL", env.get("ELPIS_ACME_EMAIL"), ""),
                      validate=valid_email).strip()
        for err in (valid_domain(domain) if domain else "A domain is required for HTTPS acme.",
                    valid_email(email) if email else None):
            if err:
                warn(err)
                raise SystemExit(2)
        host = domain
    else:
        host = p.ask("Host name or IP to reach Elpis (empty = automatic)", host or "")

    enabled = mode != "off"
    https.update({"enabled": enabled, "main_port": 443, "admin_port": 8443, "preview_port": 8444})
    section(sec, "session")["https_only"] = enabled
    env_updates: Dict[str, Optional[str]] = {
        "ELPIS_HTTPS_MODE": mode, "ELPIS_PUBLIC_HOST": host or None,
        "ELPIS_DOMAIN": domain or None, "ELPIS_ACME_EMAIL": email or None,
    }
    if host:
        if enabled:
            env_updates["MAIN_PUBLIC_URL"] = f"https://{host}/"
            env_updates["ADMIN_PUBLIC_URL"] = f"https://{host}:8443/admin"
        else:
            env_updates["MAIN_PUBLIC_URL"] = f"http://{host}:8001/"
            env_updates["ADMIN_PUBLIC_URL"] = f"http://{host}:8002/admin"
    else:
        env_updates["MAIN_PUBLIC_URL"] = None
        env_updates["ADMIN_PUBLIC_URL"] = None
    update_env_file(env_updates)
    ok(f"HTTPS: {mode}" + (f" — {host}" if host else "")
       + ("" if enabled else f"; listening on {'127.0.0.1' if listen == 'local' else '0.0.0.0'}"))
    return {"mode": mode, "domain": domain, "email": email, "host": host}


SYSTEM_CA_FILES = ("/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt")


def _pem_error(path: str) -> Optional[str]:
    try:
        text = Path(path).read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        return f"unreadable ({exc.strerror or exc})"
    return None if "-----BEGIN CERTIFICATE-----" in text else "no PEM certificate"


def step_ca(a: argparse.Namespace, env: Dict[str, str]) -> None:
    """SSL_CERT_FILE in .env (core and services): the system store by default, another PEM file, or "none"; an existing setting is kept."""
    choice = pick(a.ca_file, "ELPIS_CFG_CA_FILE", None, "").strip()
    if not choice:
        if env.get("SSL_CERT_FILE") or env.get("SSL_CERT_DIR"):
            info("Trusted authorities: keeping the .env setting (SSL_CERT_FILE / SSL_CERT_DIR).")
            return
        choice = "system"
    if choice.lower() in ("aucun", "none", "off"):
        update_env_file({"SSL_CERT_FILE": None, "SSL_CERT_DIR": None})
        ok("Trusted authorities: default stores; the core recognizes an internal PKI only through /etc/ssl/certs.")
        return
    if choice.lower() in ("systeme", "système", "system"):
        path = next((f for f in SYSTEM_CA_FILES if Path(f).is_file()), "")
        if not path:
            warn("System certificate store not found: SSL_CERT_FILE not set (--ca-file <pem>).")
            return
    else:
        path = str(Path(choice).expanduser().resolve())
        err = None if re.fullmatch(r"[\w./+@:,-]+", path) else "space, quote or special character, unreadable in .env"
        err = err or _pem_error(path)
        if err:
            warn(f"--ca-file {path}: {err}; setting unchanged.")
            return
    update_env_file({"SSL_CERT_FILE": path})
    ok(f"Trusted authorities: {path} (SSL_CERT_FILE in .env, read by the core and the services).")


def step_sandbox(p: Prompter, a: argparse.Namespace, cfg: Dict[str, Any]) -> None:
    title("5/8  Sandbox (terminal and code execution)")
    ex = section(cfg, "executors")
    default_image = ""
    try:
        default_image = subprocess.run(
            [str(ROOT / "deploy/docker/sandbox/build_offline.sh"), "--print-image"],
            capture_output=True, text=True, timeout=10).stdout.strip()
    except (OSError, subprocess.SubprocessError) as e:  # script missing or slow: the default image stays empty
        log.warning("[configure] default sandbox image unknown (build_offline.sh --print-image failed): %s", e)
    image = pick(a.sandbox_image, "ELPIS_CFG_SANDBOX_IMAGE", ex.get("image"), default_image)
    if is_official_image(image, default_image):   # from an older version: the shipped one
        image = default_image
    docker = shutil.which("docker")
    if not docker:
        warn("Docker is missing: the sandbox stays unavailable (./install.sh installs it).")
    else:
        present = subprocess.run(["docker", "image", "inspect", image],
                                 capture_output=True).returncode == 0 if image else False
        (ok if present else warn)(f"Image {image or '?'} {'present' if present else 'missing: ./install.sh --sandbox build (or --pull IMAGE) provides it'}.")
    image = p.ask("Sandbox Docker image", image, allow_empty=False)
    if image and image != default_image:
        ex["image"] = image
    else:
        ex.pop("image", None)
    limits = section(ex, "limits")
    mem = pick(a.sandbox_memory, "ELPIS_CFG_SANDBOX_MEMORY_MB", limits.get("memory_mb"), 2048)
    mem = p.ask("Maximum memory per sandbox (MB)", str(mem),
                validate=lambda v: None if v.isdigit() and 256 <= int(v) <= 262144 else "Between 256 and 262144.")
    limits.setdefault("cpu_quota_pct", 100)
    limits.setdefault("pids_max", 512)
    limits.setdefault("timeout_s", 600)
    limits["memory_mb"] = int(mem)
    ok(f"Sandbox: {image}, {mem} MB.")


def step_voice(p: Prompter, a: argparse.Namespace, cfg: Dict[str, Any]) -> None:
    title("6/8  Voice (dictation and read-aloud, optional)")
    voice = section(cfg, "voice")
    stt = section(voice, "stt")
    tts = section(voice, "tts")
    local = Path("/etc/systemd/system/elpis-whisper.service").exists()
    local_tts = Path("/etc/systemd/system/elpis-tts.service").exists()
    enabled = as_bool(pick(a.voice, "ELPIS_CFG_VOICE", voice.get("enabled"), local or local_tts))
    enabled = p.yes("Enable voice?", enabled)
    voice["enabled"] = enabled
    if not enabled:
        info("Voice disabled.")
        return
    stt_url = pick(a.stt_url, "ELPIS_CFG_STT_URL", stt.get("endpoint_url"),
                   "http://127.0.0.1:8090" if local else "")
    stt["endpoint_url"] = p.ask("Speech recognition URL (whisper-server)", stt_url, validate=valid_url)
    tts_url = pick(a.tts_url, "ELPIS_CFG_TTS_URL", tts.get("endpoint_url"),
                   "http://127.0.0.1:8091" if local_tts else "")
    tts["endpoint_url"] = p.ask("Speech synthesis URL (elpis-tts)", tts_url, validate=valid_url)
    # The local synthesis token (/opt/elpis-voice/tts/token.env, root only) is taken from a copy in user_db/.tts_token.
    tok = USER_DB / ".tts_token"
    if local_tts and not tts.get("token"):
        tts["token"] = read_secret(tok) or tts.get("token") or ""
    for name, url in (("recognition", stt["endpoint_url"]), ("synthesis", tts["endpoint_url"])):
        if url:
            _, err = http_json(norm_base(url) + "/health", timeout=3)
            (ok if not err else warn)(f"{name}: {url}" + (f" (does not respond: {err})" if err else ""))


DB_ENGINES = [("sqlite", "SQLite — local file (default, nothing to install)"),
              ("postgres", "PostgreSQL")]
DB_PORTS = {"postgres": 5432}
DB_PASSWORD_FILE = USER_DB / ".db_password"
# Refused with a clear message rather than silently switched to an empty SQLite database.
DB_RETIRED = ("mysql", "mariadb", "mariadb-local")
DB_RETIRED_HELP = ("MariaDB/MySQL is no longer supported. With the previous Elpis version, leave it first "
                   '(console › Database › "Go back to SQLite", or "./elpis db transfer" then "./elpis db use" '
                   "to PostgreSQL), then rerun the configuration (docs/operations/upgrading.md).")


def refuse_retired_db() -> None:
    """Stops before any write when the configured database (config.json, APP_DB_BACKEND) is a retired one."""
    on_disk = (read_json(CONFIG).get("database") or {}).get("backend") if CONFIG.exists() else ""
    for name in (os.environ.get("APP_DB_BACKEND"), on_disk):
        if str(name or "").strip().lower() in DB_RETIRED:
            warn(f'Database "{str(name).strip()}": {DB_RETIRED_HELP}')
            raise SystemExit(2)


def _db_check(target: Dict[str, Any]) -> Dict[str, Any]:
    """Tests the connection through the core's ``./elpis db check``, the password passed through the environment."""
    if not CORE_CLI.is_file():
        return {"ok": False, "error": CORE_ABSENT}
    try:
        r = subprocess.run([node_bin(), str(CORE_CLI), "db", "--password-env", "ELPIS_DB_CHECK_PW", "check",
                            _db_url(target)], stdin=subprocess.DEVNULL, capture_output=True, text=True,
                           timeout=90, cwd=str(ROOT),
                           env=dict(os.environ, ELPIS_RACINE=str(ROOT), ELPIS_DB_CHECK_PW=target.get("password") or ""))
        return json.loads(r.stdout)
    except (OSError, subprocess.SubprocessError, ValueError) as e:  # reported to the caller as an error result
        log.warning("[configure] database check failed: %s", e)
        return {"ok": False, "error": str(e)[:300]}


def _db_url(t: Dict[str, Any]) -> str:
    from urllib.parse import quote
    return (f"{t['backend']}://{quote(t['user'], safe='')}@{t['host']}:{t['port']}/"
            f"{quote(t['name'], safe='')}?tls={t['tls']}")


def separate_units() -> bool:
    """The one-account-per-service systemd units are installed (ELPIS_COMPTES=separes in main, admin or the tool host)."""
    root = os.environ.get("ELPIS_PREFIXE_SYSTEME", "") + "/etc/systemd/system"
    for s in ("main", "admin", "toolhost"):
        with contextlib.suppress(OSError):
            if 'Environment="ELPIS_COMPTES=separes"' in Path(f"{root}/elpis-{s}.service").read_text(encoding="utf-8").splitlines():
                return True
    return False


def sqlite_db_is_safe(path: Path) -> bool:
    """SQLite file this account may open: as root never with one account per service (the console runs the test), else an ordinary file (no link) of root or the repository owner."""
    if os.geteuid() != 0:
        return path.is_file()
    if separate_units():
        return False
    try:
        st = os.lstat(path)
        return stat.S_ISREG(st.st_mode) and st.st_uid in (0, os.stat(ROOT).st_uid)
    except OSError:
        return False


def _sqlite_has_data(path: Path) -> bool:
    import sqlite3
    if not sqlite_db_is_safe(path):
        return False
    try:
        c = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        try:
            return bool(c.execute("SELECT COUNT(*) FROM users").fetchone()[0])
        finally:
            c.close()
    except (OSError, sqlite3.Error) as e:  # no readable database: no existing accounts
        log.debug("[configure] %s not readable as SQLite: %s", path, e)
        return False


def step_database(p: Prompter, a: argparse.Namespace, cfg: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Database engine, SQLite (default) or a PostgreSQL server; returns the transfer plan of the existing SQLite data (or None)."""
    title("7/8  Database")
    db = section(cfg, "database")
    cur = str(db.get("backend") or "sqlite").strip().lower()
    choice = pick(a.db, "ELPIS_CFG_DB", cur, "sqlite").strip().lower()
    if cur in DB_RETIRED or choice in DB_RETIRED:
        warn(f'Database "{cur if cur in DB_RETIRED else choice}": {DB_RETIRED_HELP}')
        raise SystemExit(2)
    choice = {"postgresql": "postgres", "pg": "postgres", "postgres-local": "postgres"}.get(choice, choice)
    if choice == "external":
        choice = "postgres" if cur == "sqlite" else cur
    if choice not in DB_PORTS and choice != "sqlite":
        warn(f'Unknown database engine "{choice}": keeping SQLite.')
        choice = "sqlite"
    choice = p.choose("Database engine", DB_ENGINES, choice)
    if choice == "sqlite":
        db["backend"] = "sqlite"
        ok("Database: SQLite (user_db/app.db).")
        return None
    same = cur == choice
    host = p.ask("Host", pick(a.db_host, "ELPIS_CFG_DB_HOST", db.get("host") if same else "", "127.0.0.1"),
                 allow_empty=False)
    port = p.ask("Port", pick(a.db_port, "ELPIS_CFG_DB_PORT", db.get("port") if same else "", DB_PORTS[choice]),
                 validate=lambda v: None if v.isdigit() and 0 < int(v) < 65536 else "Invalid port.")
    name = p.ask("Database", pick(a.db_name, "ELPIS_CFG_DB_NAME", db.get("name"), "elpis"), allow_empty=False)
    user = p.ask("User", pick(a.db_user, "ELPIS_CFG_DB_USER", db.get("user"), "elpis"), allow_empty=False)
    tls = pick(a.db_tls, "ELPIS_CFG_DB_TLS", db.get("tls"), "off")
    tls = p.choose("TLS", [("off", "none (same machine or trusted network)"),
                           ("require", "encrypted"), ("verify", "encrypted, certificate verified")],
                   tls if tls in ("off", "require", "verify") else "off")
    stored = read_secret(DB_PASSWORD_FILE)
    password = os.environ.get("ELPIS_CFG_DB_PASSWORD") or ""
    if not password:
        hint = " (Enter = unchanged)" if stored else ""
        password = p.secret(f"Password for {user}{hint}") or stored
    target = {"backend": choice, "host": host, "port": int(port), "name": name, "user": user,
              "tls": tls, "password": password, "timeout": 30.0, "schema": None}
    while True:
        info("Testing the connection…")
        res = _db_check(target)
        if res.get("ok"):
            ok(f"{res.get('version')} — {'empty database' if res.get('empty') else str(res.get('tables')) + ' tables'}.")
            if res.get("unaccent") is False:
                warn("The unaccent extension is missing: history search is accent-sensitive.")
            break
        warn(f"Cannot connect: {res.get('error')}")
        if not p.interactive:
            warn("Settings kept: the application will not start until the database is reachable "
                 "(./elpis doctor).")
            break
        if not p.yes("Keep these settings anyway?", False):
            if p.yes("Go back to SQLite?", True):
                db["backend"] = "sqlite"
                return None
            return step_database(p, a, cfg)
        break
    if password and password != stored:
        write_private(DB_PASSWORD_FILE, password + "\n")
        ok("Password saved (user_db/.db_password, 0600).")
    db.update({"backend": choice, "host": host, "port": int(port), "name": name,
               "user": user, "tls": tls})
    # A target left "pending" by a failed copy of a previous installation is replaced by this choice.
    db.pop("pending", None)
    try:
        (USER_DB / ".db_password.pending").unlink()
    except OSError:
        pass
    ok(f"Database: {_db_url(target)}")
    sqlite_path = db_path(cfg)
    if cur == "sqlite" and _sqlite_has_data(sqlite_path) and res.get("ok") and res.get("empty"):
        want = as_bool(pick(a.db_transfer, "ELPIS_CFG_DB_TRANSFER", None, "1"))
        if p.yes(f"Copy the data of {sqlite_path.name} to the new database?", want):
            return {"source": f"sqlite:{sqlite_path}", "target": _db_url(target), "password": password}
    return None


def node_bin() -> str:
    """Node of the ``./elpis`` launcher: ``ELPIS_NODE``, then the repository's ``node/``, then PATH."""
    if os.environ.get("ELPIS_NODE"):
        return os.environ["ELPIS_NODE"]
    local = ROOT / "node" / "bin" / "node"
    return str(local) if os.access(local, os.X_OK) else (shutil.which("node") or "node")


def core_json(cmd: str, request: Dict[str, Any]) -> Dict[str, Any]:
    """Core command ``cmd``: JSON request on stdin (secrets included), JSON reply on the last stdout line."""
    if not CORE_CLI.is_file():
        return {"ok": False, "error": CORE_ABSENT}
    try:
        r = subprocess.run([node_bin(), str(CORE_CLI), cmd], input=json.dumps(request), capture_output=True,
                           text=True, timeout=300, cwd=str(ROOT), env=dict(os.environ, ELPIS_RACINE=str(ROOT)))
    except (OSError, subprocess.TimeoutExpired) as e:
        return {"ok": False, "error": f"core unreachable ({e})"}
    try:
        return json.loads(r.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        return {"ok": False, "error": (r.stderr.strip().splitlines() or [f"exit code {r.returncode}"])[-1]}


def apply_db_transfer(plan: Dict[str, Any]) -> bool:
    """Copies SQLite to the server through the core's ``./elpis db transfer`` (config.json already written); False when the copy failed."""
    info("Copying the SQLite data to the new database…")
    if not CORE_CLI.is_file():
        warn(f"Cannot copy: {CORE_ABSENT}.")
        return False
    try:
        r = subprocess.run([node_bin(), str(CORE_CLI), "db", "--password-env", "ELPIS_DB_TRANSFER_PW",
                            "transfer", "--from", plan["source"], "--to", plan["target"],
                            "--report", str(USER_DB / "db-transfer-report.json")],
                           cwd=str(ROOT), capture_output=True, text=True,
                           env=dict(os.environ, ELPIS_RACINE=str(ROOT), APP_DB_BACKEND="sqlite",
                                    ELPIS_DB_TRANSFER_PW=plan["password"]))
    except OSError as e:
        warn(f"Cannot copy: Node not found ({e}).")
        return False
    if r.returncode == 0:
        ok("Data copied (report: user_db/db-transfer-report.json).")
        return True
    warn("Copy failed: " + (r.stderr.strip().splitlines() or ["?"])[-1])
    return False


def keep_sqlite_after_failed_transfer(cfg: Dict[str, Any]) -> None:
    """After a failed copy Elpis stays on SQLite, where the data and accounts are, and keeps the target pending (``database.pending``) to switch from the console once fixed."""
    db = section(cfg, "database")
    db["pending"] = {k: db[k] for k in ("backend", "host", "port", "name", "user", "tls")
                     if db.get(k) not in (None, "")}
    db["backend"] = "sqlite"
    stored_password = read_secret(DB_PASSWORD_FILE)
    if stored_password:
        write_private(USER_DB / ".db_password.pending", stored_password + "\n")
    write_config(cfg)
    warn("Elpis stays on SQLite, data intact. The new database is kept pending: "
         "admin console › Database › Migrate, once the problem is fixed "
         "(report: user_db/db-transfer-report.json).")


# Sample values that the core ignores (WEAK_SESSION_SECRETS in packages/config/src/settings.ts).
WEAK_SESSION_SECRETS = {"mysecretsessiontomodify", "changeme", "secret", "session_secret"}


def db_path(cfg: Dict[str, Any]) -> Path:
    """Database file like the core: APP_DB_PATH (environment, then .env) > app.db_path (never as root: the services write config.json) > user_db/app.db."""
    raw = os.environ.get("APP_DB_PATH") or read_env_file().get("APP_DB_PATH") or ""
    if not raw.strip() and os.geteuid() != 0:
        raw = str((cfg.get("app") if isinstance(cfg.get("app"), dict) else {}).get("db_path") or "")
    p = Path(raw if raw.strip() else "user_db/app.db")
    if p.is_absolute():
        return p
    return Path((os.path.abspath if os.geteuid() == 0 else os.path.realpath)(USER_DB.parent / p))


def db_dir(cfg: Dict[str, Any]) -> Path:
    """Database folder like the core (db_path)."""
    return db_path(cfg).parent


def session_secret_set(cfg: Dict[str, Any]) -> bool:
    """Whether the core would keep a session secret: APP_SESSION_SECRET, an app.session_secret that is no sample value, a .session_secret file of 40+ characters, or one this account cannot read (the services', never replaced)."""
    if (os.environ.get("APP_SESSION_SECRET") or read_env_file().get("APP_SESSION_SECRET") or "").strip():
        return True
    app = cfg.get("app") if isinstance(cfg.get("app"), dict) else {}
    value = app.get("session_secret")
    if isinstance(value, str) and value.strip() and value.strip().lower() not in WEAK_SESSION_SECRETS:
        return True
    try:
        return len(read_text(db_dir(cfg) / ".session_secret").strip()) >= 40
    except PermissionError:
        return True
    except (OSError, UnicodeDecodeError):
        return False


def step_secrets(cfg: Dict[str, Any], force: bool) -> None:
    if not writes_operator_files():
        info("Platform secrets and tokens: set by sudo ./elpis service install; mcp.json (operator's file): "
             "./elpis configure --migrer-mcp, without sudo.")
        return
    if force or not session_secret_set(cfg):
        secret_file = db_dir(cfg) / ".session_secret"
        write_private(secret_file, "ELPIS_" + secrets.token_hex(32))
        ok(f"Session secret generated ({secret_file.name}, next to the database).")
    USER_DB.mkdir(exist_ok=True)
    for name, label in ((".local_mcp_token", "MCP tool host token"),):
        f = USER_DB / name
        if force or not read_secret(f):
            write_private(f, "ELPIS_" + secrets.token_hex(32) + "\n")
            ok(f"{label} generated (user_db/{name}).")
    for src, dst in (("mcp.example.json", "mcp.json"),):
        if not (ROOT / dst).exists() and not (ROOT / dst).is_symlink() and (ROOT / src).exists():
            write_private(ROOT / dst, read_text(ROOT / src), mode=0o600)
            ok(f"{dst} created from {src}.")
    migrate_sandbox_relay(ROOT / "mcp.json")
    migrate_missing_families(ROOT / "mcp.json")
    migrate_app_entries(ROOT / "mcp.json")


TOOLHOST_TOKEN_REF = "${file:user_db/.local_mcp_token}"


def _loopback(url: str) -> bool:
    from urllib.parse import urlsplit
    return (urlsplit(url).hostname or "").lower() in ("127.0.0.1", "localhost", "::1")


def migrate_sandbox_relay(path: Path) -> bool:
    """Sets the relay to the tool host (``relay: true``; the local token for loopback URLs only, never for a remote host) in an existing mcp.json."""
    if not path.exists():
        return False
    doc = read_json(path)
    if not doc:
        warn(f"{path.name} unreadable: relay to the tool host not set.")
        return False
    changed = False
    blocks = [doc[k] for k in ("sandboxHosts", "toolHosts") if isinstance(doc.get(k), dict) and doc[k]]
    if not blocks:
        doc["sandboxHosts"] = {"main": {"url": "http://127.0.0.1:8765"}}
        placement = doc.get("placement")
        doc["placement"] = {"strategy": "single", **(placement if isinstance(placement, dict) else {}), "host": "main"}
        blocks, changed = [doc["sandboxHosts"]], True
    for hosts in blocks:
        for spec in hosts.values():
            if not isinstance(spec, dict):
                continue
            if "relay" not in spec:
                spec["relay"] = True
                changed = True
            if not str(spec.get("token") or "").strip() and _loopback(str(spec.get("url") or "")):
                spec["token"] = TOOLHOST_TOKEN_REF
                changed = True
    if changed:
        write_json(path, doc)
        ok(f"{path.name}: relay to the tool host enabled (sandboxHosts › relay).")
    return changed


SYSTEMD_DIR = Path("/etc/systemd/system")


def _targets_appmcp(spec: Any) -> bool:
    xe = spec.get("x-elpis") if isinstance(spec, dict) else None
    url = spec.get("url") if isinstance(spec, dict) else None
    if not (isinstance(xe, dict) and xe.get("role") == "app" and isinstance(url, str)):
        return False
    from urllib.parse import urlsplit
    try:
        return _loopback(url) and urlsplit(url).port == APP_MCP_PORT
    except ValueError:
        return False


def migrate_app_entries(path: Path, write: bool = True) -> bool:
    """App tool families served in-process by the core: loopback URLs of the old appmcp service are removed, remote URLs kept."""
    doc = read_json(path) if path.exists() else {}
    servers = doc.get("mcpServers") if isinstance(doc.get("mcpServers"), dict) else doc.get("servers")
    if not isinstance(servers, dict):
        return False
    removed = [name for name, spec in servers.items() if _targets_appmcp(spec)]
    if not write:
        return bool(removed)
    for name in removed:
        spec = {k: v for k, v in servers[name].items() if k not in ("url", "headers")}
        servers[name] = {**spec, "type": "inprocess"}
    if removed:
        write_json(path, doc)
        ok(f"{path.name}: app tool families now served in-process by the core ({', '.join(removed)}).")
    if (SYSTEMD_DIR / "elpis-appmcp.service").exists():
        warn("Unit elpis-appmcp is still installed: 'sudo ./elpis service install' removes it.")
    return bool(removed)


def _declared_families(servers: Dict[str, Any], known: Sequence[str]) -> set:
    """Families decided by a built-in entry (toolhost or app, enabled or not); "all" covers every one, "-x" is a kept choice."""
    seen: set = set()
    for spec in servers.values():
        xe = spec.get("x-elpis") if isinstance(spec, dict) else None
        if not isinstance(xe, dict) or xe.get("role") not in ("toolhost", "app"):
            continue
        raw = xe.get("families")
        if isinstance(raw, str):
            tokens = [j.strip().lower() for j in raw.split(",")]
        elif isinstance(raw, list):
            tokens = [str(j).strip().lower() for j in raw]
        else:
            continue
        if "all" in tokens or (isinstance(raw, str) and not raw.strip()) or any(j.startswith("-") for j in tokens):
            seen |= set(known)
        seen |= {j for j in tokens if j and j != "all" and not j.startswith("-")}
    return seen


def _toolhost_template(servers: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Toolhost entry of a single family whose URL ends with that family (enabled one preferred): the model of the additions."""
    candidates = []
    for spec in servers.values():
        xe = spec.get("x-elpis") if isinstance(spec, dict) else None
        fams = xe.get("families") if isinstance(xe, dict) else None
        url = spec.get("url") if isinstance(spec, dict) else None
        if (isinstance(xe, dict) and xe.get("role") == "toolhost" and isinstance(fams, list) and len(fams) == 1
                and isinstance(url, str) and url.rstrip("/").endswith("/" + str(fams[0]))):
            candidates.append(spec)
    active = [c for c in candidates if c.get("enabled", True) is not False]
    return (active or candidates or [None])[0]


def migrate_missing_families(path: Path, write: bool = True) -> List[str]:
    """Adds the mcp.example.json entries whose tool family is missing, toolhost ones modeled on an existing toolhost entry (host, port, headers), the others as they are; nothing existing is modified."""
    example = read_json(ROOT / "mcp.example.json").get("mcpServers")
    doc = read_json(path) if path.exists() else {}
    key = "mcpServers" if isinstance(doc.get("mcpServers"), dict) else "servers"
    servers = doc.get(key)
    if not isinstance(servers, dict) or not isinstance(example, dict):
        return []
    known = [f for spec in example.values() for f in ((spec.get("x-elpis") or {}).get("families") or [])]
    declared = _declared_families(servers, known)
    template = _toolhost_template(servers)
    additions: Dict[str, Dict[str, Any]] = {}
    for name, spec in example.items():
        xe = spec.get("x-elpis") or {}
        fams = [f for f in (xe.get("families") or []) if isinstance(f, str)]
        if not fams or set(fams) <= declared:
            continue
        if name in servers:
            warn(f"{path.name}: {name} already exists without the {', '.join(fams)} family — entry not added.")
            continue
        entry = json.loads(json.dumps(spec))
        if xe.get("role") == "toolhost" and template is not None:
            xm = template["x-elpis"]
            base = {k: v for k, v in template.items() if k not in ("description", "enabled", "x-elpis", "url")}
            merged = {**json.loads(json.dumps(base)), **({"description": spec["description"]} if "description" in spec else {}),
                      "url": template["url"].rstrip("/")[: -len(str(xm["families"][0]))] + fams[0],
                      "x-elpis": {**{k: v for k, v in entry["x-elpis"].items() if k != "host"},
                                  **({"host": xm["host"]} if "host" in xm else {})}}
            entry = {**{k: merged[k] for k in spec if k in merged}, **{k: v for k, v in merged.items() if k not in spec}}
        additions[name] = entry
        declared |= set(fams)
    if not additions or not write:
        return [f for e in additions.values() for f in e["x-elpis"]["families"]]
    order = list(example)
    arranged: Dict[str, Any] = {}
    for name, spec in servers.items():
        arranged[name] = spec
        for following in order[order.index(name) + 1:] if name in order else []:
            if following in servers:
                break
            if following in additions:
                arranged[following] = additions.pop(following)
    arranged.update(additions)
    doc[key] = arranged
    write_json(path, doc)
    families = [f for name in arranged if name not in servers for f in arranged[name]["x-elpis"]["families"]]
    ok(f"{path.name}: tool families added from mcp.example.json ({', '.join(families)}).")
    return families


def step_admin(p: Prompter, a: argparse.Namespace) -> None:
    title("8/8  Administrator account")
    existing = admin_request({"action": "list"})["users"]
    user = pick(a.admin_user, "ELPIS_CFG_ADMIN_USER", None, "admin").strip() or "admin"
    pw = pick(a.admin_password, "ELPIS_CFG_ADMIN_PASSWORD", None, "")
    if existing:
        admins = [u["username"] for u in existing if int(u.get("is_admin") or 0) == 1]
        info(f"{len(existing)} existing account(s); administrator(s): {', '.join(admins) or 'none'}.")
        target = user if user in admins else (admins[0] if admins else "")
        reset = bool(pw) or (bool(target) and p.yes(f'Change the password of "{target}"?', False))
        if reset and target:
            pw = pw or p.secret(f'New password for "{target}"', confirm=True, min_len=8)
            if pw:
                admin_request({"action": "password", "username": target, "password": pw})
                ok(f'Password of "{target}" changed.')
        return
    user = p.ask("Administrator account name", user,
                 validate=_username_error, allow_empty=False)
    if not pw:
        pw = p.secret(f'Password for "{user}" (8 characters min., empty = generated)',
                      confirm=True, min_len=8)
    # Generated by the installation wizard: install.sh shows it at the end, on the terminal only.
    pre_generated = os.environ.get("ELPIS_CFG_ADMIN_PASSWORD_GENERATED") == "1"
    generated = not pw
    if generated:
        pw = secrets.token_urlsafe(12)
    admin_request({"action": "create", "username": user, "password": pw,
                   "must_change_pwd": generated or pre_generated})
    ok(f'Administrator account "{user}" created.')
    if generated:
        show_secret(f"    Initial password (change it at first sign-in): {pw}")
    elif pre_generated:
        info("Initial password: shown at the end of the installation (never logged).")


def show_secret(line: str) -> None:
    """A secret goes to the terminal, never to stdout (install.sh copies it into logs/install.log); without a terminal, to a 0600 file in user_db/."""
    try:
        with open("/dev/tty", "w", encoding="utf-8") as tty:
            tty.write(c("1", line) + "\n")
        print("    (secret shown on the terminal, not logged)")
    except OSError:
        path = USER_DB / "admin-initial-password.txt"
        write_private(path, line.strip() + "\n", mode=0o600)
        print(f"    (no terminal: secret written to {path}, readable only by its "
              f"owner; delete it after the first sign-in)")


def admin_request(request: Dict[str, Any]) -> Dict[str, Any]:
    """Core ``admin`` request; a refusal stops the configuration (exit code 1, config.json already written)."""
    res = core_json("admin", request)
    if not res.get("ok"):
        warn(f"Administrator account: {str(res.get('error')).rstrip('.')}. Fix it, then rerun ./elpis configure.")
        raise SystemExit(1)
    return res


def _username_error(v: str) -> Optional[str]:
    res = core_json("admin", {"action": "check", "username": v})
    return None if res.get("ok") else f"Name refused: {res.get('error')}"


def apply_cloud(cloud: Dict[str, str]) -> None:
    preset = core_json("connecteur", {"action": "preset", "provider": cloud["provider"]})
    if not preset.get("ok"):
        warn(f"Connector {cloud['provider']} not created: {str(preset.get('error')).rstrip('.')}.")
        return
    base = preset["base_url"]
    headers = ({"x-api-key": cloud["api_key"], "anthropic-version": "2023-06-01"}
               if preset["wire"] == "anthropic" else {"Authorization": f"Bearer {cloud['api_key']}"})
    probe_base = base[:-3] if base.endswith("/v1") else base
    models, err = list_models(probe_base, headers)
    if err:
        warn(f"{cloud['provider']}: model list unavailable ({err}) — check the key.")
    model = cloud.get("model") or (models[0] if models else "")
    res = core_json("connecteur", {"action": "save", "provider": cloud["provider"], "api_key": cloud["api_key"],
                                   "default_model": model, "models_json": json.dumps(models[:50]) if models else ""})
    if not res.get("ok"):
        warn(f"Connector {cloud['provider']} not saved: {res.get('error')} (Admin console → Connections).")
    elif res.get("created"):
        ok(f"Connector {cloud['provider']} created (shared) — model {model or '?'}.")
    else:
        ok(f"Connector {cloud['provider']} updated.")


def apply_https(https: Dict[str, Any]) -> None:
    mode = https["mode"]
    if mode == "off" or not shutil.which("caddy"):
        return
    if not writes_operator_files():
        warn("Caddy not configured under the console account: sudo deploy/caddy/install_caddy.sh (local certificate); "
             "Let's Encrypt: root installs the Caddyfile from deploy/caddy/Caddyfile.acme.template.")
        return
    if mode == "local":
        info("Certificate and Caddyfile of the front proxy (sudo)…")
        rc = subprocess.run(sudo_prefix() + [str(ROOT / "deploy/caddy/install_caddy.sh")]
                            + ([https["host"]] if https.get("host") else [])).returncode
        (ok if rc == 0 else warn)("Caddy configured." if rc == 0 else "install_caddy.sh failed.")
        return
    for err in (valid_domain(https["domain"]), valid_email(https["email"]) if https.get("email") else None):
        if err:
            warn(err)
            return
    tpl = (ROOT / "deploy/caddy/Caddyfile.acme.template").read_text(encoding="utf-8")
    tpl = tpl.replace("\t__EMAIL_LINE__\n", f"\temail {https['email']}\n" if https.get("email") else "")
    body = tpl.replace("__DOMAIN__", https["domain"])
    # The Caddyfile is drafted in a private temporary folder, never under user_db (other accounts write there) before root copies it.
    private_dir = tempfile.mkdtemp(prefix="elpis-caddy-")
    tmp = Path(private_dir) / "Caddyfile.acme"
    try:
        tmp.write_text(body, encoding="utf-8")
        info("Let's Encrypt Caddyfile (sudo)…")
        rc = 1
        for cmd in (["install", "-m", "0644", str(tmp), "/etc/caddy/Caddyfile.new"],
                    ["caddy", "validate", "--config", "/etc/caddy/Caddyfile.new", "--adapter", "caddyfile"],
                    ["mv", "-f", "/etc/caddy/Caddyfile.new", "/etc/caddy/Caddyfile"],
                    ["systemctl", "restart", "caddy"]):
            rc = subprocess.run(sudo_prefix() + cmd).returncode
            if rc != 0:
                break
    finally:
        shutil.rmtree(private_dir, ignore_errors=True)
    (ok if rc == 0 else warn)(f"Caddy: https://{https['domain']}/" if rc == 0 else "Caddy configuration failed.")


# config.json fields stashed apart, (section, name): names only, never their values.
STASHED_FIELDS = (("app", "session_secret"), ("app", "encryption_key"))


def remove_secrets(cfg: Dict[str, Any], values: Dict[str, str]) -> bool:
    """Removes the platform secrets from ``cfg``, the values the core would keep going into ``values``; a non-text or a session secret under 40 characters stays; true when ``cfg`` changed."""
    change = False
    for sec, key in STASHED_FIELDS:
        block = cfg.get(sec)
        if not isinstance(block, dict) or key not in block:
            continue
        name, value = f"{sec}.{key}", block[key]
        if not isinstance(value, str):
            warn(f"{name} in config.json is not text: left in place.")
            continue
        text = value.strip()
        weak = name == "app.session_secret" and text.lower() in WEAK_SESSION_SECRETS
        if text and not weak:
            if name == "app.session_secret" and len(text) < 40:
                warn(f"{name} left in config.json (under 40 characters: the core would replace a file that short): "
                     "replace it, or remove it for a fresh secret.")
                continue
            values[name] = text
        del block[key]
        change = True
    return change


def strip_backup_secrets(real: Path, keys: Optional[Sequence[str]] = None) -> None:
    """config.json.bak (the console's copy, next to the real file) without the platform secrets KEYS (all by default), owner only; best effort."""
    name = real.name
    dot = name.rfind(".")
    bak = real.with_name((name[:dot] if dot > 0 else name) + ".json.bak")
    if not bak.is_file():
        return
    doc = read_config_strict(bak)
    if doc is None:
        warn(f"{bak.name} is unreadable: left as is (remove it if it holds secrets).")
        return
    change = False
    for sec, key in STASHED_FIELDS:
        if keys is not None and f"{sec}.{key}" not in keys:
            continue
        if isinstance(doc.get(sec), dict) and key in doc[sec]:
            del doc[sec][key]
            change = True
    try:
        if change:
            write_private(bak, json.dumps(doc, indent=2, ensure_ascii=False) + "\n", mode=0o600)
    except OSError as e:
        warn(f"{bak.name} not rewritten ({e.strerror}): remove it.")


def remove_stashed(keys: Sequence[str]) -> int:
    """``--ranger-secrets --retirer KEY...`` (second pass), under the account that owns config.json: each KEY is removed from config.json and config.json.bak if its value is the one in the JSON object read on stdin (output of the first pass), empty or a sample; exit code 0: config.json without them, 1: a value changed (left) or write impossible, 2: usage, terminal or another account."""
    known = {f"{s}.{c}" for s, c in STASHED_FIELDS}
    if not keys or any(c not in known for c in keys):
        warn(f"--retirer: expected keys among {', '.join(sorted(known))}.")
        return 2
    if os.isatty(0):
        warn("--retirer reads the stashed values from standard input, never from a terminal.")
        return 2
    try:
        printed = json.loads(sys.stdin.buffer.read(1 << 20) or b"{}")
    except ValueError:
        printed = None
    if not isinstance(printed, dict):
        warn("--retirer: standard input does not hold the JSON object of the first pass.")
        return 2
    real = Path(os.path.realpath(CONFIG))
    if not real.exists():
        return 0
    if os.stat(real).st_uid != os.geteuid():
        warn("--ranger-secrets: run it under the account that owns config.json.")
        return 2
    cfg = read_config_strict(real)
    if cfg is None:
        warn("config.json is unreadable: secrets left in place.")
        return 1
    change = left_over = False
    for name in keys:
        sec, key = name.split(".", 1)
        block = cfg.get(sec)
        if not isinstance(block, dict) or key not in block or not isinstance(block[key], str):
            continue
        text = block[key].strip()
        if not text or (name == "app.session_secret" and text.lower() in WEAK_SESSION_SECRETS) or text == printed.get(name):
            del block[key]
            change = True
        elif not (name == "app.session_secret" and len(text) < 40):
            warn(f"{name} changed since it was stashed: left in config.json (rerun sudo ./elpis service install).")
            left_over = True
    try:
        if change:
            write_config(cfg)
    except OSError as e:
        warn(f"config.json not rewritten ({e.strerror}): secrets left in place.")
        return 1
    strip_backup_secrets(real, keys)
    return 1 if left_over else 0


def stash_secrets(output: Optional[str], keep: bool = False) -> int:
    """``--ranger-secrets --sortie FD|- [--garder]``, under the account that owns config.json: the platform secrets the core would keep go out as one JSON object on the descriptor (never a terminal), then (without --garder) are removed from config.json and config.json.bak; no other file; exit code 0: values out (and config.json without them), 1: config.json unreadable or output impossible, 2: usage, terminal or another account."""
    try:
        fd = 1 if output == "-" else int(output or "")
        terminal = os.isatty(fd)
    except (ValueError, OSError):
        warn("--ranger-secrets needs --sortie: an open descriptor or '-'.")
        return 2
    if terminal:
        warn("--sortie: secrets are never written to a terminal.")
        return 2
    real = Path(os.path.realpath(CONFIG))
    cfg: Optional[Dict[str, Any]] = None
    if real.exists():
        if os.stat(real).st_uid != os.geteuid():
            warn("--ranger-secrets: run it under the account that owns config.json.")
            return 2
        cfg = read_config_strict(real)
        if cfg is None:
            warn("config.json is unreadable: secrets left in place.")
            return 1
    values: Dict[str, str] = {}
    change = cfg is not None and remove_secrets(cfg, values)
    try:
        payload = (json.dumps(values) + "\n").encode("ascii")
        while payload:
            payload = payload[os.write(fd, payload):]
    except OSError as e:
        warn(f"--sortie not written ({e.strerror}): secrets left in config.json.")
        return 1
    if cfg is None or keep:
        return 0
    try:
        if change:
            write_config(cfg)
    except OSError as e:
        warn(f"config.json not rewritten ({e.strerror}): secrets left in place.")
        return 1
    strip_backup_secrets(real)
    return 0


def move_data_paths(old: str, new: str, folders: Sequence[str]) -> int:
    """``--move-data-paths OLD NEW FOLDER…``: paths of config.json under OLD/FOLDER rewritten under NEW/FOLDER, relative values of the settings read from the code (``app.context_config_path``, ``app.system_prompts.*``) that start with FOLDER made absolute under NEW, and relative data folder paths (``RETIRED_PATH_KEYS``) outside every FOLDER made absolute under OLD; code 0: written or nothing to change, 1: config.json unreadable or not written."""
    if not os.path.lexists(CONFIG):
        return 0
    cfg = read_config_strict(CONFIG)
    if cfg is None:
        warn("config.json is unreadable: data paths not rewritten.")
        return 1
    data_keys = {f".{sec}.{key}" for sec, key, _, _ in RETIRED_PATH_KEYS}

    def moved(v: Any, key: str) -> Any:
        if isinstance(v, dict):
            return {k: moved(x, f"{key}.{k}") for k, x in v.items()}
        if isinstance(v, list):
            return [moved(x, key) for x in v]
        if not isinstance(v, str):
            return v
        if key in data_keys and v and not v.startswith("/") and v.split("/", 1)[0] not in folders:
            return f"{old}/{v}"
        from_code = key == ".app.context_config_path" or key.startswith(".app.system_prompts.")
        rel = v[len(old) + 1:] if v.startswith(f"{old}/") else v if from_code else ""
        return f"{new}/{rel}" if rel.split("/", 1)[0] in folders else v

    rewritten = moved(cfg, "")
    if rewritten == cfg:
        return 0
    try:
        write_json(CONFIG, rewritten)
    except OSError as e:
        warn(f"config.json not rewritten ({e.strerror}): data paths left as they are.")
        return 1
    return 0


# Same list as RETIRED_PATH_KEYS (packages/config/src/config-file-schema.ts): section, key, variable, default; removed with it in 0.6.0.
RETIRED_PATH_KEYS = (
    ("app", "db_path", "APP_DB_PATH", "user_db/app.db"),
    ("app", "memory_dir", "APP_MEMORY_DIR", "user_db/memoire"),
    ("app", "sandbox_dir", "APP_SANDBOX_DIR", "user_sandboxes"),
    ("skills", "dir", "APP_SKILLS_DIR", "user_db/global_skills"),
    ("skills", "user_dir", "APP_USER_SKILLS_DIR", None),
    ("skins", "dir", "APP_SKINS_DIR", None),
    ("office_preview", "cache_dir", "APP_OFFICE_CACHE_DIR", None),
)


def migrate_data_paths() -> int:
    """Data folder paths taken out of config.json (``RETIRED_PATH_KEYS``): a key at its default, or whose variable .env already sets, removed; another value written to .env, then removed; kept (and still read) when .env cannot take it. Code 1: config.json or .env unreadable or not written."""
    if not os.path.lexists(CONFIG) or not config_writable():
        return 0
    cfg = read_config_strict(CONFIG)
    if cfg is None:
        warn("config.json is unreadable: folder paths not taken into .env.")
        return 1
    env = read_env_file()
    to_env: Dict[str, str] = {}
    changed = False
    for sec, key, var, default in RETIRED_PATH_KEYS:
        s = cfg.get(sec)
        if not isinstance(s, dict) or key not in s:
            continue
        v = s[key].strip() if isinstance(s[key], str) else ""
        custom = v != "" and v != default
        if custom and env.get(var, "") == "":
            if not writes_operator_files() or not re.fullmatch(r"[A-Za-z0-9._/+@-]+", v):
                warn(f"config.json: {sec}.{key} kept (read until 0.6.0): write {var}={v} in .env.")
                continue
            to_env[var] = v
        elif custom and env[var] != v:
            info(f"config.json: {sec}.{key} ({v}) removed: no effect, {var}={env[var]} in .env wins.")
        del s[key]
        changed = True
    if not changed:
        return 0
    try:
        if to_env:
            update_env_file(to_env)
            ok(".env: " + ", ".join(f"{k}={v}" for k, v in to_env.items()) + " (taken from config.json).")
        write_json(CONFIG, cfg)
    except OSError as e:
        warn(f"Folder paths not taken from config.json ({e.strerror}): read from config.json until 0.6.0.")
        return 1
    return 0


# =============================================================================
def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="./elpis configure", description=(
        "Configures Elpis interactively. Each option (or ELPIS_CFG_* variable) "
        "answers one question; with --yes, no question is asked."))
    g = ap.add_argument_group("general")
    g.add_argument("-y", "--yes", "--non-interactive", dest="yes", action="store_true",
                   help="no question: options, variables, current values, then defaults")
    g.add_argument("--interactive", action="store_true", help="ask the questions even without a terminal")
    g.add_argument("--force", action="store_true", help="start again from config.example.json and regenerate the secrets")
    g.add_argument("--answers", metavar="FILE",
                   help="answers of the wizard (deploy/wizard.py): no question")
    g.add_argument("--migrer-mcp", dest="migrate_mcp", action="store_true",
                   help="question-free migrations that follow the version: mcp.json (relay, missing tool families, app "
                        "tool families), folder paths taken from config.json into .env (./elpis start and upgrade)")
    g.add_argument("--verifier-mcp", dest="check_mcp", action="store_true",
                   help="exit code 1 if mcp.json still targets the old appmcp service (:8766) (./elpis doctor)")
    g.add_argument("--verifier-familles-mcp", dest="check_mcp_families", action="store_true",
                   help="exit code 1 if mcp.json lacks tool families of mcp.example.json (./elpis doctor)")
    g.add_argument("--check-db", action="store_true",
                   help="only tests the connection to the selected database, writes nothing")
    g.add_argument("--check-llm", action="store_true",
                   help="only probes the selected LLM server (GET /v1/models, key as Bearer), writes nothing (./elpis doctor)")
    g.add_argument("--ranger-secrets", dest="stash_secrets", action="store_true",
                   help="removes app.session_secret and app.encryption_key from config.json and "
                        "config.json.bak, values as JSON on --sortie (account that owns config.json); in two "
                        "passes: --sortie - --garder, then --retirer")
    g.add_argument("--sortie", dest="output", metavar="FD",
                   help='descriptor (or "-") where --ranger-secrets writes the values, never a terminal')
    g.add_argument("--garder", dest="keep", action="store_true",
                   help="first pass of --ranger-secrets: values output, config.json left as is")
    g.add_argument("--retirer", dest="remove", nargs="+", metavar="KEY",
                   help="second pass of --ranger-secrets: KEYs removed if their value is still the one in the "
                        "JSON object read on stdin")
    g.add_argument("--move-data-paths", nargs="+", metavar="PATH",
                   help="OLD NEW FOLDER…: paths of config.json under OLD/FOLDER rewritten under NEW "
                        "(move of the data folder)")
    g.add_argument("--conseils-moteur", dest="engine_advice", action="store_true",
                   help="shows the advised launch flags for vLLM and SGLang, writes nothing")
    g = ap.add_argument_group("interface")
    g.add_argument("--language", metavar="CODE",
                   help="interface language, a code of packages/i18n/languages.json (default for a new "
                        "configuration: en; otherwise the current one)")
    g = ap.add_argument_group("LLM")
    g.add_argument("--engine", help="llamacpp | vllm | sglang | generic (aliases: llama.cpp, openai, tgi, ollama…)")
    g.add_argument("--llm-url", help="server URL (e.g. http://127.0.0.1:8080; vLLM 8000, SGLang 30000)")
    g.add_argument("--llm-api-key", help="server API key (--api-key of vLLM or SGLang; empty = none; "
                                         "prefer ELPIS_CFG_LLM_API_KEY)")
    g.add_argument("--llm-model", help="default model")
    g.add_argument("--cloud-provider", help="|".join(CLOUD_PROVIDERS))
    g.add_argument("--cloud-api-key", help="API key (prefer ELPIS_CFG_CLOUD_API_KEY)")
    g.add_argument("--cloud-model", help="default model of the cloud provider")
    g = ap.add_argument_group("access")
    g.add_argument("--https", help="off | local | acme")
    g.add_argument("--no-https", dest="https", action="store_const", const="off")
    g.add_argument("--listen", choices=("local", "lan"),
                   help="direct HTTP: local (127.0.0.1, default) | lan (0.0.0.0)")
    g.add_argument("--public-host", help="host name or IP to reach Elpis")
    g.add_argument("--domain", help="public domain (HTTPS acme)")
    g.add_argument("--acme-email", help="Let's Encrypt email")
    g.add_argument("--ca-file", help="trusted authorities for outgoing HTTPS (internal PKI): system (default), "
                                     "a PEM file, or none — SSL_CERT_FILE in .env")
    g = ap.add_argument_group("sandbox and voice")
    g.add_argument("--sandbox-image")
    g.add_argument("--sandbox-memory", help="MB per sandbox")
    g.add_argument("--voice", help="on | off")
    g.add_argument("--stt-url")
    g.add_argument("--tts-url")
    g = ap.add_argument_group("database")
    g.add_argument("--db", help="sqlite | postgres | external")
    g.add_argument("--db-host")
    g.add_argument("--db-port")
    g.add_argument("--db-name")
    g.add_argument("--db-user")
    g.add_argument("--db-tls", help="off | require | verify")
    g.add_argument("--db-transfer", help="on | off: copy the existing SQLite data")
    g = ap.add_argument_group("administrator")
    g.add_argument("--admin-user")
    g.add_argument("--admin-password", help="prefer ELPIS_CFG_ADMIN_PASSWORD")
    return ap


def load_answers(path: str) -> Tuple[List[str], Dict[str, str]]:
    """Answers of the wizard (``deploy/wizard.py``): options and secrets."""
    data = json.loads(sys.stdin.read() if path == "-" else Path(path).read_text(encoding="utf-8"))
    conf = data.get("configure") or {}
    return [str(x) for x in conf.get("argv") or []], {str(k): str(v) for k, v in (conf.get("env") or {}).items()}


def check_db(a: argparse.Namespace) -> int:
    """``--check-db``: tests the selected database, writes nothing; the last line printed sums up the result (install.sh reads it)."""
    choice = str(a.db or os.environ.get("ELPIS_CFG_DB") or "sqlite").lower()
    if choice in DB_RETIRED:
        print(DB_RETIRED_HELP)
        return 2
    choice = {"postgresql": "postgres", "pg": "postgres", "postgres-local": "postgres"}.get(choice, choice)
    if choice not in DB_PORTS:
        print("SQLite: nothing to test.")
        return 0
    stored = read_secret(DB_PASSWORD_FILE)
    target = {"backend": choice,
              "host": pick(a.db_host, "ELPIS_CFG_DB_HOST", None, "127.0.0.1"),
              "port": int(pick(a.db_port, "ELPIS_CFG_DB_PORT", None, DB_PORTS[choice])),
              "name": pick(a.db_name, "ELPIS_CFG_DB_NAME", None, "elpis"),
              "user": pick(a.db_user, "ELPIS_CFG_DB_USER", None, "elpis"),
              "tls": pick(a.db_tls, "ELPIS_CFG_DB_TLS", None, "off"),
              "password": os.environ.get("ELPIS_CFG_DB_PASSWORD") or stored,
              "timeout": 30.0, "schema": None}
    res = _db_check(target)
    if res.get("ok"):
        state = "empty database" if res.get("empty") else f"{res.get('tables')} tables"
        print(f"{res.get('version')} reachable — {state} ({_db_url(target)})")
        return 0
    print(f"cannot connect to {_db_url(target)}: {res.get('error')}")
    return 1


def llm_target(a: argparse.Namespace) -> Tuple[str, str, str]:
    """(type, base, key) selected: options, ``ELPIS_CFG_*`` variables, else config.json."""
    llama = read_json(CONFIG).get("llama") or {}
    engine = canon_engine(pick(a.engine, "ELPIS_CFG_ENGINE", llama.get("engine"), "llamacpp"))
    base = norm_base(pick(a.llm_url, "ELPIS_CFG_LLM_URL", llm_base(llama), ""))
    return engine, base, pick(a.llm_api_key, "ELPIS_CFG_LLM_API_KEY", llama.get("api_key"), "").strip()


def check_llm(a: argparse.Namespace) -> int:
    """``--check-llm``: one line without secrets; exit code 1 if the server does not respond or refuses the key."""
    engine, base, key = llm_target(a)
    where = f"{engine_name(engine)} at {base}"
    sent = ", API key sent" if key else ""
    models, err = list_models(base, llm_headers(key))
    if models:
        shown = ", ".join(models[:3]) + ("…" if len(models) > 3 else "")
        print(f"{where}: {len(models)} model(s) ({shown}){sent}")
        return 0
    if err == "no model listed" or (not err.startswith("API key") and not http_json(
            base + "/health", llm_headers(key), timeout=5)[1]):
        print(f"{where}: reachable, /v1/models: {err or 'empty response'}{sent}")
        return 0
    hint = " — set llama.api_key to the value of the server's --api-key" if err.startswith("API key") else ""
    print(f"{where}: {err}{hint}")
    return 1


def show_engine_advice(a: argparse.Namespace) -> int:
    """``--conseils-moteur``: advised launch flags of the selected type (nothing for llama.cpp and generic)."""
    engine, _base, key = llm_target(a)
    for line in launch_advice(engine, bool(key or os.environ.get("LLAMA_API_KEY"))):
        print(line)
    return 0


def main(argv: Optional[Sequence[str]] = None) -> int:
    """Runs the steps in order: files (config.json, tokens, mcp.json) are written before the core is called, so the database steps come last, the SQLite copy before the administrator account (the core would create the schema in the empty target)."""
    argv = list(sys.argv[1:] if argv is None else argv)
    a = build_parser().parse_args(argv)
    if a.answers:
        extra, secrets_env = load_answers(a.answers)
        os.environ.update(secrets_env)
        a = build_parser().parse_args(extra + argv)
    if a.migrate_mcp or a.check_mcp or a.check_mcp_families:
        path = ROOT / "mcp.json"
        if a.check_mcp:
            return 1 if migrate_app_entries(path, write=False) else 0
        if a.check_mcp_families:
            missing = migrate_missing_families(path, write=False)
            if missing:
                print(f"tool families missing from mcp.json: {', '.join(missing)}")
            return 1 if missing else 0
        migrate_sandbox_relay(path)
        migrate_missing_families(path)
        migrate_app_entries(path)
        return migrate_data_paths()
    if a.stash_secrets:
        return remove_stashed(a.remove) if a.remove is not None else stash_secrets(a.output, a.keep)
    if a.move_data_paths:
        old, new, *folders = a.move_data_paths
        return move_data_paths(old, new, folders)
    if a.check_llm:
        return check_llm(a)
    if a.engine_advice:
        return show_engine_advice(a)
    refuse_retired_db()
    if a.check_db:
        os.chdir(ROOT)
        return check_db(a)
    if not config_writable():
        warn("config.json belongs to the console (one account per service): run sudo ./elpis configure (the wizard "
             "runs under the console account, which writes it).")
        return 2
    requested_language(a)  # an unknown code stops here, before anything is written
    try:
        sys.stdout.reconfigure(line_buffering=True)
    except (AttributeError, OSError, ValueError) as e:  # stdout replaced by a stream without reconfigure()
        log.debug("[configure] stdout line buffering not set: %s", e)
    for k in ("voice", "db_transfer"):
        v = getattr(a, k)
        if v is not None:
            setattr(a, k, "1" if as_bool(v) or v == "on" else "0")
    interactive = (a.interactive or sys.stdin.isatty()) and not a.yes
    p = Prompter(interactive)
    os.chdir(ROOT)
    migrate_data_paths()
    if not ENV_FILE.exists():
        update_env_file({})

    if CONFIG.exists() and not a.force:
        loaded = read_config_strict(CONFIG)
        if loaded is None:
            warn("config.json is unreadable (invalid or empty JSON): nothing was rewritten. Fix it, or rerun with "
                 "--force (the old file is kept as config.json.bak).")
            return 1
        cfg = loaded
        fresh = False
        info("Existing config.json: the current values are offered as defaults.")
    else:
        fresh = True
        previous: Optional[Dict[str, Any]] = None
        if CONFIG.exists():
            real = Path(_root_target(CONFIG)[0]) if os.geteuid() == 0 else Path(os.path.realpath(CONFIG)).parent
            write_private(real / "config.json.bak", read_text(CONFIG), mode=0o600)
            info("Previous configuration saved to config.json.bak.")
            previous = read_config_strict(CONFIG)
            if previous is None:
                warn("Previous configuration unreadable: the retention and freeze of the security log "
                     "are not carried over (the marker in its folder keeps them for the purge).")
        cfg = read_json(ROOT / "config.example.json")
        audit = audit_settings_of(previous)
        if audit is not None:
            cfg.setdefault("security", {})["audit"] = audit
    env = read_env_file()

    if interactive:
        print(c("1", "\nElpis configuration — Enter keeps the value in brackets.\n"))
    step_language(p, a, cfg, fresh)
    step_llm(p, a, cfg)
    cloud = step_cloud(p, a)
    https = step_access(p, a, cfg, env)
    step_ca(a, env)
    step_sandbox(p, a, cfg)
    step_voice(p, a, cfg)
    transfer = step_database(p, a, cfg)
    step_secrets(cfg, a.force)

    write_config(cfg, a.force)
    ok(f"config.json written ({mode_of(CONFIG)}).")
    if transfer and not apply_db_transfer(transfer):
        keep_sqlite_after_failed_transfer(cfg)

    step_admin(p, a)
    if cloud:
        apply_cloud(cloud)
    apply_https(https)
    print()
    ok("Configuration complete.")
    if port_in_use(8001) or port_in_use(8002):
        info("Elpis is already running: restart it to apply (./elpis restart, "
             "or sudo systemctl restart elpis.target).")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print()
        warn("Interrupted: nothing was written for the current step.")
        sys.exit(130)
    except PermissionError as e:
        warn(f"{e.filename or ''}: {e.strerror}: stopped, nothing is written through this path (check it).")
        sys.exit(1)
