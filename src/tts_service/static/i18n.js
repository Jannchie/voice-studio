// 界面多语言。
//
// 词典在 locales/ 下，一种语言一个文件；加语言只需要新建一个词典并在 locales/index.js 里登记。
//
// 页面上的文字不是“写死”的，而是“绑定”的：元素带一个 data-i18n 属性，里面是 JSON 规格
//   { "text": 键 | [键, 参数], "html": …, "aria-label": …, "placeholder": …, "data-tip": … }
// localize() 按当前语言把规格填成真正的文字和属性。切换语言时对整页再跑一遍 localize()，
// 所有文字原地更新，不需要重建界面，也就不会丢草稿、记录和正在进行的生成。
//
// 消息里的占位符：{name} 原样插入；{s:2} 两位小数；{v:pct} 百分比；
// {at:time|date|when|ago} 时间；{code:lang} 语言名；{t:clock} 分:秒。
// 参数值写成 { $t: 键 | [键, 参数] } 表示“先把它翻译了再插进来”；
// 写成 { $l: { "zh-CN": "…", en: "…" } } 表示服务端给的多语言文字，按当前语言挑一条。
// 复数：词典值写成 { one: "…", other: "…" }，按参数 n 选。

import LOCALES from "./locales/index.js";

const FALLBACK_LOCALE = "en";
const STORE_KEY = "tts.locale";
const DICTS = new Map(LOCALES.map((d) => [d.$code, d]));
export const DEV = /^(localhost|127\.0\.0\.1|\[::1\]|.*\.localhost|.*\.test)$/.test(location.hostname);

let current = FALLBACK_LOCALE;
let formatters = new Map();
const listeners = new Set();
const warned = new Set();

export const availableLocales = () => LOCALES.map((d) => ({ code: d.$code, name: d.$name }));

// ---- 选语言 ------------------------------------------------------------------

// 从一串 BCP-47 标签里挑出第一个我们有词典的：先精确匹配，再只比主语言（zh-TW → zh-CN）
function matchLocale(tags) {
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

function savedLocale() {
  try {
    const v = localStorage.getItem(STORE_KEY);
    return v && DICTS.has(v) ? v : null;
  } catch { return null; }
}

// 浏览器语言能匹配到的词典；匹配不到用英文
export function browserLocale() {
  const browser = navigator.languages?.length ? navigator.languages : [navigator.language];
  return matchLocale(browser) || FALLBACK_LOCALE;
}

function detectLocale() {
  return savedLocale() || browserLocale();
}

// 用户的选择：某个语言代码，或 AUTO（没有存过 = 跟随浏览器）
export const AUTO = "auto";
export const getPreference = () => savedLocale() ?? AUTO;

export function setPreference(pref) {
  if (pref === AUTO) {
    try { localStorage.removeItem(STORE_KEY); } catch { /* 存储不可用时本来也没存 */ }
    setLocale(browserLocale(), { persist: false });
  } else {
    setLocale(pref);
  }
}

export function setLocale(code, { persist = true } = {}) {
  if (!DICTS.has(code)) return;
  current = code;
  formatters = new Map();
  if (persist) {
    try { localStorage.setItem(STORE_KEY, code); } catch { /* 存不了就只在本次生效 */ }
  }
  document.documentElement.lang = code;
  localize(document.documentElement);
  listeners.forEach((fn) => fn(code));
}

export function onLocaleChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ---- 查词典 ------------------------------------------------------------------

function lookup(key) {
  const dict = DICTS.get(current);
  if (dict && Object.hasOwn(dict, key)) return dict[key];
  if (DEV && !warned.has(`${current}|${key}`)) {
    warned.add(`${current}|${key}`);
    console.warn(`[i18n] missing key "${key}" in locale "${current}"`);
  }
  const fallback = DICTS.get(FALLBACK_LOCALE);
  return fallback && Object.hasOwn(fallback, key) ? fallback[key] : null;
}

// 启动时把所有词典的键互相比一遍，缺了哪个直接在控制台说出来
export function checkDictionaries() {
  if (!DEV) return [];
  const problems = [];
  const all = new Set();
  for (const d of LOCALES) for (const k of Object.keys(d)) all.add(k);
  for (const d of LOCALES) {
    const missing = [...all].filter((k) => !Object.hasOwn(d, k));
    if (missing.length) problems.push(`${d.$code}: missing ${missing.join(", ")}`);
    for (const [k, v] of Object.entries(d)) {
      if (v && typeof v === "object" && !Object.hasOwn(v, "other")) problems.push(`${d.$code}: plural "${k}" has no "other" form`);
    }
  }
  for (const p of problems) console.warn(`[i18n] ${p}`);
  return problems;
}

// ---- 格式化 ------------------------------------------------------------------

function cached(name, make) {
  if (!formatters.has(name)) formatters.set(name, make());
  return formatters.get(name);
}

const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

function formatDate(ms, style) {
  const d = new Date(ms);
  const now = new Date();
  if (style === "ago") {
    const days = Math.round((dayStart(now) - dayStart(d)) / 86400000);
    if (days >= 0 && days < 7) {
      return cached("ago", () => new Intl.RelativeTimeFormat(current, { numeric: "auto" })).format(-days, "day");
    }
    style = "date";
  }
  if (style === "when") style = dayStart(d) === dayStart(now) ? "time" : "datetime";
  const sameYear = d.getFullYear() === now.getFullYear();
  const options = {
    time: { hour: "numeric", minute: "2-digit" },
    datetime: { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
    date: sameYear ? { month: "short", day: "numeric" } : { year: "numeric", month: "short", day: "numeric" },
  }[style];
  return cached(`${style}|${sameYear}`, () => new Intl.DateTimeFormat(current, options)).format(d);
}

export function formatValue(value, style) {
  if (!style) return String(value ?? "");
  if (style === "lang") {
    try {
      return cached("lang", () => new Intl.DisplayNames([current], { type: "language" })).of(value) || String(value);
    } catch { return String(value); }
  }
  const n = Number(value);
  if (!Number.isFinite(n)) return "–";
  if (/^\d$/.test(style)) {
    const digits = Number(style);
    return cached(`fixed${digits}`, () => new Intl.NumberFormat(current, {
      minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false,
    })).format(n);
  }
  if (style === "pct") return cached("pct", () => new Intl.NumberFormat(current, { style: "percent", maximumFractionDigits: 0 })).format(n);
  if (style === "clock") {
    const s = Math.max(0, n) + 0.05;
    return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  }
  if (["time", "date", "datetime", "when", "ago"].includes(style)) return formatDate(n, style);
  return String(value);
}

// ---- 翻译 --------------------------------------------------------------------

export const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// 服务端给的多语言文字：当前语言 → 英文 → 随便哪一条
const pickLocalized = (texts) => texts?.[current] ?? texts?.[FALLBACK_LOCALE] ?? Object.values(texts ?? {})[0] ?? "";

function translate(spec, asHtml) {
  const [key, args] = Array.isArray(spec) ? spec : [spec];
  let message = lookup(key);
  if (message == null) return asHtml ? escapeHtml(key) : key;
  if (typeof message === "object") {
    const n = Number(args?.n);
    const form = cached("plural", () => new Intl.PluralRules(current)).select(Number.isFinite(n) ? n : 0);
    message = message[form] ?? message.other ?? "";
  }
  return message.replace(/\{(\w+)(?::(\w+))?\}/g, (whole, name, style) => {
    if (!args || !Object.hasOwn(args, name)) return whole;
    const value = args[name];
    const text = !value || typeof value !== "object" ? formatValue(value, style)
      : Object.hasOwn(value, "$t") ? translate(value.$t, false)
        : Object.hasOwn(value, "$l") ? pickLocalized(value.$l)
          : formatValue(value, style);
    return asHtml ? escapeHtml(text) : text;
  });
}

// t("键", {参数})；tk 接受规格（键或 [键, 参数]）
export const t = (key, args) => translate(args ? [key, args] : key, false);
export const tk = (spec) => translate(spec, false);

// ---- 绑定到 DOM --------------------------------------------------------------

const normalize = (spec) => (typeof spec === "string" || Array.isArray(spec) ? { text: spec } : spec);

// 写在模板里：<span ${tx("nav.synth")}></span>、<button ${tx({ "aria-label": "common.close" })}>
export function tx(spec) {
  return `data-i18n="${escapeHtml(JSON.stringify(normalize(spec)))}"`;
}

function apply(node) {
  let spec;
  try { spec = JSON.parse(node.dataset.i18n); } catch { return; }
  for (const [target, value] of Object.entries(spec)) {
    if (target === "text") {
      const s = translate(value, false);
      if (node.textContent !== s) node.textContent = s;
    } else if (target === "html") {
      node.innerHTML = translate(value, true);
    } else {
      const s = translate(value, false);
      if (node.getAttribute(target) !== s) node.setAttribute(target, s);
    }
  }
}

// 给已有的元素绑定（或换一个）规格，并立刻填上
export function bind(node, spec) {
  const json = JSON.stringify(normalize(spec));
  if (node.dataset.i18n !== json) node.dataset.i18n = json;
  apply(node);
}

// 改回显示字面内容（比如引擎名、用户起的名字）
export function unbind(node, literal = "") {
  delete node.dataset.i18n;
  node.textContent = literal;
}

export function localize(root) {
  if (!root) return;
  if (root.dataset?.i18n) apply(root);
  root.querySelectorAll?.("[data-i18n]").forEach(apply);
}

current = detectLocale();
document.documentElement.lang = current;
