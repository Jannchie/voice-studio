// 合成工作台：左边写字调参数，右边是生成记录。
// 界面文字全部通过 i18n 规格绑定（tx / bind），切换语言时原地更新。

import * as ui from "./ui.js";
import { t, tx, bind, localize } from "./i18n.js";
import {
  EMOTIONS, EMOTION_MODES, PRESETS, sameWeights, sortLanguages, scriptLang, errorSpec,
  state, on, postJSON, currentEngine, engineByName, voiceById, voiceName, voiceAudioUrl,
  setEngine, refreshEngines, refreshVoices, loadLocal, saveLocal, addHistory, removeHistory, clearHistory,
} from "./store.js";

const { el, esc, icon } = ui;

// 开头的示例文字：标签和内容都在词典里（synth.sample.<id>.label / .text）
const SAMPLES = ["greeting", "narration", "intro", "other"];

const MAX_TEXT = 5000;
const MAX_SEED = 2147483647;
const randomSeed = () => Math.floor(Math.random() * MAX_SEED);

const DRAFT_KEY = "tts.draft";
const draft = loadLocal(DRAFT_KEY, {
  text: "", voice: null, language: "auto",
  emoMode: "none", weights: {}, vecStrength: 1, refVoice: null, refStrength: 1, emoText: "", textStrength: 0.6,
  seedMode: "random", seed: null, format: "wav", stream: false, autoplay: true,
  options: {}, moreOpen: false, optsOpen: false,
});
draft.weights = { ...draft.weights };
draft.options = { ...draft.options };

let saveTimer = 0;
const persist = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveLocal(DRAFT_KEY, draft), 250);
};

// 一条记录的语气，写成 i18n 规格
export function emotionSpec(e) {
  if (!e) return "take.emo.default";
  if (e.type === "vector") {
    const preset = PRESETS.find((p) => sameWeights(p.weights, e.weights));
    if (preset) return `preset.${preset.id}`;
    const top = Object.entries(e.weights).filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]).slice(0, 2);
    if (!top.length) return "take.emo.default";
    const [a, b] = top;
    return b
      ? ["take.emo.two", { a: { $t: `emotion.${a[0]}` }, wa: a[1], b: { $t: `emotion.${b[0]}` }, wb: b[1] }]
      : ["take.emo.one", { a: { $t: `emotion.${a[0]}` }, wa: a[1] }];
  }
  if (e.type === "reference") return ["take.emo.reference", { name: voiceName(e.voice) }];
  return e.text ? ["take.emo.text", { text: e.text }] : "take.emo.auto";
}

// 合成文本用哪种字形：指定了语言就按它，否则看文字本身
const textLang = (text, language) => (language && language !== "auto" ? language : scriptLang(text, { hanAs: "zh" }));
const langAttr = (code) => (code ? ` lang="${esc(code)}"` : "");

export function initSynth(root, { goto }) {
  root.innerHTML = `
    <div class="pane-tabs" data-slot="pane-tabs"></div>
    <section class="composer" ${tx({ "aria-label": "synth.aria" })}>
      <div class="composer-scroll scroll">
        <div class="composer-inner">
          <header class="view-head">
            <h1 ${tx("synth.title")}></h1>
          </header>

          <div class="card text-card">
            <textarea class="text-area scroll" maxlength="${MAX_TEXT}" spellcheck="false"
              ${tx({ "aria-label": "synth.text.aria", placeholder: "synth.text.placeholder" })}></textarea>
            <div class="text-foot">
              <div class="samples"><span class="samples-label" ${tx("synth.samples.label")}></span></div>
              <span class="spacer"></span>
              <button type="button" class="btn btn-ghost btn-sm text-clear" hidden ${tx("synth.text.clear")}></button>
              <span class="counter num" aria-live="off"></span>
            </div>
          </div>

          <section class="card" aria-labelledby="synth-voice-h">
            <div class="card-head">
              <h2 id="synth-voice-h" ${tx("synth.voice.title")}></h2>
              <a class="link" href="#/voices"><span ${tx("synth.voice.manage")}></span>${icon("arrow-right")}</a>
            </div>
            <div class="voice-row" data-slot="voice"></div>
            <div class="inline-empty voice-empty" hidden>
              <p ${tx("synth.voice.empty")}></p>
              <a class="btn btn-primary btn-sm" href="#/voices">${icon("plus")}<span ${tx("synth.voice.add")}></span></a>
            </div>
          </section>

          <section class="card" aria-labelledby="synth-emo-h">
            <div class="card-head">
              <h2 id="synth-emo-h" ${tx("synth.emo.title")}></h2>
            </div>
            <div data-slot="emo-mode"></div>
            <div class="emo-panel" data-panel="none">
            </div>
            <div class="emo-panel" data-panel="vector" hidden>
              <div class="presets" role="group" ${tx({ "aria-label": "synth.emo.presets" })}></div>
              <div class="emo-grid"></div>
              <div class="strength-row" data-slot="vec-strength"></div>
              <p class="hint emo-tip" hidden>${icon("alert-triangle", "emo-tip-icon")}<span></span></p>
            </div>
            <div class="emo-panel" data-panel="reference" hidden>
              <div class="field">
                <span class="field-label" ${tx("synth.emo.refLabel")}></span>
                <div class="voice-row" data-slot="ref-voice"></div>
              </div>
              <div class="strength-row" data-slot="ref-strength"></div>
            </div>
            <div class="emo-panel" data-panel="text" hidden>
              <label class="field">
                <span class="field-label" ${tx("synth.emo.textLabel")}></span>
                <input type="text" class="input emo-text" maxlength="200" autocomplete="off" ${tx({ placeholder: "synth.emo.textPlaceholder" })}>
              </label>
              <div class="strength-row" data-slot="text-strength"></div>
            </div>
          </section>

          <div data-slot="more"></div>
        </div>
      </div>

      <div class="composer-bar">
        <div class="alert alert-error" role="alert" hidden>
          ${icon("alert-triangle")}<span class="alert-text"></span>
          <button type="button" class="icon-btn alert-close" ${tx({ "aria-label": "common.close" })}>${icon("x")}</button>
        </div>
        <div class="bar-row">
          <div class="bar-engine">
            <span class="dot" aria-hidden="true"></span>
            <div data-slot="engine"></div>
          </div>
          <span class="spacer"></span>
          <span class="bar-hint" aria-hidden="true"><kbd>${/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"}</kbd><kbd>Enter</kbd></span>
          <button type="button" class="btn bar-cancel" hidden ${tx("common.cancel")}></button>
          <button type="button" class="btn btn-primary btn-lg bar-go">${icon("sparkle")}<span class="bar-go-label" ${tx("synth.go")}></span></button>
        </div>
      </div>
    </section>

    <aside class="history" ${tx({ "aria-label": "history.title" })}>
      <header class="history-head">
        <h2 ${tx("history.title")}></h2>
        <span class="count num" hidden>0</span>
        <span class="spacer"></span>
        <button type="button" class="btn btn-ghost btn-sm history-clear" hidden ${tx("history.clear")}></button>
      </header>
      <div class="history-list scroll">
        <div class="empty history-empty">
          <div class="empty-art" aria-hidden="true">${"<i></i>".repeat(9)}</div>
          <h3 ${tx("history.empty.title")}></h3>
        </div>
      </div>
    </aside>`;
  localize(root);

  const $ = (s) => root.querySelector(s);
  const slot = (name) => root.querySelector(`[data-slot="${name}"]`);

  // ---- 窄屏：编辑 / 记录 两个面板切换 ----------------------------------------

  const paneOptions = () => {
    const n = state.history.length;
    return [
      { value: "compose", i18n: "synth.pane.compose", icon: "pen" },
      { value: "history", i18n: n ? ["synth.pane.historyN", { n }] : "synth.pane.history", icon: "history" },
    ];
  };
  const paneSeg = ui.segmented({
    label: "synth.pane.label", value: "compose", options: paneOptions(),
    onChange: (v) => { root.dataset.pane = v; },
  });
  slot("pane-tabs").append(paneSeg.root);
  root.dataset.pane = "compose";
  const showPane = (p) => { paneSeg.value = p; root.dataset.pane = p; };

  // ---- 文字 ------------------------------------------------------------------

  const textArea = $(".text-area");
  const counter = $(".counter");
  const samples = $(".samples");
  const clearBtn = $(".text-clear");
  for (const id of SAMPLES) {
    const b = el(`<button type="button" class="chip" ${tx(`synth.sample.${id}.label`)}></button>`);
    b.addEventListener("click", () => { setText(t(`synth.sample.${id}.text`)); textArea.focus(); });
    samples.append(b);
  }
  function paintText() {
    const n = draft.text.length;
    bind(counter, ["synth.text.counter", { n, max: MAX_TEXT }]);
    counter.classList.toggle("is-near", n > MAX_TEXT * 0.9);
    samples.hidden = n > 0;
    clearBtn.hidden = n === 0;
    const lang = textLang(draft.text, draft.language);
    if (lang) textArea.lang = lang; else textArea.removeAttribute("lang");
  }
  function setText(text) {
    draft.text = text;
    textArea.value = text;
    $(".text-card").classList.remove("is-invalid");
    paintText();
    persist();
  }
  textArea.addEventListener("input", () => {
    draft.text = textArea.value;
    $(".text-card").classList.remove("is-invalid");
    paintText();
    persist();
  });
  clearBtn.addEventListener("click", () => { setText(""); textArea.focus(); });

  // ---- 音色 ------------------------------------------------------------------

  const voiceSelect = ui.select({
    label: "synth.voice.title", placeholder: "synth.voice.none",
    onChange: (v) => { draft.voice = v; voicePreview.pause(); persist(); },
  });
  const voicePreview = ui.miniPlayer({
    label: "synth.voice.preview",
    getUrl: () => { const v = voiceById(draft.voice); return v ? voiceAudioUrl(v) : null; },
  });
  slot("voice").append(voiceSelect.root, voicePreview.root);

  const refSelect = ui.select({
    label: "synth.emo.refLabel", placeholder: "synth.voice.none",
    onChange: (v) => { draft.refVoice = v; refPreview.pause(); persist(); },
  });
  const refPreview = ui.miniPlayer({
    label: "synth.emo.refPreview",
    getUrl: () => { const v = voiceById(draft.refVoice); return v ? voiceAudioUrl(v) : null; },
  });
  slot("ref-voice").append(refSelect.root, refPreview.root);

  function applyVoices() {
    const opts = state.voices.map((v) => ({ value: v.id, label: v.name, hintI18n: ["unit.seconds1", { s: v.duration }] }));
    const has = opts.length > 0;
    voiceSelect.setOptions(opts);
    refSelect.setOptions(opts);
    if (voiceById(draft.voice)) voiceSelect.value = draft.voice; else draft.voice = voiceSelect.value;
    if (voiceById(draft.refVoice)) refSelect.value = draft.refVoice; else draft.refVoice = refSelect.value;
    slot("voice").hidden = !has;
    $(".voice-empty").hidden = has;
    voicePreview.disabled = !has;
    refPreview.disabled = !has;
  }

  // ---- 语气 ------------------------------------------------------------------

  const emoSeg = ui.segmented({
    label: "synth.emo.modeLabel", value: draft.emoMode,
    onChange: (v) => { draft.emoMode = v; paintEmotion(); persist(); },
  });
  slot("emo-mode").append(emoSeg.root);

  const presetsEl = $(".presets");
  const presetButtons = new Map();
  for (const p of PRESETS) {
    const b = el(`<button type="button" class="chip" aria-pressed="false" ${tx(`preset.${p.id}`)}></button>`);
    b.addEventListener("click", () => { setWeights(p.weights); });
    presetsEl.append(b);
    presetButtons.set(p.id, b);
  }
  const zeroBtn = el(`<button type="button" class="chip chip-quiet" ${tx("synth.emo.zero")}></button>`);
  zeroBtn.addEventListener("click", () => setWeights({}));
  presetsEl.append(zeroBtn);

  const emoGrid = $(".emo-grid");
  const emoRows = {};
  const paintEmoRow = (id, v) => {
    bind(emoRows[id].val, ["fmt.fixed2", { v }]);
    emoRows[id].row.classList.toggle("is-on", v > 0);
  };
  for (const id of EMOTIONS) {
    const row = el(`
      <div class="emo-row" style="--emo: var(--emo-${id})">
        <span class="emo-name"><i class="emo-dot"></i><span ${tx(`emotion.${id}`)}></span></span>
        <span class="emo-val num"></span>
      </div>`);
    const val = row.querySelector(".emo-val");
    const s = ui.slider({
      label: ["synth.emo.weightOf", { name: { $t: `emotion.${id}` } }],
      value: draft.weights[id] || 0, color: `var(--emo-${id})`,
      onInput: (v) => {
        if (v > 0) draft.weights[id] = v; else delete draft.weights[id];
        paintEmoRow(id, v);
        paintVector();
        persist();
      },
    });
    row.insertBefore(s.root, val);
    emoGrid.append(row);
    emoRows[id] = { row, slider: s, val };
  }

  function strengthRow(target, key, label, hint) {
    const row = el(`
      <div class="strength">
        <span class="strength-label"><span ${tx(label)}></span>${hint ? `<small ${tx(hint)}></small>` : ""}</span>
        <span class="strength-val num"></span>
      </div>`);
    const val = row.querySelector(".strength-val");
    const paint = (v) => bind(val, ["fmt.percent", { v }]);
    const s = ui.slider({
      label, value: draft[key], format: (v) => `${Math.round(v * 100)}%`,
      onInput: (v) => { draft[key] = v; paint(v); persist(); },
    });
    row.insertBefore(s.root, val);
    paint(draft[key]);
    target.append(row);
    return { set: (v) => { s.value = v; paint(v); } };
  }
  const vecStrength = strengthRow(slot("vec-strength"), "vecStrength", "synth.strength.overall", "");
  const refStrength = strengthRow(slot("ref-strength"), "refStrength", "synth.strength.label", "");
  const textStrength = strengthRow(slot("text-strength"), "textStrength", "synth.strength.label", "");

  const emoText = $(".emo-text");
  emoText.addEventListener("input", () => { draft.emoText = emoText.value; persist(); });

  const emoTip = $(".emo-tip");
  const emoTipText = emoTip.querySelector("span");
  function paintVector() {
    const weights = draft.weights;
    let sum = 0, max = 0;
    for (const w of Object.values(weights)) { sum += w; max = Math.max(max, w); }
    for (const p of PRESETS) presetButtons.get(p.id).setAttribute("aria-pressed", String(sameWeights(p.weights, weights)));
    zeroBtn.hidden = sum === 0;
    const high = max >= 0.8 || sum > 1.05;
    // 只在权重偏高时提示一句，其余情况不显示
    emoTip.hidden = !high;
    emoTip.classList.toggle("is-warn", high);
    if (high) bind(emoTipText, "synth.emo.tip.high");
  }
  function setWeights(w) {
    draft.weights = { ...w };
    for (const id of EMOTIONS) {
      const v = draft.weights[id] || 0;
      emoRows[id].slider.value = v;
      paintEmoRow(id, v);
    }
    paintVector();
    persist();
  }
  function paintEmotion() {
    root.querySelectorAll(".emo-panel").forEach((p) => { p.hidden = p.dataset.panel !== draft.emoMode; });
  }

  // ---- 更多设置 --------------------------------------------------------------

  const setting = (row, label, hintClass, hint) => `
      <div class="setting" data-row="${row}">
        <div class="setting-text"><span ${tx(label)}></span>${hint || hintClass ? `<small class="${hintClass}"${hint ? ` ${tx(hint)}` : ""}></small>` : ""}</div>
        <div class="setting-ctl" data-slot="${row}"></div>
      </div>`;
  const moreBody = el(`
    <div class="settings">
      ${setting("language", "synth.lang.label", "", "")}
      ${setting("seed", "synth.seed.label", "", "")}
      ${setting("format", "synth.format.label", "", "")}
      ${setting("stream", "synth.stream.label", "stream-hint", "")}
      ${setting("autoplay", "synth.autoplay.label", "", "")}
      <div data-slot="opts"></div>
    </div>`);
  const more = ui.disclosure({
    title: "synth.more.title", open: draft.moreOpen, content: moreBody,
    onToggle: (o) => { draft.moreOpen = o; persist(); },
  });
  more.root.classList.add("card", "card-flush");
  slot("more").append(more.root);
  const mslot = (name) => moreBody.querySelector(`[data-slot="${name}"]`);
  const mrow = (name) => moreBody.querySelector(`[data-row="${name}"]`);
  mslot("seed").classList.add("seed-ctl");

  const langSelect = ui.select({
    label: "synth.lang.label", size: "sm",
    onChange: (v) => { draft.language = v; paintText(); paintSummary(); persist(); },
  });
  mslot("language").append(langSelect.root);

  const seedSeg = ui.segmented({
    label: "synth.seed.label", size: "sm", value: draft.seedMode,
    options: [{ value: "random", i18n: "synth.seed.random" }, { value: "fixed", i18n: "synth.seed.fixed" }],
    onChange: (v) => {
      draft.seedMode = v;
      if (v === "fixed" && draft.seed == null) { draft.seed = randomSeed(); seedField.value = draft.seed; }
      paintSeed();
      persist();
    },
  });
  const seedField = ui.numberField({
    label: "synth.seed.value", min: 0, max: MAX_SEED, step: 1, value: draft.seed,
    onChange: (v) => { draft.seed = v; persist(); },
  });
  seedField.root.classList.add("seed-field");
  const diceBtn = el(`<button type="button" class="icon-btn" ${tx({ "aria-label": "synth.seed.reroll", "data-tip": "synth.seed.reroll" })}>${icon("dices")}</button>`);
  diceBtn.addEventListener("click", () => { draft.seed = randomSeed(); seedField.value = draft.seed; persist(); });
  mslot("seed").append(seedSeg.root, seedField.root, diceBtn);
  function paintSeed() {
    const fixed = draft.seedMode === "fixed";
    seedField.root.hidden = !fixed;
    diceBtn.hidden = !fixed;
    paintSummary();
  }

  const formatSeg = ui.segmented({
    label: "synth.format.label", size: "sm", value: draft.format,
    onChange: (v) => { draft.format = v; paintSummary(); persist(); },
  });
  mslot("format").append(formatSeg.root);

  const streamSwitch = ui.toggle({
    label: "synth.stream.label", bare: true, checked: draft.stream,
    onChange: (v) => { draft.stream = v; paintStream(); persist(); },
  });
  mslot("stream").append(streamSwitch.root);
  const autoplaySwitch = ui.toggle({
    label: "synth.autoplay.label", bare: true, checked: draft.autoplay,
    onChange: (v) => { draft.autoplay = v; persist(); },
  });
  mslot("autoplay").append(autoplaySwitch.root);

  function paintStream() {
    const caps = currentEngine()?.capabilities;
    const can = !!caps?.streaming;
    const onNow = can && draft.stream;
    streamSwitch.disabled = !can;
    streamSwitch.checked = onNow;
    // 只在不支持时说明原因
    const streamHint = moreBody.querySelector(".stream-hint");
    streamHint.hidden = can;
    if (!can) bind(streamHint, "synth.stream.unsupported");
    formatSeg.setOptions([
      { value: "wav", label: "WAV" },
      { value: "flac", label: "FLAC", disabled: onNow, tip: onNow ? "synth.format.streamTip" : null },
    ]);
    formatSeg.value = onNow ? "wav" : draft.format;
    mrow("autoplay").hidden = onNow;
    paintSummary();
  }

  // 引擎专有参数：名字和说明来自服务端（原样显示），类型从说明里的“默认 xx”推断
  const optsBody = el('<div class="opts"></div>');
  const optsReset = el(`<button type="button" class="btn btn-ghost btn-sm opts-reset" ${tx("synth.opts.reset")}></button>`);
  const opts = ui.disclosure({
    title: "synth.opts.title", open: draft.optsOpen, content: optsBody,
    onToggle: (o) => { draft.optsOpen = o; persist(); },
  });
  opts.root.classList.add("disclosure-sub");
  mslot("opts").append(opts.root);
  optsReset.addEventListener("click", () => {
    const eng = currentEngine();
    if (!eng) return;
    draft.options[eng.name] = {};
    buildOptions(eng);
    persist();
  });

  function paintOptsSummary() {
    const eng = currentEngine();
    const n = Object.keys(draft.options[eng?.name] || {}).length;
    opts.summary = [n ? ["synth.opts.changed", { n }] : "synth.opts.default"];
    optsReset.hidden = n === 0;
    paintSummary();
  }
  function buildOptions(eng) {
    const defs = Object.entries(eng.capabilities.options || {});
    opts.root.hidden = defs.length === 0;
    optsBody.innerHTML = "";
    const known = new Set(defs.map(([k]) => k));
    const values = (draft.options[eng.name] ??= {});
    for (const k of Object.keys(values)) if (!known.has(k)) delete values[k];
    const change = (name, v, isDefault) => {
      if (isDefault) delete values[name]; else values[name] = v;
      paintOptsSummary();
      persist();
    };
    for (const [name, desc] of defs) {
      const row = el(`
        <div class="setting opt">
          <div class="setting-text"><code class="mono">${esc(name)}</code><small>${esc(desc)}</small></div>
          <div class="setting-ctl"></div>
        </div>`);
      const ctl = row.querySelector(".setting-ctl");
      const label = ["fmt.raw", { v: name }];
      const m = /默认\s*(true|false|-?\d+(?:\.\d+)?)/i.exec(desc);
      const def = m?.[1]?.toLowerCase();
      if (def === "true" || def === "false") {
        const dv = def === "true";
        const sw = ui.toggle({ label, bare: true, checked: values[name] ?? dv, onChange: (v) => change(name, v, v === dv) });
        ctl.append(sw.root);
      } else if (def !== undefined) {
        const dv = Number(def);
        const isInt = !def.includes(".");
        const step = isInt ? (dv >= 100 ? 10 : 1) : (dv >= 5 ? 0.5 : 0.05);
        const nf = ui.numberField({
          label, value: values[name] ?? null, allowEmpty: true, placeholder: def, base: dv,
          min: 0, step, decimals: isInt ? 0 : 2,
          onChange: (v) => change(name, v, v == null || v === dv),
        });
        ctl.append(nf.root);
      } else {
        const input = el(`<input type="text" class="input input-sm" autocomplete="off" spellcheck="false" aria-label="${esc(name)}" ${tx({ placeholder: "synth.opts.placeholder" })}>`);
        input.value = values[name] ?? "";
        input.addEventListener("change", () => {
          const raw = input.value.trim();
          const n = Number(raw);
          change(name, raw !== "" && Number.isFinite(n) ? n : raw, raw === "");
        });
        ctl.append(input);
      }
      optsBody.append(row);
    }
    optsBody.append(optsReset);
    paintOptsSummary();
  }

  function paintSummary() {
    const eng = currentEngine();
    const caps = eng?.capabilities;
    if (!caps) return;
    const parts = [];
    if (!mrow("language").hidden) parts.push(draft.language === "auto" ? "synth.sum.langAuto" : ["fmt.lang", { code: draft.language }]);
    if (caps.seed) parts.push(draft.seedMode === "fixed" ? "synth.sum.seedFixed" : "synth.sum.seedRandom");
    parts.push(caps.streaming && draft.stream ? "synth.sum.stream" : ["fmt.raw", { v: draft.format.toUpperCase() }]);
    const n = Object.keys(draft.options[eng.name] || {}).length;
    if (n) parts.push(["synth.sum.opts", { n }]);
    more.summary = parts;
  }

  // ---- 引擎 ------------------------------------------------------------------

  const engineSelect = ui.select({
    label: "synth.engine.label", size: "sm",
    onChange: (v) => setEngine(v),
  });
  slot("engine").append(engineSelect.root);
  const engineDot = $(".bar-engine .dot");

  let capsKey = "";
  // 每次轮询都会调用：只更新状态，不动用户正在编辑的控件
  function paintEngines() {
    engineSelect.setOptions(state.engines.map((e) => ({
      value: e.name, label: e.name, hintI18n: e.loaded ? "engine.status.ready" : "engine.status.unloaded",
    })));
    engineSelect.value = state.engine;
    const eng = currentEngine();
    engineDot.className = `dot ${state.busy ? "is-busy" : eng?.loaded ? "is-on" : ""}`;
    if (eng) {
      const key = `${eng.name}|${JSON.stringify(eng.capabilities)}`;
      if (key !== capsKey) { capsKey = key; applyCaps(eng); }
    }
    if (job && !job.loadedAtStart && eng?.loaded && !job.gotAudio) job.setStatus("synth.pending.loaded");
  }

  // 引擎或能力变了：按能力调整各个控件
  function applyCaps(eng) {
    const caps = eng.capabilities;
    const modes = EMOTION_MODES.map((m) => {
      const ok = caps.emotion_modes.includes(m);
      return { value: m, i18n: `mode.${m}`, disabled: !ok, tip: ok ? null : ["synth.emo.unsupported", { engine: eng.name }] };
    });
    if (draft.emoMode !== "none" && !caps.emotion_modes.includes(draft.emoMode)) {
      ui.toast(["synth.emo.fallback", { engine: eng.name, mode: { $t: `mode.${draft.emoMode}` } }]);
      draft.emoMode = "none";
    }
    emoSeg.setOptions([{ value: "none", i18n: "mode.none" }, ...modes]);
    emoSeg.value = draft.emoMode;
    paintEmotion();
    for (const id of EMOTIONS) emoRows[id].row.hidden = !caps.emotions.includes(id);
    for (const p of PRESETS) presetButtons.get(p.id).hidden = !Object.keys(p.weights).every((k) => caps.emotions.includes(k));

    const langs = caps.languages || [];
    mrow("language").hidden = langs.length === 0;
    langSelect.setOptions([
      { value: "auto", i18n: "synth.lang.auto" },
      ...sortLanguages(langs).map((l) => ({ value: l, i18n: ["fmt.lang", { code: l }], hint: l })),
    ]);
    if (draft.language !== "auto" && !langs.includes(draft.language)) draft.language = "auto";
    langSelect.value = draft.language;
    paintText();

    mrow("seed").hidden = !caps.seed;
    paintSeed();
    paintStream();
    buildOptions(eng);
    paintSummary();
  }

  // 把 draft 整个推回到控件上（复用历史设置时用）
  function syncAll() {
    textArea.value = draft.text;
    paintText();
    applyVoices();
    setWeights(draft.weights);
    vecStrength.set(draft.vecStrength);
    refStrength.set(draft.refStrength);
    textStrength.set(draft.textStrength);
    emoText.value = draft.emoText;
    seedSeg.value = draft.seedMode;
    seedField.value = draft.seed;
    autoplaySwitch.checked = draft.autoplay;
    const eng = currentEngine();
    if (eng) applyCaps(eng);
  }

  // ---- 生成 ------------------------------------------------------------------

  const goBtn = $(".bar-go");
  const goLabel = $(".bar-go-label");
  const cancelBtn = $(".bar-cancel");
  const alertEl = $(".alert");
  const alertText = alertEl.querySelector(".alert-text");
  let job = null;

  // spec 是 i18n 规格；服务端的原文用 errorSpec() 包一下原样显示
  function showError(spec) {
    bind(alertText, spec);
    alertEl.hidden = false;
  }
  const hideError = () => { alertEl.hidden = true; };
  alertEl.querySelector(".alert-close").addEventListener("click", hideError);

  // 从当前设置组装请求体；有问题时指出来并返回 null
  function collect() {
    const eng = currentEngine();
    if (!eng) { showError("synth.error.noEngine"); return null; }
    const caps = eng.capabilities;
    const text = draft.text.trim();
    if (!text) {
      $(".text-card").classList.add("is-invalid");
      showError("synth.error.noText");
      textArea.focus();
      return null;
    }
    if (!voiceById(draft.voice)) {
      showError(state.voices.length ? "synth.error.noVoice" : "synth.error.noVoices");
      return null;
    }
    const stream = !!(caps.streaming && draft.stream);
    const body = { text, voice: draft.voice, engine: eng.name, format: stream ? "wav" : draft.format };
    if (draft.language !== "auto" && (caps.languages.length === 0 || caps.languages.includes(draft.language))) body.language = draft.language;

    if (draft.emoMode === "vector" && caps.emotion_modes.includes("vector")) {
      const weights = {};
      for (const [k, w] of Object.entries(draft.weights)) if (w > 0 && caps.emotions.includes(k)) weights[k] = w;
      if (Object.keys(weights).length) body.emotion = { type: "vector", weights, strength: draft.vecStrength };
    } else if (draft.emoMode === "reference" && caps.emotion_modes.includes("reference")) {
      if (!voiceById(draft.refVoice)) { showError("synth.error.noRef"); return null; }
      body.emotion = { type: "reference", voice: draft.refVoice, strength: draft.refStrength };
    } else if (draft.emoMode === "text" && caps.emotion_modes.includes("text")) {
      body.emotion = { type: "text", strength: draft.textStrength };
      if (draft.emoText.trim()) body.emotion.text = draft.emoText.trim();
    }

    let seedRandom = false;
    if (caps.seed) {
      seedRandom = draft.seedMode !== "fixed" || draft.seed == null;
      body.seed = seedRandom ? randomSeed() : draft.seed;
    }
    const options = {};
    for (const [k, v] of Object.entries(draft.options[eng.name] || {})) if (k in caps.options) options[k] = v;
    if (Object.keys(options).length) body.options = options;
    return { body, stream, seedRandom, autoplay: draft.autoplay };
  }

  const listEl = $(".history-list");
  const emptyEl = $(".history-empty");
  const narrow = () => matchMedia("(max-width: 1099px)").matches;

  async function generate(spec) {
    if (job) { ui.toast("synth.busy"); return; }
    if (!spec) return;
    hideError();
    const { body, stream } = spec;
    const eng = engineByName(body.engine);
    const abort = new AbortController();
    const t0 = performance.now();
    const card = el(`
      <article class="take is-pending" aria-busy="true">
        <p class="take-text"${langAttr(textLang(body.text, body.language))}>${esc(body.text)}</p>
        <div class="pending-wave is-idle">${"<i></i>".repeat(28)}</div>
        <div class="pending-row">
          <span class="spinner" aria-hidden="true"></span>
          <span class="pending-status" role="status"></span>
          <span class="pending-time num"></span>
          <button type="button" class="btn btn-sm pending-cancel" ${tx("common.cancel")}></button>
        </div>
      </article>`);
    // 流式：收到第一段音频后，把占位动画换成实时波形
    const waveBox = card.querySelector(".pending-wave");
    let live = null;
    const wave = stream ? {
      push(samples, sampleRate) {
        if (!live) {
          live = ui.liveWave();
          waveBox.classList.remove("is-idle");
          waveBox.replaceChildren(live.root);
        }
        live.push(samples, sampleRate);
      },
    } : null;
    const statusEl = card.querySelector(".pending-status");
    const timeEl = card.querySelector(".pending-time");
    job = {
      abort, wave,
      loadedAtStart: !!eng?.loaded,
      gotAudio: false,
      setStatus: (s) => bind(statusEl, s),
    };
    job.setStatus(job.loadedAtStart ? "synth.pending.generating" : "synth.pending.loading");
    bind(timeEl, ["unit.seconds1", { s: 0 }]);
    card.querySelector(".pending-cancel").addEventListener("click", () => abort.abort());
    emptyEl.hidden = true;
    listEl.prepend(card);
    listEl.scrollTop = 0;
    if (narrow()) showPane("history");

    state.busy = true;
    goBtn.disabled = true;
    goBtn.classList.add("is-busy");
    cancelBtn.hidden = false;
    paintEngines();
    let ticks = 0;
    const timer = setInterval(() => {
      const s = (performance.now() - t0) / 1000;
      bind(timeEl, ["unit.seconds1", { s }]);
      bind(goLabel, ["synth.go.busy", { s }]);
      // 模型还在加载时，隔一会儿看看好了没有
      if (++ticks % 20 === 0 && !job.loadedAtStart && !job.gotAudio) refreshEngines().catch(() => {});
    }, 100);

    try {
      const result = stream ? await runStream(body, job, t0) : await runOnce(body, job, t0);
      const item = {
        id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        createdAt: Date.now(), body, stream, seedRandom: !!spec.seedRandom, ...result.item,
      };
      card.remove();
      playNext = { id: item.id, autoplay: stream ? result.handoff != null : spec.autoplay !== false, startAt: result.handoff ?? 0 };
      addHistory(item);
    } catch (err) {
      card.remove();
      emptyEl.hidden = state.history.length > 0;
      if (err.name === "AbortError") ui.toast("synth.cancelled");
      else {
        showError(errorSpec(err));
        if (err.status === 404) refreshVoices().catch(() => {}); // 多半是音色被别处删掉了
        if (narrow()) showPane("compose");
      }
    } finally {
      clearInterval(timer);
      job = null;
      state.busy = false;
      goBtn.disabled = false;
      goBtn.classList.remove("is-busy");
      bind(goLabel, "synth.go");
      cancelBtn.hidden = true;
      paintEngines();
      refreshEngines().catch(() => {});
    }
  }

  async function runOnce(body, j, t0) {
    const res = await postJSON("/v1/tts", body, { signal: j.abort.signal });
    const blob = await res.blob();
    j.gotAudio = true;
    return {
      item: {
        blob, ext: body.format,
        engine: res.headers.get("X-Engine") || body.engine,
        duration: Number(res.headers.get("X-Audio-Duration")),
        elapsed: Number(res.headers.get("X-Elapsed")),
        rtf: Number(res.headers.get("X-RTF")),
        wall: (performance.now() - t0) / 1000,
      },
    };
  }

  // 流式：解析长度未知的 PCM16 WAV，边收边用 Web Audio 排队播放
  async function runStream(body, j, t0) {
    const res = await postJSON("/v1/tts/stream", { ...body, format: "wav" }, { signal: j.abort.signal });
    const reader = res.body.getReader();
    const ctx = new AudioContext();
    let stopped = false;
    const owner = { pause() { stopped = true; ctx.close().catch(() => {}); } };
    ui.claimPlayback(owner);
    let header = null, sampleRate = 0, pending = new Uint8Array(0), playAt = 0, scheduled = 0, firstChunk = null;
    const parts = [];
    const concat = (a, b) => { const c = new Uint8Array(a.length + b.length); c.set(a); c.set(b, a.length); return c; };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        pending = concat(pending, value);
        if (!header) {
          if (pending.length < 44) continue;
          header = pending.slice(0, 44);
          sampleRate = new DataView(header.buffer).getUint32(24, true);
          pending = pending.slice(44);
        }
        const usable = pending.length - (pending.length % 2);
        if (!usable) continue;
        const pcm = pending.slice(0, usable);
        pending = pending.slice(usable);
        parts.push(pcm);
        if (firstChunk === null) {
          firstChunk = (performance.now() - t0) / 1000;
          j.gotAudio = true;
          j.setStatus(["synth.pending.streaming", { s: firstChunk }]);
        }
        const view = new DataView(pcm.buffer);
        const samples = new Float32Array(usable / 2);
        for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
        j.wave?.push(samples, sampleRate);
        if (!stopped) {
          const buf = ctx.createBuffer(1, samples.length, sampleRate);
          buf.copyToChannel(samples, 0);
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(ctx.destination);
          playAt = Math.max(playAt, ctx.currentTime + 0.06);
          src.start(playAt);
          playAt += buf.duration;
          scheduled += buf.duration;
        }
      }
    } catch (err) {
      owner.pause();
      ui.releasePlayback(owner);
      throw err;
    }
    if (!header || !parts.length) {
      owner.pause();
      ui.releasePlayback(owner);
      throw Object.assign(new Error("no audio"), { spec: "synth.error.noAudio" });
    }
    const total = parts.reduce((n, p) => n + p.length, 0);
    const fixed = new Uint8Array(header);
    const dv = new DataView(fixed.buffer);
    dv.setUint32(4, 36 + total, true);
    dv.setUint32(40, total, true);
    // 还没播完的部分交给记录卡片里的播放器接着播
    let handoff = null;
    if (!stopped) {
      const remaining = Math.max(0, playAt - ctx.currentTime);
      handoff = remaining > 0.15 ? Math.max(0, scheduled - remaining) : null;
      if (handoff != null) { ctx.close().catch(() => {}); ui.releasePlayback(owner); }
      else setTimeout(() => { ctx.close().catch(() => {}); ui.releasePlayback(owner); }, remaining * 1000 + 200);
    }
    const duration = total / 2 / sampleRate;
    const wall = (performance.now() - t0) / 1000;
    return {
      handoff,
      item: {
        blob: new Blob([fixed, ...parts], { type: "audio/wav" }), ext: "wav",
        engine: res.headers.get("X-Engine") || body.engine,
        duration, wall, firstChunk,
      },
    };
  }

  const submit = () => generate(collect());
  goBtn.addEventListener("click", submit);
  cancelBtn.addEventListener("click", () => job?.abort.abort());

  // ---- 生成记录 --------------------------------------------------------------

  const cards = new Map(); // id -> { node, player, item }
  let playNext = null;
  const countEl = $(".history-head .count");
  const clearAllBtn = $(".history-clear");

  function takeCard(item) {
    const b = item.body;
    const stat = (spec, tip) => `<span ${tx(tip ? { html: spec, "data-tip": tip } : { html: spec })}${tip ? ' tabindex="0"' : ""}></span>`;
    const stats = item.stream
      ? [stat(["take.duration", { s: item.duration }]), stat(["take.firstChunk", { s: item.firstChunk }]), stat(["take.wall", { s: item.wall }])]
      : [stat(["take.duration", { s: item.duration }]), stat(["take.elapsed", { s: item.elapsed }]), stat(["take.rtf", { v: item.rtf }], "take.rtfTip")];
    const node = el(`
      <article class="take" data-id="${esc(item.id)}">
        <div class="take-top">
          <p class="take-text"${langAttr(textLang(b.text, b.language))}>${esc(b.text)}</p>
          <button type="button" class="icon-btn take-del" data-act="delete" ${tx({ "aria-label": "history.delete", "data-tip": "common.delete" })}>${icon("x")}</button>
        </div>
        <button type="button" class="take-more" data-act="expand" hidden ${tx("history.expand")}></button>
        <div data-slot="player"></div>
        <div class="take-tags">
          <span class="tag">${icon("mic")}<span${langAttr(scriptLang(voiceName(b.voice)))}>${esc(voiceName(b.voice))}</span></span>
          <span class="tag" ${tx(emotionSpec(b.emotion))}></span>
          ${b.seed != null ? `<button type="button" class="tag tag-btn" data-act="seed" ${tx({ "aria-label": ["history.pinSeedAria", { seed: b.seed }], "data-tip": "history.pinSeed" })}>${icon("lock")}<span class="num">${b.seed}</span></button>` : ""}
          ${item.stream ? `<span class="tag" ${tx(["history.engineStream", { engine: item.engine }])}></span>` : `<span class="tag">${esc(item.engine)}</span>`}
        </div>
        <div class="take-stats num">${stats.join("")}<span class="take-clock" ${tx(["fmt.when", { at: item.createdAt }])}></span></div>
        <div class="take-actions">
          <button type="button" class="btn btn-sm" data-act="reuse" ${tx({ "data-tip": "history.reuseTip" })}>${icon("sliders")}<span ${tx("history.reuse")}></span></button>
          <button type="button" class="btn btn-sm" data-act="rerun" ${tx({ "data-tip": "history.rerunTip" })}>${icon("refresh")}<span ${tx("history.rerun")}></span></button>
          <span class="spacer"></span>
          <button type="button" class="btn btn-sm" data-act="download">${icon("download")}<span ${tx("history.download")}></span></button>
        </div>
      </article>`);
    const play = playNext?.id === item.id ? playNext : null;
    if (play) playNext = null;
    const p = ui.player(item.blob, { autoplay: !!play?.autoplay, startAt: play?.startAt || 0, lazy: !play, label: "player.result" });
    node.querySelector('[data-slot="player"]').replaceWith(p.root);
    cards.set(item.id, { node, player: p, item });
    requestAnimationFrame(() => {
      const text = node.querySelector(".take-text");
      if (text.scrollHeight > text.clientHeight + 2) node.querySelector(".take-more").hidden = false;
    });
    return node;
  }

  function dropCard(id) {
    const c = cards.get(id);
    if (!c) return;
    c.player.destroy();
    c.node.remove();
    cards.delete(id);
  }

  function paintHistoryMeta() {
    const n = state.history.length;
    countEl.textContent = n;
    countEl.hidden = n === 0;
    clearAllBtn.hidden = n === 0;
    emptyEl.hidden = n > 0 || !!job;
    paneSeg.setOptions(paneOptions());
  }

  function renderHistory(change) {
    if (change?.added) {
      const node = takeCard(change.added);
      node.classList.add("is-new");
      listEl.prepend(node);
      for (const d of change.dropped || []) dropCard(d.id);
    } else if (change?.removed) {
      dropCard(change.removed.id);
    } else {
      for (const id of [...cards.keys()]) dropCard(id);
      for (const item of state.history) listEl.append(takeCard(item));
    }
    paintHistoryMeta();
  }

  function reuse(item) {
    const b = item.body;
    draft.text = b.text;
    if (voiceById(b.voice)) draft.voice = b.voice;
    else ui.toast(["history.voiceGone", { voice: b.voice }]);
    draft.language = b.language || "auto";
    const e = b.emotion;
    draft.emoMode = e?.type || "none";
    if (e?.type === "vector") { draft.weights = { ...e.weights }; draft.vecStrength = e.strength ?? 1; }
    if (e?.type === "reference") { if (voiceById(e.voice)) draft.refVoice = e.voice; draft.refStrength = e.strength ?? 1; }
    if (e?.type === "text") { draft.emoText = e.text || ""; draft.textStrength = e.strength ?? 1; }
    if (b.seed != null && !item.seedRandom) { draft.seedMode = "fixed"; draft.seed = b.seed; } else draft.seedMode = "random";
    draft.format = b.format || "wav";
    draft.stream = !!item.stream;
    draft.options[b.engine] = { ...(b.options || {}) };
    if (engineByName(b.engine)) setEngine(b.engine);
    syncAll();
    persist();
    hideError();
    showPane("compose");
    textArea.focus();
    ui.toast("history.reused", { type: "ok" });
  }

  function download(item) {
    const d = new Date(item.createdAt);
    const p = (n) => String(n).padStart(2, "0");
    const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    const a = document.createElement("a");
    a.href = cards.get(item.id)?.player.url || URL.createObjectURL(item.blob);
    a.download = `${item.body.voice}_${stamp}.${item.ext}`;
    document.body.append(a);
    a.click();
    a.remove();
  }

  listEl.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const node = btn.closest(".take");
    const item = cards.get(node?.dataset.id)?.item;
    if (!item) return;
    const act = btn.dataset.act;
    if (act === "delete") removeHistory(item.id);
    else if (act === "expand") {
      const open = node.classList.toggle("is-expanded");
      bind(btn, open ? "history.collapse" : "history.expand");
    } else if (act === "reuse") reuse(item);
    else if (act === "download") download(item);
    else if (act === "seed") {
      draft.seedMode = "fixed";
      draft.seed = item.body.seed;
      seedSeg.value = "fixed";
      seedField.value = draft.seed;
      paintSeed();
      more.open = true;
      draft.moreOpen = true;
      persist();
      ui.toast(["history.seedPinned", { seed: item.body.seed }], { type: "ok" });
    } else if (act === "rerun") {
      const body = structuredClone(item.body);
      if (!voiceById(body.voice)) { ui.toast(["history.voiceMissing", { voice: body.voice }], { type: "error" }); return; }
      if (!engineByName(body.engine)) { ui.toast(["history.engineMissing", { engine: body.engine }], { type: "error" }); return; }
      if (item.seedRandom && body.seed != null) body.seed = randomSeed();
      generate({ body, stream: !!item.stream, seedRandom: item.seedRandom, autoplay: draft.autoplay });
    }
  });

  clearAllBtn.addEventListener("click", async () => {
    const ok = await ui.confirmDialog({
      title: "history.clearTitle",
      body: ["history.clearBody", { n: state.history.length }],
      confirm: "history.clear", danger: true,
    });
    if (ok) clearHistory();
  });

  // ---- 接线 ------------------------------------------------------------------

  textArea.value = draft.text;
  paintText();
  emoText.value = draft.emoText;
  setWeights(draft.weights);
  paintEmotion();
  paintSeed();

  on("voices", applyVoices);
  on("engines", paintEngines);
  on("engine", paintEngines);
  on("history", renderHistory);
  on("use-voice", (id) => {
    draft.voice = id;
    applyVoices();
    persist();
    goto("synth");
    showPane("compose");
    textArea.focus();
  });

  return {
    submit,
    focus: () => textArea.focus({ preventScroll: true }),
  };
}
