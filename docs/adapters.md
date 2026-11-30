# 接入新模型

每个模型由一个适配器接入。适配器继承 `tts_service.engine.TTSEngine`，HTTP 层与前端不需要修改。

## 实现适配器

1. 实现 `capabilities`、`load`、`unload`、`loaded`、`synthesize`；支持流式输出的模型再覆盖 `stream`。
2. 在 `capabilities` 中声明支持的语言、情感模式与引擎参数（`OptionSpec`，含类型、默认值、取值范围和多语言说明）。请求在到达适配器前按此校验，适配器内无需重复检查；前端根据声明生成参数控件。
3. 在 `config.toml` 中添加一节：

```toml
[engines.my-model]
adapter = "my_package.my_module:MyEngine"   # 或在 runtime.BUILTIN_ADAPTERS 中注册简称
preload = false                             # true 表示启动时加载
[engines.my-model.options]                 # 原样传给构造函数
model_dir = "./models/my-model"
```

`options` 中以 `./` 或 `../` 开头的字符串视为相对 `config.toml` 所在目录的路径。

## 音色设计模型

根据文字描述生成样本语音的模型继承 `tts_service.design.VoiceDesigner`，实现 `capabilities`（`DesignCapabilities`：语言、是否支持种子、参数）、`load`、`unload`、`loaded`、`design`，配置写在 `[designers.<名字>]` 下，字段与引擎相同。内置简称见 `runtime.BUILTIN_DESIGNERS`。

## 依赖冲突时的接入方式

依赖与主环境冲突的模型运行在 `workers/<名字>` 的独立环境中：适配器用该环境的解释器启动 `tts_service/workers/` 下对应的脚本，通过标准输入输出逐行交换 JSON，卸载即结束子进程，显存随进程退出释放。启动、请求、停止和错误输出的收集由 `tts_service/adapters/_worker.py` 的 `WorkerProcess` 负责。

内置的两个例子：

- `qwen3`（音色设计，`adapters/qwen3_design.py` + `workers/qwen3_tts.py`，环境 `workers/qwen3-tts`）
- `voxcpm`（合成引擎，`adapters/voxcpm.py` + `workers/voxcpm_tts.py`，环境 `workers/voxcpm`）

## 运行约束

- 适配器模块仅在配置中启用时导入，未使用的模型无需安装其依赖。
- 每个引擎独占一个工作线程，所有调用串行执行，适配器内部无需加锁。
- 若新模型的依赖与 IndexTTS 冲突，可将其作为独立进程运行，再编写一个通过 HTTP 调用该进程的适配器。

可参考 `tts_service/adapters/fake.py`（最小实现）与 `tts_service/adapters/indextts.py`。
