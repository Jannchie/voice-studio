"""不依赖任何模型的假引擎：每个字发一个短音。用于测试和前端开发。

它支持所有能力，便于覆盖 HTTP 层的各条分支；音高随参考音频响度和情感变化，
能直观看出参数确实传进来了。
"""
from __future__ import annotations

import re
import zlib
from collections.abc import Iterator

import numpy as np
import soundfile as sf

from ..design import DesignCapabilities, DesignRequest, VoiceDesigner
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
        pitch = float(request.options.get("pitch", 220.0))
        if isinstance(request.emotion, VectorEmotion):
            pitch *= 1 + 0.5 * request.emotion.weights.get("happy", 0.0)
        yield from self.tones(request.text, pitch, request.seed)

    def tones(self, text: str, pitch: float, seed: int | None) -> Iterator[Audio]:
        """每句一段，每个字一个短音。"""
        rng = np.random.default_rng(seed)
        for sentence in filter(None, re.split(r"(?<=[。！？!?.])", text)):
            n = int(self.sample_rate * self.char_seconds)
            t = np.arange(n) / self.sample_rate
            tones = [
                0.2 * np.sin(2 * np.pi * pitch * (1 + 0.1 * rng.standard_normal()) * t) * np.hanning(n)
                for ch in sentence if not ch.isspace()
            ]
            if tones:
                yield Audio(np.concatenate(tones).astype(np.float32), self.sample_rate)


class FakeDesigner(VoiceDesigner):
    """假的音色设计：音高由描述文字决定，同一描述得到同一音高。"""

    def __init__(self, sample_rate: int = 24000):
        self.sample_rate = sample_rate
        self._engine = FakeEngine(sample_rate)
        self._caps = DesignCapabilities(seed=True, options=self._engine.capabilities.options)

    @property
    def capabilities(self) -> DesignCapabilities:
        return self._caps

    @property
    def loaded(self) -> bool:
        return self._engine.loaded

    def load(self) -> None:
        self._engine.load()

    def unload(self) -> None:
        self._engine.unload()

    def design(self, request: DesignRequest) -> Audio:
        pitch = request.options.get("pitch", 120.0 + zlib.crc32(request.instruct.encode()) % 300)
        chunks = self._engine.tones(request.text, pitch, request.seed)
        return Audio(np.concatenate([c.samples for c in chunks]), self.sample_rate)
