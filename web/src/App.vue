<script setup lang="ts">
// 应用外壳：路由、主题、语言、导航上的状态，以及把三个视图接到一起。
import { computed, onBeforeUnmount, ref, useTemplateRef, watch, watchEffect } from "vue";
import DialogHost from "./components/DialogHost.vue";
import Icon from "./components/Icon.vue";
import Segmented from "./components/Segmented.vue";
import Select from "./components/Select.vue";
import ToastHost from "./components/ToastHost.vue";
import Tooltip from "./components/Tooltip.vue";
import type { SegOption, SelectOption } from "./components/types";
import { AUTO, availableLocales, browserLocale, locale, preference, setPreference, t, tk } from "./i18n";
import { stopAllAudio } from "./lib/audio";
import type { IconName } from "./lib/icons";
import { route, type Route } from "./lib/route";
import { toast } from "./lib/toast";
import {
  currentEngine,
  errorSpec,
  loadHistory,
  loadLocal,
  refreshEngines,
  refreshVoices,
  saveLocal,
  state,
} from "./store";
import DesignView from "./views/design/DesignView.vue";
import EnginesView from "./views/engines/EnginesView.vue";
import SynthView from "./views/synth/SynthView.vue";
import VoicesView from "./views/voices/VoicesView.vue";

const synth = useTemplateRef<InstanceType<typeof SynthView>>("synth");
const voices = useTemplateRef<InstanceType<typeof VoicesView>>("voices");
const engines = useTemplateRef<InstanceType<typeof EnginesView>>("engines");
const designView = useTemplateRef<InstanceType<typeof DesignView>>("designView");
const viewEl = (r: Route) => ({ synth, voices, design: designView, engines })[r].value?.$el as HTMLElement | undefined;

const NAV: { route: Route; icon: IconName }[] = [
  { route: "synth", icon: "audio-lines" },
  { route: "voices", icon: "mic" },
  { route: "design", icon: "wand" },
  { route: "engines", icon: "cpu" },
];
// 没有配置音色设计模型时不显示「音色设计」
const navItems = computed(() => NAV.filter((n) => n.route !== "design" || state.designers.length));

// ---- 路由 --------------------------------------------------------------------

watchEffect(() => {
  document.title = t("app.title", { view: { $t: `nav.${route.value}` }, app: { $t: "app.name" } });
});
watch(
  route,
  (r) => {
    stopAllAudio(); // 离开页面时别让试听继续响
    // 原来聚焦的元素如果跟着旧页面一起藏起来了，把焦点交给新页面
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body && active.offsetParent === null) viewEl(r)?.focus({ preventScroll: true });
    if (r === "engines") refreshEngines().catch(() => {});
  },
  { flush: "post" },
);

// ---- 主题 --------------------------------------------------------------------

type Theme = "auto" | "light" | "dark";
const prefs = loadLocal<{ theme: Theme }>("tts.prefs", { theme: "auto" });

// 换主题一律瞬间完成：很多控件对颜色、背景有 hover 过渡，换主题时它们会一起渐变。
// 先挂上 .theme-instant（CSS 里把所有 transition 关掉），新颜色生效后再撤掉。
// 第一帧的样式计算在挂着这个类时完成，第二帧开头才撤掉，所以不会补播过渡。
function instantly(fn: () => void) {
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
const darkQuery = matchMedia("(prefers-color-scheme: dark)");
const onSystemTheme = () => prefs.theme === "auto" && instantly(() => {});
darkQuery.addEventListener("change", onSystemTheme);
applyTheme();

const themeOptions: SegOption[] = [
  { value: "auto", i18n: "theme.auto", icon: "contrast", tip: "theme.auto" },
  { value: "light", i18n: "theme.light", icon: "sun", tip: "theme.light" },
  { value: "dark", i18n: "theme.dark", icon: "moon", tip: "theme.dark" },
];
const theme = ref<Theme>(prefs.theme);
function setTheme(v: string) {
  theme.value = prefs.theme = v as Theme;
  saveLocal("tts.prefs", prefs);
  applyTheme();
}

// ---- 语言 --------------------------------------------------------------------

// 语言名用各自的写法（词典里的 $name），所以不随界面语言变化。
// 第一项“跟随浏览器”：不存偏好，后面括注当前浏览器会解析成哪种语言。
const browserTick = ref(0);
const langOptions = computed<SelectOption[]>(() => {
  void browserTick.value;
  void locale.value;
  const browserName = availableLocales().find((l) => l.code === browserLocale())?.name ?? "";
  return [
    { value: AUTO, i18n: "lang.auto", hint: browserName },
    ...availableLocales().map((l) => ({ value: l.code, label: l.name, lang: l.code })),
  ];
});
const onLanguageChange = () => {
  browserTick.value++;
  if (preference.value === AUTO) setPreference(AUTO);
};
addEventListener("languagechange", onLanguageChange);

// ---- 导航栏上的状态 ----------------------------------------------------------

const chip = computed(() => {
  const eng = currentEngine();
  if (!state.enginesLoaded) return { dot: "", name: "…", state: tk("chip.connecting") };
  if (!state.online) return { dot: "is-off", name: tk("chip.offline"), state: tk("chip.retrying") };
  const busy = state.busy || (eng?.queue ?? 0) > 0;
  return {
    dot: busy ? "is-busy" : eng?.loaded ? "is-on" : "",
    name: eng ? eng.name : tk("chip.none"),
    state: !eng ? "" : tk(busy ? "engine.status.working" : eng.loaded ? "engine.status.ready" : "chip.unloaded"),
  };
});

// ---- 全局键盘和拖放 ----------------------------------------------------------

function onKey(e: KeyboardEvent) {
  if (
    e.key === "Enter" &&
    (e.ctrlKey || e.metaKey) &&
    (route.value === "synth" || route.value === "design") &&
    !document.querySelector(".backdrop")
  ) {
    e.preventDefault();
    if (route.value === "design") designView.value?.submit();
    else synth.value?.submit();
  }
}
// 文件拖到页面空白处时，别让浏览器直接打开它
const prevent = (e: Event) => e.preventDefault();
addEventListener("keydown", onKey);
addEventListener("dragover", prevent);
addEventListener("drop", prevent);

// ---- 启动 --------------------------------------------------------------------

async function boot() {
  const results = await Promise.allSettled([refreshEngines(), refreshVoices(), loadHistory()]);
  const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed) toast(errorSpec(failed.reason), { type: "error" });
}
boot();

// 定时刷新引擎状态（全应用只有这一处轮询）：在引擎页、正在生成或断线时每 4 秒一次；
// 正在等模型加载时每 2 秒一次，好让“加载中”及时变成“生成中”。页面不可见时暂停，
// 断线恢复后顺便把音色也拉回来。
let wasOnline = true;
let pollTick = 0;
const poll = setInterval(async () => {
  pollTick++;
  if (document.hidden) return;
  const loadingModel = state.busy && !currentEngine()?.loaded;
  if (!loadingModel && (pollTick % 2 || (route.value !== "engines" && state.online && !state.busy))) return;
  await refreshEngines().catch(() => {});
  if (state.online && !wasOnline) refreshVoices().catch(() => {});
  wasOnline = state.online;
}, 2000);
const onVisible = () => {
  if (!document.hidden) refreshEngines().catch(() => {});
};
document.addEventListener("visibilitychange", onVisible);

onBeforeUnmount(() => {
  clearInterval(poll);
  darkQuery.removeEventListener("change", onSystemTheme);
  removeEventListener("languagechange", onLanguageChange);
  removeEventListener("keydown", onKey);
  removeEventListener("dragover", prevent);
  removeEventListener("drop", prevent);
  document.removeEventListener("visibilitychange", onVisible);
});
</script>

<template>
  <div class="app">
    <aside class="rail">
      <div class="rail-top">
        <a class="brand" href="#/synth" :aria-label="tk('app.home')">
          <span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>
          <span class="brand-text"><strong>{{ tk("app.name") }}</strong><small class="mono">tts-service</small></span>
        </a>
        <div class="rail-tools">
          <div>
            <Select
              class="lang-select"
              :model-value="preference"
              :options="langOptions"
              label="lang.label"
              size="sm"
              leading="languages"
              @update:model-value="setPreference"
            />
          </div>
          <div>
            <Segmented
              :model-value="theme"
              :options="themeOptions"
              label="theme.label"
              size="sm"
              icon-only
              @update:model-value="setTheme"
            />
          </div>
        </div>
      </div>
      <nav class="nav" :aria-label="tk('nav.label')">
        <a
          v-for="n in navItems"
          :key="n.route"
          :href="`#/${n.route}`"
          :aria-current="route === n.route ? 'page' : undefined"
        >
          <Icon :name="n.icon" />
          <span>{{ tk(`nav.${n.route}`) }}</span>
          <span v-if="n.route === 'voices' && state.voices.length" class="count num">{{ state.voices.length }}</span>
        </a>
      </nav>
      <div class="rail-foot">
        <a class="engine-chip" href="#/engines" :aria-label="tk('chip.aria')">
          <i class="dot" :class="chip.dot" aria-hidden="true"></i>
          <span class="engine-chip-text">
            <span class="engine-chip-name">{{ chip.name }}</span>
            <span class="engine-chip-state">{{ chip.state }}</span>
          </span>
        </a>
      </div>
    </aside>
    <main class="main">
      <SynthView ref="synth" :hidden="route !== 'synth'" />
      <VoicesView ref="voices" :hidden="route !== 'voices'" />
      <DesignView ref="designView" :hidden="route !== 'design'" />
      <EnginesView ref="engines" :hidden="route !== 'engines'" />
    </main>
  </div>
  <Tooltip />
  <ToastHost />
  <DialogHost />
</template>
