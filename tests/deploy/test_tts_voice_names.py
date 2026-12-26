# SPDX-License-Identifier: MIT
"""tests/deploy/test_tts_voice_names.py — voice service: a voice is found by its name among the files of its folder, and the name received never reaches the disk."""
from __future__ import annotations

import asyncio
import importlib.util
import sys
import types
from pathlib import Path

import pytest

pytest.importorskip("fastapi")
from fastapi import HTTPException  # noqa: E402

SERVICE = Path(__file__).resolve().parents[2] / "deploy/voice/tts/tts_service.py"


def _voice(folder: Path, name: str, settings: bool = True) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{name}.onnx").write_bytes(b"model")
    if settings:
        (folder / f"{name}.onnx.json").write_text('{"audio": {"sample_rate": 16000, "quality": "low"}}', encoding="utf-8")


@pytest.fixture
def service(tmp_path, monkeypatch):
    """The service on a folder of two complete voices, one unfinished download and one folder named like a voice; a complete voice lies outside."""
    voices = tmp_path / "voices"
    _voice(voices, "fr_FR-a-low")
    _voice(voices, "fr_FR-b-low")
    _voice(voices, "unfinished", settings=False)
    (voices / "folder.onnx").mkdir()
    (voices / "folder.onnx.json").write_text("{}", encoding="utf-8")
    _voice(tmp_path, "outside")
    monkeypatch.setenv("ELPIS_TTS_VOICES_DIR", str(voices))
    if importlib.util.find_spec("numpy") is None:            # only the synthesis itself needs it
        monkeypatch.setitem(sys.modules, "numpy", types.ModuleType("numpy"))
    spec = importlib.util.spec_from_file_location("tts_service_under_test", SERVICE)
    module = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, spec.name, module)
    spec.loader.exec_module(module)
    return module


def test_a_complete_voice_is_found_by_its_name(service):
    for name in ("fr_FR-a-low", " fr_FR-a-low "):
        assert service.voice_path(name) == service.VOICES_DIR / "fr_FR-a-low.onnx"
    assert [v["name"] for v in service.installed_voices()] == ["fr_FR-a-low", "fr_FR-b-low"]


@pytest.mark.parametrize("name", [
    "", None, " ", ".", "..", "*", "fr_FR-*", "fr_FR-a-low.onnx", "FR_fr-a-low", "unfinished", "folder",
    "../outside", "..\\outside", "./fr_FR-a-low", "sub/../fr_FR-a-low", "fr_FR-a-low\0", "x" * 5000,
])
def test_any_other_name_is_an_absent_voice(service, tmp_path, name):
    assert service.voice_path(name) is None
    assert service.voice_path(str(tmp_path / "outside")) is None
    if (name or "").strip():                                 # an empty name asks for the default voice
        with pytest.raises(HTTPException) as refused:
            asyncio.run(service._synthesize("Bonjour.", name, None, None, None, None, None))
        assert refused.value.status_code == 404


def test_the_received_name_never_reaches_the_disk(service, monkeypatch):
    seen = []
    real = Path.is_file
    monkeypatch.setattr(Path, "is_file", lambda self, **kw: (seen.append(self.name), real(self, **kw))[1])
    assert service.voice_path("../outside") is None
    assert seen and not [n for n in seen if "outside" in n]


def test_no_folder_of_voices(service, monkeypatch, tmp_path):
    monkeypatch.setattr(service, "VOICES_DIR", tmp_path / "absent")
    assert service.voice_path("fr_FR-a-low") is None and service.installed_voices() == []
