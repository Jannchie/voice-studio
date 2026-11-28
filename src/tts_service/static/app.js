// 应用外壳：路由、主题、语言、导航上的状态，以及把三个视图接到一起。

import * as ui from "./ui.js";
import {
  t, bind, unbind, localize, availableLocales, onLocaleChange, checkDictionaries,
  AUTO, browserLocale, getPreference, setPreference,
} from "./i18n.js";
import { state, on, currentEngine, refreshEngines, refreshVoices, loadHistory, loadLocal, saveLocal, errorSpec } from "./store.js";
import { initSynth } from "./synth.js";
import { initVoices } from "./voices.js";
import { initEngines } from "./engines.js";

const ROUTES = ["synth", "voices", "engines"]; // 标题在词典里：nav.<route>
const views = Object.fromEntries(ROUTES.map((r) => [r, document.getElementById(`view-${r}`)]));
const navLinks = [...document.querySelectorAll(".nav a")];

checkDictionaries();

// ---- 路由 --------------------------------------------------------------------

const routeOf = () => {
  const r = location.hash.replace(/^#\/?/, "");
  return ROUTES.includes(r) ? r : "synth";
};
function goto(route) {
  if (routeOf() === route) applyRoute();
  else location.hash = `#/${route}`;
}
let currentRoute = null;
const paintTitle = () => { document.title = t("app.title", { view: { $t: `nav.${currentRoute}` }, app: { $t: "app.name" } }); };
function applyRoute() {
  const route = routeOf();
  if (route === currentRoute) return;
  if (currentRoute) ui.stopAllAudio(); // 离开页面时别让试听继续响
  currentRoute = route;
  for (const [name, node] of Object.entries(views)) node.hidden = name !== route;
  for (const a of navLinks) {
    if (a.dataset.route === route) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  paintTitle();
  // 原来聚焦的元素如果跟着旧页面一起藏起来了，把焦点交给新页面
  const active = document.activeElement;
  if (active && active !== document.body && active.offsetParent === null) views[route].focus({ preventScroll: true });
  if (route === "engines") refreshEngines().catch(() => {});
}
addEventListener("hashchange", applyRoute);
onLocaleChange(paintTitle);

// ---- 主题和语言 --------------------------------------------------------------

const prefs = loadLocal("tts.prefs", { theme: "auto" });

// 换主题一律瞬间完成：很多控件对颜色、背景有 hover 过渡，换主题时它们会一起渐变。
// 先挂上 .theme-instant（CSS 里把所有 transition 关掉），新颜色生效后再撤掉。
// 第一帧的样式计算在挂着这个类时完成，第二帧开头才撤掉，所以不会补播过渡。
function instantly(fn) {
  const root = document.documentElement;
  root.classList.add("theme-instant");
  fn();
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("theme-instant")));
}

function applyTheme() {
  instantly(() => {
    if (prefs.theme === "auto") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = prefs.theme;
  });
}
// 跟随系统时，系统切换深浅色也要瞬间完成。媒体查询的 change 事件在同一帧的样式计算之前派发。
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (prefs.theme === "auto") instantly(() => {});
});
const themeSeg = ui.segmented({
  label: "theme.label", size: "sm", iconOnly: true, value: prefs.theme,
  options: [
    { value: "auto", i18n: "theme.auto", icon: "contrast", tip: "theme.auto" },
    { value: "light", i18n: "theme.light", icon: "sun", tip: "theme.light" },
    { value: "dark", i18n: "theme.dark", icon: "moon", tip: "theme.dark" },
  ],
  onChange: (v) => { prefs.theme = v; saveLocal("tts.prefs", prefs); applyTheme(); },
});
document.querySelector('[data-slot="theme"]').append(themeSeg.root);
applyTheme();

// 语言名用各自的写法（词典里的 $name），所以不随界面语言变化。
// 第一项“跟随浏览器”：不存偏好，后面括注当前浏览器会解析成哪种语言。
const browserName = () => availableLocales().find((l) => l.code === browserLocale())?.name ?? "";
const langOptions = () => [
  { value: AUTO, i18n: "lang.auto", hint: browserName() },
  ...availableLocales().map((l) => ({ value: l.code, label: l.name, lang: l.code })),
];
const langSelect = ui.select({
  label: "lang.label", size: "sm", leading: "languages", value: getPreference(),
  options: langOptions(),
  onChange: (pref) => setPreference(pref),
});
langSelect.root.classList.add("lang-select");
document.querySelector('[data-slot="lang"]').append(langSelect.root);
// 语言从别处被改掉时，选择器跟着走；“跟随浏览器”的文字也要换成新语言
onLocaleChange(() => { langSelect.setOptions(langOptions()); langSelect.value = getPreference(); });
addEventListener("languagechange", () => {
  langSelect.setOptions(langOptions());
  if (getPreference() === AUTO) setPreference(AUTO);
});

// ---- 视图 --------------------------------------------------------------------

const synth = initSynth(views.synth, { goto });
initVoices(views.voices);
initEngines(views.engines, { goto });
localize(document.body); // index.html 里写死的那部分

// ---- 导航栏上的状态 ----------------------------------------------------------

const engineChip = document.querySelector(".engine-chip");
const chipDot = engineChip.querySelector(".dot");
const chipName = engineChip.querySelector(".engine-chip-name");
const chipState = engineChip.querySelector(".engine-chip-state");
const voiceCount = document.querySelector('[data-count="voices"]');
function paintChip() {
  const eng = currentEngine();
  if (!state.online) {
    chipDot.className = "dot is-off";
    bind(chipName, "chip.offline");
    bind(chipState, "chip.retrying");
    return;
  }
  if (eng) unbind(chipName, eng.name); else bind(chipName, "chip.none");
  const busy = state.busy || (eng?.queue ?? 0) > 0;
  chipDot.className = `dot ${busy ? "is-busy" : eng?.loaded ? "is-on" : ""}`;
  if (!eng) unbind(chipState, "");
  else bind(chipState, busy ? "engine.status.working" : eng.loaded ? "engine.status.ready" : "chip.unloaded");
}
on("engines", paintChip);
on("engine", paintChip);
on("voices", () => {
  voiceCount.textContent = state.voices.length;
  voiceCount.hidden = state.voices.length === 0;
});

// ---- 全局键盘和拖放 ----------------------------------------------------------

addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && currentRoute === "synth" && !document.querySelector(".backdrop")) {
    e.preventDefault();
    synth.submit();
  }
});
// 文件拖到页面空白处时，别让浏览器直接打开它
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => e.preventDefault());

// ---- 启动 --------------------------------------------------------------------

applyRoute();

async function boot() {
  const results = await Promise.allSettled([refreshEngines(), refreshVoices(), loadHistory()]);
  const failed = results.find((r) => r.status === "rejected");
  if (failed) ui.toast(errorSpec(failed.reason), { type: "error" });
}
boot();

// 定时刷新引擎状态（全应用只有这一处轮询）：在引擎页、正在生成或断线时每 4 秒一次；
// 正在等模型加载时每 2 秒一次，好让“加载中”及时变成“生成中”。页面不可见时暂停，
// 断线恢复后顺便把音色也拉回来。
let wasOnline = true;
let pollTick = 0;
setInterval(async () => {
  pollTick++;
  if (document.hidden) return;
  const loadingModel = state.busy && !currentEngine()?.loaded;
  if (!loadingModel && (pollTick % 2 || (currentRoute !== "engines" && state.online && !state.busy))) return;
  await refreshEngines().catch(() => {});
  if (state.online && !wasOnline) refreshVoices().catch(() => {});
  wasOnline = state.online;
}, 2000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshEngines().catch(() => {});
});
