import io

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

from tts_service.adapters.indextts import emotion_to_vector
from tts_service.api import create_app
from tts_service.config import load_settings
from tts_service.domain import Capabilities
from tts_service.runtime import EngineManager, EngineSpec
from tts_service.voices import VoiceStore


def wav_bytes(seconds=3.0, sr=44100, channels=2, amp=0.05):
    t = np.arange(int(seconds * sr)) / sr
    mono = amp * np.sin(2 * np.pi * 200 * t)
    data = np.stack([mono] * channels, axis=1)
    buf = io.BytesIO()
    sf.write(buf, data, sr, format="WAV", subtype="PCM_16")
    return buf.getvalue()


@pytest.fixture
def client(tmp_path):
    manager = EngineManager([EngineSpec("fake", "fake", {})], designers=[EngineSpec("fake", "fake", {})])
    app = create_app(manager, VoiceStore(tmp_path / "voices"))
    with TestClient(app) as c:
        yield c


@pytest.fixture
def voice(client):
    r = client.post("/v1/voices", data={"id": "me", "name": "我"},
                    files={"file": ("me.wav", wav_bytes(), "audio/wav")})
    assert r.status_code == 201, r.text
    return r.json()


def test_engines_expose_capabilities(client):
    data = client.get("/v1/engines").json()
    assert data["default"] == "fake"
    caps = data["engines"][0]["capabilities"]
    assert caps["streaming"] is True
    assert "happy" in caps["emotions"]
    pitch = caps["options"]["pitch"]
    assert pitch["type"] == "float" and pitch["default"] == 220.0 and pitch["min"] == 50.0
    assert set(pitch["description"]) == {"zh-CN", "en", "ja"}


def test_voice_is_mono_24k_and_normalized(client, voice):
    assert voice["duration"] == pytest.approx(3.0, abs=0.01)
    audio, sr = sf.read(io.BytesIO(client.get("/v1/voices/me/audio").content))
    assert sr == 24000 and audio.ndim == 1
    rms_db = 20 * np.log10(np.sqrt(np.mean(audio**2)))
    assert rms_db == pytest.approx(-20, abs=0.5)


def test_voice_trim_and_validation(client):
    r = client.post("/v1/voices", data={"id": "cut", "start": "0.5", "end": "2"},
                    files={"file": ("a.wav", wav_bytes(), "audio/wav")})
    assert r.json()["duration"] == pytest.approx(1.5, abs=0.01)
    r = client.post("/v1/voices", data={"id": "Bad ID"},
                    files={"file": ("a.wav", wav_bytes(), "audio/wav")})
    assert r.status_code == 400
    r = client.post("/v1/voices", data={"id": "long"},
                    files={"file": ("a.wav", wav_bytes(seconds=40), "audio/wav")})
    assert r.status_code == 400 and "太长" in r.json()["detail"]


def test_tts_returns_wav_with_timing_headers(client, voice):
    r = client.post("/v1/tts", json={"text": "你好。世界！", "voice": "me", "seed": 1})
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "audio/wav"
    audio, sr = sf.read(io.BytesIO(r.content))
    assert sr == 16000 and len(audio) > 0
    assert float(r.headers["X-Audio-Duration"]) == pytest.approx(len(audio) / sr, abs=0.01)
    assert "X-RTF" in r.headers


def test_emotion_modes_reach_engine(client, voice):
    for emotion in (
        {"type": "vector", "weights": {"happy": 0.6, "surprised": 0.3}},
        {"type": "reference", "voice": "me", "strength": 0.5},
        {"type": "text", "text": "很激动"},
    ):
        r = client.post("/v1/tts", json={"text": "测试。", "voice": "me", "emotion": emotion})
        assert r.status_code == 200, (emotion, r.text)


def test_unknown_things_are_rejected(client, voice):
    cases = [
        ({"text": "测试", "voice": "nobody"}, 404),
        ({"text": "测试", "voice": "me", "engine": "nope"}, 404),
        ({"text": "测试", "voice": "me", "emotion": {"type": "vector", "weights": {"bored": 0.5}}}, 422),
        ({"text": "测试", "voice": "me", "options": {"no_such_option": 1}}, 422),
        ({"text": "测试", "voice": "me", "options": {"pitch": "high"}}, 400),
        ({"text": "测试", "voice": "me", "options": {"pitch": 5000}}, 400),
        ({"text": "   ", "voice": "me"}, 400),
    ]
    for body, status in cases:
        r = client.post("/v1/tts", json=body)
        assert r.status_code == status, (body, r.status_code, r.text)


def test_stream_returns_playable_wav(client, voice):
    with client.stream("POST", "/v1/tts/stream", json={"text": "第一句。第二句。第三句。", "voice": "me"}) as r:
        assert r.status_code == 200
        data = r.read()
    assert data[:4] == b"RIFF" and data[8:12] == b"WAVE"
    pcm = np.frombuffer(data[44:], dtype="<i2")
    assert len(pcm) == 3 * 4 * int(16000 * 0.08)  # 3 句 × 4 字（含句号）


def test_stream_errors_before_first_byte(client, voice):
    r = client.post("/v1/tts/stream", json={"text": "测试", "voice": "nobody"})
    assert r.status_code == 404


def test_load_unload(client):
    assert client.post("/v1/engines/fake/load").json()["loaded"] is True
    assert client.post("/v1/engines/fake/unload").json()["loaded"] is False


def test_delete_voice(client, voice):
    assert client.delete("/v1/voices/me").status_code == 204
    assert client.get("/v1/voices").json() == []


def test_indextts_emotion_order():
    assert emotion_to_vector({"surprised": 0.3, "happy": 0.6}) == [0.6, 0, 0, 0, 0, 0, 0.3, 0]


def test_capabilities_defaults():
    caps = Capabilities()
    assert caps.to_dict()["languages"] == []


def test_config_resolves_relative_paths(tmp_path):
    cfg = tmp_path / "config.toml"
    cfg.write_text(
        '[server]\nvoices_dir = "v"\n'
        '[engines.a]\nadapter = "fake"\n'
        '[engines.b]\nadapter = "fake"\nenabled = false\n'
        '[engines.c]\nadapter = "indextts"\n[engines.c.options]\nmodel_dir = "../models"\nversion = "2.5"\n',
        "utf-8",
    )
    s = load_settings(cfg)
    assert [e.name for e in s.engines] == ["a", "c"]
    assert s.voices_dir == (tmp_path / "v").resolve()
    assert s.engines[1].options["model_dir"] == str((tmp_path.parent / "models").resolve())


def test_design_returns_preview_that_can_be_saved(client):
    body = {"text": "今天天气很好，我们一起去公园散步吧。", "instruct": "低沉的中年男声", "seed": 3}
    r = client.post("/v1/voices/design", json=body)
    assert r.status_code == 200, r.text
    assert r.headers["X-Designer"] == "fake"
    assert client.post("/v1/voices/design", json=body).content == r.content  # 同种子可复现
    assert client.get("/v1/voices").json() == []  # 试听不落盘

    r = client.post("/v1/voices", data={"id": "designed", "note": body["instruct"]},
                    files={"file": ("d.wav", r.content, "audio/wav")})
    assert r.status_code == 201, r.text
    r = client.post("/v1/tts", json={"text": "再见。", "voice": "designed"})
    assert r.status_code == 200


def test_design_validation(client):
    assert client.get("/v1/designers").json()["designers"][0]["name"] == "fake"
    r = client.post("/v1/voices/design", json={"text": "你好", "instruct": "x", "options": {"nope": 1}})
    assert r.status_code == 422
    r = client.post("/v1/voices/design", json={"text": "你好", "instruct": "x", "designer": "nope"})
    assert r.status_code == 404


def test_design_without_designers(tmp_path):
    app = create_app(EngineManager([EngineSpec("fake", "fake", {})]), VoiceStore(tmp_path / "v"))
    with TestClient(app) as c:
        assert c.get("/v1/designers").json() == {"designers": []}
        assert c.post("/v1/voices/design", json={"text": "a", "instruct": "b"}).status_code == 404


def test_qwen3_designer_reports_missing_environment(tmp_path):
    designers = [EngineSpec("qwen3", "qwen3", {"venv": str(tmp_path / "qwen3-tts" / ".venv")})]
    app = create_app(EngineManager([EngineSpec("fake", "fake", {})], designers=designers), VoiceStore(tmp_path / "v"))
    with TestClient(app) as c:
        r = c.post("/v1/voices/design", json={"text": "你好", "instruct": "温柔的女声"})
        assert r.status_code == 400 and f"uv sync --project {tmp_path / 'qwen3-tts'}" in r.json()["detail"]


def test_voxcpm_engine_reports_missing_environment(tmp_path):
    engines = [EngineSpec("voxcpm2", "voxcpm", {"venv": str(tmp_path / "voxcpm" / ".venv")})]
    app = create_app(EngineManager(engines), VoiceStore(tmp_path / "v"))
    with TestClient(app) as c:
        caps = c.get("/v1/engines").json()["engines"][0]["capabilities"]
        assert caps["emotion_modes"] == ["text"] and caps["seed"] is True
        r = c.post("/v1/engines/voxcpm2/load")
        assert r.status_code == 400 and f"uv sync --project {tmp_path / 'voxcpm'}" in r.json()["detail"]
