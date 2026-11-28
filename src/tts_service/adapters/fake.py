"""不依赖任何模型的假引擎：每个字发一个短音。用于测试和前端开发。

它支持所有能力，便于覆盖 HTTP 层的各条分支；音高随参考音频响度和情感变化，
能直观看出参数确实传进来了。
"""
from __future__ import annotations

import re
from collections.abc import Iterator

import numpy as np
import soundfile as sf

from ..domain import EMOTIONS, Audio, Capabilities, OptionSpec, SynthesisRequest, VectorEmotion
from ..engine import TTSEngine


class FakeEngine(TTSEngine):
    def __init__(self, sample_rate: int = 16000, char_seconds: float = 0.08):
        self.sample_rate = sample_rate
        self.char_seconds = char_seconds
        self._loaded = False
        self._caps = Capabilities(
            languages=frozenset(),
            emotion_modes=frozenset({"vector", "reference", "text"}),
            emotions=frozenset(EMOTIONS),
            streaming=True,
            seed=True,
            options={
                "pitch": OptionSpec(
                    "float", 220.0, {"zh-CN": "基础音高（Hz）", "en": "Base pitch (Hz)", "ja": "基本ピッチ（Hz）"},
                    50.0, 1000.0, 10.0,
                ),
            },
        )

    @property
    def capabilities(self) -> Capabilities:
        return self._caps

    @property
    def loaded(self) -> bool:
        return self._loaded

    def load(self) -> None:
        self._loaded = True

    def unload(self) -> None:
        self._loaded = False

    def synthesize(self, request: SynthesisRequest) -> Audio:
        chunks = list(self.stream(request))
        return Audio(np.concatenate([c.samples for c in chunks]), self.sample_rate)

    def stream(self, request: SynthesisRequest) -> Iterator[Audio]:
        sf.info(str(request.speaker_audio))  # 确认参考音频可读
        rng = np.random.default_rng(request.seed)
        pitch = float(request.options.get("pitch", 220.0))
        if isinstance(request.emotion, VectorEmotion):
            pitch *= 1 + 0.5 * request.emotion.weights.get("happy", 0.0)
        for sentence in filter(None, re.split(r"(?<=[。！？!?.])", request.text)):
            n = int(self.sample_rate * self.char_seconds)
            t = np.arange(n) / self.sample_rate
            tones = [
                0.2 * np.sin(2 * np.pi * pitch * (1 + 0.1 * rng.standard_normal()) * t) * np.hanning(n)
                for ch in sentence if not ch.isspace()
            ]
            if tones:
                yield Audio(np.concatenate(tones).astype(np.float32), self.sample_rate)
