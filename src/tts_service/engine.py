"""所有模型适配器的接口。

接入新模型 = 写一个 TTSEngine 子类，并在配置里用 adapter = "包.模块:类名" 指向它。

约定：
- 构造函数只保存配置，不加载权重；重活放在 load()。
- load / synthesize / stream / unload 总是在同一个专属线程里串行调用（见 runtime），
  适配器不需要自己加锁，也可以放心使用线程绑定的资源（CUDA context 等）。
- 请求在进入适配器前已经按 capabilities 校验过。
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Iterator

from .domain import Audio, Capabilities, SynthesisRequest


class TTSEngine(ABC):
    @property
    @abstractmethod
    def capabilities(self) -> Capabilities: ...

    @abstractmethod
    def load(self) -> None:
        """加载模型权重。可重复调用，已加载时应直接返回。"""

    @abstractmethod
    def unload(self) -> None:
        """释放模型占用的内存 / 显存。"""

    @property
    @abstractmethod
    def loaded(self) -> bool: ...

    @abstractmethod
    def synthesize(self, request: SynthesisRequest) -> Audio: ...

    def stream(self, request: SynthesisRequest) -> Iterator[Audio]:
        """逐段产出音频。默认退化为一次性生成；支持流式的引擎应覆盖它，
        并在 capabilities.streaming 里声明 True。"""
        yield self.synthesize(request)

    def describe(self) -> dict:
        """额外的展示信息（模型版本、设备等），默认为空。"""
        return {}
