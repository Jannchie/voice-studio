# 前端开发

`src/tts_service/static/` 是无构建步骤的单页应用（原生 ES 模块），修改后刷新页面即可生效；服务对静态文件返回 `Cache-Control: no-cache`。

| 文件 | 作用 |
|---|---|
| `index.html`、`style.css` | 页面外壳与样式（深浅两套主题，均以 CSS 变量定义） |
| `app.js` | 路由、主题、界面语言、导航状态 |
| `synth.js`、`voices.js`、`engines.js` | 合成、音色库、引擎三个视图 |
| `ui.js` | 自制组件：下拉、分段、开关、滑块、波形播放器、裁剪器、拖放区、对话框等，不使用浏览器原生控件 |
| `store.js` | 接口调用、全局状态、本地持久化（记录存于 IndexedDB，草稿存于 localStorage） |
| `i18n.js`、`locales/` | 界面多语言 |
| `icons.json`、`icons.svg` | 图标清单与生成的 sprite |

## 界面语言

内置简体中文、English、日本語，默认跟随浏览器语言，可在界面左下角切换或选择「自动」。

添加语言：参照 `locales/en.js` 新建 `locales/<代码>.js`（`$code` 为 BCP-47 代码，`$name` 为该语言的自称），并在 `locales/index.js` 中登记。需要专用字体时，在 `index.html` 的字体链接与 `style.css` 的 `:lang()` 规则中各添加一行。本地开发时缺失的键会在控制台警告并回退到英文。

字体随界面语言切换：拉丁字母与数字使用 Figtree，简体中文使用 Noto Sans SC，日文使用 Noto Sans JP；ID、快捷键使用 Berkeley Mono。

## 图标

图标来自 [Jannchie Icons](https://icons.jannchie.com)（`@jannchie/icons-svg`），使用的图标只在 `static/icons.json` 中维护。修改后运行：

```powershell
uv run python scripts/build_icons.py          # 从固定版本的 jsDelivr 地址获取图标，生成 static/icons.svg
uv run python scripts/build_icons.py --check  # 不联网，核对清单与界面代码是否一致
```

页面运行时只从本服务加载 `icons.svg`，不请求 CDN。
