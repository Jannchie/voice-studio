// 界面多语言，建在 vue-i18n 上。
//
// 词典在 locales/ 下，一种语言一个文件；加语言只需要新建一个词典并在 locales/index.ts 里登记。
// 词典的写法沿用原来的格式，所以这里给 vue-i18n 换了一个消息编译器（messageCompiler）：
//
// 消息里的占位符：{name} 原样插入；{s:2} 两位小数；{v:pct} 百分比；
// {at:time|date|when|ago} 时间；{code:lang} 语言名；{t:clock} 分:秒。
// 参数值写成 { $t: 键 | [键, 参数] } 表示“先把它翻译了再插进来”；
// 写成 { $l: { "zh-CN": "…", en: "…" } } 表示服务端给的多语言文字，按当前语言挑一条。
// 复数：词典值写成 { one: "…", other: "…" }，按参数 n 选。
// 键是扁平的（"synth.go" 和 "synth.go.busy" 并存），所以不按点号拆成路径。
//
// 界面上传递文字时用“规格”（Spec）：一个键，或 [键, 参数]。组件的 label 之类都收规格，
// 在模板里用 tk(spec) 翻译；切换语言时 vue-i18n 让用到它的组件重新渲染。

import { createI18n, type MessageContext, type MessageFunction } from "vue-i18n";
import { ref, watch } from "vue";
import LOCALES, { type PluralForms } from "./locales";

export type Args = Record<string, unknown>;
export type Spec = string | readonly [string, Args?];

const FALLBACK_LOCALE = "en";
const STORE_KEY = "tts.locale";
const DICTS = new Map(LOCALES.map((d) => [d.$code, d]));
export const DEV = /^(localhost|127\.0\.0\.1|\[::1\]|.*\.localhost|.*\.test)$/.test(location.hostname);

export const availableLocales = () => LOCALES.map((d) => ({ code: d.$code, name: d.$name }));

// ---- 选语言 ------------------------------------------------------------------

// 从一串 BCP-47 标签里挑出第一个我们有词典的：先精确匹配，再只比主语言（zh-TW → zh-CN）
function matchLocale(tags: readonly string[]): string | null {
  const codes = [...DICTS.keys()];
  for (const tag of tags) {
    const lower = String(tag || "").toLowerCase();
    if (!lower) continue;
    const exact = codes.find((c) => c.toLowerCase() === lower);
    if (exact) return exact;
    const primary = lower.split("-")[0];
    const loose = codes.find((c) => c.toLowerCase().split("-")[0] === primary);
    if (loose) return loose;
  }
  return null;
}

function savedLocale(): string | null {
  try {
    const v = localStorage.getItem(STORE_KEY);
    return v && DICTS.has(v) ? v : null;
  } catch {
    return null;
  }
}

// 浏览器语言能匹配到的词典；匹配不到用英文
export function browserLocale(): string {
  const browser = navigator.languages?.length ? navigator.languages : [navigator.language];
  return matchLocale(browser) || FALLBACK_LOCALE;
}

// 用户的选择：某个语言代码，或 AUTO（没有存过 = 跟随浏览器）
export const AUTO = "auto";
export const preference = ref<string>(savedLocale() ?? AUTO);

// ---- 格式化 ------------------------------------------------------------------

const formatters = new Map<string, unknown>();
function cached<T>(name: string, make: () => T): T {
  const key = `${currentLocale()}|${name}`;
  if (!formatters.has(key)) formatters.set(key, make());
  return formatters.get(key) as T;
}

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

function formatDate(ms: number, style: string): string {
  const d = new Date(ms);
  const now = new Date();
  const locale = currentLocale();
  if (style === "ago") {
    const days = Math.round((dayStart(now) - dayStart(d)) / 86400000);
    if (days >= 0 && days < 7) {
      return cached("ago", () => new Intl.RelativeTimeFormat(locale, { numeric: "auto" })).format(-days, "day");
    }
    style = "date";
  }
  if (style === "when") style = dayStart(d) === dayStart(now) ? "time" : "datetime";
  const sameYear = d.getFullYear() === now.getFullYear();
  const table: Record<string, Intl.DateTimeFormatOptions> = {
    time: { hour: "numeric", minute: "2-digit" },
    datetime: { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
    date: sameYear ? { month: "short", day: "numeric" } : { year: "numeric", month: "short", day: "numeric" },
  };
  const options = table[style];
  return cached(`${style}|${sameYear}`, () => new Intl.DateTimeFormat(locale, options)).format(d);
}

export function formatValue(value: unknown, style?: string): string {
  if (!style) return String(value ?? "");
  const locale = currentLocale();
  if (style === "lang") {
    try {
      return (
        cached("lang", () => new Intl.DisplayNames([locale], { type: "language" })).of(String(value)) || String(value)
      );
    } catch {
      return String(value);
    }
  }
  const n = Number(value);
  if (!Number.isFinite(n)) return "–";
  if (/^\d$/.test(style)) {
    const digits = Number(style);
    return cached(
      `fixed${digits}`,
      () =>
        new Intl.NumberFormat(locale, {
          minimumFractionDigits: digits,
          maximumFractionDigits: digits,
          useGrouping: false,
        }),
    ).format(n);
  }
  if (style === "pct") {
    return cached("pct", () => new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 })).format(n);
  }
  if (style === "clock") {
    const s = Math.max(0, n) + 0.05;
    return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  }
  if (["time", "date", "datetime", "when", "ago"].includes(style)) return formatDate(n, style);
  return String(value);
}

// ---- 消息编译 ----------------------------------------------------------------

export const escapeHtml = (s: unknown) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );

// 服务端给的多语言文字：当前语言 → 英文 → 随便哪一条
const pickLocalized = (texts: Record<string, string> | null | undefined) =>
  texts?.[currentLocale()] ?? texts?.[FALLBACK_LOCALE] ?? Object.values(texts ?? {})[0] ?? "";

// th() 在参数里塞这个标记：插进来的文字要转义，消息本身按 HTML 用
const HTML_FLAG = "$html";

function interpolate(message: string, args: Args): string {
  const asHtml = args[HTML_FLAG] === true;
  return message.replace(/\{(\w+)(?::(\w+))?\}/g, (whole, name: string, style?: string) => {
    if (!Object.hasOwn(args, name)) return whole;
    const value = args[name];
    let text: string;
    if (!value || typeof value !== "object") text = formatValue(value, style);
    else if (Object.hasOwn(value, "$t")) text = tk((value as { $t: Spec }).$t);
    else if (Object.hasOwn(value, "$l")) text = pickLocalized((value as { $l: Record<string, string> }).$l);
    else text = formatValue(value, style);
    return asHtml ? escapeHtml(text) : text;
  });
}

// vue-i18n 只认字符串消息，所以复数词条先用 other 那一条占位，编译时再按键找回完整的各个形式
const compiled = new Map<string, MessageFunction<string>>();
function compile(source: unknown, { locale, key }: { locale: string; key: string }): MessageFunction<string> {
  const id = `${locale}\u0000${key}\u0000${String(source)}`;
  let fn = compiled.get(id);
  if (!fn) {
    const raw = DICTS.get(locale)?.[key];
    const forms = raw && typeof raw === "object" ? (raw as PluralForms) : null;
    const text = String(source);
    fn = (ctx: MessageContext<string>) => {
      const args = (ctx.values ?? {}) as Args;
      let message = text;
      if (forms) {
        const n = Number(args.n);
        const form = cached("plural", () => new Intl.PluralRules(currentLocale())).select(Number.isFinite(n) ? n : 0);
        message = forms[form] ?? forms.other ?? "";
      }
      return interpolate(message, args);
    };
    compiled.set(id, fn);
  }
  return fn;
}

const messages = Object.fromEntries(
  LOCALES.map((d) => [
    d.$code,
    Object.fromEntries(Object.entries(d).map(([k, v]) => [k, typeof v === "object" ? v.other : v])),
  ]),
) as Record<string, Record<string, string>>;

export const i18n = createI18n({
  legacy: false,
  locale: savedLocale() || browserLocale(),
  fallbackLocale: FALLBACK_LOCALE,
  messages,
  messageCompiler: compile as never,
  messageResolver: (obj, path) => ((obj as Record<string, string>)[path as string] ?? null) as never,
  missingWarn: DEV,
  fallbackWarn: false,
  warnHtmlMessage: false,
});

const global = i18n.global;
export const locale = global.locale;
export function currentLocale(): string {
  return global.locale.value;
}

// ---- 翻译 --------------------------------------------------------------------

// t("键", {参数})；tk 接受规格；th 按 HTML 输出（参数会被转义），配合 v-html 用
export const t = (key: string, args?: Args): string => (args ? global.t(key, args) : global.t(key));
export const tk = (spec: Spec): string => (typeof spec === "string" ? t(spec) : t(spec[0], spec[1]));
export const th = (spec: Spec): string => {
  const [key, args] = typeof spec === "string" ? [spec, {}] : [spec[0], spec[1] ?? {}];
  return t(key, { ...args, [HTML_FLAG]: true });
};

export function setPreference(pref: string) {
  if (pref === AUTO) {
    try {
      localStorage.removeItem(STORE_KEY);
    } catch {
      /* 存储不可用时本来也没存 */
    }
    preference.value = AUTO;
    global.locale.value = browserLocale();
  } else if (DICTS.has(pref)) {
    try {
      localStorage.setItem(STORE_KEY, pref);
    } catch {
      /* 存不了就只在本次生效 */
    }
    preference.value = pref;
    global.locale.value = pref;
  }
}

// 换语言时 <html lang> 跟着换，:lang() 字体规则和用户内容的字形都靠它
watch(
  global.locale,
  (code) => {
    document.documentElement.lang = code;
  },
  { immediate: true },
);

// 启动时把所有词典的键互相比一遍，缺了哪个直接在控制台说出来
export function checkDictionaries(): string[] {
  if (!DEV) return [];
  const problems: string[] = [];
  const all = new Set<string>();
  for (const d of LOCALES) for (const k of Object.keys(d)) all.add(k);
  for (const d of LOCALES) {
    const missing = [...all].filter((k) => !Object.hasOwn(d, k));
    if (missing.length) problems.push(`${d.$code}: missing ${missing.join(", ")}`);
    for (const [k, v] of Object.entries(d)) {
      if (v && typeof v === "object" && !Object.hasOwn(v, "other"))
        problems.push(`${d.$code}: plural "${k}" has no "other" form`);
    }
  }
  for (const p of problems) console.warn(`[i18n] ${p}`);
  return problems;
}
