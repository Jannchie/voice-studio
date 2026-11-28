// 音色设计页的状态：描述和试读文本存 localStorage，生成结果只留在本次会话（保存后进音色库）。
import { markRaw, reactive, watch } from "vue";
import { loadLocal, saveLocal } from "../../store";

export interface DesignTake {
  id: string;
  createdAt: number;
  instruct: string;
  text: string;
  seed: number;
  designer: string;
  blob: Blob;
  duration: number;
  elapsed: number;
}

const saved = loadLocal("tts.design", { instruct: "", text: "" });

export const design = reactive({
  instruct: saved.instruct,
  text: saved.text, // 空串表示用词典里的默认句子
  takes: [] as DesignTake[], // 最新的在前
});

watch(
  () => [design.instruct, design.text],
  () => saveLocal("tts.design", { instruct: design.instruct, text: design.text }),
);

const MAX_TAKES = 30;
export function addTake(take: DesignTake) {
  design.takes.unshift(markRaw(take));
  design.takes.splice(MAX_TAKES);
}
export function removeTake(id: string) {
  const i = design.takes.findIndex((x) => x.id === id);
  if (i >= 0) design.takes.splice(i, 1);
}
