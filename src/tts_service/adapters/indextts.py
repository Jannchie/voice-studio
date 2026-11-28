"""IndexTTS-2 / IndexTTS-2.5 适配器（https://github.com/index-tts/index-tts）。

配置示例：

    [engines."indextts-2.5".options]
    version = "2.5"                       # "2" 或 "2.5"
    model_dir = "../index-tts/checkpoints"
    half = true                           # 2.5 用 bf16，2 用 fp16
    use_accel = true                      # 需要 flash-attn
"""
from __future__ import annotations

import gc
import logging
from collections.abc import Iterator, Mapping
from pathlib import Path
from typing import Any

import numpy as np

from ..domain import (
    EMOTIONS,
    Audio,
    Capabilities,
    EmotionMode,
    OptionSpec,
    ReferenceEmotion,
    SynthesisRequest,
    TextEmotion,
    VectorEmotion,
)
from ..engine import TTSEngine

log = logging.getLogger(__name__)

# IndexTTS 情感向量的位置顺序（两个版本相同）
_INDEX_ORDER = ("happy", "angry", "sad", "afraid", "disgusted", "melancholic", "surprised", "calm")
assert set(_INDEX_ORDER) == set(EMOTIONS)

def _desc(zh: str, en: str, ja: str) -> dict[str, str]:
    return {"zh-CN": zh, "en": en, "ja": ja}


# 推理参数白名单。默认值与 IndexTTS 自身的默认值一致；范围只是界面上的合理区间。
_COMMON_OPTIONS = {
    "temperature": OptionSpec("float", 0.8, _desc("采样温度", "Sampling temperature", "サンプリング温度"), 0.1, 2.0, 0.05),
    "top_p": OptionSpec("float", 0.8, _desc("nucleus 采样阈值", "Nucleus sampling threshold", "nucleus サンプリングの閾値"), 0.0, 1.0, 0.05),
    "top_k": OptionSpec("int", 30, _desc("top-k 采样", "Top-k sampling", "top-k サンプリング"), 1, 200, 1),
    "repetition_penalty": OptionSpec("float", 10.0, _desc("重复惩罚", "Repetition penalty", "繰り返しペナルティ"), 1.0, 20.0, 0.5),
    "max_text_tokens_per_segment": OptionSpec(
        "int", 120, _desc("长文本切段时每段的最大 token 数", "Max text tokens per segment", "長文分割時の 1 区間あたり最大トークン数"), 20, 300, 10),
    "interval_silence": OptionSpec(
        "int", 200, _desc("段间静音（毫秒）", "Silence between segments (ms)", "区間の間の無音（ミリ秒）"), 0, 2000, 50),
    "use_random": OptionSpec("bool", False, _desc("情感向量模式下随机挑选情感参考", "Random emotion reference in vector mode", "ベクトルモードで感情参照をランダムに選ぶ")),
    # IndexTTS 把它写死在 infer() 里，不是 infer() 的参数；由 _patch_diffusion_steps 接管
    "diffusion_steps": OptionSpec(
        "int", 25, _desc("声学扩散（CFM）步数，越多越细但越慢", "Acoustic diffusion (CFM) steps; more is finer but slower",
                         "音響拡散（CFM）のステップ数（多いほど精細だが遅い）"), 4, 100, 1),
}
_V25_OPTIONS = {
    **_COMMON_OPTIONS,
    "duration_factor": OptionSpec(
        "float", 1.0, _desc("时长系数，大于 1 变慢", "Duration factor; above 1 is slower", "長さの係数（1 より大きいと遅くなる）"), 0.5, 2.0, 0.05),
    "text_normalization": OptionSpec(
        "bool", True, _desc("文本规范化（数字、符号转读法）", "Text normalization (numbers, symbols)", "テキスト正規化（数字・記号の読み）")),
}
_GENERATION_KWARGS = {"temperature", "top_p", "top_k", "repetition_penalty"}

_LANGS = {
    "2.5": frozenset({"zh", "en", "ja", "es"}),
    "2": frozenset({"zh", "en"}),
}


def _has_kana(text: str) -> bool:
    return any("぀" <= c <= "ヿ" for c in text)


class IndexTTSEngine(TTSEngine):
    def __init__(
        self,
        model_dir: str,
        version: str = "2.5",
        cfg_path: str | None = None,
        device: str | None = None,
        half: bool = True,
        use_accel: bool = False,
        use_torch_compile: bool = False,
        use_cuda_kernel: bool = False,
        use_qwen_emo: bool = False,
        normalize_emotion: bool = True,
        warmup: bool = True,
    ):
        if version not in _LANGS:
            raise ValueError(f"version 只能是 {', '.join(_LANGS)}")
        self.version = version
        self.model_dir = Path(model_dir)
        self.cfg_path = Path(cfg_path) if cfg_path else self.model_dir / "config.yaml"
        self.device = device
        self.half = half
        self.use_accel = use_accel
        self.use_torch_compile = use_torch_compile
        self.use_cuda_kernel = use_cuda_kernel
        self.use_qwen_emo = use_qwen_emo
        self.normalize_emotion = normalize_emotion
        self.warmup = warmup
        self._tts: Any = None
        self._diffusion_steps: int | None = None  # 当前请求的扩散步数；None 表示用 IndexTTS 自己的 25

        modes: set[EmotionMode] = {"vector", "reference"}
        if use_qwen_emo:
            modes.add("text")
        self._caps = Capabilities(
            languages=_LANGS[version],
            emotion_modes=frozenset(modes),
            emotions=frozenset(_INDEX_ORDER),
            streaming=True,
            seed=True,
            options=_V25_OPTIONS if version == "2.5" else _COMMON_OPTIONS,
        )

    # ---- 生命周期 -------------------------------------------------------

    @property
    def capabilities(self) -> Capabilities:
        return self._caps

    @property
    def loaded(self) -> bool:
        return self._tts is not None

    def load(self) -> None:
        if self._tts is not None:
            return
        common: dict[str, Any] = dict(
            cfg_path=str(self.cfg_path),
            model_dir=str(self.model_dir),
            device=self.device,
            use_cuda_kernel=self.use_cuda_kernel,
            use_accel=self.use_accel,
            use_torch_compile=self.use_torch_compile,
            use_qwen_emo=self.use_qwen_emo,
        )
        if self.version == "2.5":
            from indextts.infer_v2_5 import IndexTTS2

            self._tts = IndexTTS2(use_bf16=self.half, **common)
        else:
            from indextts.infer_v2 import IndexTTS2

            self._tts = IndexTTS2(use_fp16=self.half, **common)
        self._patch_diffusion_steps()

        if self.warmup:
            self._warmup()

    def _patch_diffusion_steps(self) -> None:
        """IndexTTS 在 infer() 内部把扩散步数写死为 25 再传给 CFM；包一层 CFM.inference，
        在设置了 self._diffusion_steps 时替换掉这个实参。引擎线程串行执行，同一时间只有一个请求在用它。"""
        cfm = self._tts.s2mel.models["cfm"]
        original = cfm.inference

        def inference(mu, x_lens, prompt, style, f0, n_timesteps, *args, **kwargs):
            steps = self._diffusion_steps or n_timesteps
            return original(mu, x_lens, prompt, style, f0, steps, *args, **kwargs)

        cfm.inference = inference

    def _warmup(self) -> None:
        """加载后先跑一句：use_accel 的 CUDA Graph 捕获、cuDNN 选算法等一次性开销
        都发生在第一次推理里，不预热的话会落在用户的第一个请求上（实测多 10 秒左右）。"""
        import tempfile
        import time

        import soundfile as sf

        sr = 24000
        t = np.arange(sr * 3) / sr
        # 带抖动的低频音 + 少量噪声，充当参考音频；预热只关心计算图，不关心音色
        wav = 0.1 * np.sin(2 * np.pi * 150 * t) * (1 + 0.5 * np.sin(2 * np.pi * 3 * t))
        wav += 0.01 * np.random.default_rng(0).standard_normal(len(t))
        kwargs: dict[str, Any] = {"text": "你好，这是一次预热。", "output_path": None, "verbose": False}
        if self.version == "2.5":
            kwargs["lang"] = "zh"
        t0 = time.perf_counter()
        try:
            with tempfile.TemporaryDirectory() as d:
                path = Path(d) / "warmup.wav"
                sf.write(path, wav.astype(np.float32), sr)
                self._tts.infer(spk_audio_prompt=str(path), **kwargs)
        except Exception:  # noqa: BLE001 - 预热失败不该阻止服务启动
            log.warning("IndexTTS-%s 预热失败，首个请求会慢一些", self.version, exc_info=True)
            return
        log.info("IndexTTS-%s 预热完成，用时 %.1f 秒", self.version, time.perf_counter() - t0)

    def unload(self) -> None:
        if self._tts is None:
            return
        self._tts = None
        gc.collect()
        try:
            import torch

            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        except ImportError:
            pass

    def describe(self) -> dict:
        return {
            "model": f"IndexTTS-{self.version}",
            "model_dir": str(self.model_dir),
            "use_accel": self.use_accel,
            "device": getattr(self._tts, "device", self.device),
        }

    # ---- 推理 -----------------------------------------------------------

    def synthesize(self, request: SynthesisRequest) -> Audio:
        result = self._tts.infer(**self._infer_kwargs(request), output_path=None)
        sample_rate, wav = result  # int16, 形状 [N, 1]
        return Audio(_int16_to_float(np.asarray(wav)), int(sample_rate))

    def stream(self, request: SynthesisRequest) -> Iterator[Audio]:
        # IndexTTS 流式时 yield 的是 [1, N] 的 float 张量，量纲为 int16 范围
        sample_rate = 22050
        for chunk in self._tts.infer(**self._infer_kwargs(request), output_path=None, stream_return=True):
            if chunk is None or not hasattr(chunk, "numpy"):
                continue
            yield Audio(_int16_to_float(chunk.float().numpy()), sample_rate)

    def _infer_kwargs(self, request: SynthesisRequest) -> dict[str, Any]:
        if request.seed is not None:
            _seed_everything(request.seed)

        kwargs: dict[str, Any] = {
            "spk_audio_prompt": str(request.speaker_audio),
            "text": request.text,
            "verbose": False,
        }
        if self.version == "2.5":
            kwargs["lang"] = self._lang(request)
        kwargs.update(self._emotion_kwargs(request))

        options = dict(request.options)
        self._diffusion_steps = options.pop("diffusion_steps", None)
        kwargs.update(options)
        if _GENERATION_KWARGS & request.options.keys():
            kwargs.setdefault("do_sample", True)  # 采样参数只在开启采样时生效
        return kwargs

    def _lang(self, request: SynthesisRequest) -> str:
        if request.language:
            return request.language
        # 没指定语言：有假名按日语，否则按中英混合（IndexTTS 的 "zhen"）
        return "ja" if _has_kana(request.text) else "zhen"

    def _emotion_kwargs(self, request: SynthesisRequest) -> dict[str, Any]:
        emo = request.emotion
        if emo is None:
            return {}
        if isinstance(emo, VectorEmotion):
            vec = emotion_to_vector(emo.weights)
            if self.normalize_emotion:
                vec = self._tts.normalize_emo_vec(vec, apply_bias=True)
            return {"emo_vector": vec, "emo_alpha": emo.strength}
        if isinstance(emo, ReferenceEmotion):
            return {"emo_audio_prompt": str(emo.audio), "emo_alpha": emo.strength}
        if isinstance(emo, TextEmotion):
            return {"use_emo_text": True, "emo_text": emo.text, "emo_alpha": emo.strength}
        raise TypeError(f"未知情感类型 {type(emo).__name__}")


def emotion_to_vector(weights: Mapping[str, float]) -> list[float]:
    return [float(weights.get(name, 0.0)) for name in _INDEX_ORDER]


def _int16_to_float(wav: np.ndarray) -> np.ndarray:
    return (wav.reshape(-1).astype(np.float32) / 32767.0).clip(-1.0, 1.0)


def _seed_everything(seed: int) -> None:
    import random

    import torch

    random.seed(seed)
    np.random.seed(seed % (2**32))
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)
