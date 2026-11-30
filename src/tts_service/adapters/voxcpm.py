"""VoxCPM2 适配器（https://github.com/OpenBMB/VoxCPM）。

voxcpm 的依赖与 IndexTTS 冲突，模型跑在独立环境（workers/voxcpm，`uv sync --project workers/voxcpm`）
的子进程里，加载 = 启动子进程，卸载 = 结束子进程。

语言由模型根据文本自动判断。语气只支持文字描述：VoxCPM2 把正文开头括号里的内容当作风格指令，
例如 "(语速稍快，开心)正文"。

配置示例：

    [engines.voxcpm2]
    adapter = "voxcpm"
    [engines.voxcpm2.options]
    venv = "./workers/voxcpm/.venv"
    model = "./models/voxcpm2"            # 本地目录或 Hugging Face 仓库名 openbmb/VoxCPM2
"""
from __future__ import annotations

from ..domain import Audio, Capabilities, OptionSpec, SynthesisRequest, TextEmotion, localized
from ..engine import TTSEngine
from ._worker import WorkerProcess



_OPTIONS = {
    "cfg_value": OptionSpec("float", 2.0, localized("引导强度，越高越贴近参考音色和文本，过高会失真",
                                                "Guidance scale; higher follows the reference more closely, too high distorts",
                                                "ガイダンス強度（高いほど参照に忠実、高すぎると歪む）"), 1.0, 5.0, 0.1),
    "inference_timesteps": OptionSpec("int", 10, localized("扩散步数，越多越细但越慢", "Diffusion steps; more is finer but slower",
                                                       "拡散ステップ数（多いほど精細だが遅い）"), 4, 50, 1),
    "normalize": OptionSpec("bool", False, localized("文本规范化（数字、符号转读法）", "Text normalization (numbers, symbols)",
                                                 "テキスト正規化（数字・記号の読み）")),
}


class VoxCPMEngine(TTSEngine):
    def __init__(self, venv: str, model: str = "openbmb/VoxCPM2", denoiser: bool = False, load_timeout: float = 600):
        self.model = model
        args = ["--model", model] + (["--denoiser"] if denoiser else [])
        self._worker = WorkerProcess("VoxCPM2", venv, "voxcpm_tts.py", args, load_timeout)
        self._caps = Capabilities(emotion_modes=frozenset({"text"}), seed=True, options=_OPTIONS)

    @property
    def capabilities(self) -> Capabilities:
        return self._caps

    @property
    def loaded(self) -> bool:
        return self._worker.running

    def load(self) -> None:
        self._worker.start()

    def unload(self) -> None:
        self._worker.stop()

    def synthesize(self, request: SynthesisRequest) -> Audio:
        text = request.text
        emo = request.emotion
        if isinstance(emo, TextEmotion) and (style := (emo.text or "").strip()):
            text = f"({style}){text}"
        return self._worker.generate({
            "text": text,
            "reference": str(request.speaker_audio),
            "seed": request.seed,
            "options": dict(request.options),
        })

    def describe(self) -> dict:
        return {"model": self.model}
