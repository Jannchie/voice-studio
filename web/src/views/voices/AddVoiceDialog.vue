<script setup lang="ts">
// 添加音色：浏览器能解码就画出波形让用户裁剪，保存时只上传选中的那一段（本地编码成 WAV）；
// 解码不了就退回手填起止时间，把原文件整个传上去交给服务端裁。
import { computed, onMounted, reactive, ref, useTemplateRef, watch } from "vue";
import Checkbox from "../../components/Checkbox.vue";
import Icon from "../../components/Icon.vue";
import Modal from "../../components/Modal.vue";
import NumberField from "../../components/NumberField.vue";
import Toggle from "../../components/Toggle.vue";
import Trimmer from "../../components/Trimmer.vue";
import { formatValue, tk, type Spec } from "../../i18n";
import { decodeAudio, encodeWav } from "../../lib/audio";
import { toast } from "../../lib/toast";
import { errorSpec, refreshVoices, request, voiceById } from "../../store";
import { synthWithVoice } from "../synth/draft";

const props = defineProps<{ file: File }>();
const emit = defineEmits<{ closed: [] }>();

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MAX_LEN = 30;

const sizeOf = (bytes: number) =>
  bytes >= 1048576 ? `${formatValue(bytes / 1048576, "1")} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
function slugify(name: string) {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-_]+|-+$/g, "")
    .slice(0, 40);
}

const modal = useTemplateRef<InstanceType<typeof Modal>>("modal");
const nameInput = useTemplateRef<HTMLInputElement>("nameInput");
const trimmer = useTemplateRef<InstanceType<typeof Trimmer>>("trimmer");

const baseName = props.file.name.replace(/\.[^.]+$/, "");
const fallbackId = `voice-${Date.now().toString(36).slice(-5)}`;
const name = ref(baseName.slice(0, 40));
const id = ref(slugify(baseName) || fallbackId);
const note = ref("");
const normalize = ref(true);
const overwrite = ref(false);
let idTouched = false;
const saving = ref(false);
const error = ref<Spec | null>(null);

watch(name, (v) => {
  if (!idTouched) id.value = slugify(v) || fallbackId;
});
function onId() {
  idTouched = true;
}

// ---- 波形和裁剪

type Phase = "reading" | "trim" | "manual";
const phase = ref<Phase>("reading");
let buffer: AudioBuffer | null = null;
const total = ref(0);
const range = reactive({ start: 0, end: 0 });
const manual = reactive<{ start: number | null; end: number | null }>({ start: null, end: null });
const trimPlaying = ref(false);
const minLen = computed(() => Math.min(1, total.value));

props.file
  .arrayBuffer()
  .then((buf) => decodeAudio(buf))
  .then((decoded) => {
    buffer = decoded;
    total.value = decoded.duration;
    range.start = 0;
    range.end = decoded.duration > MAX_LEN ? Math.min(15, decoded.duration) : decoded.duration;
    phase.value = "trim";
  })
  .catch(() => {
    phase.value = "manual";
  });

const isLong = computed(() => total.value > MAX_LEN);
function setRange(a: number, b: number) {
  range.start = a;
  range.end = b;
}
// 数字框和快捷按钮都交给裁剪器，由它检查选区是否够长
const setStart = (v: number | null) => trimmer.value?.set(Math.min(v ?? 0, range.end - minLen.value), range.end);
const setEnd = (v: number | null) =>
  trimmer.value?.set(range.start, Math.max(v ?? total.value, range.start + minLen.value));
const quick = computed(() => [8, 12, 15].filter((n) => total.value >= n + 1));
function takeFromStart(n: number) {
  const a = Math.min(range.start, total.value - n);
  trimmer.value?.set(a, a + n);
}
const togglePlay = () => (trimmer.value?.playing ? trimmer.value.stop() : trimmer.value?.play());

const length = computed(() => range.end - range.start);
const lenState = computed<{ cls: string; key: string }>(() => {
  const s = length.value;
  if (s > MAX_LEN + 0.001) return { cls: "is-bad", key: "trim.len.over" };
  if (s < 1) return { cls: "is-bad", key: "trim.len.tooShort" };
  if (s >= 5 && s <= 15.05) return { cls: "is-good", key: "trim.len.good" };
  if (s < 5) return { cls: "", key: "trim.len.okShort" };
  return { cls: "", key: "trim.len.okLong" };
});

// ---- 校验

// 保存成功后音色列表会刷新，这时新音色已经占了这个 ID；对话框正在收起，别再报“ID 已占用”
const done = ref(false);
const existing = computed(() => (done.value ? null : voiceById(id.value.trim())));
const idError = computed<Spec | null>(() => {
  const v = id.value.trim();
  if (!v) return "voices.add.idRequired";
  if (!ID_RE.test(v)) return "voices.add.idInvalid";
  if (existing.value) return ["voices.add.idTaken", { name: existing.value.name }];
  return null;
});
const idOk = computed(() => !idError.value || (!!existing.value && ID_RE.test(id.value.trim()) && overwrite.value));
const canSave = computed(() => {
  if (saving.value || !idOk.value || phase.value === "reading") return false;
  if (phase.value === "trim") return length.value >= 1 && length.value <= MAX_LEN + 0.001;
  return manual.start == null || manual.end == null || manual.end > manual.start;
});
watch(existing, (e) => {
  if (!e) overwrite.value = false;
});

// ---- 保存

async function save() {
  if (!canSave.value) return;
  saving.value = true;
  error.value = null;
  trimmer.value?.stop();
  const voiceId = id.value.trim();
  const voiceName = name.value.trim() || voiceId;
  const fd = new FormData();
  if (phase.value === "trim" && buffer) {
    // 浏览器能解码：在本地截出选区再上传，原文件再大也只传这几秒
    fd.append("file", encodeWav(buffer, range.start, range.end), `${baseName}.wav`);
  } else {
    // 解码不了：原文件整个传上去，起止时间交给服务端裁
    fd.append("file", props.file, props.file.name);
    if (manual.start != null) fd.append("start", String(manual.start));
    if (manual.end != null) fd.append("end", String(manual.end));
  }
  fd.append("id", voiceId);
  fd.append("name", voiceName);
  fd.append("normalize", normalize.value ? "true" : "false");
  fd.append("note", note.value.trim());
  fd.append("overwrite", overwrite.value ? "true" : "false");
  try {
    await request("/v1/voices", { method: "POST", body: fd });
    done.value = true;
    await refreshVoices().catch(() => {});
    modal.value?.close();
    toast(["voices.added", { name: voiceName }], {
      type: "ok",
      action: { label: "voices.use", run: () => synthWithVoice(voiceId) },
    });
  } catch (err) {
    error.value = errorSpec(err);
    saving.value = false;
  }
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    save();
  }
}

onMounted(() => nameInput.value?.select());
</script>

<template>
  <Modal ref="modal" title="voices.add.title" size="lg" @closed="emit('closed')">
    <div class="add-voice" @keydown="onKey">
      <div class="file-bar">
        <span class="file-icon"><Icon name="audio-lines" /></span>
        <span class="file-name">{{ file.name }}</span>
        <span class="file-meta num">{{ sizeOf(file.size) }}</span>
      </div>

      <div class="trim" aria-live="polite">
        <div v-if="phase === 'reading'" class="trim-loading">
          <span class="spinner" aria-hidden="true"></span><span>{{ tk("voices.add.reading") }}</span>
        </div>

        <template v-else-if="phase === 'trim'">
          <Trimmer
            ref="trimmer"
            :buffer="buffer!"
            :start="range.start"
            :end="range.end"
            :max-length="MAX_LEN"
            @change="setRange"
            @playing="trimPlaying = $event"
          />
          <div class="trim-bar">
            <div class="trim-field">
              <span>{{ tk("trim.start") }}</span>
              <NumberField
                :model-value="range.start"
                echo
                label="trim.startLabel"
                :min="0"
                :max="total"
                :step="0.1"
                :decimals="1"
                suffix="unit.second"
                @update:model-value="setStart"
              />
            </div>
            <div class="trim-field">
              <span>{{ tk("trim.end") }}</span>
              <NumberField
                :model-value="range.end"
                echo
                label="trim.endLabel"
                :min="0"
                :max="+total.toFixed(2)"
                :step="0.1"
                :decimals="1"
                suffix="unit.second"
                @update:model-value="setEnd"
              />
            </div>
            <span class="trim-len num" :class="lenState.cls">{{
              tk([lenState.key, { s: length, max: MAX_LEN }])
            }}</span>
            <span class="spacer"></span>
            <button type="button" class="btn btn-sm trim-play" @click="togglePlay">
              <span class="trim-play-icon"><Icon :name="trimPlaying ? 'stop' : 'play'" /></span>
              <span>{{ tk(trimPlaying ? "trim.stop" : "trim.play") }}</span>
            </button>
          </div>
          <div v-if="quick.length" class="trim-quick">
            <span>{{ tk("trim.quick") }}</span>
            <button v-for="n in quick" :key="n" type="button" class="chip" @click="takeFromStart(n)">
              {{ tk(["unit.secondsInt", { n }]) }}
            </button>
          </div>
          <!-- 只在录音超长、已自动预选一段时说明一句 -->
          <p v-if="isLong" class="hint trim-hint">{{ tk(["trim.hint.long", { total, max: MAX_LEN }]) }}</p>
        </template>

        <div v-else class="trim-fallback">
          <p class="hint"><Icon name="info" /><span>{{ tk(["trim.fallback", { max: MAX_LEN }]) }}</span></p>
          <div class="trim-bar">
            <div class="trim-field">
              <span>{{ tk("trim.start") }}</span>
              <NumberField
                v-model="manual.start"
                label="trim.startLabel"
                allow-empty
                :min="0"
                :step="0.1"
                :decimals="1"
                suffix="unit.second"
                placeholder="0.0"
              />
            </div>
            <div class="trim-field">
              <span>{{ tk("trim.end") }}</span>
              <NumberField
                v-model="manual.end"
                label="trim.endLabel"
                allow-empty
                :min="0"
                :step="0.1"
                :decimals="1"
                suffix="unit.second"
                placeholder-i18n="trim.toEnd"
                :base="15"
              />
            </div>
          </div>
        </div>
      </div>

      <div class="form-grid">
        <label class="field">
          <span class="field-label">{{ tk("voices.add.name") }}</span>
          <input
            ref="nameInput"
            v-model="name"
            type="text"
            class="input f-name"
            maxlength="40"
            autocomplete="off"
            data-autofocus
          />
        </label>
        <label class="field">
          <span class="field-label"><span>ID</span><small>{{ tk("voices.add.idHint") }}</small></span>
          <input
            v-model="id"
            type="text"
            class="input mono f-id"
            :class="{ 'is-invalid': !idOk }"
            maxlength="64"
            autocomplete="off"
            spellcheck="false"
            autocapitalize="off"
            @input="onId"
          />
        </label>
      </div>
      <p v-if="idError && !(existing && overwrite)" class="field-error id-error">{{ tk(idError) }}</p>
      <div v-if="existing">
        <Checkbox v-model="overwrite" label="voices.add.overwrite" />
      </div>
      <label class="field">
        <span class="field-label"
          ><span>{{ tk("voices.add.note") }}</span><small>{{ tk("common.optional") }}</small></span
        >
        <input
          v-model="note"
          type="text"
          class="input f-note"
          maxlength="120"
          autocomplete="off"
          :placeholder="tk('voices.add.notePlaceholder')"
        />
      </label>
      <Toggle v-model="normalize" label="voices.add.normalize" />
      <div v-if="error" class="alert alert-error" role="alert">
        <Icon name="alert-triangle" /><span class="alert-text">{{ tk(error) }}</span>
      </div>
    </div>
    <template #footer="{ close }">
      <button type="button" class="btn" @click="close">{{ tk("common.cancel") }}</button>
      <button type="button" class="btn btn-primary" :disabled="!canSave" @click="save">
        <Icon name="check" /><span>{{ tk(saving ? "voices.add.saving" : "voices.add.save") }}</span>
      </button>
    </template>
  </Modal>
</template>
