# Voice Studio

Voice Studio 是在本机运行的零样本声音克隆 Web 服务：提供一段 5～15 秒的录音作为音色，即可用该声音朗读任意中文、英文或日文文本，并控制情感。

与直接调用 [IndexTTS](https://github.com/index-tts/index-tts) 的推理脚本相比，Voice Studio 提供音色库、流式播放、生成记录和 HTTP API；底层模型通过适配器接入，替换或并存多个模型只需修改 `config.toml`。

- 网页工作台：合成、音色库（可从长录音中裁剪片段）、引擎加载与卸载；界面语言为简体中文、English、日本語
- 音色设计：没有录音时，以文字描述（年龄、性别、音色、语速等）生成样本语音并保存为音色，基于 Qwen3-TTS VoiceDesign
- 情感控制：8 维情感向量、参考另一段录音的语气，或以文字描述
- 流式输出：在 RTX 3090 上开启加速后，生成 1 秒音频约需 0.5 秒
- HTTP API，附带 OpenAPI 文档

> 仅克隆本人或已获授权者的声音。生成的音频不得用于冒充、欺诈或其他违法用途。

## 安装

环境要求：NVIDIA 显卡。已在 Windows 11 + RTX 3090（24 GB）上测试。

```powershell
git clone https://github.com/Jannchie/voice-studio
cd voice-studio
.\start.bat
```

Windows 上也可以直接双击 `start.bat`；Linux 使用 `./start.sh`。脚本依次完成以下步骤，每次运行都会重复检查，已完成的步骤直接跳过：

1. 未安装 [uv](https://docs.astral.sh/uv/) 时询问并安装
2. 同步主环境与音色设计环境（首次需下载 PyTorch 等依赖，约数 GB）
3. 缺少 IndexTTS-2.5 权重时询问并下载到 `models/indextts-2.5`（约 11 GB）
4. 启动服务，就绪后打开浏览器

附加参数原样传给服务，例如 `.\start.bat --port 9000`。

### 手动安装

需要 Python 3.11 与 uv：

```powershell
uv sync --extra indextts
uv sync --project workers/qwen3-tts
```

下载模型权重到 `models/`。两个模型合计约 21 GB，可只下载其中一个（一键脚本只下载 2.5）：

```powershell
uvx --from huggingface_hub hf download IndexTeam/IndexTTS-2.5 --local-dir models/indextts-2.5
uvx --from huggingface_hub hf download IndexTeam/IndexTTS-2 --local-dir models/indextts-2
```

两个模型同时加载时显存占用约 20 GB；显存不足时，在 `config.toml` 中只保留一个 IndexTTS 引擎。

## 快速上手

```powershell
.\start.bat
```

已手动安装时也可以直接运行 `uv run voice-studio`。启动时加载并预热默认模型，约需 30 秒。之后打开 <http://127.0.0.1:8000>：

1. 在「音色库」页拖入一段录音，选取 5～15 秒语音清晰的片段并保存
2. 在「合成」页输入文本、选择该音色，点击生成

## 常用用法

通过 API 添加音色并合成。以下示例从 `voice.wav` 中截取 52.3～67.4 秒作为音色，再以偏开心的语气朗读一句话：

```powershell
curl.exe -F file=@voice.wav -F id=me -F name=我 -F start=52.3 -F end=67.4 http://127.0.0.1:8000/v1/voices

curl.exe -X POST http://127.0.0.1:8000/v1/tts -H "Content-Type: application/json" -o out.wav `
  -d '{\"text\": \"今天的发布会到此结束。\", \"voice\": \"me\", \"emotion\": {\"type\": \"vector\", \"weights\": {\"happy\": 0.6}}}'
```

情感的三种写法，分别对应情感向量、参考录音和文字描述：

```json
{"type": "vector", "weights": {"happy": 0.6, "surprised": 0.3}}
{"type": "reference", "voice": "angry-sample", "strength": 0.8}
{"type": "text", "text": "非常激动"}
```

在没有显卡或尚未下载权重的环境中调试界面与接口：将 `config.toml` 中的 `default_engine` 改为 `"fake"`，并为 IndexTTS 引擎加上 `enabled = false`。`fake` 引擎输出正弦波，不加载任何模型。

用文字描述生成音色使用一个独立环境（Qwen3-TTS 依赖的 transformers 版本与 IndexTTS 冲突，因此在子进程中运行），一键脚本会一并安装；手动安装时运行 `uv sync --project workers/qwen3-tts`。首次生成时自动下载约 4.3 GB 的模型权重。在侧栏的「音色设计」页输入描述并生成，把满意的一段保存为音色。

关闭 flash-attn 加速：Windows 上 flash-attn 使用社区构建 [kingbri1/flash-attention](https://github.com/kingbri1/flash-attention) 的 wheel。如不使用，删除 `pyproject.toml` 中 flash-attn 相关的几行，并在 `config.toml` 中设置 `use_accel = false`，生成速度约降低一半。

## 文档

- [HTTP API](docs/api.md)：接口列表、请求格式、情感词表、引擎参数
- [接入新模型](docs/adapters.md)：适配器接口与配置方式
- [前端开发](docs/frontend.md)：Vue 3 + Vite 源码在 `web/`，开发（`pnpm dev`）与构建（`pnpm build`）、界面语言、图标

完整接口定义见运行中服务的 <http://127.0.0.1:8000/docs>。测试使用 `fake` 引擎，不需要 GPU：`uv run pytest`。

网页前端的构建产物已提交在 `src/tts_service/static/`，运行服务不需要 Node。修改界面时需要 Node 与 pnpm：在 `web/` 下运行 `pnpm install` 和 `pnpm dev`（开发服务器把 `/v1` 代理到本机 8000 端口），改完用 `pnpm build` 重新生成产物。

## License

代码以 [MIT](LICENSE) 许可发布。模型权重不随本仓库分发，分别遵循 [IndexTTS](https://github.com/index-tts/index-tts) 与 [Qwen3-TTS](https://github.com/Qwen/Qwen3-TTS) 的模型许可；flash-attn 等依赖各自遵循其许可。
