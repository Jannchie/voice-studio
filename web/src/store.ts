// 接口调用、全局状态、本地持久化。各视图只通过这里交换数据。

import { markRaw, reactive } from "vue";
import type { Designer, Engine, EngineList, TTSRequest, Voice } from "./api/types";
import type { Spec } from "./i18n";

// ---- 接口 --------------------------------------------------------------------

// 错误有两种来源：服务端给的 detail（原样显示，不翻译），和界面自己的说法（spec，走 i18n）
export class ApiError extends Error {
  status: number;
  spec: Spec | null;
  constructor(message: string, status: number, spec: Spec | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.spec = spec;
  }
}

// 后端的错误是 {detail: "…"}；FastAPI 的校验错误是 {detail: [{loc, msg}]}
function toApiError(payload: unknown, status: number): ApiError {
  const d = (payload as { detail?: unknown } | null)?.detail;
  if (typeof d === "string" && d) return new ApiError(d, status);
  if (Array.isArray(d) && d.length) {
    const text = d
      .map((x: { loc?: (string | number)[]; msg: string }) => {
        const field = (x.loc || []).filter((p) => p !== "body").join(".");
        return field ? `${field}: ${x.msg}` : x.msg;
      })
      .join("; ");
    return new ApiError(text, status);
  }
  const spec: Spec = [status >= 500 ? "error.server" : "error.http", { status }];
  return new ApiError(`HTTP ${status}`, status, spec);
}

type ErrorLike = { spec?: Spec | null; message?: string } | null | undefined;

// 给 tk() / toast() 用的 i18n 规格；服务端原文包一层 fmt.raw 原样输出
export const errorSpec = (err: unknown): Spec =>
  (err as ErrorLike)?.spec ?? ["fmt.raw", { v: (err as ErrorLike)?.message || String(err) }];
// 当作别的消息的参数插进去时用
export const errorArg = (err: unknown) => {
  const e = err as ErrorLike;
  return e?.spec ? { $t: e.spec } : e?.message || String(err);
};

export async function request(path: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError("network error", 0, "error.network");
  }
  if (!res.ok) {
    let payload: unknown = null;
    try {
      payload = await res.json();
    } catch {
      /* 不是 JSON */
    }
    throw toApiError(payload, res.status);
  }
  return res;
}

export const getJSON = async <T>(path: string): Promise<T> => (await request(path)).json() as Promise<T>;
export const postJSON = (path: string, body: unknown, init: RequestInit = {}) =>
  request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    ...init,
  });

// ---- 词表 --------------------------------------------------------------------

// 名字都在词典里：emotion.<id>、preset.<id>、mode.<id>
export const EMOTIONS = ["happy", "angry", "sad", "afraid", "disgusted", "melancholic", "surprised", "calm"] as const;

export type Weights = Record<string, number>;

export const PRESETS: { id: string; weights: Weights }[] = [
  { id: "excited", weights: { happy: 0.65, surprised: 0.3 } },
  { id: "delighted", weights: { happy: 0.5, surprised: 0.4 } },
  { id: "tender", weights: { happy: 0.3, calm: 0.5 } },
  { id: "aggrieved", weights: { sad: 0.5, angry: 0.35 } },
  { id: "resigned", weights: { melancholic: 0.5, calm: 0.4 } },
  { id: "terrified", weights: { afraid: 0.5, surprised: 0.4 } },
  { id: "disdainful", weights: { disgusted: 0.5, angry: 0.3 } },
];

export const EMOTION_MODES = ["vector", "reference", "text"] as const;

// 用户内容该用哪种字形：有假名按日语；只有汉字时，合成文本按中文（和后端的自动判断一致）
const KANA = /[぀-ヿ]/;
const HAN = /[㐀-鿿]/;
export function scriptLang(text: string, { hanAs = null }: { hanAs?: string | null } = {}): string | null {
  if (KANA.test(text)) return "ja";
  if (HAN.test(text)) return hanAs;
  return null;
}
// 常用的排前面，其余按代码排序
const LANGUAGE_ORDER = ["zh", "en", "ja"];
export const sortLanguages = (codes: readonly string[]) =>
  [...codes].sort((a, b) => {
    const ia = LANGUAGE_ORDER.indexOf(a),
      ib = LANGUAGE_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });

export const sameWeights = (a: Weights, b: Weights) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if (Math.abs((a[k] || 0) - (b[k] || 0)) > 1e-6) return false;
  return true;
};

// ---- 状态 --------------------------------------------------------------------

/** 一条生成记录（存在 IndexedDB 里，刷新页面后还在） */
export interface Take {
  id: string;
  createdAt: number;
  body: TTSRequest & { engine: string; format: "wav" | "flac" };
  stream: boolean;
  seedRandom: boolean;
  blob: Blob;
  ext: string;
  engine: string;
  duration: number;
  wall: number;
  elapsed?: number;
  rtf?: number;
  firstChunk?: number | null;
}

export const state = reactive({
  engines: [] as Engine[],
  designers: [] as Designer[], // 音色设计模型，可能一个都没配置
  enginesLoaded: false,
  serverDefault: null as string | null,
  engine: null as string | null, // 本次会话使用的引擎
  voices: [] as Voice[],
  voicesLoaded: false,
  history: [] as Take[], // 最新的在前
  busy: false,
  online: true,
});

export const engineByName = (name: string | null | undefined) => state.engines.find((e) => e.name === name) || null;
export const currentEngine = () => engineByName(state.engine);
export const voiceById = (id: string | null | undefined) => state.voices.find((v) => v.id === id) || null;
export const voiceName = (id: string) => voiceById(id)?.name || id;
export const voiceAudioUrl = (v: Voice) => `/v1/voices/${encodeURIComponent(v.id)}/audio?t=${Math.round(v.created_at)}`;

export function setEngine(name: string | null) {
  if (!engineByName(name) || state.engine === name) return;
  state.engine = name;
  try {
    sessionStorage.setItem("tts.engine", name as string);
  } catch {
    /* 隐私模式 */
  }
}

// 设计模型和引擎一起刷新，全应用的轮询只走这一处
export async function refreshEngines() {
  try {
    const [data, designers] = await Promise.all([
      getJSON<EngineList>("/v1/engines"),
      getJSON<{ designers: Designer[] }>("/v1/designers"),
    ]);
    state.engines = data.engines;
    state.designers = designers.designers;
    state.serverDefault = data.default;
    state.online = true;
    if (!engineByName(state.engine)) {
      let saved: string | null = null;
      try {
        saved = sessionStorage.getItem("tts.engine");
      } catch {
        /* 忽略 */
      }
      state.engine = engineByName(saved) ? saved : (engineByName(data.default)?.name ?? data.engines[0]?.name ?? null);
    }
  } catch (err) {
    state.online = false;
    throw err;
  } finally {
    state.enginesLoaded = true;
  }
}

export async function refreshVoices() {
  state.voices = await getJSON<Voice[]>("/v1/voices");
  state.voicesLoaded = true;
}

// ---- 偏好（localStorage） ----------------------------------------------------

export function loadLocal<T extends object>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : { ...fallback };
  } catch {
    return { ...fallback };
  }
}
export function saveLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 存不下就算了 */
  }
}

// ---- 生成记录（IndexedDB，刷新页面后还在） -----------------------------------

const DB_NAME = "tts-service";
const STORE = "history";
const HISTORY_LIMIT = 60;
let dbPromise: Promise<IDBDatabase> | null = null;

function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx<T>(
  mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | undefined> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const result = run(t.objectStore(STORE));
    t.oncomplete = () => resolve(result ? result.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export async function loadHistory() {
  try {
    const all = ((await tx<Take[]>("readonly", (s) => s.getAll())) || []) as Take[];
    all.sort((a, b) => b.createdAt - a.createdAt);
    const keep = all.slice(0, HISTORY_LIMIT);
    for (const old of all.slice(HISTORY_LIMIT)) tx("readwrite", (s) => s.delete(old.id)).catch(() => {});
    // 记录只整条增删，不需要深层响应；markRaw 也保证存进 IndexedDB 的是普通对象而不是代理
    state.history = keep.filter((x) => x.blob instanceof Blob).map((x) => markRaw(x));
  } catch {
    state.history = [];
  }
}

export function addHistory(item: Take) {
  const raw = markRaw(item);
  state.history.unshift(raw);
  const dropped = state.history.splice(HISTORY_LIMIT);
  tx("readwrite", (s) => s.put(raw)).catch(() => {});
  for (const d of dropped) tx("readwrite", (s) => s.delete(d.id)).catch(() => {});
}

export function removeHistory(id: string) {
  const i = state.history.findIndex((x) => x.id === id);
  if (i < 0) return;
  state.history.splice(i, 1);
  tx("readwrite", (s) => s.delete(id)).catch(() => {});
}

export function clearHistory() {
  state.history = [];
  tx("readwrite", (s) => s.clear()).catch(() => {});
}
