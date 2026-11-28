// 接口调用、全局状态、本地持久化。各视图只通过这里交换数据。

// ---- 接口 --------------------------------------------------------------------

// 错误有两种来源：服务端给的 detail（原样显示，不翻译），和界面自己的说法（spec，走 i18n）
export class ApiError extends Error {
  constructor(message, status, spec = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.spec = spec;
  }
}

// 后端的错误是 {detail: "…"}；FastAPI 的校验错误是 {detail: [{loc, msg}]}
function toApiError(payload, status) {
  const d = payload?.detail;
  if (typeof d === "string" && d) return new ApiError(d, status);
  if (Array.isArray(d) && d.length) {
    const text = d.map((x) => {
      const field = (x.loc || []).filter((p) => p !== "body").join(".");
      return field ? `${field}: ${x.msg}` : x.msg;
    }).join("; ");
    return new ApiError(text, status);
  }
  const spec = [status >= 500 ? "error.server" : "error.http", { status }];
  return new ApiError(`HTTP ${status}`, status, spec);
}

// 给 bind() / toast() 用的 i18n 规格；服务端原文包一层 fmt.raw 原样输出
export const errorSpec = (err) => err?.spec ?? ["fmt.raw", { v: err?.message || String(err) }];
// 当作别的消息的参数插进去时用
export const errorArg = (err) => (err?.spec ? { $t: err.spec } : err?.message || String(err));

export async function request(path, init) {
  let res;
  try {
    res = await fetch(path, init);
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new ApiError("network error", 0, "error.network");
  }
  if (!res.ok) {
    let payload = null;
    try { payload = await res.json(); } catch { /* 不是 JSON */ }
    throw toApiError(payload, res.status);
  }
  return res;
}

export const getJSON = async (path) => (await request(path)).json();
export const postJSON = (path, body, init = {}) =>
  request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), ...init });

// ---- 词表 --------------------------------------------------------------------

// 名字都在词典里：emotion.<id>、preset.<id>、mode.<id>
export const EMOTIONS = ["happy", "angry", "sad", "afraid", "disgusted", "melancholic", "surprised", "calm"];

export const PRESETS = [
  { id: "excited", weights: { happy: 0.65, surprised: 0.3 } },
  { id: "delighted", weights: { happy: 0.5, surprised: 0.4 } },
  { id: "tender", weights: { happy: 0.3, calm: 0.5 } },
  { id: "aggrieved", weights: { sad: 0.5, angry: 0.35 } },
  { id: "resigned", weights: { melancholic: 0.5, calm: 0.4 } },
  { id: "terrified", weights: { afraid: 0.5, surprised: 0.4 } },
  { id: "disdainful", weights: { disgusted: 0.5, angry: 0.3 } },
];

export const EMOTION_MODES = ["vector", "reference", "text"];

// 用户内容该用哪种字形：有假名按日语；只有汉字时，合成文本按中文（和后端的自动判断一致）
const KANA = /[\u3040-\u30ff]/;
const HAN = /[\u3400-\u9fff]/;
export function scriptLang(text, { hanAs = null } = {}) {
  if (KANA.test(text)) return "ja";
  if (HAN.test(text)) return hanAs;
  return null;
}
// 常用的排前面，其余按代码排序
const LANGUAGE_ORDER = ["zh", "en", "ja"];
export const sortLanguages = (codes) => [...codes].sort((a, b) => {
  const ia = LANGUAGE_ORDER.indexOf(a), ib = LANGUAGE_ORDER.indexOf(b);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
});

export const sameWeights = (a, b) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if (Math.abs((a[k] || 0) - (b[k] || 0)) > 1e-6) return false;
  return true;
};

// ---- 状态 --------------------------------------------------------------------

export const state = {
  engines: [],
  serverDefault: null,
  engine: null, // 本次会话使用的引擎
  voices: [],
  history: [], // 最新的在前
  busy: false,
  online: true,
};

const listeners = new Map();
export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
}
export function emit(event, data) {
  listeners.get(event)?.forEach((fn) => fn(data));
}

export const engineByName = (name) => state.engines.find((e) => e.name === name) || null;
export const currentEngine = () => engineByName(state.engine);
export const voiceById = (id) => state.voices.find((v) => v.id === id) || null;
export const voiceName = (id) => voiceById(id)?.name || id;
export const voiceAudioUrl = (v) => `/v1/voices/${encodeURIComponent(v.id)}/audio?t=${Math.round(v.created_at)}`;

export function setEngine(name) {
  if (!engineByName(name) || state.engine === name) return;
  state.engine = name;
  try { sessionStorage.setItem("tts.engine", name); } catch { /* 隐私模式 */ }
  emit("engine");
}

export async function refreshEngines() {
  try {
    const data = await getJSON("/v1/engines");
    state.engines = data.engines;
    state.serverDefault = data.default;
    state.online = true;
    if (!engineByName(state.engine)) {
      let saved = null;
      try { saved = sessionStorage.getItem("tts.engine"); } catch { /* 忽略 */ }
      state.engine = engineByName(saved) ? saved : (engineByName(data.default)?.name ?? data.engines[0]?.name ?? null);
      emit("engine");
    }
  } catch (err) {
    state.online = false;
    emit("engines");
    throw err;
  }
  emit("engines");
}

export async function refreshVoices() {
  state.voices = await getJSON("/v1/voices");
  emit("voices");
}

// ---- 偏好（localStorage） ----------------------------------------------------

export function loadLocal(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : { ...fallback };
  } catch { return { ...fallback }; }
}
export function saveLocal(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 存不下就算了 */ }
}

// ---- 生成记录（IndexedDB，刷新页面后还在） -----------------------------------

const DB_NAME = "tts-service";
const STORE = "history";
export const HISTORY_LIMIT = 60;
let dbPromise = null;

function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(mode, run) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const result = run(t.objectStore(STORE));
    t.oncomplete = () => resolve(result?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export async function loadHistory() {
  try {
    const all = (await tx("readonly", (s) => s.getAll())) || [];
    all.sort((a, b) => b.createdAt - a.createdAt);
    const keep = all.slice(0, HISTORY_LIMIT);
    for (const old of all.slice(HISTORY_LIMIT)) tx("readwrite", (s) => s.delete(old.id)).catch(() => {});
    state.history = keep.filter((x) => x.blob instanceof Blob);
  } catch { state.history = []; }
  emit("history");
}

export function addHistory(item) {
  state.history.unshift(item);
  const dropped = state.history.splice(HISTORY_LIMIT);
  tx("readwrite", (s) => s.put(item)).catch(() => {});
  for (const d of dropped) tx("readwrite", (s) => s.delete(d.id)).catch(() => {});
  emit("history", { added: item, dropped });
}

export function removeHistory(id) {
  const i = state.history.findIndex((x) => x.id === id);
  if (i < 0) return;
  const [removed] = state.history.splice(i, 1);
  tx("readwrite", (s) => s.delete(id)).catch(() => {});
  emit("history", { removed });
}

export function clearHistory() {
  state.history = [];
  tx("readwrite", (s) => s.clear()).catch(() => {});
  emit("history", { cleared: true });
}
