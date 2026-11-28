"""Qwen3-TTS VoiceDesign 子进程：由 adapters/qwen3_design.py 用独立环境的解释器启动。

不能导入 tts_service：这个文件跑在 workers/qwen3-tts 的环境里，那里没有主服务的依赖。

协议是逐行 JSON：stdin 收请求，原 stdout 只回协议消息。库自己的输出全部转到 stderr，
避免混进协议流。
    启动完成   -> {"ready": true, "languages": [...]}
    {"text", "instruct", "language", "seed", "options", "out"}
               -> {"ok": true, "sample_rate": 24000}   音频写到 out（WAV）
               -> {"ok": false, "error": "..."}
    {"cmd": "quit"} 退出
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import traceback


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    parser.add_argument("--device", default="cuda:0")
    parser.add_argument("--dtype", default="bfloat16")
    args = parser.parse_args()

    proto = os.fdopen(os.dup(1), "w", encoding="utf-8", buffering=1)
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")  # -I 会忽略 PYTHONIOENCODING

    def reply(msg: dict) -> None:
        proto.write(json.dumps(msg, ensure_ascii=False) + "\n")
        proto.flush()

    import soundfile as sf
    import torch
    from qwen_tts import Qwen3TTSModel

    model = Qwen3TTSModel.from_pretrained(
        args.model, device_map=args.device, dtype=getattr(torch, args.dtype), attn_implementation="sdpa")
    reply({"ready": True, "languages": model.get_supported_languages()})

    for line in sys.stdin:
        req = json.loads(line)
        if req.get("cmd") == "quit":
            break
        try:
            if req.get("seed") is not None:
                torch.manual_seed(req["seed"])
            wavs, sr = model.generate_voice_design(
                text=req["text"], instruct=req["instruct"], language=req.get("language") or "auto",
                **req.get("options", {}))
            sf.write(req["out"], wavs[0], sr)
            reply({"ok": True, "sample_rate": sr})
        except Exception as exc:  # noqa: BLE001 - 把错误交回主进程，子进程继续服务
            traceback.print_exc()
            reply({"ok": False, "error": f"{type(exc).__name__}: {exc}"})


if __name__ == "__main__":
    main()
