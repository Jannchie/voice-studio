"""Qwen3-TTS VoiceDesign：根据文字描述设计音色。

qwen-tts 固定依赖的 transformers 版本与 IndexTTS 冲突，因此模型跑在独立环境
（workers/qwen3-tts，`uv sync --project workers/qwen3-tts`）的子进程里，
加载 = 启动子进程，卸载 = 结束子进程，显存随进程退出完全释放。
"""
from __future__ import annotations

from ..design import DesignCapabilities, DesignRequest, VoiceDesigner
from ..domain import Audio, OptionSpec, localized
from ._worker import WorkerProcess

# 本服务的语言代码 -> Qwen3-TTS 的语言名
LANGUAGES = {
    "zh": "chinese", "en": "english", "ja": "japanese", "ko": "korean", "de": "german",
    "fr": "french", "ru": "russian", "pt": "portuguese", "es": "spanish", "it": "italian",
}



_OPTIONS = {
    "temperature": OptionSpec("float", 0.9, localized("采样温度，越高越多变", "Sampling temperature; higher is more varied",
                                                  "サンプリング温度（高いほど多様）"), 0.1, 2.0, 0.05),
    "top_p": OptionSpec("float", 1.0, localized("核采样阈值", "Nucleus sampling threshold", "核サンプリングの閾値"),
                        0.1, 1.0, 0.05),
    "top_k": OptionSpec("int", 50, localized("每步候选数", "Candidates per step", "各ステップの候補数"), 1, 200, 1),
    "repetition_penalty": OptionSpec("float", 1.05, localized("重复惩罚", "Repetition penalty", "繰り返しペナルティ"),
                                     1.0, 2.0, 0.01),
}


class Qwen3VoiceDesigner(VoiceDesigner):
    def __init__(self, venv: str, model: str = "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign",
                 device: str = "cuda:0", dtype: str = "bfloat16", load_timeout: float = 600):
        self.model = model
        self.device = device
        self.dtype = dtype
        self._worker = WorkerProcess(
            "Qwen3-TTS", venv, "qwen3_tts.py", ["--model", model, "--device", device, "--dtype", dtype], load_timeout)
        self._caps = DesignCapabilities(languages=frozenset(LANGUAGES), seed=True, options=_OPTIONS)

    @property
    def capabilities(self) -> DesignCapabilities:
        return self._caps

    @property
    def loaded(self) -> bool:
        return self._worker.running

    def load(self) -> None:
        self._worker.start()

    def unload(self) -> None:
        self._worker.stop()

    def design(self, request: DesignRequest) -> Audio:
        return self._worker.generate({
            "text": request.text,
            "instruct": request.instruct,
            "language": LANGUAGES.get(request.language or "", "auto"),
            "seed": request.seed,
            "options": dict(request.options),
        })

    def describe(self) -> dict:
        return {"model": self.model, "device": self.device, "dtype": self.dtype}
