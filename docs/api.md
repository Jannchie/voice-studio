# HTTP API

服务默认监听 `127.0.0.1:8000`，完整的请求与响应定义见 `/docs`（OpenAPI）。

| 接口 | 说明 |
|---|---|
| `GET /v1/engines` | 引擎列表、加载状态与能力（语言、情感模式、流式、引擎参数） |
| `POST /v1/engines/{name}/load`、`POST /v1/engines/{name}/unload` | 手动加载模型或释放显存 |
| `GET /v1/voices`、`POST /v1/voices` | 列出或添加音色 |
| `GET /v1/voices/{id}/audio`、`DELETE /v1/voices/{id}` | 获取音色参考音频，或删除音色 |
| `POST /v1/voices/design` | 根据文字描述生成样本语音（不保存） |
| `GET /v1/designers`、`POST /v1/designers/{name}/load`、`POST /v1/designers/{name}/unload` | 音色设计模型的列表、加载与卸载 |
| `POST /v1/tts` | 一次性返回 `wav` 或 `flac` |
| `POST /v1/tts/stream` | 边生成边返回 WAV |
| `GET /v1/health` | 健康检查 |

## 添加音色

`POST /v1/voices`，`multipart/form-data`：

| 字段 | 说明 |
|---|---|
| `file` | 音频文件（wav / flac / ogg / mp3），任意采样率与声道数 |
| `id` | 音色 ID：以小写字母或数字开头，由小写字母、数字、`-`、`_` 组成，最长 64 个字符 |
| `name` | 显示名称，可选 |
| `start`、`end` | 截取区间（秒），可选；截取后的长度须在 1～30 秒之间 |
| `normalize` | 是否做响度归一，默认 `true` |
| `note` | 备注，可选 |
| `overwrite` | 是否覆盖同 ID 音色，默认 `false` |

服务端只解码截取区间，转为单声道 24 kHz 后保存。

## 用文字描述生成音色

`POST /v1/voices/design` 返回一段 WAV 样本，不写入音色库：

```json
{
  "instruct": "四十岁左右的男性，嗓音低沉浑厚，语速平稳",
  "text": "今天的天气很好，我们一起去公园散散步吧。",
  "seed": 7
}
```

`instruct` 为声音描述（最长 1000 字符），`text` 为样本中朗读的句子（最长 500 字符）；`designer`、`language`、`seed`、`options` 可选，`designer` 省略时使用配置中的第一个设计模型。同一描述每次生成的声音不同，固定 `seed` 可复现。响应头包含 `X-Designer`、`X-Audio-Duration`、`X-Elapsed`。

满意后把这段音频作为 `file` 提交给 `POST /v1/voices` 即保存为音色，之后与上传录音得到的音色用法相同。

## 合成

`POST /v1/tts` 与 `POST /v1/tts/stream` 的请求体：

```json
{
  "text": "今天的发布会到此结束。",
  "voice": "me",
  "engine": "indextts-2.5",
  "language": "zh",
  "emotion": {"type": "vector", "weights": {"happy": 0.6}},
  "seed": 1,
  "options": {"temperature": 0.8},
  "format": "wav"
}
```

除 `text`（最长 5000 字符）与 `voice` 外均为可选；`language` 省略或为 `auto` 时自动判断；`engine` 省略时使用 `default_engine`，`format` 仅对 `/v1/tts` 有效。

`/v1/tts` 的响应头包含 `X-Engine`、`X-Audio-Duration`、`X-Elapsed`、`X-RTF`（生成耗时 / 音频时长）。

`/v1/tts/stream` 返回长度字段未定的 16-bit 单声道 WAV，可边接收边播放。请求校验失败时在发送首字节前返回错误状态码。

## 情感

```json
{"type": "vector", "weights": {"happy": 0.6, "surprised": 0.3}, "strength": 1.0}
{"type": "reference", "voice": "另一个音色 id", "strength": 0.8}
{"type": "text", "text": "非常激动"}
```

情感名使用统一词表：`happy angry sad afraid disgusted melancholic surprised calm`，权重范围 0～1，由各适配器映射到模型内部的顺序。引擎不支持的情感模式返回 422。

## 引擎参数

`options` 中的键与取值范围由引擎在 `GET /v1/engines` 的 `capabilities.options` 中声明，每项包含 `type`（`bool` / `int` / `float`）、`default`、`min`、`max`、`step` 与多语言说明。未声明的键返回 422，类型或范围不符返回 400。

IndexTTS 引擎的参数包括 `temperature`、`top_p`、`top_k`、`repetition_penalty`、`max_text_tokens_per_segment`、`interval_silence`、`diffusion_steps`（声学扩散步数，默认 25）；2.5 版另有 `duration_factor` 与 `text_normalization`。
