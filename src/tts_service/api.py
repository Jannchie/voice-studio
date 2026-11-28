"""HTTP 层：把 JSON / 表单转换成领域类型，再交给 runtime。"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import audio as audio_io
from .domain import (
    Emotion,
    InvalidRequestError,
    NotFoundError,
    ReferenceEmotion,
    SynthesisRequest,
    TextEmotion,
    TTSError,
    UnsupportedError,
    VectorEmotion,
)
from .runtime import EngineManager
from .voices import VoiceStore

log = logging.getLogger(__name__)
STATIC_DIR = Path(__file__).parent / "static"


# ---- 请求模型 ------------------------------------------------------------

class VectorEmotionIn(BaseModel):
    type: Literal["vector"]
    weights: dict[str, Annotated[float, Field(ge=0, le=1)]]
    strength: float = Field(1.0, ge=0, le=1)


class ReferenceEmotionIn(BaseModel):
    type: Literal["reference"]
    voice: str = Field(description="用音色库里另一段音频的语气")
    strength: float = Field(1.0, ge=0, le=1)


class TextEmotionIn(BaseModel):
    type: Literal["text"]
    text: str | None = None
    strength: float = Field(1.0, ge=0, le=1)


EmotionIn = Annotated[VectorEmotionIn | ReferenceEmotionIn | TextEmotionIn, Field(discriminator="type")]


class TTSIn(BaseModel):
    text: str = Field(min_length=1, max_length=5000)
    voice: str
    engine: str | None = None
    language: str | None = Field(None, description="zh / en / ja ……；省略或 auto 表示自动判断")
    emotion: EmotionIn | None = None
    seed: int | None = None
    format: Literal["wav", "flac"] = "wav"
    options: dict[str, Any] = Field(default_factory=dict)


# ---- 应用 ----------------------------------------------------------------

def create_app(manager: EngineManager, voices: VoiceStore) -> FastAPI:
    @asynccontextmanager
    async def lifespan(_: FastAPI):
        await manager.preload()
        yield
        await manager.close()

    app = FastAPI(title="TTS Service", version="0.1.0", lifespan=lifespan)

    @app.exception_handler(TTSError)
    async def _tts_error(_: Request, exc: TTSError):
        status = 404 if isinstance(exc, NotFoundError) else 422 if isinstance(exc, UnsupportedError) else 400
        return JSONResponse({"detail": str(exc)}, status_code=status)

    def to_domain(body: TTSIn) -> SynthesisRequest:
        emotion: Emotion | None = None
        e = body.emotion
        if isinstance(e, VectorEmotionIn):
            emotion = VectorEmotion({k: v for k, v in e.weights.items() if v > 0}, e.strength)
        elif isinstance(e, ReferenceEmotionIn):
            emotion = ReferenceEmotion(voices.audio_path(e.voice), e.strength)
        elif isinstance(e, TextEmotionIn):
            emotion = TextEmotion(e.text or None, e.strength)
        language = None if body.language in (None, "", "auto") else body.language
        return SynthesisRequest(
            text=body.text,
            speaker_audio=voices.audio_path(body.voice),
            language=language,
            emotion=emotion,
            seed=body.seed,
            options=body.options,
        )

    # -- 引擎

    @app.get("/v1/engines")
    async def list_engines():
        return {"default": manager.default, "engines": [h.describe() for h in manager.all()]}

    @app.post("/v1/engines/{name}/load")
    async def load_engine(name: str):
        handle = manager.get(name)
        await handle.load()
        return handle.describe()

    @app.post("/v1/engines/{name}/unload")
    async def unload_engine(name: str):
        handle = manager.get(name)
        await handle.unload()
        return handle.describe()

    # -- 音色

    @app.get("/v1/voices")
    async def list_voices():
        return [v.to_dict() for v in voices.list()]

    @app.post("/v1/voices", status_code=201)
    async def create_voice(
        file: Annotated[UploadFile, File(description="参考音频，wav / flac / ogg / mp3")],
        id: Annotated[str, Form()],
        name: Annotated[str, Form()] = "",
        start: Annotated[float | None, Form(ge=0)] = None,
        end: Annotated[float | None, Form(gt=0)] = None,
        normalize: Annotated[bool, Form()] = True,
        note: Annotated[str, Form()] = "",
        overwrite: Annotated[bool, Form()] = False,
    ):
        if start is not None and end is not None and end <= start:
            raise InvalidRequestError("end 必须大于 start")
        raw = audio_io.read_audio(await file.read())
        ref = audio_io.prepare_reference(raw, start, end, normalize)
        if ref.duration > 30:
            raise InvalidRequestError(
                f"参考音频 {ref.duration:.1f} 秒太长，请用 start / end 截取 5～15 秒")
        return voices.create(id, name, ref, note, overwrite).to_dict()

    @app.get("/v1/voices/{voice_id}/audio")
    async def voice_audio(voice_id: str):
        return FileResponse(voices.audio_path(voice_id), media_type="audio/wav")

    @app.delete("/v1/voices/{voice_id}", status_code=204)
    async def delete_voice(voice_id: str):
        voices.delete(voice_id)
        return Response(status_code=204)

    # -- 合成

    @app.post("/v1/tts", responses={200: {"content": {"audio/wav": {}, "audio/flac": {}}}})
    async def tts(body: TTSIn):
        handle = manager.get(body.engine)
        result = await handle.synthesize(to_domain(body))
        data = audio_io.encode(result.audio, body.format)
        return Response(
            data,
            media_type=f"audio/{body.format}",
            headers={
                "X-Engine": handle.name,
                "X-Audio-Duration": f"{result.audio.duration:.3f}",
                "X-Elapsed": f"{result.elapsed:.3f}",
                "X-RTF": f"{result.elapsed / max(result.audio.duration, 1e-6):.3f}",
            },
        )

    @app.post("/v1/tts/stream", responses={200: {"content": {"audio/wav": {}}}})
    async def tts_stream(body: TTSIn):
        """边生成边返回的 WAV（长度未知）。只有在引擎声明 streaming 时才真正分段。"""
        handle = manager.get(body.engine)
        request = to_domain(body)
        chunks = handle.stream(request)
        try:
            first = await anext(chunks)  # 先拿到第一段，出错能以正常的 HTTP 错误返回
        except StopAsyncIteration:
            raise InvalidRequestError("引擎没有产出任何音频") from None

        async def body_iter():
            yield audio_io.streaming_wav_header(first.sample_rate)
            yield audio_io.to_pcm16(first.samples)
            async for chunk in chunks:
                if chunk.sample_rate != first.sample_rate:
                    log.warning("流式分段采样率不一致：%s != %s", chunk.sample_rate, first.sample_rate)
                yield audio_io.to_pcm16(chunk.samples)

        return StreamingResponse(body_iter(), media_type="audio/wav",
                                 headers={"X-Engine": handle.name})

    # -- 其他

    @app.get("/v1/health")
    async def health():
        return {"ok": True, "engines": {h.name: h.engine.loaded for h in manager.all()}}

    @app.get("/v1/emotions")
    async def emotions():
        from .domain import EMOTIONS
        return list(EMOTIONS)

    app.mount("/", NoCacheStaticFiles(directory=STATIC_DIR, html=True), name="static")
    return app


class NoCacheStaticFiles(StaticFiles):
    """前端没有构建步骤、文件名不带哈希，让浏览器每次都向服务器确认（命中时仍是 304）。"""

    def file_response(self, *args, **kwargs):
        response = super().file_response(*args, **kwargs)
        response.headers["Cache-Control"] = "no-cache"
        return response
