# Voice Studio

本地运行的零样本声音克隆 Web 服务：上传 5～15 秒的录音，就能用这个声音朗读任意文字，并调节情感。底层模型通过适配器接入，目前内置 [IndexTTS-2 / 2.5](https://github.com/index-tts/index-tts)；换模型或并存多个模型只需改配置。

- 网页工作台：合成、音色库（拖入长录音直接裁剪）、引擎管理；界面支持简体中文、English、日本語
- 情感控制：8 维情感向量、参考另一段录音的语气，或用一句话描述
- 流式输出：边生成边播放；RTX 3090 上开启加速后约 0.5 倍实时（生成 1 秒音频约需 0.5 秒）
- HTTP API，自带 OpenAPI 文档

> 只克隆你自己或已获得授权的人的声音。生成的音频请勿用于冒充、欺诈或其他违法用途。

## 安装

需要 NVIDIA 显卡、Python 3.11 和 [uv](https://docs.astral.sh/uv/)，PyTorch 使用 CUDA 12.8 版本。目前在 Windows 11 + RTX 3090（24 GB）上测试过；两个模型同时加载时整卡显存占用约 20 GB，显存不够时在 `config.toml` 里只保留一个 IndexTTS 引擎。

```powershell
git clone https://github.com/Jannchie/voice-studio
cd voice-studio
uv sync --extra indextts
```

再下载模型权重到 `models/`（两个都下载约 21 GB，只用其中一个就只下那个）：

```powershell
uvx --from huggingface_hub hf download IndexTeam/IndexTTS-2.5 --local-dir models/indextts-2.5
uvx --from huggingface_hub hf download IndexTeam/IndexTTS-2 --local-dir models/indextts-2
```

模型权重遵循 [IndexTTS 的模型许可](https://github.com/index-tts/index-tts)，不随本仓库分发。

`use_accel` 加速依赖 flash-attn。Windows 上 flash-attn 没有官方预编译包，`pyproject.toml` 使用了社区构建 [kingbri1/flash-attention](https://github.com/kingbri1/flash-attention) 的 wheel；不想用的话，删掉 `pyproject.toml` 里的 flash-attn 相关几行，并在 `config.toml` 里把 `use_accel` 改成 `false`（速度约慢一倍）。

## 运行

```powershell
uv run voice-studio
```

打开 <http://127.0.0.1:8000> 是工作台，<http://127.0.0.1:8000/docs> 是 API 文档。启动时会加载并预热默认模型，大约需要半分钟。

配置在 `config.toml`。没有显卡或还没下载权重时，把 `default_engine` 改成 `fake`，可以先体验界面和接口。

## API

```powershell
# 添加音色：从长录音里截 52.3～67.4 秒
curl.exe -F file=@voice.wav -F id=me -F name=我 -F start=52.3 -F end=67.4 http://127.0.0.1:8000/v1/voices

# 合成
curl.exe -X POST http://127.0.0.1:8000/v1/tts -H "Content-Type: application/json" -o out.wav `
  -d '{\"text\": \"你好\", \"voice\": \"me\", \"emotion\": {\"type\": \"vector\", \"weights\": {\"happy\": 0.6}}}'
```

| 接口 | 说明 |
|---|---|
| `GET /v1/engines` | 引擎列表、是否已加载、能力（语言、情感模式、流式……） |
| `POST /v1/engines/{name}/load` · `unload` | 手动加载 / 释放显存 |
| `GET/POST /v1/voices`，`DELETE /v1/voices/{id}` | 音色库；上传时可裁剪、自动转单声道 24 kHz 并做响度归一 |
| `POST /v1/tts` | 一次性返回 wav / flac，响应头带 `X-Elapsed`、`X-RTF` |
| `POST /v1/tts/stream` | 边生成边返回的 WAV |

情感有三种写法，引擎不支持的会返回 422：

```json
{"type": "vector", "weights": {"happy": 0.6, "surprised": 0.3}, "strength": 1.0}
{"type": "reference", "voice": "另一个音色 id", "strength": 0.8}
{"type": "text", "text": "非常激动"}
```

情感名是统一词表（`happy angry sad afraid disgusted melancholic surprised calm`），由各适配器映射到模型内部的顺序。

## 接入新模型

1. 继承 `tts_service.engine.TTSEngine`，实现 `capabilities`、`load`、`unload`、`loaded`、`synthesize`，支持流式的再覆盖 `stream`。
2. 在 `capabilities` 里如实声明支持的语言、情感模式和引擎专有参数；请求会先按它校验，适配器里不用重复检查。
3. 在 `config.toml` 里加一节：

```toml
[engines.my-model]
adapter = "my_package.my_module:MyEngine"   # 或在 runtime.BUILTIN_ADAPTERS 里注册简称
[engines.my-model.options]                 # 原样传给构造函数
model_dir = "../my-model/weights"
```

适配器模块只在被配置使用时才导入，没用到的模型不需要装依赖。每个引擎独占一个线程，所有调用串行执行，适配器内部不需要加锁。

如果新模型的依赖和 IndexTTS 冲突，可以把它单独跑成一个进程，再写一个通过 HTTP 调用它的适配器，接口层不用改。

## 前端

`src/tts_service/static/` 是一个没有构建步骤的单页应用（原生 ES 模块），改完刷新即可，服务对静态文件返回 `Cache-Control: no-cache`。

| 文件 | 作用 |
|---|---|
| `index.html` / `style.css` | 外壳与样式（深浅两套主题，全部是 CSS 变量） |
| `app.js` | 路由、主题、界面语言、导航状态 |
| `synth.js` / `voices.js` / `engines.js` | 合成、音色库、引擎三个视图 |
| `ui.js` | 自制组件：下拉、分段、开关、滑块、波形播放器、裁剪器、拖放区、对话框等，不使用浏览器原生控件 |
| `store.js` | 接口调用、全局状态、本地持久化（记录在 IndexedDB，草稿在 localStorage） |
| `i18n.js` / `locales/` | 界面多语言 |
| `icons.json` / `icons.svg` | 用到的图标清单与生成的 sprite |

### 界面语言

内置简体中文、English、日本語。默认跟随浏览器，界面左下角可以手动切换，或选“自动”改回跟随浏览器。

加一种语言：照 `locales/en.js` 写一个 `locales/<代码>.js`（`$code` 是 BCP-47 代码，`$name` 是该语言的自称），在 `locales/index.js` 里登记。如果需要专门的字体，在 `index.html` 的字体链接和 `style.css` 的 `:lang()` 规则里各加一行。本地开发时缺键会在控制台警告并回退到英文。

字体按界面语言切换：拉丁字母与数字用 Figtree，简体中文用 Noto Sans SC，日文用 Noto Sans JP；ID、快捷键等用 Berkeley Mono。

### 图标

图标全部来自 [Jannchie Icons](https://icons.jannchie.com)（`@jannchie/icons-svg`）。用到哪些图标只在 `static/icons.json` 里维护一处，改完运行：

```powershell
uv run python scripts/build_icons.py          # 从固定版本的 jsDelivr 地址取图标，生成 static/icons.svg
uv run python scripts/build_icons.py --check  # 不联网，只核对清单和界面代码是否一致
```

页面运行时只从本服务加载 `icons.svg`，不会请求 CDN。

## 测试

```powershell
uv run pytest
```

测试使用 `fake` 引擎，不需要 GPU 和模型权重。

## 许可

代码以 [MIT](LICENSE) 许可发布。IndexTTS 模型与权重、flash-attn 等依赖各自遵循其许可。
