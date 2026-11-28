# 前端开发

前端源码在 `web/`（Vue 3 + TypeScript + Vite，包管理用 pnpm）。构建产物输出到 `src/tts_service/static/` 并提交进仓库，所以只用 `uv sync` 安装的用户不需要 Node；改了 `web/` 之后要重新构建并把产物一起提交。

## 开发与构建

先在一个终端里启动后端（没有显卡时用 `fake` 引擎，见 README）：

```powershell
uv run voice-studio
```

再在另一个终端里启动 Vite 开发服务器，打开 <http://localhost:5173>。它把 `/v1` 代理到 `http://127.0.0.1:8000`，改代码后页面热更新：

```powershell
cd web
pnpm install
pnpm dev
```

构建（先做类型检查，再输出到 `src/tts_service/static/`，会清空该目录）：

```powershell
pnpm build
```

其他脚本：

| 命令 | 作用 |
|---|---|
| `pnpm typecheck` | `vue-tsc` 类型检查 |
| `pnpm lint` | oxlint |
| `pnpm fmt` / `pnpm fmt:check` | oxfmt 格式化 / 检查（不使用 prettier） |
| `pnpm gen:api` | 从运行中后端的 `/openapi.json` 重新生成 `src/api/schema.d.ts` |

## 文件结构

| 路径 | 作用 |
|---|---|
| `index.html`、`src/style.css` | 页面外壳与样式（深浅两套主题，均以 CSS 变量定义；组件沿用全局类名，不用 scoped 样式） |
| `src/App.vue` | 侧栏、主题、界面语言、引擎状态轮询、全局快捷键 |
| `src/views/synth/` | 合成页：草稿（`draft.ts`）、语气、更多设置、合成请求（`synthesize.ts`，含流式播放）、生成记录 |
| `src/views/voices/` | 音色库：拖入录音、在浏览器里裁剪并只上传选区；保存音色的表单（`voiceForm.ts`、`VoiceFields.vue`）与音色设计页共用 |
| `src/views/design/` | 音色设计：按文字描述生成样本、挑一段保存为音色（未配置设计模型时侧栏不显示） |
| `src/views/engines/` | 引擎：状态、能力、加载与卸载 |
| `src/components/` | 自制控件：下拉、分段、开关、复选框、滑块、数字框、折叠区、拖放区、波形播放器、裁剪器、对话框、提示条、悬浮提示，不使用浏览器原生表单控件 |
| `src/store.ts` | 接口调用、全局状态、本地持久化（记录存于 IndexedDB，草稿存于 localStorage） |
| `src/lib/` | 音频工具（解码、编码 WAV、画波形、同一时间只播一个）、路由、提示条与确认框队列、图标表 |
| `src/i18n/` | 界面多语言（vue-i18n） |
| `src/api/` | `schema.d.ts` 由 `pnpm gen:api` 生成；后端响应没有声明模型，响应类型手写在 `types.ts` |

状态用 Vue 的 `reactive` 放在模块里（`store.ts`、`views/synth/draft.ts`），没有用 Pinia。

## 界面语言

内置简体中文、English、日本語，默认跟随浏览器语言，可在界面左下角切换或选择「自动」。

词典在 `src/i18n/locales/`，写法沿用原来的格式：`{s:2}` 两位小数、`{v:pct}` 百分比、`{at:ago}` 相对日期、`{code:lang}` 语言名；参数写成 `{ $t: 键 }` 表示先翻译再插入，写成 `{ $l: { "zh-CN": "…", en: "…" } }` 表示服务端给的多语言文字（例如引擎参数说明）；复数写成 `{ one: "…", other: "…" }`，按参数 `n` 选。为此 `src/i18n/index.ts` 给 vue-i18n 配了自定义的消息编译器（开发模式下 vue-i18n 会在控制台提示这是实验特性，生产构建里没有这条提示）。

添加语言：参照 `locales/en.ts` 新建 `locales/<代码>.ts`（`$code` 为 BCP-47 代码，`$name` 为该语言的自称），并在 `locales/index.ts` 中登记。需要专用字体时，在 `index.html` 的字体链接与 `style.css` 的 `:lang()` 规则中各添加一行。在 localhost 上运行时，缺失的键会在控制台警告并回退到英文。

字体随界面语言切换：拉丁字母与数字使用 Figtree，简体中文使用 Noto Sans SC，日文使用 Noto Sans JP；ID、快捷键使用 Berkeley Mono。

## 图标

图标来自 [Jannchie Icons](https://icons.jannchie.com)（npm 包 `@jannchie/icons-svg`，版本固定在 `package.json`）。用到的图标在 `src/lib/icons.ts` 中逐个 import，构建时把 SVG 打进包里，运行时不请求 CDN；`<Icon name="…">` 的名字有类型检查。加图标：在 `icons.ts` 里照着加一行 import 和一项映射。
