# SPDX-License-Identifier: MIT
"""deploy/voice/tts/tts_service.py — Elpis speech synthesis service: Piper (ONNX, CPU) behind HTTP."""

from __future__ import annotations

import asyncio
import io
import json
import logging
import os
import time
import wave
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np
from fastapi import FastAPI, Header, HTTPException, Response
from pydantic import BaseModel

logging.basicConfig(level=os.environ.get("ELPIS_TTS_LOG", "info").upper())
logger = logging.getLogger("elpis-tts")

# --------------------------------------------------------------------------
# Configuration — all through environment variables (see elpis-tts.service)
# --------------------------------------------------------------------------

VOICES_DIR = Path(os.environ.get("ELPIS_TTS_VOICES_DIR", "/opt/elpis-voice/voices"))
DEFAULT_VOICE = os.environ.get("ELPIS_TTS_VOICE", "fr_FR-siwis-medium")
TOKEN = os.environ.get("ELPIS_TTS_TOKEN", "").strip()
MAX_CHARS = int(os.environ.get("ELPIS_TTS_MAX_CHARS", "4000"))
MAX_CONCURRENT = max(1, int(os.environ.get("ELPIS_TTS_MAX_CONCURRENT", "2")))
MAX_LOADED_VOICES = max(1, int(os.environ.get("ELPIS_TTS_MAX_VOICES", "2")))
# ONNX threads per synthesis: half the cores by default, so two parallel syntheses fit; 0 = ONNX Runtime decides.
THREADS = int(os.environ.get("ELPIS_TTS_THREADS", str(max(1, (os.cpu_count() or 2) // 2))))

# Beyond these limits Piper produces noise or nothing.
LIMITS = {
    "speed": (0.5, 2.0),
    "pitch": (0.7, 1.4),
    "noise_scale": (0.0, 1.5),
    "noise_w": (0.0, 2.0),
}

# French voices of rhasspy/piper-voices (the `genre` field name is part of the /voices answer).
CATALOG: List[Dict[str, Any]] = [
    {"name": "fr_FR-siwis-medium",  "dataset": "siwis",    "quality": "medium", "sample_rate": 22050, "size_mb": 63, "speakers": [], "genre": "female"},
    {"name": "fr_FR-siwis-low",     "dataset": "siwis",    "quality": "low",    "sample_rate": 16000, "size_mb": 28, "speakers": [], "genre": "female"},
    {"name": "fr_FR-upmc-medium",   "dataset": "upmc",     "quality": "medium", "sample_rate": 22050, "size_mb": 77, "speakers": ["jessica", "pierre"], "genre": "female and male"},
    {"name": "fr_FR-tom-medium",    "dataset": "tom",      "quality": "medium", "sample_rate": 44100, "size_mb": 64, "speakers": [], "genre": "male"},
    {"name": "fr_FR-gilles-low",    "dataset": "gilles",   "quality": "low",    "sample_rate": 16000, "size_mb": 63, "speakers": [], "genre": "male"},
    {"name": "fr_FR-mls-medium",    "dataset": "mls",      "quality": "medium", "sample_rate": 22050, "size_mb": 77, "speakers": ["125 speakers"], "genre": "various"},
    {"name": "fr_FR-mls_1840-low",  "dataset": "mls_1840", "quality": "low",    "sample_rate": 16000, "size_mb": 63, "speakers": [], "genre": "male"},
]


def clamp(key: str, value: Any) -> float:
    low, high = LIMITS[key]
    try:
        v = float(value)
    except (TypeError, ValueError):
        v = low if key in ("noise_scale", "noise_w") else 1.0
    return max(low, min(high, v))


# --------------------------------------------------------------------------
# Voices on disk
# --------------------------------------------------------------------------

def complete_voices() -> List[Path]:
    """Voices of the folder with both their model and its settings (an unfinished download is not a voice)."""
    return [onnx for onnx in sorted(VOICES_DIR.glob("*.onnx"))
            if onnx.is_file() and Path(f"{onnx}.json").is_file()]


def voice_path(name: str) -> Optional[Path]:
    """Model of a voice, looked up by name among those of the folder: the name received never makes a path."""
    name = (name or "").strip()
    return next((onnx for onnx in complete_voices() if onnx.name.removesuffix(".onnx") == name), None)


def read_meta(onnx: Path) -> Dict[str, Any]:
    try:
        raw = json.loads(Path(f"{onnx}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"sample_rate": 22050, "quality": "", "speakers": []}
    speaker_map = raw.get("speaker_id_map") or {}
    return {
        "sample_rate": int((raw.get("audio") or {}).get("sample_rate", 22050)),
        "quality": (raw.get("audio") or {}).get("quality", ""),
        "speakers": [n for n, _ in sorted(speaker_map.items(), key=lambda kv: kv[1])],
    }


def installed_voices() -> List[Dict[str, Any]]:
    result = []
    for onnx in complete_voices():
        meta = read_meta(onnx)
        result.append({
            "name": onnx.name.removesuffix(".onnx"),
            "sample_rate": meta["sample_rate"],
            "quality": meta["quality"],
            "speakers": meta["speakers"],
            "size_mb": round(onnx.stat().st_size / (1024 * 1024), 1),
        })
    return result


# --------------------------------------------------------------------------
# The engine
# --------------------------------------------------------------------------

class Engine:
    """Piper voices loaded on demand, kept warm, capped in number (loading runs in a thread, under a lock)."""

    def __init__(self) -> None:
        self._voices: Dict[str, Any] = {}        # name -> (PiperVoice, rate, speakers)
        self._order: List[str] = []              # oldest first
        self._lock = asyncio.Lock()

    async def load(self, name: str):
        if name in self._voices:
            return self._voices[name]
        async with self._lock:
            if name in self._voices:             # another caller loaded it while we waited
                return self._voices[name]
            onnx = voice_path(name)
            if onnx is None:
                raise HTTPException(404, f"Voice not found on disk: {name}")
            loaded = await asyncio.to_thread(self._load_blocking, onnx)
            self._voices[name] = loaded
            self._order.append(name)
            while len(self._order) > MAX_LOADED_VOICES:
                oldest = self._order.pop(0)
                self._voices.pop(oldest, None)
                logger.info("[tts] voice unloaded: %s", oldest)
            return loaded

    @staticmethod
    def _load_blocking(onnx: Path):
        try:
            from piper import PiperVoice
        except ImportError as exc:               # pragma: no cover — depends on the installation
            raise HTTPException(503, "piper-tts is not installed in this venv.") from exc
        started = time.monotonic()
        try:
            voice = PiperVoice.load(str(onnx), config_path=f"{onnx}.json")
            if THREADS > 0:
                # PiperVoice.load builds its session with default options: replace it with a thread-capped one.
                import onnxruntime

                options = onnxruntime.SessionOptions()
                options.intra_op_num_threads = THREADS
                options.inter_op_num_threads = 1
                voice.session = onnxruntime.InferenceSession(
                    str(onnx), sess_options=options, providers=["CPUExecutionProvider"])
        except Exception as exc:
            raise HTTPException(500, f"Cannot read voice ({onnx.name}): {exc}") from exc
        rate = int(voice.config.sample_rate)
        speakers = {str(k): int(v) for k, v in (getattr(voice.config, "speaker_id_map", None) or {}).items()}
        logger.info("[tts] voice loaded: %s (%d Hz, %d ms)", onnx.name, rate, (time.monotonic() - started) * 1000)
        return voice, rate, speakers

    @staticmethod
    def _synthesis_config(speakers: Dict[str, int], speaker: str,
                          speed: float, pitch: float,
                          noise_scale: float, noise_w: float):
        from piper import SynthesisConfig

        sid: Optional[int] = None
        speaker = (speaker or "").strip()
        if speaker and speakers:
            if speaker in speakers:
                sid = speakers[speaker]
            elif speaker.isdigit() and int(speaker) in speakers.values():
                sid = int(speaker)
        return SynthesisConfig(
            speaker_id=sid,
            # Higher pitch = played faster: lengthen the synthesis to match, so only the pitch changes.
            length_scale=pitch / speed,
            noise_scale=noise_scale,
            noise_w_scale=noise_w,
            normalize_audio=False,
            volume=1.0,
        )

    async def synthesize(self, text: str, name: str, speed: float, pitch: float,
                         noise_scale: float, noise_w: float, speaker: str) -> tuple[bytes, int]:
        voice, voice_rate, speakers = await self.load(name)
        config = self._synthesis_config(speakers, speaker, speed, pitch, noise_scale, noise_w)
        playback_rate = int(round(voice_rate * pitch))

        def produce() -> np.ndarray:
            chunks = [
                np.asarray(c.audio_float_array, dtype=np.float32).reshape(-1)
                for c in voice.synthesize(text, syn_config=config)
            ]
            if not chunks:
                return np.zeros(0, dtype=np.float32)
            return np.concatenate(chunks)

        pcm = await asyncio.to_thread(produce)
        return wav_bytes(pcm, playback_rate), playback_rate


def wav_bytes(pcm: np.ndarray, rate: int) -> bytes:
    """Float32 [-1, 1] -> 16-bit mono PCM WAV, clipped first (an overflow would wrap and crackle)."""
    buffer = io.BytesIO()
    flat = np.clip(np.asarray(pcm, dtype=np.float32).reshape(-1), -1.0, 1.0)
    ints = (flat * 32767.0).astype("<i2")
    with wave.open(buffer, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(ints.tobytes())
    return buffer.getvalue()


ENGINE = Engine()
SEMAPHORE = asyncio.Semaphore(MAX_CONCURRENT)


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------

class TtsRequest(BaseModel):
    text: str
    voice: Optional[str] = None
    speed: Optional[float] = None
    pitch: Optional[float] = None
    noise_scale: Optional[float] = None
    noise_w: Optional[float] = None
    speaker: Optional[str] = None


class OpenAiRequest(BaseModel):
    input: str
    model: Optional[str] = None
    voice: Optional[str] = None
    speed: Optional[float] = None
    response_format: Optional[str] = None


def check_token(header: Optional[str]) -> None:
    """Optional token: none configured = service open on the LAN (a deliberate choice); configured = required."""
    if not TOKEN:
        return
    expected = f"Bearer {TOKEN}"
    if (header or "") != expected:
        raise HTTPException(401, "Missing or invalid token.")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await _warm_up()
    yield


app = FastAPI(title="Elpis — speech synthesis", docs_url=None, redoc_url=None, lifespan=lifespan)


async def _warm_up() -> None:
    """Dummy first synthesis: ONNX Runtime allocates its arenas on the first call (~300 ms), paid here and not on the first reply."""
    if voice_path(DEFAULT_VOICE) is None:
        logger.warning("[tts] default voice missing: %s (folder %s)", DEFAULT_VOICE, VOICES_DIR)
        return
    try:
        await ENGINE.synthesize("Bonjour.", DEFAULT_VOICE, 1.0, 1.0, 0.667, 0.8, "")
        logger.info("[tts] warm-up done (%s)", DEFAULT_VOICE)
    except Exception as exc:  # pragma: no cover  # noqa: BLE001 — engine warm-up failure only logged (warm-up is optional)
        logger.warning("[tts] warm-up failed: %s", exc)


@app.get("/health")
async def health() -> Dict[str, Any]:
    onnx = voice_path(DEFAULT_VOICE)
    meta = read_meta(onnx) if onnx else {}
    return {
        "ok": onnx is not None,
        "service": "elpis-tts",
        "voice": DEFAULT_VOICE,
        "sample_rate": meta.get("sample_rate"),
        "voices_dir": str(VOICES_DIR),
        "installed": len(installed_voices()),
        "loaded": list(ENGINE._voices.keys()),
        "max_chars": MAX_CHARS,
        "threads": THREADS,
    }


@app.get("/voices")
async def voices(authorization: Optional[str] = Header(None)) -> Dict[str, Any]:
    check_token(authorization)
    present = {v["name"] for v in installed_voices()}
    return {
        "default": DEFAULT_VOICE,
        "installed": installed_voices(),
        "catalogue": [dict(v, installed=v["name"] in present) for v in CATALOG],
    }


async def _synthesize(text: str, voice: Optional[str], speed: Any, pitch: Any,
                      noise_scale: Any, noise_w: Any, speaker: Any) -> Response:
    text = (text or "").strip()
    if not text:
        raise HTTPException(400, "Empty text.")
    if len(text) > MAX_CHARS:
        raise HTTPException(413, f"Text too long ({len(text)} > {MAX_CHARS} characters).")

    name = (voice or DEFAULT_VOICE).strip() or DEFAULT_VOICE
    started = time.monotonic()
    async with SEMAPHORE:
        wav, rate = await ENGINE.synthesize(
            text, name,
            clamp("speed", speed if speed is not None else 1.0),
            clamp("pitch", pitch if pitch is not None else 1.0),
            clamp("noise_scale", noise_scale if noise_scale is not None else 0.667),
            clamp("noise_w", noise_w if noise_w is not None else 0.8),
            str(speaker or ""),
        )
    duration_ms = (time.monotonic() - started) * 1000
    audio_ms = max(1.0, (len(wav) - 44) / 2.0 / rate * 1000.0)
    logger.info("[tts] synthesis: %d chars -> %.0f ms of audio in %.0f ms (x%.1f real time)",
                len(text), audio_ms, duration_ms, audio_ms / max(duration_ms, 1.0))
    return Response(
        content=wav,
        media_type="audio/wav",
        headers={
            "X-Elpis-Voice": name,
            "X-Elpis-Sample-Rate": str(rate),
            "X-Elpis-Synth-Ms": str(int(duration_ms)),
            "Cache-Control": "no-store",
        },
    )


@app.post("/tts")
async def tts(request: TtsRequest, authorization: Optional[str] = Header(None)) -> Response:
    check_token(authorization)
    return await _synthesize(request.text, request.voice, request.speed, request.pitch,
                             request.noise_scale, request.noise_w, request.speaker)


@app.post("/v1/audio/speech")
async def openai_speech(request: OpenAiRequest, authorization: Optional[str] = Header(None)) -> Response:
    """OpenAI-compatible alias: lets another engine (Kokoro FastAPI, for example) take this one's place."""
    check_token(authorization)
    if request.response_format and request.response_format not in ("wav", "pcm"):
        raise HTTPException(400, "This service only returns the wav format.")
    return await _synthesize(request.input, request.voice, request.speed, 1.0, None, None, "")


if __name__ == "__main__":                       # pragma: no cover
    import uvicorn

    uvicorn.run(app,
                host=os.environ.get("ELPIS_TTS_HOST", "127.0.0.1"),
                port=int(os.environ.get("ELPIS_TTS_PORT", "8091")),
                log_level=os.environ.get("ELPIS_TTS_LOG", "info"))
