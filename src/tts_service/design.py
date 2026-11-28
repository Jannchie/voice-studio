"""音色设计：根据文字描述生成一段样本语音。

设计出来的样本保存进音色库后，与上传录音得到的音色完全相同，可交给任何合成引擎克隆。
接入新的设计模型 = 写一个 VoiceDesigner 子类，并在配置的 [designers.<名字>] 里指向它；
约定与 TTSEngine 相同（构造函数只存配置，load / design / unload 在同一个专属线程里串行调用）。
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

from .domain import Audio, InvalidRequestError, OptionSpec, UnsupportedError


@dataclass(frozen=True)
class DesignRequest:
    text: str
    """样本里朗读的句子。"""
    instruct: str
    """对声音的文字描述，例如「二十多岁的女性，语速偏快，声音明亮」。"""
    language: str | None = None
    seed: int | None = None
    options: Mapping[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class DesignCapabilities:
    languages: frozenset[str] = frozenset()
    """支持的语言；空集合表示不限制。"""
    seed: bool = False
    options: Mapping[str, OptionSpec] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "languages": sorted(self.languages),
            "seed": self.seed,
            "options": {name: spec.to_dict() for name, spec in self.options.items()},
        }


class VoiceDesigner(ABC):
    @property
    @abstractmethod
    def capabilities(self) -> DesignCapabilities: ...

    @abstractmethod
    def load(self) -> None:
        """加载模型。可重复调用，已加载时应直接返回。"""

    @abstractmethod
    def unload(self) -> None: ...

    @property
    @abstractmethod
    def loaded(self) -> bool: ...

    @abstractmethod
    def design(self, request: DesignRequest) -> Audio: ...

    def describe(self) -> dict:
        return {}


def validate_design(request: DesignRequest, caps: DesignCapabilities) -> None:
    if not request.text.strip():
        raise InvalidRequestError("text 不能为空")
    if not request.instruct.strip():
        raise InvalidRequestError("instruct 不能为空")
    if request.language and caps.languages and request.language not in caps.languages:
        raise UnsupportedError(f"不支持语言 {request.language!r}，可选：{', '.join(sorted(caps.languages))}")
    if request.seed is not None and not caps.seed:
        raise UnsupportedError("该模型不支持固定随机种子")
    unknown = set(request.options) - set(caps.options)
    if unknown:
        raise UnsupportedError(f"未知的模型参数：{', '.join(sorted(unknown))}")
    for name, value in request.options.items():
        caps.options[name].check(name, value)
