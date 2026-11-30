"""与具体模型无关的领域类型。

适配器只依赖这里的类型；HTTP 层负责把外部输入转换成这些类型。
"""
from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, ClassVar, Literal

import numpy as np

# 情感使用命名词表而不是位置数组：各适配器自己把名字映射到模型内部的顺序，
# 模型只支持其中一部分时在 Capabilities.emotions 里声明。
EMOTIONS: tuple[str, ...] = (
    "happy",
    "angry",
    "sad",
    "afraid",
    "disgusted",
    "melancholic",
    "surprised",
    "calm",
)

EmotionMode = Literal["vector", "reference", "text"]


@dataclass(frozen=True)
class VectorEmotion:
    """按情感名给权重，例如 {"happy": 0.6, "surprised": 0.3}。"""

    mode: ClassVar[EmotionMode] = "vector"
    weights: Mapping[str, float]
    strength: float = 1.0


@dataclass(frozen=True)
class ReferenceEmotion:
    """从另一段音频里提取语气。"""

    mode: ClassVar[EmotionMode] = "reference"
    audio: Path
    strength: float = 1.0


@dataclass(frozen=True)
class TextEmotion:
    """用自然语言描述语气；text 为空时由引擎根据正文推断。"""

    mode: ClassVar[EmotionMode] = "text"
    text: str | None = None
    strength: float = 1.0


Emotion = VectorEmotion | ReferenceEmotion | TextEmotion


@dataclass(frozen=True)
class SynthesisRequest:
    text: str
    speaker_audio: Path
    """参考音色（零样本克隆的 prompt 音频）。"""
    language: str | None = None
    """BCP-47 风格的语言代码（zh / en / ja ……），None 表示让引擎自动判断。"""
    emotion: Emotion | None = None
    seed: int | None = None
    options: Mapping[str, Any] = field(default_factory=dict)
    """引擎专有参数，由适配器自行校验（见 Capabilities.options）。"""


@dataclass(frozen=True)
class Audio:
    """单声道 float32 PCM，取值范围 [-1, 1]。"""

    samples: np.ndarray
    sample_rate: int

    @property
    def duration(self) -> float:
        return len(self.samples) / self.sample_rate


def localized(zh: str, en: str, ja: str) -> dict[str, str]:
    """界面语言代码 -> 文字，用于 OptionSpec.description 等多语言说明。"""
    return {"zh-CN": zh, "en": en, "ja": ja}


@dataclass(frozen=True)
class OptionSpec:
    """一个引擎专有参数的结构化描述：前端据此渲染控件，validate_request 据此校验。"""

    type: Literal["bool", "int", "float"]
    default: bool | int | float
    description: Mapping[str, str]
    """语言代码 -> 说明，例如 {"zh-CN": "...", "en": "..."}；前端按界面语言挑选。"""
    min: float | None = None
    max: float | None = None
    step: float | None = None

    def to_dict(self) -> dict[str, Any]:
        d: dict[str, Any] = {"type": self.type, "default": self.default, "description": dict(self.description)}
        for key in ("min", "max", "step"):
            if getattr(self, key) is not None:
                d[key] = getattr(self, key)
        return d

    def check(self, name: str, value: Any) -> None:
        # bool 是 int 的子类，要先排除
        ok = {
            "bool": isinstance(value, bool),
            "int": isinstance(value, int) and not isinstance(value, bool),
            "float": isinstance(value, (int, float)) and not isinstance(value, bool),
        }[self.type]
        if not ok:
            raise InvalidRequestError(f"引擎参数 {name} 应为 {self.type}")
        if self.type != "bool" and not (
            (self.min is None or value >= self.min) and (self.max is None or value <= self.max)
        ):
            raise InvalidRequestError(f"引擎参数 {name} 超出范围 [{self.min}, {self.max}]")


@dataclass(frozen=True)
class Capabilities:
    languages: frozenset[str] = frozenset()
    """支持的语言；空集合表示不限制。"""
    emotion_modes: frozenset[EmotionMode] = frozenset()
    emotions: frozenset[str] = frozenset()
    """VectorEmotion 可用的情感名，必须是 EMOTIONS 的子集。"""
    streaming: bool = False
    seed: bool = False
    options: Mapping[str, OptionSpec] = field(default_factory=dict)
    """引擎专有参数名 -> 结构化描述。"""

    def to_dict(self) -> dict[str, Any]:
        return {
            "languages": sorted(self.languages),
            "emotion_modes": sorted(self.emotion_modes),
            "emotions": [e for e in EMOTIONS if e in self.emotions],
            "streaming": self.streaming,
            "seed": self.seed,
            "options": {name: spec.to_dict() for name, spec in self.options.items()},
        }


class TTSError(Exception):
    """服务内所有可预期错误的基类。"""


class NotFoundError(TTSError):
    pass


class UnsupportedError(TTSError):
    """请求用到了引擎不支持的能力。"""


class InvalidRequestError(TTSError):
    pass


def validate_request(request: SynthesisRequest, caps: Capabilities) -> None:
    """按引擎声明的能力校验请求；适配器无需重复这些检查。"""
    if not request.text.strip():
        raise InvalidRequestError("text 不能为空")

    if request.language and caps.languages and request.language not in caps.languages:
        raise UnsupportedError(
            f"不支持语言 {request.language!r}，可选：{', '.join(sorted(caps.languages))}"
        )

    emo = request.emotion
    if emo is not None:
        if emo.mode not in caps.emotion_modes:
            raise UnsupportedError(f"不支持情感模式 {emo.mode!r}")
        if not 0.0 <= emo.strength <= 1.0:
            raise InvalidRequestError("emotion.strength 必须在 0 到 1 之间")
        if isinstance(emo, VectorEmotion):
            unknown = set(emo.weights) - caps.emotions
            if unknown:
                raise UnsupportedError(f"不支持的情感：{', '.join(sorted(unknown))}")
            if any(not 0.0 <= w <= 1.0 for w in emo.weights.values()):
                raise InvalidRequestError("情感权重必须在 0 到 1 之间")

    if request.seed is not None and not caps.seed:
        raise UnsupportedError("该引擎不支持固定随机种子")

    unknown_opts = set(request.options) - set(caps.options)
    if unknown_opts:
        raise UnsupportedError(f"未知的引擎参数：{', '.join(sorted(unknown_opts))}")
    for name, value in request.options.items():
        caps.options[name].check(name, value)
