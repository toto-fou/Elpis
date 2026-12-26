#!/bin/bash
# SPDX-License-Identifier: MIT
# =====================================================================
#  fetch_models.sh — downloads a ggml model for whisper.cpp.
#
#    sudo bash deploy/voice/stt/fetch_models.sh [MODEL]
#
#  MODEL: small-q5_1 (default, CPU) | large-v3-turbo-q5_0 (GPU) | medium-q5_0 | base-q5_1
#
#  Measurements (5 s utterance, French):
#      small-q5_1           CPU 2,414 ms    GPU   226 ms    182 MB
#      medium-q5_0          CPU 7,656 ms    GPU   461 ms    515 MB
#      large-v3-turbo-q5_0  CPU 12,062 ms   GPU   250 ms    548 MB
#  Without a GPU, stay on small: beyond it, dictation is no longer usable.
# =====================================================================
set -euo pipefail

MODEL="${1:-small-q5_1}"
DEST="${DEST:-/opt/elpis-voice}"
BASE="https://huggingface.co/ggerganov/whisper.cpp/resolve/main"
MODEL_FILE="ggml-${MODEL}.bin"

mkdir -p "$DEST/models"
MODEL_PATH="$DEST/models/$MODEL_FILE"

if [ -s "$MODEL_PATH" ]; then
    echo "Already present: $MODEL_PATH"
else
    echo "--- Downloading $MODEL_FILE ---"
    # .part then rename: an interrupted download never leaves a truncated model
    curl -fL --progress-bar -o "$MODEL_PATH.part" "$BASE/$MODEL_FILE"
    mv "$MODEL_PATH.part" "$MODEL_PATH"
fi

if id -u elpis >/dev/null 2>&1; then chown -R elpis:elpis "$DEST/models" || echo "[warn] chown of the models failed: check the permissions." >&2; fi

echo
echo "Model: $MODEL_PATH"
echo "Other than small-q5_1? Run \"sudo systemctl edit elpis-whisper\", then:"
echo "    [Service]"
echo "    Environment=WHISPER_MODEL=$MODEL_PATH"
