"""音频读写与参考音频预处理。只依赖 numpy / soundfile / soxr。"""
from __future__ import annotations

import io
import struct
from typing import BinaryIO

import numpy as np
import soundfile as sf
import soxr

from .domain import Audio, InvalidRequestError

REFERENCE_SAMPLE_RATE = 24000
MIN_REFERENCE_SECONDS = 1.0
MAX_REFERENCE_SECONDS = 30.0
TARGET_RMS_DBFS = -20.0
PEAK_LIMIT = 10 ** (-1.0 / 20)  # -1 dBFS


def load_reference(src: BinaryIO, start: float | None, end: float | None, normalize: bool) -> Audio:
    """从上传的文件里只读出 [start, end) 这一段，转成单声道 24 kHz 并做响度归一
    （RMS -20 dBFS，峰值不超过 -1 dBFS）。

    长录音可能有几百 MB，所以先用文件头里的时长检查，再 seek 到起点只解码需要的窗口。"""
    if start is not None and end is not None and end <= start:
        raise InvalidRequestError("end 必须大于 start")
    try:
        with sf.SoundFile(src) as f:
            sr = f.samplerate
            s = int((start or 0) * sr)
            e = min(int(end * sr), f.frames) if end is not None else f.frames
            seconds = (e - s) / sr
            if seconds > MAX_REFERENCE_SECONDS:
                raise InvalidRequestError(
                    f"参考音频 {seconds:.1f} 秒太长，请用 start / end 截取 5～15 秒")
            if seconds < MIN_REFERENCE_SECONDS:
                raise InvalidRequestError("参考音频太短（至少 1 秒，建议 5～15 秒）")
            f.seek(s)
            samples = f.read(e - s, dtype="float32", always_2d=True).mean(axis=1)
    except sf.LibsndfileError as exc:
        raise InvalidRequestError(f"无法解析音频文件：{exc}") from exc

    samples = resample(samples, sr, REFERENCE_SAMPLE_RATE)
    if normalize:
        rms = float(np.sqrt(np.mean(samples**2)))
        if rms > 1e-6:
            samples = samples * (10 ** (TARGET_RMS_DBFS / 20) / rms)
        peak = float(np.max(np.abs(samples)))
        if peak > PEAK_LIMIT:
            samples = samples * (PEAK_LIMIT / peak)
    return Audio(samples.astype(np.float32), REFERENCE_SAMPLE_RATE)


def resample(samples: np.ndarray, from_rate: int, to_rate: int) -> np.ndarray:
    return samples if from_rate == to_rate else soxr.resample(samples, from_rate, to_rate)


def to_pcm16(samples: np.ndarray) -> bytes:
    return (np.clip(samples, -1.0, 1.0) * 32767).astype("<i2").tobytes()


def encode(audio: Audio, fmt: str = "wav") -> bytes:
    buf = io.BytesIO()
    sf.write(buf, audio.samples, audio.sample_rate, format=fmt.upper(), subtype="PCM_16")
    return buf.getvalue()


def streaming_wav_header(sample_rate: int) -> bytes:
    """长度未知的 16 位单声道 WAV 头（大小字段填 0xFFFFFFFF），浏览器和大多数播放器都能边下边播。"""
    return (
        b"RIFF" + struct.pack("<I", 0xFFFFFFFF) + b"WAVE"
        + b"fmt " + struct.pack("<IHHIIHH", 16, 1, 1, sample_rate, sample_rate * 2, 2, 16)
        + b"data" + struct.pack("<I", 0xFFFFFFFF)
    )
