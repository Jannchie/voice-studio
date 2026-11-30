"""引擎的生命周期与执行。

每个引擎独占一个单线程执行器：所有调用天然串行（GPU 模型通常不是线程安全的），
而且始终在同一个线程里跑，异步的 HTTP 层只负责排队和等待。
"""
from __future__ import annotations

import asyncio
import importlib
import logging
import time
from collections.abc import AsyncIterator, Callable, Mapping
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any, Generic, TypeVar

from .design import DesignRequest, VoiceDesigner, validate_design
from .domain import Audio, NotFoundError, SynthesisRequest, TTSError, validate_request
from .engine import TTSEngine

log = logging.getLogger(__name__)
T = TypeVar("T")
M = TypeVar("M", TTSEngine, VoiceDesigner)

# 内置适配器的简称；配置里也可以直接写 "包.模块:类名" 接入外部适配器。
BUILTIN_ADAPTERS: dict[str, str] = {
    "indextts": "tts_service.adapters.indextts:IndexTTSEngine",
    "voxcpm": "tts_service.adapters.voxcpm:VoxCPMEngine",
    "fake": "tts_service.adapters.fake:FakeEngine",
}
BUILTIN_DESIGNERS: dict[str, str] = {
    "qwen3": "tts_service.adapters.qwen3_design:Qwen3VoiceDesigner",
    "fake": "tts_service.adapters.fake:FakeDesigner",
}


def resolve_adapter(spec: str, base: type[M] = TTSEngine,
                    builtins: Mapping[str, str] = BUILTIN_ADAPTERS) -> type[M]:
    """懒加载适配器类：没用到的模型，其依赖不必安装。"""
    target = builtins.get(spec, spec)
    if ":" not in target:
        raise TTSError(f"未知的适配器 {spec!r}；内置：{', '.join(builtins)}，或写成 '模块:类名'")
    module_name, _, class_name = target.partition(":")
    module = importlib.import_module(module_name)
    cls = getattr(module, class_name)
    if not (isinstance(cls, type) and issubclass(cls, base)):
        raise TTSError(f"{target} 不是 {base.__name__} 的子类")
    return cls


@dataclass(frozen=True)
class EngineSpec:
    name: str
    adapter: str
    options: Mapping[str, Any]
    preload: bool = False


@dataclass(frozen=True)
class SynthesisResult:
    audio: Audio
    elapsed: float
    """不含排队时间的纯推理耗时（秒）。"""


class _Handle(Generic[M]):
    """一个模型实例加它专属的单线程执行器。"""

    def __init__(self, spec: EngineSpec, engine: M):
        self.spec = spec
        self.engine = engine
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix=f"model-{spec.name}")
        self._pending = 0

    @property
    def name(self) -> str:
        return self.spec.name

    @property
    def queue_size(self) -> int:
        return self._pending

    async def _run(self, fn: Callable[..., T], *args: Any) -> T:
        self._pending += 1
        try:
            return await asyncio.get_running_loop().run_in_executor(self._executor, fn, *args)
        finally:
            self._pending -= 1

    async def load(self) -> None:
        await self._run(self.engine.load)

    async def unload(self) -> None:
        await self._run(self.engine.unload)

    def describe(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "adapter": self.spec.adapter,
            "loaded": self.engine.loaded,
            "queue": self.queue_size,
            "capabilities": self.engine.capabilities.to_dict(),
            "info": self.engine.describe(),
        }

    def close(self) -> None:
        self._executor.shutdown(wait=False, cancel_futures=True)


class EngineHandle(_Handle[TTSEngine]):
    async def synthesize(self, request: SynthesisRequest) -> SynthesisResult:
        validate_request(request, self.engine.capabilities)

        def job() -> SynthesisResult:
            self.engine.load()
            t0 = time.perf_counter()
            audio = self.engine.synthesize(request)
            return SynthesisResult(audio, time.perf_counter() - t0)

        return await self._run(job)

    async def stream(self, request: SynthesisRequest) -> AsyncIterator[Audio]:
        """在引擎线程里迭代生成器，把每段音频通过队列交回事件循环。"""
        validate_request(request, self.engine.capabilities)
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[tuple[str, Any]] = asyncio.Queue()
        cancelled = False

        def job() -> None:
            try:
                self.engine.load()
                for chunk in self.engine.stream(request):
                    if cancelled:
                        break
                    loop.call_soon_threadsafe(queue.put_nowait, ("chunk", chunk))
                loop.call_soon_threadsafe(queue.put_nowait, ("done", None))
            except BaseException as exc:  # noqa: BLE001 - 交给调用方处理
                loop.call_soon_threadsafe(queue.put_nowait, ("error", exc))

        future = self._run(job)
        task = asyncio.ensure_future(future)
        try:
            while True:
                kind, payload = await queue.get()
                if kind == "chunk":
                    yield payload
                elif kind == "error":
                    raise payload
                else:
                    break
        finally:
            # 客户端断开时让引擎线程尽早停下，但仍等它退出，保证串行语义
            cancelled = True
            await task


class DesignerHandle(_Handle[VoiceDesigner]):
    async def design(self, request: DesignRequest) -> SynthesisResult:
        validate_design(request, self.engine.capabilities)

        def job() -> SynthesisResult:
            self.engine.load()
            t0 = time.perf_counter()
            audio = self.engine.design(request)
            return SynthesisResult(audio, time.perf_counter() - t0)

        return await self._run(job)


class EngineManager:
    def __init__(self, specs: list[EngineSpec], default: str | None = None,
                 designers: list[EngineSpec] = ()):
        self._handles: dict[str, EngineHandle] = {}
        for spec in specs:
            cls = resolve_adapter(spec.adapter)
            self._handles[spec.name] = EngineHandle(spec, cls(**spec.options))
        if not self._handles:
            raise TTSError("没有配置任何引擎")
        self.default = default or next(iter(self._handles))
        if self.default not in self._handles:
            raise TTSError(f"默认引擎 {self.default!r} 不在配置中")
        self._designers: dict[str, DesignerHandle] = {}
        for spec in designers:
            cls = resolve_adapter(spec.adapter, VoiceDesigner, BUILTIN_DESIGNERS)
            self._designers[spec.name] = DesignerHandle(spec, cls(**spec.options))

    def get(self, name: str | None = None) -> EngineHandle:
        name = name or self.default
        try:
            return self._handles[name]
        except KeyError:
            raise NotFoundError(f"没有名为 {name!r} 的引擎") from None

    def all(self) -> list[EngineHandle]:
        return list(self._handles.values())

    def get_designer(self, name: str | None = None) -> DesignerHandle:
        if not self._designers:
            raise NotFoundError("没有配置音色设计模型")
        name = name or next(iter(self._designers))
        try:
            return self._designers[name]
        except KeyError:
            raise NotFoundError(f"没有名为 {name!r} 的音色设计模型") from None

    def designers(self) -> list[DesignerHandle]:
        return list(self._designers.values())

    async def preload(self) -> None:
        for handle in [*self._handles.values(), *self._designers.values()]:
            if handle.spec.preload:
                log.info("预加载 %s", handle.name)
                await handle.load()

    async def close(self) -> None:
        for handle in [*self._handles.values(), *self._designers.values()]:
            if handle.engine.loaded:
                try:
                    await handle.unload()
                except Exception:  # noqa: BLE001
                    log.exception("卸载 %s 失败", handle.name)
            handle.close()
