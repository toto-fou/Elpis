#!/bin/bash
# SPDX-License-Identifier: MIT
# =====================================================================
#  install_tts.sh — installs the Elpis speech synthesis service.
#
#    sudo bash deploy/voice/tts/install_tts.sh [VOICE]
#
#  What the machine needs: python3.11+ and Internet access for pip and the
#  voice (otherwise drop the wheels/ folder and the voice in by hand).
#
#  No sound card is required: the service plays nothing, it returns WAV.
#
#  ELPIS_VOICE_HOST: listen address (default 127.0.0.1, Elpis on this
#  machine; private IP or 0.0.0.0 if Elpis runs elsewhere).
# =====================================================================
set -euo pipefail

DEST="${DEST:-/opt/elpis-voice}"
VOICE="${1:-fr_FR-siwis-medium}"
SRC="$(cd "$(dirname "$0")" && pwd)"

echo "--- Service user ---"
id -u elpis >/dev/null 2>&1 || useradd --system --home "$DEST" --shell /usr/sbin/nologin elpis
mkdir -p "$DEST/voices" "$DEST/tts"

echo "--- Service code ---"
install -m 0644 "$SRC/tts_service.py"  "$DEST/tts/tts_service.py"
install -m 0644 "$SRC/requirements.txt" "$DEST/tts/requirements.txt"

echo "--- Python environment ---"
if [ ! -x "$DEST/tts/venv/bin/python" ]; then
    python3 -m venv "$DEST/tts/venv"
fi
if [ -d "$SRC/wheels" ]; then
    "$DEST/tts/venv/bin/pip" install --no-index --find-links "$SRC/wheels" -r "$DEST/tts/requirements.txt"
else
    "$DEST/tts/venv/bin/pip" install --upgrade pip
    "$DEST/tts/venv/bin/pip" install -r "$DEST/tts/requirements.txt"
fi

echo "--- Voice ---"
DEST="$DEST" bash "$SRC/fetch_voices.sh" "$VOICE"

echo "--- Service token ---"
if [ ! -s "$DEST/tts/token.env" ]; then
    ( umask 077; printf 'ELPIS_TTS_TOKEN=%s\n' \
        "$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')" > "$DEST/tts/token.env" )
    echo "  token generated: $DEST/tts/token.env"
    echo "  Copy it into the Elpis admin console (Models & services > Voice > Synthesis > Token)."
    echo "  Leave the field empty on the Elpis side if you prefer a service open on the LAN:"
    echo "  in that case, delete $DEST/tts/token.env and restart the service."
fi

echo "--- systemd unit ---"
sed -e "s#/opt/elpis-voice#$DEST#g" \
    -e "s#__VOICE__#$VOICE#g" \
    -e "s#^Environment=ELPIS_TTS_HOST=.*#Environment=ELPIS_TTS_HOST=${ELPIS_VOICE_HOST:-127.0.0.1}#" \
    "$SRC/elpis-tts.service" > /etc/systemd/system/elpis-tts.service
systemctl daemon-reload

chown -R elpis:elpis "$DEST"

echo
echo "Installed. Start with:"
echo "    sudo systemctl enable --now elpis-tts"
echo "    curl -s http://localhost:8091/health"
