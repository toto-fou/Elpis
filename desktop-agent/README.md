# desktop-agent

A tiny cross-platform **control-agent** the chatbot drives over HTTP to *see* and
*act* on a desktop or VM. Pair it with a detection endpoint (the "annotation
model") and the chatbot's **Desktop** (`desktop_*`) tools.

- **Windows** — element tree via `pywinauto` (UI Automation), input via `pyautogui`.
- **Linux** — element tree via **AT-SPI** (`pyatspi`/PyGObject), input via `pyautogui`
  (X11) or `ydotool` (Wayland), screenshots via `mss`/`grim`.

It runs **on the target machine** and binds `0.0.0.0`. It is a full remote-control
surface (commands, input), so it is protected by a **shared token** and meant
for a trusted **local network** only: don't expose it to untrusted networks.

## Token (authentication)
Every request except `GET /health` must carry `Authorization: Bearer <token>`
(compared in constant time → `401` otherwise). The agent also refuses any request
with an `Origin` header (`403`, i.e. a web page in a browser) and any `POST`/`PUT`
whose `Content-Type` is not `application/json` (`415`).

- The token is read from `DESKTOP_AGENT_TOKEN`, else from `agent_token.txt` next to
  `server.py`. `install_agent.sh` and `run.ps1` generate that file on first run if
  both are missing, and print the token (`install_agent.ps1` prints it again).
- A `DESKTOP_AGENT_TOKEN` set at install time is written to `agent_token.txt` (the
  systemd unit and the Windows task do not forward the environment).
- **Updating without reinstalling.** If no token is configured and `agent_token.txt`
  does not exist, the agent generates it (mode 0600, next to `server.py`), logs the
  token once (`journalctl --user -u desktop-agent`) and starts requiring it: enter
  it on the Elpis side. Re-running `install_agent.sh` / `install_agent.ps1` prints it too.
- `DESKTOP_AGENT_INSECURE=1` starts without authentication (a warning is logged; any
  host of the network can then control the machine). Discouraged. Set at install
  time, it is written into the systemd unit (`Environment=`) or the Windows task.
- Elpis side: give the same token to the toolhost, either per machine (`agent_token`
  next to `agent_url` in `desktop.targets`, when supported) or through the
  `DESKTOP_AGENT_TOKEN` environment variable of the toolhost process.

## Install

### Linux
```bash
cd desktop-agent
bash install_agent.sh        # venv + deps (OFFLINE if wheels are bundled) + auto-start choice
# accessibility tree (recommended): system packages
sudo apt install -y python3-gi gir1.2-atspi-2.0 at-spi2-core   # Debian/Ubuntu
gsettings set org.gnome.desktop.interface toolkit-accessibility true
# Wayland only: sudo apt install -y grim ydotool && sudo systemctl enable --now ydotoold
```

### Windows (in the logged-in interactive session)
**Fully offline & self-contained** when the bundle was produced with `fetch_offline_deps.sh`
(embeds a relocatable Python + all wheels). Just:
```
double-click  run.bat
```
First launch (no internet): extracts the embedded Python (`python-win\`), creates a **real
venv** (`.venv`), installs the bundled wheels (`wheels\windows\`) — then runs. Next launches
relaunch instantly. For auto-start at logon, run `install_agent.ps1` once (registers a
scheduled task → `run.ps1 -Background`).

## Env
| var | default | meaning |
|-----|---------|---------|
| `DESKTOP_AGENT_HOST` | `0.0.0.0` | bind host |
| `DESKTOP_AGENT_PORT` | `8765`    | bind port |
| `DESKTOP_AGENT_TOKEN` | — (or `agent_token.txt`) | shared bearer token, required unless insecure mode |
| `DESKTOP_AGENT_INSECURE` | unset | `1` = start without a token (trusted network only) |
| `DESKTOP_AGENT_QUEUE_MAX` | `4` | UIA worker queue depth; beyond it, new UIA calls get `503` (agent busy) instead of piling up |
| `DESKTOP_AGENT_HUNG_AFTER_SEC` | `60` | if the current UIA op has run longer than this, new UIA calls fail fast with `503` |
| `DESKTOP_AGENT_OP_TIMEOUT_SEC` | `120` | server-side wait cap per UIA op (`/wait_*` and `/launch` use `timeout_ms + 10s`) |
| `DESKTOP_AGENT_EXIT_ON_HANG_SEC` | `0` (off) | if set, the agent process `exit(1)`s when an op stays stuck this long — see the warning below |

**UIA worker & hangs.** All UI Automation endpoints run on a single dedicated worker thread (serialized,
MTA-safe). This keeps `/health`, `/screenshot` and `/windows` responsive **even if a UIA op hangs** (an
unresponsive target app can block a UIA call for a long time). While an op is stuck, further UIA calls return
`503` (`agent busy: …`); `GET /health` reports `worker: {busy, op, busy_for_s, queue}` so you can see what's
wedged. It never carries the text of an error: the cause is in the agent's log. A Python thread stuck inside a
COM call **cannot be killed** — the fix is to **restart the agent** (`run.bat` on Windows). The auto-start
task only launches the agent _at log on_, so it will **not** revive a process that died mid-session; that is
why `DESKTOP_AGENT_EXIT_ON_HANG_SEC` is **off by default** (enabling it without a supervisor that relaunches
would leave the VM with no agent).

Then in the chatbot: **Admin console › Assistant › Controlled machines** add a
target `{ name, os, agent_url: http://<vm-ip>:8765 }`. Verify with
`desktop_session(action="ping", target="<name>")`.

## HTTP API
`GET /health` · `POST /screenshot` · `POST /ui_tree {max_nodes}` (nodes carry
`auto_id`; a window node carries its interaction state) ·
`POST /click {x,y,button,clicks}` · `POST /type {text}` · `POST /key {keys}` ·
`POST /scroll {x,y,dy}` · `POST /move {x,y}` · `POST /drag {x1,y1,x2,y2}`.

**Semantic (UI Automation, more reliable — Windows):**
`POST /invoke {auto_id,name,control_type,x,y}` (InvokePattern → click_input →
coords fallback) · `POST /set_value {auto_id,text}` (ValuePattern) ·
`POST /element {action,auto_id,…}` (toggle, check, select, expand, scroll into view…) ·
`POST /launch {target,args,timeout_ms}` (ShellExecute + **WaitForInputIdle**) ·
`POST /wait_window {title_re|auto_id|class_name,ready,timeout_ms}` (waits for
**ReadyForUserInteraction**).

**Windows, clipboard, commands:**
`GET /windows` · `POST /window_action {action,hwnd}` ·
`POST /clipboard_get` · `POST /clipboard_set {text}` ·
`POST /run_command {command,shell,cwd,timeout_ms}` (PowerShell on Windows, bash on Linux).

Coordinates are native screen pixels. Unsupported ops (e.g. Wayland input
blocked, or AT-SPI lacking a pattern) return `501`.

## Offline (air-gapped) install
Run **once, on the SERVER (with internet)**: `bash fetch_offline_deps.sh` → it bundles into
the agent:
- **Windows**: a **relocatable full CPython** (`python-build-standalone`, with `venv`+`pip`)
  in `python-win/`, and **all** `cp311/win_amd64` wheels in `wheels/windows/` — including
  `pyautogui` & its permissive dependencies (no published wheels → built here as universal
  `py3-none-any`). `pyautogui` is installed with `--no-deps` (`requirements-*-nodeps.txt`):
  its GPL-3.0 dependencies `mouseinfo` and `pymsgbox` are optional imports (only
  `alert/confirm/prompt/password` and `mouseInfo()` need them, the agent uses none) and are
  never built nor installed. On Linux, `python-xlib` (LGPL) replaces `python3-Xlib` (GPL-2.0).
  The script **verifies the transitive closure** (Windows markers) and fails if anything is
  missing, so the shipped bundle is guaranteed to install with **NO internet**.
- **Linux** (best-effort): `cp311` manylinux wheels in `wheels/linux/`; AT-SPI stays a system
  package and `python3` is the host's.

On the target, **`run.bat`** does everything offline at first launch (extract Python → create
`.venv` → `pip install --no-index --find-links wheels\windows`) then runs; later launches are
instant. Overrides: `DESKTOP_PYVER`, `DESKTOP_PBS_TAG`, `DESKTOP_PBS_PYFULL`, `DESKTOP_PBS_URL`.

> The bundled venv is created **on the target** at first run (correct paths). If you later
> **move** the agent folder, delete `.venv` and run `run.bat` again to rebuild it.

## Auto-start (proposed by `install_agent.*`)
Runs in the **graphical session** (the only place GUI control works):
- **Windows** = scheduled task "at log on" (`schtasks /SC ONLOGON`).
- **Linux** = systemd **user** service (`~/.config/systemd/user/`, + lingering).
Non-interactive (piped) install: pass `DESKTOP_SERVICE=1` to enable it.
A *Windows service* / *systemd system service* can't drive the GUI (session-0 / no display).

## Notes
- Windows: must run in the **interactive** session — a Session-0 service sees a black screen.
- Wayland: synthetic input is often restricted; `/health` reports the live input impl. If it's `none`, the chatbot can still *observe* (screenshot + detection) but not *act*.
