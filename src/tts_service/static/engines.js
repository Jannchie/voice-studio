// 引擎：状态、能力、加载 / 卸载、选择本次使用的引擎。

import * as ui from "./ui.js";
import { tx, localize } from "./i18n.js";
import { EMOTION_MODES, sortLanguages, errorArg, state, on, request, refreshEngines, setEngine } from "./store.js";

const { el, esc, icon } = ui;

export function initEngines(root, { goto }) {
  root.innerHTML = `
    <div class="page scroll">
      <div class="page-inner">
        <header class="view-head">
          <h1 ${tx("engines.title")}></h1>
        </header>
        <div class="offline alert alert-error" role="alert" hidden>${icon("alert-triangle")}<span class="alert-text" ${tx("engines.offline")}></span></div>
        <div class="engine-list"></div>
      </div>
    </div>`;
  localize(root);

  const list = root.querySelector(".engine-list");
  const offline = root.querySelector(".offline");
  const pending = new Map(); // name -> "load" | "unload"
  const openDetails = new Set();

  const tag = (spec, off = false) => `<span class="tag${off ? " is-off" : ""}" ${tx(spec)}></span>`;

  function render() {
    offline.hidden = state.online;
    // 保住键盘焦点：重画前记下焦点在哪个按钮上
    const active = document.activeElement?.closest?.(".engine-card [data-key]");
    const focusKey = active ? `${active.closest(".engine-card").dataset.name}|${active.dataset.key}` : null;
    list.innerHTML = "";
    if (!state.engines.length) {
      list.append(el(`<div class="empty"><h3 ${tx(state.online ? "engines.empty.none" : "engines.empty.offline")}></h3></div>`));
      return;
    }
    for (const e of state.engines) {
      const caps = e.capabilities;
      const doing = pending.get(e.name);
      const current = e.name === state.engine;
      const [statusClass, statusSpec] = doing === "load" ? ["is-busy", "engine.status.loading"]
        : doing === "unload" ? ["is-busy", "engine.status.unloading"]
          : e.queue > 1 ? ["is-busy", ["engine.status.queued", { n: e.queue }]]
            : e.queue > 0 ? ["is-busy", "engine.status.working"]
              : e.loaded ? ["is-on", "engine.status.ready"] : ["", "engine.status.unloaded"];
      const langs = caps.languages.length
        ? sortLanguages(caps.languages).map((l) => tag(["fmt.lang", { code: l }])).join("")
        : tag("engine.anyLanguage");
      const modes = EMOTION_MODES.map((m) => tag(`mode.${m}`, !caps.emotion_modes.includes(m))).join("");
      const extras = tag("engine.cap.streaming", !caps.streaming) + tag("engine.cap.seed", !caps.seed);
      const subText = [e.info?.model, e.info?.device].filter(Boolean).join(" · ");
      const sub = subText ? `<p>${esc(subText)}</p>` : e.adapter === "fake" ? `<p ${tx("engine.fakeDesc")}></p>` : `<p>${esc(e.adapter)}</p>`;
      // 参数名、运行信息来自服务端，原样显示；参数说明是多语言的，按界面语言挑
      const optionRows = Object.entries(caps.options || {}).map(([k, spec]) =>
        `<div class="kv"><dt><code class="mono">${esc(k)}</code></dt><dd ${tx(["fmt.raw", { v: { $l: spec.description } }])}></dd></div>`).join("");
      const infoRows = Object.entries(e.info || {}).filter(([, v]) => v != null && v !== "").map(([k, v]) =>
        `<div class="kv"><dt><code class="mono">${esc(k)}</code></dt><dd class="mono break">${esc(v)}</dd></div>`).join("");

      const card = el(`
        <article class="engine-card ${current ? "is-current" : ""}" data-name="${esc(e.name)}">
          <header class="engine-head">
            <div class="engine-title">
              <h2>${esc(e.name)}</h2>
              ${sub}
            </div>
            <span class="status ${statusClass}"><i class="dot ${statusClass}"></i><span ${tx(statusSpec)}></span></span>
          </header>
          ${current || e.name === state.serverDefault ? `<div class="engine-badges">
            ${current ? `<span class="badge badge-accent">${icon("check")}<span ${tx("engine.badge.current")}></span></span>` : ""}
            ${e.name === state.serverDefault ? `<span class="badge" ${tx("engine.badge.default")}></span>` : ""}
          </div>` : ""}
          <dl class="caps">
            <div><dt ${tx("engine.cap.languages")}></dt><dd>${langs}</dd></div>
            <div><dt ${tx("engine.cap.emotion")}></dt><dd>${modes}</dd></div>
            <div><dt ${tx("engine.cap.other")}></dt><dd>${extras}</dd></div>
          </dl>
          <div data-slot="details"></div>
          <footer class="engine-foot">
            ${doing
              ? `<button type="button" class="btn btn-sm" data-key="power" aria-disabled="true"><span class="spinner"></span><span ${tx(doing === "load" ? "engine.loading" : "engine.unloading")}></span></button>`
              : e.loaded
                ? `<button type="button" class="btn btn-sm" data-key="power" data-act="unload">${icon("power")}<span ${tx("engine.unload")}></span></button>`
                : `<button type="button" class="btn btn-sm" data-key="power" data-act="load">${icon("zap")}<span ${tx("engine.load")}></span></button>`}
            <span class="spacer"></span>
            ${current
              ? `<button type="button" class="btn btn-sm btn-primary" data-key="use" data-act="go"><span ${tx("engine.go")}></span>${icon("arrow-right")}</button>`
              : `<button type="button" class="btn btn-sm" data-key="use" data-act="use" ${tx("engine.use")}></button>`}
          </footer>
        </article>`);

      if (optionRows || infoRows) {
        const content = el(`
          <div class="engine-details">
            ${optionRows ? `<h3 ${tx("engine.options")}></h3><dl class="kvs">${optionRows}</dl>` : ""}
            ${infoRows ? `<h3 ${tx("engine.info")}></h3><dl class="kvs">${infoRows}</dl>` : ""}
          </div>`);
        const n = Object.keys(caps.options || {}).length;
        const d = ui.disclosure({
          title: "engine.details", summary: n ? [["engine.optionCount", { n }]] : [], open: openDetails.has(e.name), content,
          onToggle: (o) => { if (o) openDetails.add(e.name); else openDetails.delete(e.name); },
        });
        d.root.classList.add("disclosure-sub");
        card.querySelector('[data-slot="details"]').replaceWith(d.root);
      }
      list.append(card);
    }
    if (focusKey) {
      const [name, key] = focusKey.split("|");
      const card = [...list.children].find((c) => c.dataset?.name === name);
      card?.querySelector(`[data-key="${key}"]`)?.focus();
    }
  }

  async function act(name, kind) {
    if (pending.has(name)) return;
    pending.set(name, kind);
    render();
    try {
      await request(`/v1/engines/${encodeURIComponent(name)}/${kind}`, { method: "POST" });
      ui.toast([kind === "load" ? "engine.loaded" : "engine.unloaded", { name }], { type: "ok" });
    } catch (err) {
      ui.toast([kind === "load" ? "engine.loadFailed" : "engine.unloadFailed", { msg: errorArg(err) }], { type: "error" });
    } finally {
      pending.delete(name);
      await refreshEngines().catch(() => {});
      render();
    }
  }

  list.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn || btn.disabled) return;
    const name = btn.closest(".engine-card").dataset.name;
    const kind = btn.dataset.act;
    if (kind === "use") {
      setEngine(name);
      ui.toast(["engine.nowUsing", { name }], { type: "ok" });
    } else if (kind === "go") goto("synth");
    else if (kind === "load") act(name, "load");
    else if (kind === "unload") {
      const eng = state.engines.find((x) => x.name === name);
      const ok = await ui.confirmDialog({
        title: ["engine.unloadTitle", { name }],
        body: eng?.queue > 0 ? "engine.unloadBodyBusy" : "engine.unloadBody",
        confirm: "engine.unload",
      });
      if (ok) act(name, "unload");
    }
  });

  // 重画会打断正在进行的点击和焦点，所以只在内容真的变了时才重画。
  // 文字都是绑定的，切换语言不需要重画。
  let lastKey = "";
  const maybeRender = () => {
    const key = JSON.stringify([state.engines, state.serverDefault, state.engine, state.online, [...pending]]);
    if (key === lastKey) return;
    lastKey = key;
    render();
  };
  on("engines", maybeRender);
  on("engine", maybeRender);
  maybeRender();
}
