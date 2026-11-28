"""启动：uv run tts-service [--config config.toml] [--host ...] [--port ...]"""
from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

import uvicorn

from .api import create_app
from .config import load_settings
from .runtime import EngineManager
from .voices import VoiceStore


def main() -> None:
    parser = argparse.ArgumentParser(description="TTS Web 服务")
    parser.add_argument("--config", type=Path, default=Path("config.toml"))
    parser.add_argument("--host")
    parser.add_argument("--port", type=int)
    args = parser.parse_args()

    for stream in (sys.stdout, sys.stderr):  # Windows 控制台默认不是 UTF-8
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    settings = load_settings(args.config)
    manager = EngineManager(settings.engines, settings.default_engine, settings.designers)
    app = create_app(manager, VoiceStore(settings.voices_dir))
    uvicorn.run(app, host=args.host or settings.host, port=args.port or settings.port)


if __name__ == "__main__":
    main()
