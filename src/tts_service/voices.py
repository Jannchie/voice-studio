"""音色库：每个音色是一个目录，里面有处理好的参考音频和元数据。

    voices/<id>/reference.wav
    voices/<id>/meta.json

音色与引擎无关：同一段参考音频可以交给任何支持零样本克隆的引擎。
"""
from __future__ import annotations

import json
import re
import shutil
import time
from dataclasses import asdict, dataclass
from pathlib import Path

import soundfile as sf

from .domain import Audio, InvalidRequestError, NotFoundError

_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")


@dataclass(frozen=True)
class Voice:
    id: str
    name: str
    duration: float
    created_at: float
    note: str = ""

    def to_dict(self) -> dict:
        return asdict(self)


class VoiceStore:
    def __init__(self, root: Path):
        self.root = root
        self.root.mkdir(parents=True, exist_ok=True)

    def _dir(self, voice_id: str) -> Path:
        if not _ID_RE.match(voice_id):
            raise InvalidRequestError("音色 id 只能包含小写字母、数字、- 和 _，且以字母或数字开头")
        return self.root / voice_id

    def list(self) -> list[Voice]:
        voices = []
        for meta in sorted(self.root.glob("*/meta.json")):
            voices.append(Voice(**json.loads(meta.read_text("utf-8"))))
        return sorted(voices, key=lambda v: v.created_at)

    def get(self, voice_id: str) -> Voice:
        meta = self._dir(voice_id) / "meta.json"
        if not meta.is_file():
            raise NotFoundError(f"没有 id 为 {voice_id!r} 的音色")
        return Voice(**json.loads(meta.read_text("utf-8")))

    def audio_path(self, voice_id: str) -> Path:
        self.get(voice_id)
        return self._dir(voice_id) / "reference.wav"

    def create(self, voice_id: str, name: str, audio: Audio, note: str = "",
               overwrite: bool = False) -> Voice:
        d = self._dir(voice_id)
        if d.exists() and not overwrite:
            raise InvalidRequestError(f"音色 {voice_id!r} 已存在")
        d.mkdir(parents=True, exist_ok=True)
        sf.write(d / "reference.wav", audio.samples, audio.sample_rate, subtype="PCM_16")
        voice = Voice(voice_id, name or voice_id, round(audio.duration, 3), time.time(), note)
        (d / "meta.json").write_text(json.dumps(voice.to_dict(), ensure_ascii=False, indent=2), "utf-8")
        return voice

    def delete(self, voice_id: str) -> None:
        self.get(voice_id)
        shutil.rmtree(self._dir(voice_id))
