"""跑在独立环境里的模型子进程：启动、逐行 JSON 请求、停止。

依赖与主环境冲突的模型（Qwen3-TTS、VoxCPM）各有一个 workers/<名字> 环境，
适配器用那个环境的解释器启动 tts_service/workers/ 下对应的脚本。协议见那些脚本开头的说明：
启动完成回 {"ready": true, ...}；每个请求回 {"ok": true, ...} 或 {"ok": false, "error": ...}；
{"cmd": "quit"} 让它退出。显存随进程退出完全释放。
"""
from __future__ import annotations

import json
import logging
import os
import subprocess
import sys
import tempfile
import threading
from collections import deque
from pathlib import Path
from typing import Any

import soundfile as sf

from ..domain import Audio, TTSError

log = logging.getLogger(__name__)

SCRIPTS = Path(__file__).resolve().parent.parent / "workers"


def _venv_python(venv: Path) -> Path:
    return venv / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")


class WorkerProcess:
    """一个子进程。不加锁：调用方（引擎的专属线程）保证串行使用。"""

    def __init__(self, label: str, venv: str, script: str, args: list[str], load_timeout: float = 600):
        self.label = label
        self.python = _venv_python(Path(venv))
        self.project = Path(venv).parent  # venv 所在的 uv 项目目录，缺环境时提示在这里 uv sync
        self.script = SCRIPTS / script
        self.args = args
        self.load_timeout = load_timeout
        self._proc: subprocess.Popen[str] | None = None
        self._stderr: deque[str] = deque(maxlen=40)

    @property
    def running(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def start(self) -> None:
        """启动并等到子进程回 ready；已在运行时直接返回。"""
        if self.running:
            return
        if not self.python.is_file():
            raise TTSError(f"找不到 {self.label} 的运行环境 {self.python}；先运行 uv sync --project {self.project}")
        self._stderr.clear()
        self._proc = subprocess.Popen(
            [str(self.python), "-I", str(self.script), *self.args],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, encoding="utf-8", errors="replace", bufsize=1,
            env={**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1"},
        )
        threading.Thread(target=self._drain_stderr, args=(self._proc,), daemon=True).start()
        timer = threading.Timer(self.load_timeout, self._proc.kill)
        timer.start()
        try:
            self._receive()
        finally:
            timer.cancel()

    def stop(self) -> None:
        proc, self._proc = self._proc, None
        if proc is None or proc.poll() is not None:
            return
        try:
            assert proc.stdin is not None
            proc.stdin.write('{"cmd": "quit"}\n')
            proc.stdin.flush()
            proc.wait(timeout=10)
        except (OSError, subprocess.TimeoutExpired):
            proc.kill()
            proc.wait()

    def _request(self, message: dict[str, Any]) -> dict:
        self.start()  # 子进程可能在两次请求之间崩溃
        assert self._proc is not None and self._proc.stdin is not None
        try:
            self._proc.stdin.write(json.dumps(message, ensure_ascii=False) + "\n")
            self._proc.stdin.flush()
        except OSError:
            pass  # 子进程已经退出，下面的 _receive 会带上它的错误输出
        reply = self._receive()
        if not reply.get("ok"):
            raise TTSError(f"{self.label} 生成失败：{reply.get('error')}")
        return reply

    def generate(self, message: dict[str, Any]) -> Audio:
        """发送请求，子进程把音频写到 message["out"] 指定的临时 WAV，读回后转成单声道。"""
        fd, out = tempfile.mkstemp(suffix=".wav")
        os.close(fd)
        try:
            self._request({**message, "out": out})
            samples, sr = sf.read(out, dtype="float32", always_2d=True)
            return Audio(samples.mean(axis=1), sr)
        finally:
            Path(out).unlink(missing_ok=True)

    def _drain_stderr(self, proc: subprocess.Popen[str]) -> None:
        assert proc.stderr is not None
        for line in proc.stderr:
            line = line.rstrip()
            if line:
                self._stderr.append(line)
                log.debug("%s: %s", self.label, line)

    def _receive(self) -> dict:
        assert self._proc is not None and self._proc.stdout is not None
        line = self._proc.stdout.readline()
        if not line:
            self._proc.wait()
            tail = "\n".join(list(self._stderr)[-8:])
            self._proc = None
            raise TTSError(f"{self.label} 子进程已退出：\n{tail}")
        return json.loads(line)
