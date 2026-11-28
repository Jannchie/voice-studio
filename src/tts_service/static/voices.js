// 音色库：试听、添加（拖入录音并裁剪）、删除。

import * as ui from "./ui.js";
import { tx, bind, localize, formatValue } from "./i18n.js";
import { state, on, emit, request, refreshVoices, voiceById, voiceAudioUrl, scriptLang, errorSpec } from "./store.js";

const { el, esc, icon } = ui;

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MAX_LEN = 30;

const hueOf = (s) => {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.codePointAt(0)) % 360;
  return h;
};
const sizeOf = (bytes) => (bytes >= 1048576 ? `${formatValue(bytes / 1048576, "1")} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const langAttr = (text) => { const l = scriptLang(text); return l ? ` lang="${l}"` : ""; };

function slugify(name) {
  return name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9_-]+/g, "-").replace(/-{2,}/g, "-").replace(/^[-_]+|-+$/g, "").slice(0, 40);
}

export function initVoices(root) {
  root.innerHTML = `
    <div class="page scroll">
      <div class="page-inner">
        <header class="view-head has-actions">
          <div>
            <h1 ${tx("voices.title")}></h1>
          </div>
          <button type="button" class="btn btn-primary add-btn">${icon("plus")}<span ${tx("voices.add")}></span></button>
        </header>
        <div class="voice-grid"></div>
      </div>
    </div>
    <div class="drop-veil" hidden><div>${icon("upload")}<strong ${tx("voices.veil.title")}></strong></div></div>`;
  localize(root);

  const grid = root.querySelector(".voice-grid");
  const veil = root.querySelector(".drop-veil");
  const players = [];

  const zone = ui.dropzone({ title: "dropzone.title", sub: "voices.drop.sub", onFile: openAdd });
  zone.root.classList.add("voice-drop");
  root.querySelector(".add-btn").addEventListener("click", () => zone.open());

  function render() {
    while (players.length) players.pop().destroy();
    grid.innerHTML = "";
    grid.classList.toggle("is-empty", state.voices.length === 0);
    grid.append(zone.root);
    const list = [...state.voices].sort((a, b) => b.created_at - a.created_at);
    for (const v of list) {
      const card = el(`
        <article class="voice-card" data-id="${esc(v.id)}">
          <header class="voice-head">
            <span class="avatar" style="--hue: ${hueOf(v.id)}" aria-hidden="true"${langAttr(v.name)}>${esc([...v.name][0] || "?")}</span>
            <div class="voice-title">
              <h3${langAttr(v.name)}>${esc(v.name)}</h3>
              <code class="mono">${esc(v.id)}</code>
            </div>
            <button type="button" class="icon-btn voice-del" data-act="delete" ${tx({ "aria-label": ["voices.deleteAria", { name: v.name }], "data-tip": "common.delete" })}>${icon("trash")}</button>
          </header>
          <div data-slot="player"></div>
          ${v.note ? `<p class="voice-note"${langAttr(v.note)}>${esc(v.note)}</p>` : ""}
          <footer class="voice-foot">
            <span class="voice-meta num" ${tx(["voices.meta", { s: v.duration, at: v.created_at * 1000 }])}></span>
            <button type="button" class="btn btn-sm" data-act="use"><span ${tx("voices.use")}></span>${icon("arrow-right")}</button>
          </footer>
        </article>`);
      const p = ui.player(voiceAudioUrl(v), { lazy: true, label: ["voices.playerLabel", { name: v.name }] });
      card.querySelector('[data-slot="player"]').replaceWith(p.root);
      players.push(p);
      grid.append(card);
    }
  }

  grid.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const v = voiceById(btn.closest(".voice-card").dataset.id);
    if (!v) return;
    if (btn.dataset.act === "use") emit("use-voice", v.id);
    else if (btn.dataset.act === "delete") {
      const ok = await ui.confirmDialog({
        title: ["voices.deleteTitle", { name: v.name }],
        body: "voices.deleteBody",
        confirm: "common.delete", danger: true,
      });
      if (!ok) return;
      try {
        await request(`/v1/voices/${encodeURIComponent(v.id)}`, { method: "DELETE" });
        ui.toast(["voices.deleted", { name: v.name }], { type: "ok" });
      } catch (err) {
        ui.toast(errorSpec(err), { type: "error" });
      }
      refreshVoices().catch(() => {});
    }
  });

  // 整个页面都能接住拖进来的文件
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  root.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth++;
    veil.hidden = false;
  });
  root.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
  root.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; veil.hidden = true; } });
  // 捕获阶段先把遮罩收起来：拖放区自己处理 drop 时会阻止冒泡
  const hideVeil = () => { depth = 0; veil.hidden = true; };
  root.addEventListener("drop", hideVeil, true);
  addEventListener("dragend", hideVeil);
  root.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (f) openAdd(f);
  });

  // ---- 添加音色 --------------------------------------------------------------

  function openAdd(file) {
    if (!file) return;
    if (file.type && !/^(audio|video)\//.test(file.type) && !/\.(wav|flac|ogg|mp3|m4a|aac|opus|webm)$/i.test(file.name)) {
      ui.toast(["voices.notAudio", { name: file.name }], { type: "error" });
      return;
    }
    const baseName = file.name.replace(/\.[^.]+$/, "");
    const fallbackId = `voice-${Date.now().toString(36).slice(-5)}`;
    const body = el(`
      <div class="add-voice">
        <div class="file-bar">
          <span class="file-icon">${icon("audio-lines")}</span>
          <span class="file-name">${esc(file.name)}</span>
          <span class="file-meta num">${esc(sizeOf(file.size))}</span>
        </div>
        <div class="trim" aria-live="polite">
          <div class="trim-loading"><span class="spinner" aria-hidden="true"></span><span ${tx("voices.add.reading")}></span></div>
        </div>
        <div class="form-grid">
          <label class="field">
            <span class="field-label" ${tx("voices.add.name")}></span>
            <input type="text" class="input f-name" maxlength="40" autocomplete="off" data-autofocus>
          </label>
          <label class="field">
            <span class="field-label"><span>ID</span><small ${tx("voices.add.idHint")}></small></span>
            <input type="text" class="input mono f-id" maxlength="64" autocomplete="off" spellcheck="false" autocapitalize="off">
          </label>
        </div>
        <p class="field-error id-error" hidden></p>
        <div data-slot="overwrite" hidden></div>
        <label class="field">
          <span class="field-label"><span ${tx("voices.add.note")}></span><small ${tx("common.optional")}></small></span>
          <input type="text" class="input f-note" maxlength="120" autocomplete="off" ${tx({ placeholder: "voices.add.notePlaceholder" })}>
        </label>
        <div data-slot="normalize"></div>
        <div class="alert alert-error" role="alert" hidden>${icon("alert-triangle")}<span class="alert-text"></span></div>
      </div>`);
    const cancelBtn = el(`<button type="button" class="btn" ${tx("common.cancel")}></button>`);
    const saveBtn = el(`<button type="button" class="btn btn-primary">${icon("check")}<span ${tx("voices.add.save")}></span></button>`);
    const saveLabel = saveBtn.querySelector("span");
    const q = (s) => body.querySelector(s);
    const nameInput = q(".f-name");
    const idInput = q(".f-id");
    const noteInput = q(".f-note");
    const idError = q(".id-error");
    const alertEl = q(".alert");
    const trimEl = q(".trim");

    const normalize = ui.toggle({ label: "voices.add.normalize", checked: true });
    q('[data-slot="normalize"]').replaceWith(normalize.root);
    const overwriteSlot = q('[data-slot="overwrite"]');
    const overwrite = ui.checkbox({ label: "voices.add.overwrite", onChange: validate });
    overwriteSlot.append(overwrite.root);

    let trim = null; // 能解码时是裁剪器
    let manual = null; // 解码失败时退回到手填 { start, end }
    let saving = false;
    let idTouched = false;

    const m = ui.modal({
      title: "voices.add.title", body, footer: [cancelBtn, saveBtn], size: "lg",
      onClose: () => trim?.destroy(),
    });
    cancelBtn.addEventListener("click", () => m.close());

    nameInput.value = baseName.slice(0, 40);
    idInput.value = slugify(baseName) || fallbackId;
    nameInput.select();
    nameInput.addEventListener("input", () => {
      if (!idTouched) idInput.value = slugify(nameInput.value) || fallbackId;
      validate();
    });
    idInput.addEventListener("input", () => { idTouched = true; validate(); });

    function selection() {
      if (trim) return { start: trim.start, end: trim.end, total: trim.total, length: trim.end - trim.start };
      return null;
    }

    function validate() {
      const id = idInput.value.trim();
      let idSpec = null;
      const existing = voiceById(id);
      if (!id) idSpec = "voices.add.idRequired";
      else if (!ID_RE.test(id)) idSpec = "voices.add.idInvalid";
      else if (existing) idSpec = ["voices.add.idTaken", { name: existing.name }];
      overwriteSlot.hidden = !existing;
      if (!existing) overwrite.checked = false;
      const idOk = !idSpec || (existing && ID_RE.test(id) && overwrite.checked);
      if (idSpec) bind(idError, idSpec);
      idError.hidden = !idSpec || (existing && overwrite.checked);
      idInput.classList.toggle("is-invalid", !idOk);
      const sel = selection();
      const lenOk = sel ? sel.length >= 1 && sel.length <= MAX_LEN + 0.001 : true;
      const manualOk = !manual || manual.start.value == null || manual.end.value == null || manual.end.value > manual.start.value;
      saveBtn.disabled = saving || !idOk || !lenOk || !manualOk || (!trim && !manual);
      return !saveBtn.disabled;
    }

    // -- 波形和裁剪

    function mountTrimmer(buffer) {
      const total = buffer.duration;
      const long = total > MAX_LEN;
      trimEl.innerHTML = "";
      trim = ui.trimmer({
        buffer, start: 0, end: long ? Math.min(15, total) : total, maxLength: MAX_LEN,
        onChange: (a, b) => { startField.value = a; endField.value = b; paintLen(); },
      });
      const bar = el(`
        <div class="trim-bar">
          <div class="trim-field"><span ${tx("trim.start")}></span><span data-slot="start"></span></div>
          <div class="trim-field"><span ${tx("trim.end")}></span><span data-slot="end"></span></div>
          <span class="trim-len num"></span>
          <span class="spacer"></span>
          <button type="button" class="btn btn-sm trim-play"><span class="trim-play-icon">${icon("play")}</span><span ${tx("trim.play")}></span></button>
        </div>`);
      const startField = ui.numberField({
        label: "trim.startLabel", value: trim.start, min: 0, max: total, step: 0.1, decimals: 1, suffix: "unit.second",
        onChange: (v) => {
          const a = Math.min(v ?? 0, trim.end - Math.min(1, total));
          trim.set(a, trim.end);
          startField.value = trim.start;
          paintLen();
        },
      });
      const endField = ui.numberField({
        label: "trim.endLabel", value: trim.end, min: 0, max: +total.toFixed(2), step: 0.1, decimals: 1, suffix: "unit.second",
        onChange: (v) => {
          const b = Math.max(v ?? total, trim.start + Math.min(1, total));
          trim.set(trim.start, b);
          endField.value = trim.end;
          paintLen();
        },
      });
      bar.querySelector('[data-slot="start"]').replaceWith(startField.root);
      bar.querySelector('[data-slot="end"]').replaceWith(endField.root);
      const lenEl = bar.querySelector(".trim-len");
      const playBtn = bar.querySelector(".trim-play");
      const playIcon = playBtn.querySelector(".trim-play-icon");
      const playLabel = playBtn.querySelector("[data-i18n]");
      trim.onPlayState = (playing) => {
        playIcon.innerHTML = icon(playing ? "stop" : "play");
        bind(playLabel, playing ? "trim.stop" : "trim.play");
      };
      playBtn.addEventListener("click", () => (trim.playing ? trim.stop() : trim.play()));

      const quick = el(`<div class="trim-quick"><span ${tx("trim.quick")}></span></div>`);
      for (const n of [8, 12, 15]) {
        if (total < n + 1) continue;
        const chip = el(`<button type="button" class="chip" ${tx(["unit.secondsInt", { n }])}></button>`);
        chip.addEventListener("click", () => {
          const a = Math.min(trim.start, total - n);
          trim.set(a, a + n);
          startField.value = trim.start;
          endField.value = trim.end;
          paintLen();
        });
        quick.append(chip);
      }

      function paintLen() {
        const s = trim.end - trim.start;
        let cls = "", key = "trim.len.okLong";
        if (s > MAX_LEN + 0.001) { cls = "is-bad"; key = "trim.len.over"; }
        else if (s < 1) { cls = "is-bad"; key = "trim.len.tooShort"; }
        else if (s >= 5 && s <= 15.05) { cls = "is-good"; key = "trim.len.good"; }
        else if (s < 5) key = "trim.len.okShort";
        lenEl.className = `trim-len num ${cls}`;
        bind(lenEl, [key, { s, max: MAX_LEN }]);
        validate();
      }

      // 只在录音超长、已自动预选一段时说明一句
      const hint = long ? el(`<p class="hint trim-hint" ${tx(["trim.hint.long", { total, max: MAX_LEN }])}></p>`) : null;
      trimEl.append(trim.root, bar);
      if (quick.children.length > 1) trimEl.append(quick);
      if (hint) trimEl.append(hint);
      paintLen();
    }

    function mountManual() {
      trimEl.innerHTML = "";
      const box = el(`
        <div class="trim-fallback">
          <p class="hint">${icon("info")}<span ${tx(["trim.fallback", { max: MAX_LEN }])}></span></p>
          <div class="trim-bar">
            <div class="trim-field"><span ${tx("trim.start")}></span><span data-slot="start"></span></div>
            <div class="trim-field"><span ${tx("trim.end")}></span><span data-slot="end"></span></div>
          </div>
        </div>`);
      manual = {
        start: ui.numberField({ label: "trim.startLabel", allowEmpty: true, min: 0, step: 0.1, decimals: 1, suffix: "unit.second", placeholder: "0.0", onChange: validate }),
        end: ui.numberField({ label: "trim.endLabel", allowEmpty: true, min: 0, step: 0.1, decimals: 1, suffix: "unit.second", placeholderI18n: "trim.toEnd", base: 15, onChange: validate }),
      };
      box.querySelector('[data-slot="start"]').replaceWith(manual.start.root);
      box.querySelector('[data-slot="end"]').replaceWith(manual.end.root);
      trimEl.append(box);
      validate();
    }

    file.arrayBuffer()
      .then((buf) => ui.decodeAudio(buf))
      .then((buffer) => { if (m.root.isConnected) mountTrimmer(buffer); })
      .catch(() => { if (m.root.isConnected) mountManual(); });

    // -- 保存

    async function save() {
      if (saving || !validate()) return;
      saving = true;
      saveBtn.disabled = true;
      bind(saveLabel, "voices.add.saving");
      alertEl.hidden = true;
      trim?.stop();
      const id = idInput.value.trim();
      const name = nameInput.value.trim() || id;
      const fd = new FormData();
      fd.append("file", file, file.name);
      fd.append("id", id);
      fd.append("name", name);
      const sel = selection();
      if (sel && (sel.start > 0.005 || sel.end < sel.total - 0.005)) {
        fd.append("start", String(sel.start));
        fd.append("end", String(sel.end));
      } else if (manual) {
        if (manual.start.value != null) fd.append("start", String(manual.start.value));
        if (manual.end.value != null) fd.append("end", String(manual.end.value));
      }
      fd.append("normalize", normalize.checked ? "true" : "false");
      fd.append("note", noteInput.value.trim());
      fd.append("overwrite", overwrite.checked ? "true" : "false");
      try {
        await request("/v1/voices", { method: "POST", body: fd });
        await refreshVoices().catch(() => {});
        m.close();
        ui.toast(["voices.added", { name }], { type: "ok", action: { label: "voices.use", run: () => emit("use-voice", id) } });
      } catch (err) {
        bind(alertEl.querySelector(".alert-text"), errorSpec(err));
        alertEl.hidden = false;
        saving = false;
        bind(saveLabel, "voices.add.save");
        validate();
      }
    }
    saveBtn.addEventListener("click", save);
    body.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
    });
    validate();
  }

  on("voices", render);
  render();
}
