// 保存音色时共用的名称 / ID / 备注表单：添加录音和文字描述生成两个对话框都用它。
import { computed, reactive, toRefs, watch } from "vue";
import type { Spec } from "../../i18n";
import { toast } from "../../lib/toast";
import { refreshVoices, request, voiceById } from "../../store";
import { synthWithVoice } from "../synth/draft";

export const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function slugify(name: string) {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-_]+|-+$/g, "")
    .slice(0, 40);
}

export type VoiceForm = ReturnType<typeof useVoiceForm>;

/** ID 默认跟着名称生成，用户改过 ID 以后不再跟随。 */
export function useVoiceForm(initialName: string, initialId?: string) {
  const fallbackId = `voice-${Date.now().toString(36).slice(-5)}`;
  const base = reactive({
    name: initialName,
    id: initialId || slugify(initialName) || fallbackId,
    note: "",
    overwrite: false,
    idTouched: false,
    // 保存成功后音色列表会刷新，这时新音色已经占了这个 ID；对话框正在收起，别再报“ID 已占用”
    done: false,
  });
  const existing = computed(() => (base.done ? null : voiceById(base.id.trim())));
  const idError = computed<Spec | null>(() => {
    const v = base.id.trim();
    if (!v) return "voices.add.idRequired";
    if (!ID_RE.test(v)) return "voices.add.idInvalid";
    if (existing.value) return ["voices.add.idTaken", { name: existing.value.name }];
    return null;
  });
  const idOk = computed(() => !idError.value || (!!existing.value && ID_RE.test(base.id.trim()) && base.overwrite));
  watch(
    () => base.name,
    (v) => {
      if (!base.idTouched) base.id = slugify(v) || fallbackId;
    },
  );
  watch(existing, (e) => {
    if (!e) base.overwrite = false;
  });
  return reactive({ ...toRefs(base), existing, idError, idOk });
}

/** 把音频和表单一起提交；成功后刷新音色列表并提示，失败时抛出原错误。 */
export async function submitVoice(form: VoiceForm, fd: FormData) {
  const voiceId = form.id.trim();
  const voiceName = form.name.trim() || voiceId;
  fd.append("id", voiceId);
  fd.append("name", voiceName);
  fd.append("note", form.note.trim());
  fd.append("overwrite", form.overwrite ? "true" : "false");
  await request("/v1/voices", { method: "POST", body: fd });
  form.done = true;
  await refreshVoices().catch(() => {});
  toast(["voices.added", { name: voiceName }], {
    type: "ok",
    action: { label: "voices.use", run: () => synthWithVoice(voiceId) },
  });
}
