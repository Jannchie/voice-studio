// 合成页的草稿：编辑区里的一切设置都记在这里，存进 localStorage（刷新页面后还在）。
// 模块级的单例：音色库的“用它合成”也直接改这里。

import { reactive, ref, watch } from "vue";
import { goto } from "../../lib/route";
import { loadLocal, saveLocal, type Weights } from "../../store";

export type EmoMode = "none" | "vector" | "reference" | "text";
export type StrengthMode = "vector" | "reference" | "text";
export type OptionValue = boolean | number;

export interface Draft {
  text: string;
  voice: string | null;
  language: string;
  emoMode: EmoMode;
  weights: Weights;
  strength: Record<StrengthMode, number>;
  refVoice: string | null;
  emoText: string;
  seedMode: "random" | "fixed";
  seed: number | null;
  format: "wav" | "flac";
  stream: boolean;
  autoplay: boolean;
  /** 引擎名 -> 改过的引擎参数（和默认值相同的不记） */
  options: Record<string, Record<string, OptionValue>>;
  moreOpen: boolean;
  optsOpen: boolean;
}

const DRAFT_KEY = "tts.draft";
const DEFAULT_STRENGTH: Record<StrengthMode, number> = { vector: 1, reference: 1, text: 0.6 }; // 每种语气方式各记各的强度

const loaded = loadLocal<Draft & Record<string, unknown>>(DRAFT_KEY, {
  text: "",
  voice: null,
  language: "auto",
  emoMode: "none",
  weights: {},
  strength: DEFAULT_STRENGTH,
  refVoice: null,
  emoText: "",
  seedMode: "random",
  seed: null,
  format: "wav",
  stream: false,
  autoplay: true,
  options: {},
  moreOpen: false,
  optsOpen: false,
});
loaded.weights = { ...loaded.weights };
loaded.options = { ...loaded.options };
loaded.strength = { ...DEFAULT_STRENGTH, ...loaded.strength };
// 旧版草稿把三个强度分开存，搬到新位置
for (const [old, mode] of [
  ["vecStrength", "vector"],
  ["refStrength", "reference"],
  ["textStrength", "text"],
] as const) {
  if (typeof loaded[old] === "number") loaded.strength[mode] = loaded[old] as number;
  delete loaded[old];
}

export const draft = reactive(loaded as Draft);

let saveTimer = 0;
watch(
  draft,
  () => {
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => saveLocal(DRAFT_KEY, draft), 250);
  },
  { deep: true },
);

// 别处（音色库）要求切到编辑面板并聚焦正文
export const composeRequest = ref(0);

// 音色库里点“用它合成”：选中这个音色，回到合成页的编辑面板
export function synthWithVoice(id: string) {
  draft.voice = id;
  goto("synth");
  composeRequest.value++;
}
