"""Qwen3-TTS VoiceDesign：根据文字描述设计音色。

qwen-tts 固定依赖的 transformers 版本与 IndexTTS 冲突，因此模型跑在独立环境
（workers/qwen3-tts，`uv sync --project workers/qwen3-tts`）的子进程里，
加载 = 启动子进程，卸载 = 结束子进程，显存随进程退出完全释放。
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

import soundfile as sf

from ..design import DesignCapabilities, DesignRequest, VoiceDesigner
from ..domain import Audio, OptionSpec, TTSError

log = logging.getLogger(__name__)

WORKER = Path(__file__).resolve().parent.parent / "workers" / "qwen3_tts.py"

# 本服务的语言代码 -> Qwen3-TTS 的语言名
LANGUAGES = {
    "zh": "chinese", "en": "english", "ja": "japanese", "ko": "korean", "de": "german",
    "fr": "french", "ru": "russian", "pt": "portuguese", "es": "spanish", "it": "italian",
}


def _desc(zh: str, en: str, ja: str) -> dict[str, str]:
    return {"zh-CN": zh, "en": en, "ja": ja}


_OPTIONS = {
    "temperature": OptionSpec("float", 0.9, _desc("采样温度，越高越多变", "Sampling temperature; higher is more varied",
                                                  "サンプリング温度（高いほど多様）"), 0.1, 2.0, 0.05),
    "top_p": OptionSpec("float", 1.0, _desc("核采样阈值", "Nucleus sampling threshold", "核サンプリングの閾値"),
                        0.1, 1.0, 0.05),
    "top_k": OptionSpec("int", 50, _desc("每步候选数", "Candidates per step", "各ステップの候補数"), 1, 200, 1),
    "repetition_penalty": OptionSpec("float", 1.05, _desc("重复惩罚", "Repetition penalty", "繰り返しペナルティ"),
                                     1.0, 2.0, 0.01),
}


def _venv_python(venv: Path) -> Path:
    return venv / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")


class Qwen3VoiceDesigner(VoiceDesigner):
    def __init__(self, venv: str, model: str = "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign",
                 device: str = "cuda:0", dtype: str = "bfloat16", load_timeout: float = 600):
        self.python = _venv_python(Path(venv))
        self.model = model
        self.device = device
        self.dtype = dtype
        self.load_timeout = load_timeout
        self._proc: subprocess.Popen[str] | None = None
        self._stderr: deque[str] = deque(maxlen=40)
        self._caps = DesignCapabilities(languages=frozenset(LANGUAGES), seed=True, options=_OPTIONS)

    @property
    def capabilities(self) -> DesignCapabilities:
        return self._caps

    @property
    def loaded(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def load(self) -> None:
        if self.loaded:
            return
        if not self.python.is_file():
            raise TTSError(f"找不到 Qwen3-TTS 的运行环境 {self.python}；先运行 uv sync --project workers/qwen3-tts")
        self._stderr.clear()
        self._proc = subprocess.Popen(
            [str(self.python), "-I", str(WORKER), "--model", self.model, "--device", self.device,
             "--dtype", self.dtype],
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

    def _drain_stderr(self, proc: subprocess.Popen[str]) -> None:
        assert proc.stderr is not None
        for line in proc.stderr:
            line = line.rstrip()
            if line:
                self._stderr.append(line)
                log.debug("qwen3: %s", line)

    def _receive(self) -> dict:
        assert self._proc is not None and self._proc.stdout is not None
        line = self._proc.stdout.readline()
        if not line:
            self._proc.wait()
            tail = "\n".join(list(self._stderr)[-8:])
            self._proc = None
            raise TTSError(f"Qwen3-TTS 子进程已退出：\n{tail}")
        return json.loads(line)

    def unload(self) -> None:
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

    def design(self, request: DesignRequest) -> Audio:
        self.load()  # 子进程可能在两次请求之间崩溃
        assert self._proc is not None and self._proc.stdin is not None
        fd, out = tempfile.mkstemp(suffix=".wav")
        os.close(fd)
        message = {
            "text": request.text,
            "instruct": request.instruct,
            "language": LANGUAGES.get(request.language or "", "auto"),
            "seed": request.seed,
            "options": dict(request.options),
            "out": out,
        }
        try:
            try:
                self._proc.stdin.write(json.dumps(message, ensure_ascii=False) + "\n")
                self._proc.stdin.flush()
            except OSError:
                pass  # 子进程已经退出，下面的 _receive 会带上它的错误输出
            reply = self._receive()
            if not reply.get("ok"):
                raise TTSError(f"音色设计失败：{reply.get('error')}")
            samples, sr = sf.read(out, dtype="float32", always_2d=True)
            return Audio(samples.mean(axis=1), sr)
        finally:
            Path(out).unlink(missing_ok=True)

    def describe(self) -> dict:
        return {"model": self.model, "device": self.device, "dtype": self.dtype}
