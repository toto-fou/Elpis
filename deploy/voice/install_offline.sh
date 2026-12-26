#!/bin/bash
# SPDX-License-Identifier: MIT
# =====================================================================
#  install_offline.sh — installs BOTH voice services from the vendored
#  bundle, with NO network access.
#
#    sudo bash deploy/voice/install_offline.sh [DEST]
#
#  DEST: /opt/elpis-voice by default.
#
#  The bundle (deploy/voice/offline/) is produced on a connected machine by
#  fetch_offline.sh, then carried by COPY of the deploy/voice/ folder.
#
#  What the target needs: systemd. Python3 too, at the same x.y as the
#  preparation machine; if it is missing (or its venv module is, a common case
#  on Debian), the bundle carries the .deb files to install it.
#  No compiler, no online pip, no curl, no network access.
#
#  Options:
#    --no-stt / --no-tts   install only one of the two services
#    --model <name>        pick the model when the bundle carries several
#                          (default: the smallest, which runs everywhere)
#    --voice <name>        default Piper voice of the service
#                          (default: fr_FR-siwis-medium, the one of config.json)
#    --skip-verify         do not verify the MANIFEST sha256 checksums
#    --lan                 listen on the network (0.0.0.0): Elpis runs on
#                          ANOTHER machine. Default: 127.0.0.1 (Elpis here).
#                          ELPIS_VOICE_HOST=<private IP> for one interface.
# =====================================================================
set -euo pipefail

DEST="/opt/elpis-voice"
WITH_STT=1
WITH_TTS=1
VERIFY=1
WANTED_MODEL=""
WANTED_VOICE=""
while [ $# -gt 0 ]; do
    case "$1" in
        --no-stt) WITH_STT=0; shift ;;
        --no-tts) WITH_TTS=0; shift ;;
        --skip-verify) VERIFY=0; shift ;;
        --lan) ELPIS_VOICE_HOST=0.0.0.0; shift ;;
        --model) WANTED_MODEL="$2"; shift 2 ;;
        --voice) WANTED_VOICE="$2"; shift 2 ;;
        -h|--help) sed -n '2,29p' "$0"; exit 0 ;;
        -*) echo "Unknown option: $1" >&2; exit 2 ;;
        *) DEST="$1"; shift ;;
    esac
done

LISTEN="${ELPIS_VOICE_HOST:-127.0.0.1}"
HERE="$(cd "$(dirname "$0")" && pwd)"
BUNDLE="$HERE/offline"

if [ ! -d "$BUNDLE" ]; then
    echo "Offline bundle missing: $BUNDLE" >&2
    echo "On a CONNECTED machine: bash deploy/voice/fetch_offline.sh" >&2
    echo "then carry the deploy/voice/ folder by copy." >&2
    exit 1
fi

echo "--- Checking the bundle ---"
if [ "$VERIFY" = "1" ] && [ -s "$BUNDLE/MANIFEST.txt" ]; then
    # The MANIFEST holds the sha256 sums: a truncated copy (USB stick pulled too
    # early, interrupted rsync) would otherwise give a service that starts, then
    # dies on an unreadable model several minutes later.
    if ( cd "$BUNDLE" && grep -v '^#' MANIFEST.txt | grep -v '^$' | sha256sum -c --quiet - ); then
        echo "  checksums match"
    else
        echo "  CHECKSUM MISMATCH — the bundle copy is incomplete or damaged." >&2
        echo "  Copy deploy/voice/ again from the preparation machine." >&2
        exit 1
    fi
else
    echo "  (check skipped)"
fi

echo "--- Service user ---"
id -u elpis >/dev/null 2>&1 || useradd --system --home "$DEST" --shell /usr/sbin/nologin elpis
mkdir -p "$DEST/bin" "$DEST/models" "$DEST/voices" "$DEST/tts"

# ── Recognition ──────────────────────────────────────────────────────────────
if [ "$WITH_STT" = "1" ]; then
    echo "--- Recognition ---"
    if [ ! -x "$BUNDLE/bin/whisper-server" ]; then
        echo "  binary missing from the bundle — rerun fetch_offline.sh" >&2
        exit 1
    fi
    cp -a "$BUNDLE/bin/." "$DEST/bin/"
    chmod 0755 "$DEST/bin/whisper-server"

    # The binary was compiled ELSEWHERE: check that it runs HERE before declaring
    # the installation done. An older glibc on the target would otherwise only show
    # at the first service start, with no clear message.
    if ! LD_LIBRARY_PATH="$DEST/bin" "$DEST/bin/whisper-server" --help >/dev/null 2>&1; then
        echo "  the vendored binary does not start on this machine."
        if command -v cmake >/dev/null 2>&1 && [ -d "$BUNDLE/src/whisper.cpp" ]; then
            echo "  rebuilding from the vendored source ..."
            cmake -S "$BUNDLE/src/whisper.cpp" -B "$DEST/build" \
                  -DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON
            cmake --build "$DEST/build" --config Release -j "$(nproc)"
            for c in "$DEST/build/bin/whisper-server" "$DEST/build/bin/server"; do
                [ -x "$c" ] && install -m 0755 "$c" "$DEST/bin/whisper-server" && break
            done
            find "$DEST/build" \( -name 'libggml*.so*' -o -name 'libwhisper*.so*' \) \
                 -exec install -m 0644 {} "$DEST/bin/" \; || echo "[warn] GPU libraries not copied: the binary will fall back to CPU." >&2
            LD_LIBRARY_PATH="$DEST/bin" "$DEST/bin/whisper-server" --help >/dev/null 2>&1 \
                || { echo "  failed: the rebuilt binary does not start either." >&2; exit 1; }
            echo "  rebuilt on site"
        else
            echo "  neither cmake nor the vendored source: rebuild the bundle on a machine" >&2
            echo "  of the same distribution as this one (see the warning in fetch_offline.sh)." >&2
            exit 1
        fi
    else
        echo "  vendored binary works"
    fi

    cp -a "$BUNDLE/models/." "$DEST/models/" || echo "[warn] copying the bundle models failed." >&2
    if [ -n "$WANTED_MODEL" ]; then
        MODEL="$DEST/models/ggml-${WANTED_MODEL}.bin"
        [ -s "$MODEL" ] || { echo "  model missing from the bundle: $WANTED_MODEL" >&2
                             echo "  present: $(cd "$DEST/models" && ls ggml-*.bin 2>/dev/null | tr '\n' ' ')" >&2  # none: empty list
                             exit 1; }
    else
        # The SMALLEST by default. A bundle may carry several; on a machine we know
        # nothing about, the light one runs everywhere, the big one only runs well
        # with a GPU. How to change it is said just below.
        # no models folder: empty result, refused just below
        MODEL="$(find "$DEST/models" -name 'ggml-*.bin' -printf '%s %p\n' 2>/dev/null \
                 | sort -n | head -1 | cut -d' ' -f2-)"
    fi
    [ -n "$MODEL" ] || { echo "  no ggml-*.bin model in the bundle" >&2; exit 1; }
    echo "  model: $(basename "$MODEL") ($(du -h "$MODEL" | cut -f1))"
    OTHERS="$(cd "$DEST/models" && ls ggml-*.bin 2>/dev/null | grep -v "^$(basename "$MODEL")$" | tr '\n' ' ')"  # list only
    [ -n "$OTHERS" ] && echo "  also in the bundle: $OTHERS(--model <name-without-ggml-or-.bin> to pick one)"

    sed -e "s#/opt/elpis-voice#$DEST#g" \
        -e "s#ggml-small-q5_1.bin#$(basename "$MODEL")#g" \
        -e "s#^Environment=WHISPER_HOST=.*#Environment=WHISPER_HOST=$LISTEN#" \
        "$HERE/stt/elpis-whisper.service" > /etc/systemd/system/elpis-whisper.service
fi

# ── Synthesis ────────────────────────────────────────────────────────────────
if [ "$WITH_TTS" = "1" ]; then
    echo "--- Synthesis ---"
    install -m 0644 "$HERE/tts/tts_service.py"   "$DEST/tts/tts_service.py"
    install -m 0644 "$HERE/tts/requirements.txt" "$DEST/tts/requirements.txt"
    cp -a "$BUNDLE/voices/." "$DEST/voices/" || echo "[warn] copying the bundle voices failed." >&2
    # The service default voice must be the one `config.json` asks for on the Elpis
    # side, otherwise the service loads one voice at startup and the application asks
    # for another at the first sentence. Alphabetical order was enough with one voice;
    # it is not with four.
    VOICE=""
    for pref in "$WANTED_VOICE" fr_FR-siwis-medium; do
        [ -n "$pref" ] && [ -s "$DEST/voices/$pref.onnx" ] && VOICE="$pref" && break
    done
    if [ -z "$VOICE" ]; then
        VOICE="$(find "$DEST/voices" -name '*.onnx' | sort | head -1)"
        [ -n "$VOICE" ] || { echo "  no .onnx voice in the bundle" >&2; exit 1; }
        VOICE="$(basename "$VOICE" .onnx)"
    fi
    # list only: no other voice is fine
    OTHER_VOICES="$(cd "$DEST/voices" && ls *.onnx 2>/dev/null | sed 's/\.onnx$//' \
                    | grep -v "^$VOICE$" | tr '\n' ' ')"
    echo "  voice: $VOICE"
    [ -n "$OTHER_VOICES" ] && echo "  also installed: $OTHER_VOICES"

    # Target Python. The common case: the machine has python3 but NOT python3-venv
    # (ensurepip lives in a separate package on Debian) and ``python3 -m venv``
    # stops dead. The bundle carries the .deb files, used only if something is
    # really missing.
    if ! command -v python3 >/dev/null 2>&1 || ! python3 -c 'import venv, ensurepip' 2>/dev/null; then
        if ls "$BUNDLE"/debs/*.deb >/dev/null 2>&1; then
            echo "  python3/venv incomplete: installing the vendored packages"
            dpkg -i "$BUNDLE"/debs/*.deb >/dev/null 2>&1 || dpkg --configure -a >/dev/null 2>&1 || true  # python3/venv re-checked just below
        fi
        command -v python3 >/dev/null 2>&1 && python3 -c 'import venv, ensurepip' 2>/dev/null || {
            echo "  python3 with the venv module is required by the synthesis service." >&2
            echo "  On Debian/Ubuntu: apt-get install python3 python3-venv" >&2
            echo "  (or rebuild the bundle: fetch_offline.sh --docker <image> bundles the .deb files)" >&2
            exit 1
        }
    fi

    [ -x "$DEST/tts/venv/bin/python" ] || python3 -m venv "$DEST/tts/venv"
    # --no-index: no network access, even if an index is configured.
    if ! "$DEST/tts/venv/bin/pip" install --no-index --find-links "$BUNDLE/wheels" \
            -r "$DEST/tts/requirements.txt" --quiet; then
        echo "  pip refused the vendored wheels." >&2
        echo "  Most likely cause: python $("$DEST/tts/venv/bin/python" -V 2>&1 | cut -d' ' -f2)" >&2
        echo "  here, against another version on the preparation machine." >&2
        echo "  Rebuild the bundle with the same x.y: fetch_offline.sh --python pythonX.Y" >&2
        exit 1
    fi

    if [ ! -s "$DEST/tts/token.env" ]; then
        ( umask 077; printf 'ELPIS_TTS_TOKEN=%s\n' \
            "$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')" > "$DEST/tts/token.env" )
        echo "  token generated: $DEST/tts/token.env"
    fi

    sed -e "s#/opt/elpis-voice#$DEST#g" -e "s#__VOICE__#$VOICE#g" \
        -e "s#^Environment=ELPIS_TTS_HOST=.*#Environment=ELPIS_TTS_HOST=$LISTEN#" \
        "$HERE/tts/elpis-tts.service" > /etc/systemd/system/elpis-tts.service
fi

chown -R elpis:elpis "$DEST"
systemctl daemon-reload

echo
echo "Installed in $DEST."
echo "Start with:"
[ "$WITH_STT" = "1" ] && echo "    sudo systemctl enable --now elpis-whisper"
[ "$WITH_TTS" = "1" ] && echo "    sudo systemctl enable --now elpis-tts"
echo
IP="$(hostname -I 2>/dev/null | awk '{print $1}')"  # no address: placeholder below
[ -n "$IP" ] || IP="<this-machine-ip>"
case "$LISTEN" in
    127.0.0.1) IP=127.0.0.1
               echo "Local listener (127.0.0.1): Elpis must run on this machine (use --lan otherwise)." ;;
    0.0.0.0)   ;;
    *)         IP="$LISTEN" ;;
esac
echo "Enter in Elpis (Admin console > Models & services > Voice):"
[ "$WITH_STT" = "1" ] && echo "    STT address: http://$IP:8090"
[ "$WITH_TTS" = "1" ] && echo "    TTS address: http://$IP:8091"
echo
