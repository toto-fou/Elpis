#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# desktop-agent — LINUX installer.
#   • offline if wheels are embedded (wheels/linux/), otherwise online;
#   • offers auto-start "at logon" (systemd USER service — a system service would
#     not see the screen).
# Run it INSIDE the graphical session of the target machine. python3 required.
#
# Non-interactive (piped): honors DESKTOP_SERVICE=1 to install the service.
set -euo pipefail
cd "$(dirname "$0")"
HERE="$(pwd)"

command -v python3 >/dev/null || { echo "python3 is missing (e.g. sudo apt install -y python3 python3-venv)"; exit 1; }

echo "→ Python environment (venv) ..."
python3 -m venv .venv
# shellcheck disable=SC1091
. .venv/bin/activate
python -m pip install --quiet --upgrade pip 2>/dev/null || true

# pyautogui is installed WITHOUT its dependencies (--no-deps): it declares mouseinfo
# and pymsgbox (GPL-3.0, optional imports) and python3-Xlib (GPL-2.0). Its useful
# dependencies are installed explicitly (python-xlib LGPL, the rest MIT/BSD).
# PyGObject (native build) is left out: AT-SPI comes from the system packages.
grep -vi '^PyGObject' requirements-linux.txt > .requirements-pip.tmp
if ls wheels/linux/*.whl >/dev/null 2>&1; then
    echo "→ OFFLINE installation from wheels/linux ..."
    { python -m pip install --quiet --no-index --find-links wheels/linux -r .requirements-pip.tmp \
      && python -m pip install --quiet --no-index --find-links wheels/linux --no-deps -r requirements-linux-nodeps.txt; } \
        || echo "[!] some offline dependencies are missing → the agent will run in degraded mode (observe only)"
else
    echo "→ ONLINE installation (no embedded wheel — run fetch_offline_deps.sh on the server for offline use) ..."
    { python -m pip install --quiet -r .requirements-pip.tmp \
      && python -m pip install --quiet --no-deps -r requirements-linux-nodeps.txt; } || true
fi
rm -f .requirements-pip.tmp
# Accessibility tree (optional): SYSTEM package, not pip.
python -c "import gi" 2>/dev/null || echo "[i] AT-SPI is missing (a11y is optional) → sudo apt install -y python3-gi gir1.2-atspi-2.0"

PORT="${DESKTOP_AGENT_PORT:-8765}"

# -- Token shared with Elpis: generated if missing (file read by server.py), never overwritten --
TOKEN_FILE="$HERE/agent_token.txt"
# A token given at install time is written to the file: the systemd unit does not pass the environment on.
if [ -n "${DESKTOP_AGENT_TOKEN:-}" ]; then
    ( umask 077; printf '%s\n' "$DESKTOP_AGENT_TOKEN" > "$TOKEN_FILE" )
elif [ "${DESKTOP_AGENT_INSECURE:-}" != "1" ] && [ ! -s "$TOKEN_FILE" ]; then
    ( umask 077; python -c "import secrets; print(secrets.token_hex(32))" > "$TOKEN_FILE" )
fi
SVC_ENV=""
[ "${DESKTOP_AGENT_INSECURE:-}" = "1" ] && SVC_ENV="Environment=DESKTOP_AGENT_INSECURE=1"
if [ -s "$TOKEN_FILE" ]; then
    echo "[✓] Agent token (enter it in Elpis): $(cat "$TOKEN_FILE")"
fi

# -- Auto-start (graphical session): systemd USER service --
SVC="${DESKTOP_SERVICE:-}"
if [ -z "$SVC" ] && [ -t 0 ]; then
    read -r -p "Start the agent automatically at logon? [y/N] " ans
    case "$ans" in [oOyY]*) SVC=1 ;; *) SVC=0 ;; esac
fi
if [ "${SVC:-0}" = "1" ]; then
    UDIR="$HOME/.config/systemd/user"
    mkdir -p "$UDIR"
    cat > "$UDIR/desktop-agent.service" <<EOF
[Unit]
Description=desktop-agent (control agent)
After=graphical-session.target

[Service]
ExecStart=$HERE/.venv/bin/python $HERE/server.py
Environment=DESKTOP_AGENT_PORT=$PORT
$SVC_ENV
# DISPLAY is required to drive the GUI (X11). Adjust if your session differs.
Environment=DISPLAY=:0
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
EOF
    loginctl enable-linger "$USER" 2>/dev/null || true
    systemctl --user daemon-reload 2>/dev/null || true
    if systemctl --user enable --now desktop-agent.service 2>/dev/null; then
        echo "[✓] User service enabled (auto-start). Logs: journalctl --user -u desktop-agent -f"
        exit 0
    fi
    echo "[!] systemd --user is not available → starting directly."
fi

echo "[✓] Installed. Starting the agent (Ctrl-C to stop)…"
exec python server.py
