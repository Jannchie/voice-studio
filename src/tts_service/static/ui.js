// 自制组件库：下拉选择、分段选择、开关、复选框、滑块、数字框、折叠区、拖放区、
// 波形播放器、裁剪器、对话框、提示条、悬浮提示。
// 不使用浏览器自带控件的外观；指针、键盘和 ARIA 都在这里自己实现。
//
// 文字约定：凡是界面文案，参数传的都是 i18n 规格（键，或 [键, 参数]）；
// 用户内容（音色名、引擎名……）才传字面量，对应的字段名是 label / hint。

import { DEV, t, tk, tx, bind, localize, onLocaleChange, formatValue, escapeHtml as esc } from "./i18n.js";

export { esc };

// 图标来自 Jannchie Icons（https://icons.jannchie.com）。用到哪些图标登记在 icons.json 里，
// scripts/build_icons.py 按它生成同源的 icons.svg；这里只是引用其中的 <symbol>，颜色跟随文字。
export function icon(name, cls = "") {
  if (DEV) checkIcon(name);
  return `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="icons.svg#${name}"/></svg>`;
}

// 开发时核对：引用了 sprite 里没有的图标就在控制台提醒
const requestedIcons = new Set();
let spriteIds = null;
function checkIcon(name) {
  if (!spriteIds) { requestedIcons.add(name); return; }
  if (!spriteIds.has(name) && !requestedIcons.has(`!${name}`)) {
    requestedIcons.add(`!${name}`);
    console.warn(`[icons] "${name}" is not in icons.svg; add it to icons.json and run scripts/build_icons.py`);
  }
}
if (DEV) {
  fetch("icons.svg").then((r) => r.text()).then((text) => {
    spriteIds = new Set([...text.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]));
    for (const name of [...requestedIcons]) checkIcon(name);
  }).catch(() => {});
}

// 用户内容的 lang 属性（决定汉字用中文还是日文字形）；没有语言就什么都不加
export const langAttr = (code) => (code ? ` lang="${esc(code)}"` : "");

export function el(html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html.trim();
  const node = tpl.content.firstElementChild;
  localize(node);
  return node;
}

// 一段文字：给了 i18n 规格就绑定，否则当字面量转义输出
const textTag = (cls, literal, spec, tag = "span", lang = "") => {
  const attrs = `${cls ? ` class="${cls}"` : ""}${langAttr(lang)}`;
  return spec ? `<${tag}${attrs} ${tx(spec)}></${tag}>` : `<${tag}${attrs}>${esc(literal)}</${tag}>`;
};

let uid = 0;
const nextId = (p) => `${p}-${++uid}`;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

const clock = (s) => formatValue(s, "clock");

// 主题或语言切换时需要重画 canvas。波形的两个颜色也在这时重新读：
// getComputedStyle 不便宜，平时用缓存，不跟着每一帧去取。
const redrawers = new Set();
let waveColors = null;
function getWaveColors(node) {
  if (waveColors) return waveColors;
  const style = getComputedStyle(node);
  const colors = { accent: style.getPropertyValue("--accent").trim(), rest: style.getPropertyValue("--wave-rest").trim() };
  if (colors.accent) waveColors = colors; // 元素还没挂到页面上时读不到，先不缓存
  return colors;
}
const redrawAll = () => { waveColors = null; redrawers.forEach((f) => f()); };
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redrawAll);
onLocaleChange(redrawAll);
new MutationObserver(redrawAll).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

// ---- 悬浮提示 ----------------------------------------------------------------
// 给元素加 data-tip="文字" 即可；鼠标悬停或键盘聚焦时出现。

const tipEl = el('<div class="tooltip" role="tooltip" hidden></div>');
let tipTarget = null;
let tipTimer = 0;

function showTip(target) {
  const text = target.dataset.tip;
  if (!text) return;
  tipTarget = target;
  tipEl.textContent = text;
  tipEl.hidden = false;
  if (!tipEl.isConnected) document.body.append(tipEl);
  const r = target.getBoundingClientRect();
  const w = tipEl.offsetWidth, h = tipEl.offsetHeight;
  const above = r.top - h - 8 >= 4;
  tipEl.style.left = `${clamp(r.left + r.width / 2 - w / 2, 6, innerWidth - w - 6)}px`;
  tipEl.style.top = `${above ? r.top - h - 8 : r.bottom + 8}px`;
}
function hideTip() {
  clearTimeout(tipTimer);
  tipTarget = null;
  tipEl.hidden = true;
}
document.addEventListener("pointerover", (e) => {
  if (e.pointerType === "touch") return;
  const t = e.target.closest?.("[data-tip]");
  if (t === tipTarget) return;
  hideTip();
  if (t) tipTimer = setTimeout(() => showTip(t), 350);
});
document.addEventListener("focusin", (e) => {
  const t = e.target.closest?.("[data-tip]");
  if (t && t.matches(":focus-visible")) showTip(t);
});
document.addEventListener("focusout", hideTip);
document.addEventListener("pointerdown", hideTip, true);
document.addEventListener("scroll", hideTip, true);

// ---- 下拉选择 ----------------------------------------------------------------
// options: [{ value, label | i18n, hint? | hintI18n?, lang?, disabled? }]
// 菜单挂在 body 上用 fixed 定位，不会被滚动容器裁掉。

let openMenu = null;
document.addEventListener("pointerdown", (e) => {
  if (openMenu && !openMenu.contains(e.target)) openMenu.close();
}, true);
addEventListener("resize", () => openMenu?.close());
document.addEventListener("scroll", (e) => {
  if (openMenu && !openMenu.menu.contains(e.target)) openMenu.close();
}, true);

export function select({ options = [], value = null, placeholder = "common.select", label = "", leading = "", onChange = () => {}, size = "" } = {}) {
  const id = nextId("sel");
  const root = el(`
    <div class="select ${size ? `select-${size}` : ""}">
      <button type="button" class="select-trigger" role="combobox" aria-haspopup="listbox" aria-expanded="false"
        aria-controls="${id}-menu"${label ? ` ${tx({ "aria-label": label })}` : ""}>
        ${leading ? icon(leading, "select-leading") : ""}<span class="select-value"></span>${icon("chevron-down", "select-chevron")}
      </button>
    </div>`);
  const trigger = root.querySelector(".select-trigger");
  const valueEl = root.querySelector(".select-value");
  const menu = el(`<div class="menu" role="listbox" id="${id}-menu"${label ? ` ${tx({ "aria-label": label })}` : ""}></div>`);
  let opts = [];
  let current = value;
  let active = -1;
  let isOpen = false;
  let typed = "";
  let typedAt = 0;

  const api = {
    root,
    menu,
    get value() { return current; },
    set value(v) { current = v; renderValue(); if (isOpen) renderMenu(); },
    setOptions(list) {
      opts = list;
      if (!opts.some((o) => o.value === current && !o.disabled)) current = opts.find((o) => !o.disabled)?.value ?? null;
      renderValue();
      if (isOpen) renderMenu();
    },
    set disabled(d) { trigger.disabled = d; if (d) close(); },
    contains: (n) => root.contains(n) || menu.contains(n),
    close,
  };

  function renderValue() {
    const o = opts.find((x) => x.value === current);
    valueEl.innerHTML = o
      ? textTag("select-label", o.label, o.i18n, "span", o.lang) + (o.hint || o.hintI18n ? textTag("num", o.hint, o.hintI18n, "small") : "")
      : textTag("select-label is-placeholder", "", placeholder);
    localize(valueEl);
  }

  function renderMenu() {
    menu.innerHTML = opts.length
      ? opts.map((x, i) => `
          <div class="menu-item" role="option" id="${id}-o${i}" data-i="${i}" aria-selected="${x.value === current}"${x.disabled ? ' aria-disabled="true"' : ""}>
            <span class="menu-item-text">${textTag("", x.label, x.i18n, "span", x.lang)}${x.hint || x.hintI18n ? textTag("num", x.hint, x.hintI18n, "small") : ""}</span>
            ${icon("check", "menu-check")}
          </div>`).join("")
      : `<div class="menu-empty" ${tx(placeholder)}></div>`;
    localize(menu);
    highlight(false);
  }

  function highlight(scroll = true) {
    menu.querySelectorAll(".menu-item").forEach((n, i) => n.classList.toggle("is-active", i === active));
    if (active >= 0) trigger.setAttribute("aria-activedescendant", `${id}-o${active}`);
    else trigger.removeAttribute("aria-activedescendant");
    if (scroll) menu.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
  }

  function place() {
    const r = trigger.getBoundingClientRect();
    menu.style.minWidth = `${r.width}px`;
    menu.style.maxWidth = `${Math.max(r.width, Math.min(360, innerWidth - 16))}px`;
    const below = innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const want = Math.min(menu.scrollHeight + 2, 320);
    const up = below < want && above > below;
    menu.style.maxHeight = `${Math.max(120, Math.min(320, up ? above : below))}px`;
    const w = menu.offsetWidth;
    menu.style.left = `${clamp(r.left, 8, innerWidth - w - 8)}px`;
    if (up) { menu.style.top = ""; menu.style.bottom = `${innerHeight - r.top + 6}px`; }
    else { menu.style.bottom = ""; menu.style.top = `${r.bottom + 6}px`; }
    menu.classList.toggle("is-up", up);
  }

  function open() {
    if (trigger.disabled || isOpen) return;
    openMenu?.close();
    openMenu = api;
    isOpen = true;
    active = opts.findIndex((o) => o.value === current);
    if (active < 0) active = opts.findIndex((o) => !o.disabled);
    renderMenu();
    document.body.append(menu);
    place();
    trigger.setAttribute("aria-expanded", "true");
    root.classList.add("is-open");
    highlight();
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    menu.remove();
    trigger.setAttribute("aria-expanded", "false");
    trigger.removeAttribute("aria-activedescendant");
    root.classList.remove("is-open");
    if (openMenu === api) openMenu = null;
  }

  function choose(i) {
    const o = opts[i];
    if (!o || o.disabled) return;
    const changed = o.value !== current;
    current = o.value;
    renderValue();
    close();
    trigger.focus();
    if (changed) onChange(current);
  }

  function move(d, from = active) {
    if (!opts.length) return;
    let i = from;
    for (let k = 0; k < opts.length; k++) {
      i = (i + d + opts.length) % opts.length;
      if (!opts[i].disabled) break;
    }
    active = i;
    highlight();
  }

  function typeahead(ch) {
    const now = performance.now();
    typed = now - typedAt > 600 ? ch : typed + ch;
    typedAt = now;
    const q = typed.toLowerCase();
    const i = opts.findIndex((o) => !o.disabled && String(o.i18n ? tk(o.i18n) : o.label).toLowerCase().startsWith(q));
    if (i >= 0) { active = i; highlight(); }
  }

  trigger.addEventListener("click", () => (isOpen ? close() : open()));
  trigger.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!isOpen) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); open(); }
      return;
    }
    if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
    else if (e.key === "Home") { e.preventDefault(); move(1, -1); }
    else if (e.key === "End") { e.preventDefault(); move(-1, 0); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(active); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === "Tab") close();
    else if (e.key.length === 1) typeahead(e.key);
  });
  menu.addEventListener("pointermove", (e) => {
    const n = e.target.closest(".menu-item");
    if (n && +n.dataset.i !== active && !opts[+n.dataset.i].disabled) { active = +n.dataset.i; highlight(false); }
  });
  menu.addEventListener("pointerdown", (e) => e.preventDefault()); // 焦点留在触发按钮上
  menu.addEventListener("click", (e) => {
    const n = e.target.closest(".menu-item");
    if (n) choose(+n.dataset.i);
  });

  api.setOptions(options);
  return api;
}

// ---- 分段选择（单选组） ------------------------------------------------------
// options: [{ value, label | i18n, icon?, disabled?, tip?（i18n 规格） }]

export function segmented({ options = [], value = null, label = "", onChange = () => {}, size = "", iconOnly = false } = {}) {
  const root = el(`<div class="seg ${size ? `seg-${size}` : ""}${iconOnly ? " seg-icons" : ""}" role="radiogroup"${label ? ` ${tx({ "aria-label": label })}` : ""}></div>`);
  let opts = [];
  let current = value;

  function render() {
    root.innerHTML = opts.map((o, i) => {
      const attrs = {};
      if (o.tip) attrs["data-tip"] = o.tip;
      if (iconOnly && o.i18n) attrs["aria-label"] = o.i18n;
      return `
      <button type="button" class="seg-item" role="radio" data-i="${i}" aria-checked="${o.value === current}"
        tabindex="${o.value === current ? 0 : -1}"${o.disabled ? ' aria-disabled="true"' : ""}
        ${Object.keys(attrs).length ? tx(attrs) : ""}${iconOnly && !o.i18n ? ` aria-label="${esc(o.label)}"` : ""}>
        ${o.icon ? icon(o.icon) : ""}${iconOnly ? "" : textTag("", o.label, o.i18n)}
      </button>`;
    }).join("");
    localize(root);
    // 没有选中项时，让第一个可用项可以被 Tab 到
    if (!opts.some((o) => o.value === current)) root.querySelector('.seg-item:not([aria-disabled="true"])')?.setAttribute("tabindex", "0");
  }

  function pick(i, focus = false) {
    const o = opts[i];
    if (!o || o.disabled) return;
    const changed = o.value !== current;
    current = o.value;
    render();
    if (focus) root.querySelector(`[data-i="${i}"]`)?.focus();
    if (changed) onChange(current);
  }

  root.addEventListener("click", (e) => {
    const b = e.target.closest(".seg-item");
    if (b) pick(+b.dataset.i, true);
  });
  root.addEventListener("keydown", (e) => {
    const b = e.target.closest(".seg-item");
    if (!b) return;
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    let i = +b.dataset.i;
    if (d) {
      e.preventDefault();
      for (let k = 0; k < opts.length; k++) {
        i = (i + d + opts.length) % opts.length;
        if (!opts[i].disabled) break;
      }
      pick(i, true);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const list = opts.map((o, k) => (o.disabled ? -1 : k)).filter((k) => k >= 0);
      pick(e.key === "Home" ? list[0] : list.at(-1), true);
    } else if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      pick(i, true);
    }
  });

  const api = {
    root,
    get value() { return current; },
    set value(v) { current = v; render(); },
    setOptions(list) {
      opts = list;
      if (!opts.some((o) => o.value === current && !o.disabled)) current = opts.find((o) => !o.disabled)?.value ?? null;
      render();
    },
  };
  api.setOptions(options);
  return api;
}

// ---- 开关 / 复选框 -----------------------------------------------------------

// 两者只是长相不同：状态都记在 aria-checked 上，点一下翻转
function checkable(root, checked, onChange) {
  let state = checked;
  const api = {
    root,
    get checked() { return state; },
    set checked(v) { state = !!v; root.setAttribute("aria-checked", String(state)); },
    set disabled(d) { root.disabled = d; },
  };
  root.addEventListener("click", () => { api.checked = !state; onChange(state); });
  return api;
}

export function toggle({ label = "", checked = false, bare = false, onChange = () => {} } = {}) {
  // bare：只画开关本身，文字由外面的行来提供（label 仍作为无障碍名称）
  return checkable(el(`
    <button type="button" class="switch${bare ? " switch-bare" : ""}" role="switch" aria-checked="${checked}"${bare ? ` ${tx({ "aria-label": label })}` : ""}>
      ${bare ? "" : `<span class="switch-text"><span class="switch-label" ${tx(label)}></span></span>`}
      <span class="switch-track"><span class="switch-thumb"></span></span>
    </button>`), checked, onChange);
}

export function checkbox({ label = "", checked = false, onChange = () => {} } = {}) {
  return checkable(el(`
    <button type="button" class="checkbox" role="checkbox" aria-checked="${checked}">
      <span class="checkbox-box">${icon("check")}</span><span class="checkbox-label" ${tx(label)}></span>
    </button>`), checked, onChange);
}

// ---- 滑块 --------------------------------------------------------------------

export function slider({ min = 0, max = 1, step = 0.05, value = 0, label = "", color = "", onInput = () => {}, format = (v) => v.toFixed(2) } = {}) {
  const root = el(`
    <div class="slider" role="slider" tabindex="0" ${tx({ "aria-label": label })} aria-valuemin="${min}" aria-valuemax="${max}">
      <div class="slider-track"><div class="slider-fill"></div><div class="slider-thumb"></div></div>
    </div>`);
  if (color) root.style.setProperty("--slider-color", color);
  const track = root.querySelector(".slider-track");
  const fill = root.querySelector(".slider-fill");
  const thumb = root.querySelector(".slider-thumb");
  const decimals = (String(step).split(".")[1] || "").length;
  const snap = (x) => +(Math.round((clamp(x, min, max) - min) / step) * step + min).toFixed(decimals);
  let v = snap(value);

  function paint() {
    const p = ((v - min) / (max - min)) * 100;
    fill.style.width = `${p}%`;
    thumb.style.left = `${p}%`;
    root.classList.toggle("is-zero", v === min);
    root.setAttribute("aria-valuenow", v);
    root.setAttribute("aria-valuetext", format(v));
  }
  function set(x) {
    const n = snap(x);
    if (n === v) return;
    v = n;
    paint();
    onInput(v);
  }
  const fromPointer = (e) => {
    const r = track.getBoundingClientRect();
    set(min + ((e.clientX - r.left) / r.width) * (max - min));
  };

  root.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || root.getAttribute("aria-disabled") === "true") return;
    e.preventDefault();
    root.focus();
    root.setPointerCapture(e.pointerId);
    root.classList.add("is-dragging");
    fromPointer(e);
  });
  root.addEventListener("pointermove", (e) => root.hasPointerCapture(e.pointerId) && fromPointer(e));
  const end = (e) => {
    if (root.hasPointerCapture(e.pointerId)) root.releasePointerCapture(e.pointerId);
    root.classList.remove("is-dragging");
  };
  root.addEventListener("pointerup", end);
  root.addEventListener("pointercancel", end);
  root.addEventListener("keydown", (e) => {
    if (root.getAttribute("aria-disabled") === "true") return;
    const big = (max - min) / 5;
    const delta = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: big, PageDown: -big }[e.key];
    if (delta !== undefined) { e.preventDefault(); set(v + delta); }
    else if (e.key === "Home") { e.preventDefault(); set(min); }
    else if (e.key === "End") { e.preventDefault(); set(max); }
  });

  paint();
  return {
    root,
    get value() { return v; },
    set value(x) { v = snap(x); paint(); },
    set disabled(d) { root.setAttribute("aria-disabled", String(!!d)); root.tabIndex = d ? -1 : 0; },
  };
}

// ---- 数字框（自带加减按钮，不用浏览器的 number 输入） ------------------------

export function numberField({ value = null, min = -Infinity, max = Infinity, step = 1, decimals = 0, placeholder = "", placeholderI18n = "", label = "", suffix = "", allowEmpty = false, base = null, onChange = () => {} } = {}) {
  const root = el(`
    <div class="numfield">
      <button type="button" class="numfield-btn" tabindex="-1" ${tx({ "aria-label": "common.decrease" })}>${icon("minus")}</button>
      <input type="text" class="numfield-input num" inputmode="${decimals ? "decimal" : "numeric"}" role="spinbutton" autocomplete="off" spellcheck="false"
        ${tx(placeholderI18n ? { "aria-label": label, placeholder: placeholderI18n } : { "aria-label": label })} placeholder="${esc(placeholder)}">
      ${suffix ? `<span class="numfield-suffix" ${tx(suffix)}></span>` : ""}
      <button type="button" class="numfield-btn" tabindex="-1" ${tx({ "aria-label": "common.increase" })}>${icon("plus")}</button>
    </div>`);
  const input = root.querySelector("input");
  const [dec, inc] = root.querySelectorAll(".numfield-btn");
  let v = value;

  const fmt = (x) => (x == null ? "" : decimals ? x.toFixed(decimals) : String(Math.round(x)));
  function paint() {
    input.value = fmt(v);
    if (v == null) input.removeAttribute("aria-valuenow"); else input.setAttribute("aria-valuenow", v);
    if (Number.isFinite(min)) input.setAttribute("aria-valuemin", min);
    if (Number.isFinite(max)) input.setAttribute("aria-valuemax", max);
  }
  function commit(x, notify = true) {
    let n = x;
    if (n == null || Number.isNaN(n)) n = allowEmpty ? null : v;
    if (n != null) n = +clamp(n, min, max).toFixed(decimals);
    const changed = n !== v;
    v = n;
    paint();
    if (changed && notify) onChange(v);
  }
  const parse = () => {
    const raw = input.value.trim().replace(/[，,]/g, ".");
    return raw === "" ? null : Number(raw);
  };
  const bump = (d) => {
    const cur = parse() ?? v;
    commit(cur == null ? (base ?? (Number.isFinite(min) ? min : 0)) : cur + d);
  };

  input.addEventListener("blur", () => commit(parse()));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowUp") { e.preventDefault(); bump(e.shiftKey ? step * 10 : step); }
    else if (e.key === "ArrowDown") { e.preventDefault(); bump(e.shiftKey ? -step * 10 : -step); }
    else if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) { commit(parse()); }
  });
  // 按住连续加减
  for (const [btn, d] of [[dec, -1], [inc, 1]]) {
    let timer = 0;
    const stop = () => { clearTimeout(timer); timer = 0; };
    btn.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      bump(d * step);
      let delay = 380;
      const again = () => { bump(d * step); delay = Math.max(50, delay * 0.8); timer = setTimeout(again, delay); };
      timer = setTimeout(again, delay);
    });
    for (const ev of ["pointerup", "pointerleave", "pointercancel"]) btn.addEventListener(ev, stop);
    // 键盘或辅助技术触发的 click（指针点击已在 pointerdown 处理）
    btn.addEventListener("click", (e) => { if (e.detail === 0) bump(d * step); });
  }

  paint();
  return {
    root,
    get value() { return v; },
    set value(x) { v = x == null ? null : +clamp(x, min, max).toFixed(decimals); paint(); },
  };
}

// ---- 折叠区 ------------------------------------------------------------------

// summary 是一组 i18n 规格，显示时用间隔号连起来
export function disclosure({ title = "", summary = [], open = false, content, onToggle = () => {} } = {}) {
  const id = nextId("disc");
  const root = el(`
    <div class="disclosure${open ? " is-open" : ""}">
      <button type="button" class="disclosure-head" aria-expanded="${open}" aria-controls="${id}">
        ${icon("chevron-down", "disclosure-chevron")}
        <span class="disclosure-title" ${tx(title)}></span>
        <span class="disclosure-summary"></span>
      </button>
      <div class="disclosure-body" id="${id}"${open ? "" : " hidden"}></div>
    </div>`);
  const head = root.querySelector(".disclosure-head");
  const body = root.querySelector(".disclosure-body");
  const sum = root.querySelector(".disclosure-summary");
  const setSummary = (parts) => {
    sum.innerHTML = (parts || []).map((part) => `<span ${tx(part)}></span>`).join("");
    localize(sum);
  };
  setSummary(summary);
  if (content) body.append(content);
  let state = open;
  const api = {
    root,
    body,
    get open() { return state; },
    set open(v) {
      state = !!v;
      root.classList.toggle("is-open", state);
      head.setAttribute("aria-expanded", String(state));
      body.hidden = !state;
    },
    set summary(parts) { setSummary(parts); },
  };
  head.addEventListener("click", () => { api.open = !state; onToggle(state); });
  return api;
}

// ---- 文件拖放区 --------------------------------------------------------------
// 隐藏的 <input type=file> 只用来唤起系统文件选择器，外观和拖放全部自己做。

export function dropzone({ accept = "audio/*,.wav,.flac,.ogg,.mp3", title, sub, onFile }) {
  const subId = nextId("dz");
  const root = el(`
    <div class="dropzone" role="button" tabindex="0" ${tx({ "aria-label": title })} aria-describedby="${subId}">
      <input type="file" accept="${esc(accept)}" hidden tabindex="-1">
      <span class="dropzone-icon">${icon("upload")}</span>
      <span class="dropzone-title" ${tx(title)}></span>
      <span class="dropzone-sub" id="${subId}" ${tx(sub)}></span>
    </div>`);
  const input = root.querySelector("input");
  root.addEventListener("click", () => input.click());
  root.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); }
  });
  input.addEventListener("click", (e) => e.stopPropagation());
  input.addEventListener("change", () => {
    const f = input.files[0];
    input.value = "";
    if (f) onFile(f);
  });
  let depth = 0;
  root.addEventListener("dragenter", (e) => { e.preventDefault(); depth++; root.classList.add("is-over"); });
  root.addEventListener("dragover", (e) => e.preventDefault());
  root.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; root.classList.remove("is-over"); } });
  root.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    depth = 0;
    root.classList.remove("is-over");
    const f = e.dataTransfer?.files?.[0];
    if (f) onFile(f);
  });
  return { root, open: () => input.click() };
}

// ---- 波形 --------------------------------------------------------------------

const PEAK_BUCKETS = 600;

function computePeaks(samples, buckets = PEAK_BUCKETS) {
  const out = new Float32Array(buckets);
  const size = samples.length / buckets;
  for (let i = 0; i < buckets; i++) {
    const a = Math.floor(i * size), b = Math.max(a + 1, Math.floor((i + 1) * size));
    const stride = Math.max(1, Math.floor((b - a) / 64));
    let peak = 0;
    for (let j = a; j < b && j < samples.length; j += stride) {
      const s = Math.abs(samples[j]);
      if (s > peak) peak = s;
    }
    out[i] = peak;
  }
  return out;
}

let decodeCtx = null;
export async function decodeAudio(arrayBuffer) {
  decodeCtx ??= new OfflineAudioContext(1, 1, 44100);
  return decodeCtx.decodeAudioData(arrayBuffer);
}

// 把 AudioBuffer 里 [start, end] 秒这一段混成单声道，编码成 16 位 PCM 的 WAV（采样率不变）。
// 上传裁剪好的音色时用：不管原文件多大，传上去的只有选中的那几秒。
export function encodeWav(buffer, start = 0, end = buffer.duration) {
  const rate = buffer.sampleRate;
  const from = clamp(Math.round(start * rate), 0, buffer.length);
  const n = clamp(Math.round(end * rate), from, buffer.length) - from;
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  const out = new DataView(new ArrayBuffer(44 + n * 2));
  const ascii = (offset, text) => { for (let i = 0; i < text.length; i++) out.setUint8(offset + i, text.charCodeAt(i)); };
  ascii(0, "RIFF"); out.setUint32(4, 36 + n * 2, true); ascii(8, "WAVE");
  ascii(12, "fmt "); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  ascii(36, "data"); out.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (const ch of channels) sum += ch[from + i];
    const sample = clamp(sum / channels.length, -1, 1);
    out.setInt16(44 + i * 2, sample < 0 ? sample * 32768 : sample * 32767, true);
  }
  return new Blob([out], { type: "audio/wav" });
}

function setupCanvas(canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return null;
  const dpr = devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

// 把 peaks 画成一排圆角竖条；colorAt(中心位置 0..1) 决定每条的颜色
const BAR = 3, GAP = 2;
const barCount = (w) => Math.max(1, Math.floor((w + GAP) / (BAR + GAP)));
function drawBars(ctx, w, h, peaks, colorAt, gain = 1) {
  const n = barCount(w), bar = BAR, gap = GAP;
  for (let i = 0; i < n; i++) {
    let peak = 0;
    if (peaks) {
      const a = Math.floor((i / n) * peaks.length), b = Math.max(a + 1, Math.floor(((i + 1) / n) * peaks.length));
      for (let j = a; j < b; j++) if (peaks[j] > peak) peak = peaks[j];
    }
    const bh = Math.max(bar, Math.min(1, peak * gain) * h);
    ctx.fillStyle = colorAt((i + 0.5) / n);
    ctx.beginPath();
    ctx.roundRect(i * (bar + gap), (h - bh) / 2, bar, bh, bar / 2);
    ctx.fill();
  }
}

const peakGain = (peaks) => {
  let m = 0;
  for (const p of peaks) if (p > m) m = p;
  return m > 0.01 ? 0.92 / m : 1;
};

// ---- 音频播放器 --------------------------------------------------------------
// 波形画在 canvas 上，点击、拖动或方向键跳转；同一时间只播放一个。

let nowPlaying = null;
const peaksCache = new Map(); // 音色试听的波形按地址缓存，列表重画时不用重新下载
export function stopAllAudio() { nowPlaying?.pause(); nowPlaying = null; }
// 让播放器之外的声音来源（比如流式播放）也参与“同一时间只播一个”
export function claimPlayback(owner) {
  if (nowPlaying && nowPlaying !== owner) nowPlaying.pause();
  nowPlaying = owner;
}
export function releasePlayback(owner) { if (nowPlaying === owner) nowPlaying = null; }

export function player(source, { autoplay = false, startAt = 0, lazy = false, label = "player.audio" } = {}) {
  const what = { $t: label };
  const root = el(`
    <div class="player">
      <button type="button" class="player-btn" ${tx({ "aria-label": ["player.play", { what }] })}>${icon("play")}</button>
      <canvas class="player-wave" role="slider" tabindex="0" ${tx({ "aria-label": ["player.progress", { what }] })} aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"></canvas>
      <span class="player-time num">0:00</span>
    </div>`);
  const btn = root.querySelector(".player-btn");
  const canvas = root.querySelector(".player-wave");
  const time = root.querySelector(".player-time");
  const isBlob = source instanceof Blob;
  const url = isBlob ? URL.createObjectURL(source) : source;
  const audio = new Audio();
  audio.preload = lazy ? "none" : "auto";
  audio.src = url;
  let peaks = null;
  let gain = 1;
  let raf = 0;
  let loaded = false;
  let knownDuration = 0;
  let dead = false;

  const duration = () => (Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : knownDuration);

  const api = {
    root,
    url,
    play() {
      if (dead) return;
      claimPlayback(api);
      load();
      return audio.play().catch(() => {});
    },
    pause() { audio.pause(); },
    destroy() {
      dead = true;
      audio.pause();
      audio.removeAttribute("src");
      cancelAnimationFrame(raf);
      redrawers.delete(refresh);
      ro.disconnect();
      io?.disconnect();
      releasePlayback(api);
      if (isBlob) URL.revokeObjectURL(url);
    },
  };

  const progress = () => { const d = duration(); return d ? audio.currentTime / d : 0; };

  // 波形每一帧都要画，所以这里只画，不碰 DOM
  function draw() {
    const c = setupCanvas(canvas);
    if (!c) return;
    const { accent, rest } = getWaveColors(root);
    const at = progress();
    drawBars(c.ctx, c.w, c.h, peaks, (p) => (p <= at ? accent : rest), gain);
  }

  // 时间文字和无障碍数值：时间真的变了才更新（timeupdate、跳转、播放 / 暂停）
  function paintProgress() {
    const d = duration();
    time.textContent = audio.paused && audio.currentTime === 0 ? clock(d) : `${clock(audio.currentTime)} / ${clock(d)}`;
    canvas.setAttribute("aria-valuenow", Math.round(progress() * 100));
    canvas.setAttribute("aria-valuetext", t("player.position", { cur: audio.currentTime, total: d }));
  }
  const refresh = () => { draw(); paintProgress(); };

  function tick() {
    draw();
    if (!audio.paused && !dead) raf = requestAnimationFrame(tick);
  }

  async function load() {
    if (loaded) return;
    loaded = true;
    const cached = isBlob ? null : peaksCache.get(url);
    if (cached) {
      ({ peaks, gain } = cached);
      knownDuration = cached.duration;
    } else {
      try {
        const buf = isBlob ? await source.arrayBuffer() : await (await fetch(url)).arrayBuffer();
        const decoded = await decodeAudio(buf);
        knownDuration = decoded.duration;
        peaks = computePeaks(decoded.getChannelData(0));
        gain = peakGain(peaks);
        if (!isBlob) peaksCache.set(url, { peaks, gain, duration: knownDuration });
      } catch { peaks = null; }
    }
    if (!dead) refresh();
  }

  btn.addEventListener("click", () => (audio.paused ? api.play() : api.pause()));
  audio.addEventListener("play", () => {
    root.classList.add("is-playing");
    btn.innerHTML = icon("pause");
    bind(btn, { "aria-label": ["player.pause", { what }] });
    cancelAnimationFrame(raf);
    paintProgress();
    tick();
  });
  audio.addEventListener("pause", () => {
    root.classList.remove("is-playing");
    btn.innerHTML = icon("play");
    bind(btn, { "aria-label": ["player.play", { what }] });
    refresh();
  });
  audio.addEventListener("ended", () => { audio.currentTime = 0; refresh(); });
  audio.addEventListener("loadedmetadata", refresh);
  audio.addEventListener("timeupdate", paintProgress);

  const seekTo = (t) => {
    const d = duration();
    if (!d) return;
    load();
    audio.currentTime = clamp(t, 0, Math.max(0, d - 0.01));
    refresh();
  };
  const seekPointer = (e) => {
    const r = canvas.getBoundingClientRect();
    seekTo(clamp((e.clientX - r.left) / r.width, 0, 1) * duration());
  };
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    seekPointer(e);
  });
  canvas.addEventListener("pointermove", (e) => canvas.hasPointerCapture(e.pointerId) && seekPointer(e));
  canvas.addEventListener("keydown", (e) => {
    const d = duration();
    const stepS = Math.max(0.5, d / 20);
    if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); seekTo(audio.currentTime + stepS); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); seekTo(audio.currentTime - stepS); }
    else if (e.key === "Home") { e.preventDefault(); seekTo(0); }
    else if (e.key === "End") { e.preventDefault(); seekTo(d); }
    else if (e.key === " " || e.key === "Enter") { e.preventDefault(); audio.paused ? api.play() : api.pause(); }
  });

  const ro = new ResizeObserver(draw);
  ro.observe(canvas);
  redrawers.add(refresh);
  let io = null;
  if (lazy) {
    io = new IntersectionObserver((entries) => {
      if (entries.some((x) => x.isIntersecting)) { io.disconnect(); load(); }
    });
    io.observe(root);
  } else {
    load();
  }
  if (autoplay) {
    if (startAt > 0) audio.currentTime = startAt;
    api.play();
  }
  return api;
}

// 只有一个播放 / 暂停按钮的小播放器（用在下拉框旁边试听音色）
export function miniPlayer({ getUrl, label = "player.preview" }) {
  const root = el(`<button type="button" class="icon-btn mini-player" ${tx({ "aria-label": label, "data-tip": label })}>${icon("play")}</button>`);
  const audio = new Audio();
  let currentUrl = null;
  const api = {
    root,
    pause() { audio.pause(); },
    set disabled(d) { root.disabled = d; if (d) audio.pause(); },
  };
  const paint = () => {
    root.innerHTML = icon(audio.paused ? "play" : "stop");
    root.classList.toggle("is-playing", !audio.paused);
  };
  root.addEventListener("click", () => {
    if (!audio.paused) { audio.pause(); audio.currentTime = 0; return; }
    const url = getUrl();
    if (!url) return;
    if (url !== currentUrl) { audio.src = url; currentUrl = url; }
    claimPlayback(api);
    audio.currentTime = 0;
    audio.play().catch(() => {});
  });
  for (const ev of ["play", "pause", "ended"]) audio.addEventListener(ev, paint);
  return api;
}

// ---- 实时波形（流式生成时一边收一边画） --------------------------------------

export function liveWave() {
  const root = el('<canvas class="live-wave" aria-hidden="true"></canvas>');
  const peaks = [];
  let carry = 0, carryPeak = 0;
  const PER_BAR = 0.04; // 每根竖条代表 40ms
  // 一根竖条对应一个峰值，只画最近放得下的那些；还没收到的位置留空
  function draw() {
    const c = setupCanvas(root);
    if (!c) return;
    const n = barCount(c.w);
    const recent = peaks.slice(-n);
    const shown = new Float32Array(n);
    shown.set(recent);
    const { accent } = getWaveColors(root);
    drawBars(c.ctx, c.w, c.h, shown, (p) => (p * n < recent.length ? accent : "transparent"), 2.2);
  }
  return {
    root,
    push(samples, sampleRate) {
      const per = Math.max(1, Math.floor(sampleRate * PER_BAR));
      for (let i = 0; i < samples.length; i++) {
        const s = Math.abs(samples[i]);
        if (s > carryPeak) carryPeak = s;
        if (++carry >= per) { peaks.push(carryPeak); carry = 0; carryPeak = 0; }
      }
      draw();
    },
  };
}

// ---- 裁剪器 ------------------------------------------------------------------
// 在整段录音的波形上拖两个把手选出一段；也可以拖动选区整体平移、用方向键微调。

export function trimmer({ buffer, start = 0, end = null, maxLength = 30, onChange = () => {} }) {
  const total = buffer.duration;
  const root = el(`
    <div class="trimmer">
      <div class="trimmer-stage">
        <canvas class="trimmer-wave" aria-hidden="true"></canvas>
        <div class="trimmer-region">
          <div class="trimmer-handle is-start" role="slider" tabindex="0" ${tx({ "aria-label": "trim.startHandle" })} aria-valuemin="0" aria-valuemax="${total.toFixed(1)}"><span></span></div>
          <div class="trimmer-handle is-end" role="slider" tabindex="0" ${tx({ "aria-label": "trim.endHandle" })} aria-valuemin="0" aria-valuemax="${total.toFixed(1)}"><span></span></div>
        </div>
        <div class="trimmer-playhead" hidden></div>
      </div>
      <div class="trimmer-axis num"><span>0:00</span><span>${clock(total)}</span></div>
    </div>`);
  const stage = root.querySelector(".trimmer-stage");
  const canvas = root.querySelector(".trimmer-wave");
  const region = root.querySelector(".trimmer-region");
  const hStart = root.querySelector(".is-start");
  const hEnd = root.querySelector(".is-end");
  const playhead = root.querySelector(".trimmer-playhead");
  const peaks = computePeaks(buffer.getChannelData(0), 1200);
  const gain = peakGain(peaks);
  const MIN = Math.min(1, total);
  let a = clamp(start, 0, total);
  let b = clamp(end ?? total, 0, total);
  let actx = null, node = null, raf = 0;

  const round = (x) => Math.round(x * 100) / 100;

  function draw() {
    const c = setupCanvas(canvas);
    if (!c) return;
    const { accent, rest } = getWaveColors(root);
    drawBars(c.ctx, c.w, c.h, peaks, (p) => (p * total >= a && p * total <= b ? accent : rest), gain);
  }
  function paint() {
    region.style.left = `${(a / total) * 100}%`;
    region.style.width = `${((b - a) / total) * 100}%`;
    hStart.setAttribute("aria-valuenow", round(a));
    hStart.setAttribute("aria-valuetext", t("unit.seconds1", { s: a }));
    hEnd.setAttribute("aria-valuenow", round(b));
    hEnd.setAttribute("aria-valuetext", t("unit.seconds1", { s: b }));
    root.classList.toggle("is-over", b - a > maxLength + 0.001);
    draw();
  }
  // 拖动、键盘和外面的数字框 / 快捷按钮都走这里。选区太短时不改，
  // 但仍然回报一次当前选区，好让外面把显示同步回来。
  function set(na, nb) {
    na = clamp(na, 0, total);
    nb = clamp(nb, 0, total);
    if (nb - na >= MIN - 1e-6) {
      a = round(na);
      b = round(nb);
      stop();
      paint();
    }
    onChange(a, b);
  }
  const toTime = (e) => {
    const r = stage.getBoundingClientRect();
    return clamp((e.clientX - r.left) / r.width, 0, 1) * total;
  };

  function drag(target, onMove) {
    target.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      target.focus?.();
      target.setPointerCapture(e.pointerId);
      const origin = { t: toTime(e), a, b };
      const move = (ev) => onMove(toTime(ev), origin);
      const up = () => {
        target.removeEventListener("pointermove", move);
        target.removeEventListener("pointerup", up);
        target.removeEventListener("pointercancel", up);
      };
      target.addEventListener("pointermove", move);
      target.addEventListener("pointerup", up);
      target.addEventListener("pointercancel", up);
    });
  }
  drag(hStart, (t) => set(Math.min(t, b - MIN), b));
  drag(hEnd, (t) => set(a, Math.max(t, a + MIN)));
  drag(region, (t, o) => {
    const len = o.b - o.a;
    const na = clamp(o.a + (t - o.t), 0, total - len);
    set(na, na + len);
  });
  // 点在选区外：把较近的把手移过去
  stage.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest(".trimmer-region")) return;
    const t = toTime(e);
    if (Math.abs(t - a) < Math.abs(t - b)) set(Math.min(t, b - MIN), b);
    else set(a, Math.max(t, a + MIN));
  });

  const keyStep = (e) => (e.shiftKey ? 1 : 0.1);
  hStart.addEventListener("keydown", (e) => {
    const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (d) { e.preventDefault(); set(Math.min(a + d * keyStep(e), b - MIN), b); }
    else if (e.key === "PageUp") { e.preventDefault(); set(Math.min(a + 5, b - MIN), b); }
    else if (e.key === "PageDown") { e.preventDefault(); set(a - 5, b); }
    else if (e.key === "Home") { e.preventDefault(); set(0, b); }
  });
  hEnd.addEventListener("keydown", (e) => {
    const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (d) { e.preventDefault(); set(a, Math.max(b + d * keyStep(e), a + MIN)); }
    else if (e.key === "PageUp") { e.preventDefault(); set(a, b + 5); }
    else if (e.key === "PageDown") { e.preventDefault(); set(a, Math.max(b - 5, a + MIN)); }
    else if (e.key === "End") { e.preventDefault(); set(a, total); }
  });

  // 试听选区
  let onPlayState = () => {};
  function stop() {
    if (!node) return;
    cancelAnimationFrame(raf);
    node.onended = null;
    try { node.stop(); } catch { /* 已经停了 */ }
    node = null;
    playhead.hidden = true;
    releasePlayback(api);
    onPlayState(false);
  }
  function play() {
    stop();
    claimPlayback(api);
    actx ??= new AudioContext();
    actx.resume?.();
    node = actx.createBufferSource();
    node.buffer = buffer;
    node.connect(actx.destination);
    const t0 = actx.currentTime, from = a, len = b - a;
    node.start(0, from, len);
    node.onended = stop;
    playhead.hidden = false;
    onPlayState(true);
    const tick = () => {
      const pos = from + Math.min(len, actx.currentTime - t0);
      playhead.style.left = `${(pos / total) * 100}%`;
      raf = requestAnimationFrame(tick);
    };
    tick();
  }

  const ro = new ResizeObserver(draw);
  ro.observe(canvas);
  redrawers.add(draw);

  const api = {
    root,
    total,
    get start() { return a; },
    get end() { return b; },
    set,
    play,
    stop,
    pause: stop,
    get playing() { return !!node; },
    set onPlayState(f) { onPlayState = f; },
    destroy() {
      stop();
      ro.disconnect();
      redrawers.delete(draw);
      actx?.close().catch(() => {});
    },
  };
  paint();
  return api;
}

// ---- 对话框 ------------------------------------------------------------------

const FOCUSABLE = 'button:not([disabled]):not([tabindex="-1"]), [href], input:not([disabled]):not([hidden]):not([tabindex="-1"]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]):not([aria-disabled="true"])';

export function modal({ title = "", body, footer, role = "dialog", size = "", onClose = () => {} } = {}) {
  const id = nextId("dlg");
  const prev = document.activeElement;
  const root = el(`
    <div class="backdrop">
      <div class="dialog ${size ? `dialog-${size}` : ""}" role="${role}" aria-modal="true" aria-labelledby="${id}-title">
        <header class="dialog-head">
          <h2 id="${id}-title" ${tx(title)}></h2>
          <button type="button" class="icon-btn dialog-close" ${tx({ "aria-label": "common.close" })}>${icon("x")}</button>
        </header>
        <div class="dialog-body"></div>
        <footer class="dialog-foot"></footer>
      </div>
    </div>`);
  const dialog = root.querySelector(".dialog");
  const bodyEl = root.querySelector(".dialog-body");
  const footEl = root.querySelector(".dialog-foot");
  if (body) bodyEl.append(body);
  if (footer) footEl.append(...[].concat(footer)); else footEl.remove();
  let closed = false;

  function close(result) {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey, true);
    root.classList.add("is-leaving");
    setTimeout(() => root.remove(), 140);
    if (prev?.isConnected) prev.focus?.();
    onClose(result);
  }
  function onKey(e) {
    if (root.nextElementSibling?.classList.contains("backdrop")) return; // 上面还叠着别的对话框
    if (e.key === "Escape") {
      if (openMenu) return; // 先让下拉菜单自己关
      e.preventDefault();
      close();
    } else if (e.key === "Tab") {
      const list = [...dialog.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null);
      if (!list.length) { e.preventDefault(); return; }
      const first = list[0], last = list.at(-1);
      if (!dialog.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }
  let downOnBackdrop = false;
  root.addEventListener("pointerdown", (e) => { downOnBackdrop = e.target === root; });
  root.addEventListener("click", (e) => { if (e.target === root && downOnBackdrop) close(); });
  root.querySelector(".dialog-close")?.addEventListener("click", () => close());
  document.addEventListener("keydown", onKey, true);
  document.body.append(root);
  dialog.tabIndex = -1;
  (dialog.querySelector("[data-autofocus]") || dialog).focus();
  return { root, dialog, body: bodyEl, foot: footEl, close };
}

export function confirmDialog({ title, body = "", confirm = "common.ok", cancel = "common.cancel", danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const content = body ? el(`<p class="dialog-text" ${tx(body)}></p>`) : null;
    // 危险操作默认把焦点放在“取消”上，避免手快按回车误删
    const cancelBtn = el(`<button type="button" class="btn"${danger ? " data-autofocus" : ""}><span ${tx(cancel)}></span></button>`);
    const okBtn = el(`<button type="button" class="btn ${danger ? "btn-danger" : "btn-primary"}"${danger ? "" : " data-autofocus"}><span ${tx(confirm)}></span></button>`);
    const m = modal({
      title, body: content, footer: [cancelBtn, okBtn], role: "alertdialog", size: "sm",
      onClose: () => resolve(result),
    });
    m.root.querySelector(".dialog-close")?.remove();
    cancelBtn.addEventListener("click", () => m.close());
    okBtn.addEventListener("click", () => { result = true; m.close(); });
  });
}

// ---- 提示条 ------------------------------------------------------------------

let toastHost = null;
export function toast(message, { type = "info", action = null } = {}) {
  if (!toastHost) {
    toastHost = el('<div class="toasts" role="status" aria-live="polite"></div>');
    document.body.append(toastHost);
  }
  const node = el(`
    <div class="toast toast-${type}">
      ${icon(type === "error" ? "alert-triangle" : type === "ok" ? "check" : "info")}
      <span class="toast-text" ${tx(message)}></span>
      ${action ? `<button type="button" class="toast-action" ${tx(action.label)}></button>` : ""}
      <button type="button" class="icon-btn toast-close" ${tx({ "aria-label": "toast.close" })}>${icon("x")}</button>
    </div>`);
  let timer = 0;
  const remove = () => {
    clearTimeout(timer);
    node.classList.add("is-leaving");
    setTimeout(() => node.remove(), 160);
  };
  node.querySelector(".toast-close").addEventListener("click", remove);
  node.querySelector(".toast-action")?.addEventListener("click", () => { action.run(); remove(); });
  const arm = () => { timer = setTimeout(remove, type === "error" ? 6000 : 3200); };
  node.addEventListener("pointerenter", () => clearTimeout(timer));
  node.addEventListener("pointerleave", arm);
  toastHost.append(node);
  while (toastHost.children.length > 4) toastHost.firstElementChild.remove();
  arm();
  return remove;
}
