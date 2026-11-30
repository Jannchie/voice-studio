"""VoxCPM2 子进程：由 adapters/voxcpm.py 用独立环境的解释器启动。

不能导入 tts_service：这个文件跑在 workers/voxcpm 的环境里，那里没有主服务的依赖。

协议是逐行 JSON：stdin 收请求，原 stdout 只回协议消息。库自己的输出全部转到 stderr，
避免混进协议流。
    启动完成   -> {"ready": true, "sample_rate": 48000}
    {"text", "reference", "seed", "options", "out"}
               -> {"ok": true, "sample_rate": 48000}   音频写到 out（WAV）
               -> {"ok": false, "error": "..."}
    reference 为空时按 text 开头括号里的描述设计音色。
    {"cmd": "quit"} 退出
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
import traceback


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    parser.add_argument("--denoiser", action="store_true")
    args = parser.parse_args()

    proto = os.fdopen(os.dup(1), "w", encoding="utf-8", buffering=1)
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")  # -I 会忽略 PYTHONIOENCODING

    def reply(msg: dict) -> None:
        proto.write(json.dumps(msg, ensure_ascii=False) + "\n")
        proto.flush()

    if sys.platform == "win32":
        # torch 2.8 的 static CUDA launcher 在 Windows 上把指针塞进 32 位 long，torch.compile 后的内核会溢出报错
        os.environ.setdefault("TORCHINDUCTOR_USE_STATIC_CUDA_LAUNCHER", "0")

    import soundfile as sf
    import torch
    from voxcpm import VoxCPM

    model = VoxCPM.from_pretrained(args.model, load_denoiser=args.denoiser)
    sr = model.tts_model.sample_rate
    # 预热：触发 torch.compile，免得第一个请求特别慢。克隆路径单独编译，所以拿生成的这段再当一次参考音频
    warm = model.generate(text="你好，这是一段预热用的语音。")
    fd, ref = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    try:
        sf.write(ref, warm, sr)
        model.generate(text="你好。", reference_wav_path=ref)
    finally:
        os.unlink(ref)
    reply({"ready": True, "sample_rate": sr})

    for line in sys.stdin:
        req = json.loads(line)
        if req.get("cmd") == "quit":
            break
        try:
            if req.get("seed") is not None:
                torch.manual_seed(req["seed"])
            kwargs = dict(req.get("options", {}))
            if req.get("reference"):
                kwargs["reference_wav_path"] = req["reference"]
            wav = model.generate(text=req["text"], **kwargs)
            sf.write(req["out"], wav, sr)
            reply({"ok": True, "sample_rate": sr})
        except Exception as exc:  # noqa: BLE001 - 把错误交回主进程，子进程继续服务
            traceback.print_exc()
            reply({"ok": False, "error": f"{type(exc).__name__}: {exc}"})


if __name__ == "__main__":
    main()
