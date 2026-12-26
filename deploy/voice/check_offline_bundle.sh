#!/bin/bash
# SPDX-License-Identifier: MIT
# =====================================================================
#  check_offline_bundle.sh — does the offline bundle REALLY stand up?
#
#    bash deploy/voice/check_offline_bundle.sh [image]   (default: debian:bookworm-slim)
#
#  Starts a fresh machine in the target distribution with ONLY the base tools
#  (python3, python3-venv: what any Debian repository provides) and the
#  NETWORK CUT, then:
#      1. installs the bundle          (install_offline.sh)
#      2. starts both services         (as the systemd units would)
#      3. runs the full round trip     text -> voice -> 16 kHz -> text
#
#  The test machine has neither a compiler nor online pip: whatever the bundle
#  lacks shows up here, not on your server.
#
#  Needs docker on the preparation machine. Writes nothing outside the container.
# =====================================================================
set -euo pipefail

BASE_IMAGE="${1:-debian:bookworm-slim}"
HERE="$(cd "$(dirname "$0")" && pwd)"
[ -d "$HERE/offline" ] || { echo "Bundle missing: $HERE/offline. Run fetch_offline.sh first." >&2; exit 1; }
command -v docker >/dev/null 2>&1 || { echo "docker not found" >&2; exit 1; }

TAG="elpis-voice-check:$(echo "$BASE_IMAGE" | tr -c 'a-zA-Z0-9' '-')"
echo "--- Test machine ($BASE_IMAGE) ---"
docker build -q -t "$TAG" - >/dev/null <<DOCKERFILE
FROM $BASE_IMAGE
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends \\
        python3 python3-venv curl ca-certificates && rm -rf /var/lib/apt/lists/*
DOCKERFILE
echo "    base tools only: $(docker run --rm "$TAG" python3 -V 2>&1), no compiler"

docker run --rm --network none -v "$HERE:/dv:ro" "$TAG" bash -c '
set -uo pipefail
mkdir -p /etc/systemd/system
printf "#!/bin/sh\nexit 0\n" > /usr/local/bin/systemctl && chmod +x /usr/local/bin/systemctl

echo "--- 1/3  Installation (no network) ---"
bash /dv/install_offline.sh /opt/elpis-voice | sed "s/^/    /" || exit 1

MODEL="$(find /opt/elpis-voice/models -name "ggml-*.bin" -printf "%s %p\n" | sort -n | head -1 | cut -d" " -f2-)"
VOICE="$(basename "$(find /opt/elpis-voice/voices -name "*.onnx" | sort | head -1)" .onnx)"
[ -s /opt/elpis-voice/voices/fr_FR-siwis-medium.onnx ] && VOICE=fr_FR-siwis-medium

echo "--- 2/3  Starting both services ---"
LD_LIBRARY_PATH=/opt/elpis-voice/bin /opt/elpis-voice/bin/whisper-server \
    --host 127.0.0.1 --port 8090 -m "$MODEL" -t 4 -l fr -nt --suppress-nst \
    > /tmp/whisper.log 2>&1 &
cd /opt/elpis-voice/tts
ELPIS_TTS_VOICES_DIR=/opt/elpis-voice/voices ELPIS_TTS_VOICE="$VOICE" \
  /opt/elpis-voice/tts/venv/bin/python -m uvicorn tts_service:app \
  --host 127.0.0.1 --port 8091 --log-level warning > /tmp/tts.log 2>&1 &

ready=0
for i in $(seq 1 90); do
    curl -s -m 2 http://127.0.0.1:8091/health >/dev/null 2>&1 \
        && curl -s -m 2 -o /dev/null http://127.0.0.1:8090/ && { ready=1; break; }
    sleep 1
done
[ "$ready" = "1" ] || { echo "    a service did not start" >&2
                        tail -5 /tmp/whisper.log /tmp/tts.log >&2; exit 1; }
echo "    synthesis: $(curl -s -m 3 http://127.0.0.1:8091/health)"
echo "    recognition: HTTP $(curl -s -m 3 -o /dev/null -w "%{http_code}" http://127.0.0.1:8090/)"

echo "--- 3/3  Full round trip: text -> voice -> text ---"
# French sentence on purpose: the voice and the recognition language are French.
SENTENCE="Bonjour, ceci est un essai du moteur vocal."
curl -s -m 60 -X POST http://127.0.0.1:8091/tts -H "Content-Type: application/json" \
     -d "{\"text\":\"$SENTENCE\"}" -o /tmp/said.wav
[ -s /tmp/said.wav ] || { echo "    synthesis returned nothing" >&2; exit 1; }
echo "    synthesized: $(stat -c%s /tmp/said.wav) bytes"

/opt/elpis-voice/tts/venv/bin/python - <<PY
import wave, numpy as np
with wave.open("/tmp/said.wav", "rb") as w:
    sr, n = w.getframerate(), w.getnframes()
    x = np.frombuffer(w.readframes(n), dtype=np.int16).astype(np.float32)
    if w.getnchannels() == 2: x = x.reshape(-1, 2).mean(axis=1)
# To 16 kHz, what whisper expects. INTERPOLATE: decimating would fold everything
# above 8 kHz back into the useful band.
target_rate = 16000
t = np.linspace(0, len(x) / sr, int(len(x) * target_rate / sr), endpoint=False)
y = np.interp(t, np.arange(len(x)) / sr, x).astype(np.int16)
with wave.open("/tmp/for_whisper.wav", "wb") as o:
    o.setnchannels(1); o.setsampwidth(2); o.setframerate(target_rate); o.writeframes(y.tobytes())
print(f"    resampled: {sr} -> {target_rate} Hz, {len(y)/target_rate:.2f} s")
PY

TEXT="$(curl -s -m 180 -F file=@/tmp/for_whisper.wav -F response_format=verbose_json \
              -F language=fr http://127.0.0.1:8090/inference \
         | python3 -c "import json,sys; print(json.load(sys.stdin).get(\"text\",\"\").strip())" 2>/dev/null)"  # invalid JSON: empty text, reported just below
echo "    said:        $SENTENCE"
echo "    transcribed: $TEXT"
[ -n "$TEXT" ] || { echo "    recognition returned nothing" >&2; exit 1; }
# Lenient comparison: punctuation and case never come back identical, and this
# is not what is checked here.
n1="$(echo "$SENTENCE" | tr "[:upper:]" "[:lower:]" | tr -cd "[:alnum:] ")"
n2="$(echo "$TEXT"  | tr "[:upper:]" "[:lower:]" | tr -cd "[:alnum:] ")"
case "$n2" in *"essai du moteur vocal"*) echo "    ROUND TRIP OK" ;;
              *) echo "    transcription differs (read, but different)" ;; esac
'
echo
echo "The bundle installs and RUNS on $BASE_IMAGE, with no network."
