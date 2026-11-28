"""TOML 配置。

    [server]
    voices_dir = "data/voices"
    default_engine = "indextts-2.5"

    [engines."indextts-2.5"]
    adapter = "indextts"          # 内置简称，或 "包.模块:类名"
    preload = true
    [engines."indextts-2.5".options]   # 原样传给适配器构造函数
    model_dir = "../index-tts/checkpoints"

    [designers.qwen3-voicedesign]   # 音色设计模型，可选；写法与 engines 相同
    adapter = "qwen3"

options 里以 ./ 或 ../ 开头的字符串视为相对配置文件目录的路径，会被转成绝对路径。
"""
from __future__ import annotations

import tomllib
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .runtime import EngineSpec


@dataclass(frozen=True)
class Settings:
    engines: list[EngineSpec]
    designers: list[EngineSpec]
    default_engine: str | None
    voices_dir: Path
    host: str
    port: int


def _resolve(value: Any, base: Path) -> Any:
    if isinstance(value, str) and value.startswith(("./", "../", ".\\", "..\\")):
        return str((base / value).resolve())
    if isinstance(value, dict):
        return {k: _resolve(v, base) for k, v in value.items()}
    if isinstance(value, list):
        return [_resolve(v, base) for v in value]
    return value


def _specs(section: dict[str, Any], base: Path) -> list[EngineSpec]:
    return [
        EngineSpec(
            name=name,
            adapter=cfg["adapter"],
            options=_resolve(cfg.get("options", {}), base),
            preload=bool(cfg.get("preload", False)),
        )
        for name, cfg in section.items()
        if cfg.get("enabled", True)
    ]


def load_settings(path: Path) -> Settings:
    path = path.resolve()
    base = path.parent
    raw = tomllib.loads(path.read_text("utf-8"))
    server = raw.get("server", {})
    return Settings(
        engines=_specs(raw.get("engines", {}), base),
        designers=_specs(raw.get("designers", {}), base),
        default_engine=server.get("default_engine"),
        voices_dir=(base / server.get("voices_dir", "data/voices")).resolve(),
        host=server.get("host", "127.0.0.1"),
        port=int(server.get("port", 8000)),
    )
