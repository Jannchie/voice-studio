"""音频读写与参考音频预处理。只依赖 numpy / soundfile / soxr。"""
from __future__ import annotations

import io
import struct
from pathlib import Path

import numpy as np
import soundfile as sf
import soxr

from .domain import Audio, InvalidRequestError

REFERENCE_SAMPLE_RATE = 24000
TARGET_RMS_DBFS = -20.0
PEAK_LIMIT = 10 ** (-1.0 / 20)  # -1 dBFS


def read_audio(data: bytes | Path) -> Audio:
    try:
        samples, sr = sf.read(io.BytesIO(data) if isinstance(data, bytes) else data,
                              dtype="float32", always_2d=True)
    except sf.LibsndfileError as exc:
        raise InvalidRequestError(f"无法解析音频文件：{exc}") from exc
    return Audio(samples.mean(axis=1), sr)


def prepare_reference(audio: Audio, start: float | None = None, end: float | None = None,
                      normalize: bool = True) -> Audio:
    """裁剪、转单声道 24kHz、响度归一（RMS -20 dBFS，峰值不超过 -1 dBFS）。"""
    samples = audio.samples
    s = int((start or 0) * audio.sample_rate)
    e = int(end * audio.sample_rate) if end is not None else len(samples)
    samples = samples[s:e]
    if len(samples) < audio.sample_rate * 1:
        raise InvalidRequestError("参考音频太短（至少 1 秒，建议 5～15 秒）")

    if audio.sample_rate != REFERENCE_SAMPLE_RATE:
        samples = soxr.resample(samples, audio.sample_rate, REFERENCE_SAMPLE_RATE)

    if normalize:
        rms = float(np.sqrt(np.mean(samples**2)))
        if rms > 1e-6:
            samples = samples * (10 ** (TARGET_RMS_DBFS / 20) / rms)
        peak = float(np.max(np.abs(samples)))
        if peak > PEAK_LIMIT:
            samples = samples * (PEAK_LIMIT / peak)

    return Audio(samples.astype(np.float32), REFERENCE_SAMPLE_RATE)


def to_pcm16(samples: np.ndarray) -> bytes:
    return (np.clip(samples, -1.0, 1.0) * 32767).astype("<i2").tobytes()


def encode(audio: Audio, fmt: str = "wav") -> bytes:
    buf = io.BytesIO()
    subtype = "PCM_16"
    sf.write(buf, audio.samples, audio.sample_rate, format=fmt.upper(), subtype=subtype)
    return buf.getvalue()


def streaming_wav_header(sample_rate: int, channels: int = 1, bits: int = 16) -> bytes:
    """长度未知的 WAV 头（大小字段填 0xFFFFFFFF），浏览器和大多数播放器都能边下边播。"""
    byte_rate = sample_rate * channels * bits // 8
    block_align = channels * bits // 8
    return (
        b"RIFF" + struct.pack("<I", 0xFFFFFFFF) + b"WAVE"
        + b"fmt " + struct.pack("<IHHIIHH", 16, 1, channels, sample_rate, byte_rate, block_align, bits)
        + b"data" + struct.pack("<I", 0xFFFFFFFF)
    )
