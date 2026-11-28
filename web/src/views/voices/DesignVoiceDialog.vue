<script setup lang="ts">
// 用文字描述生成音色：每次生成一段试听，可反复生成、挑一段保存进音色库。
// 同一段描述每次生成的声音都不同，所以保存的是选中的那段录音，而不是描述本身。
import { computed, onBeforeUnmount, ref, useTemplateRef } from "vue";
import Icon from "../../components/Icon.vue";
import Modal from "../../components/Modal.vue";
import Player from "../../components/Player.vue";
import { tk, type Spec } from "../../i18n";
import type { DesignRequest } from "../../api/types";
import { errorSpec, postJSON, refreshEngines, scriptLang, state } from "../../store";
import VoiceFields from "./VoiceFields.vue";
import { submitVoice, useVoiceForm } from "./voiceForm";

const emit = defineEmits<{ closed: [] }>();
const modal = useTemplateRef<InstanceType<typeof Modal>>("modal");

const EXAMPLES = ["bright", "deep", "gentle"] as const;
const MAX_TAKES = 6;

const instruct = ref("");
const text = ref(tk("design.sampleText"));

interface DesignTake {
  key: number;
  blob: Blob;
  instruct: string;
}
const takes = ref<DesignTake[]>([]); // 最新的在前
const picked = ref<number | null>(null);
let seq = 0;

const designer = computed(() => state.designers[0] ?? null);
const generating = ref(false);
const coldStart = ref(false); // 这次生成要先加载模型
const error = ref<Spec | null>(null);
let abort: AbortController | null = null;

const canGenerate = computed(() => !generating.value && !!instruct.value.trim() && !!text.value.trim());

async function generate() {
  if (!canGenerate.value) return;
  generating.value = true;
  coldStart.value = !designer.value?.loaded;
  error.value = null;
  abort = new AbortController();
  const body: DesignRequest = { text: text.value.trim(), instruct: instruct.value.trim() };
  try {
    const res = await postJSON("/v1/voices/design", body, { signal: abort.signal });
    const take = { key: ++seq, blob: await res.blob(), instruct: body.instruct };
    takes.value = [take, ...takes.value].slice(0, MAX_TAKES);
    pick(take);
  } catch (err) {
    if ((err as Error).name !== "AbortError") error.value = errorSpec(err);
  } finally {
    generating.value = false;
    abort = null;
    if (coldStart.value) refreshEngines().catch(() => {});
  }
}

// ---- 保存

const form = useVoiceForm("");
// 备注默认填所选那段的描述；用户改过就不再跟着换
let autoNote = "";
function pick(take: DesignTake) {
  picked.value = take.key;
  if (form.note === autoNote) form.note = autoNote = take.instruct.slice(0, 120);
}
const pickedTake = computed(() => takes.value.find((x) => x.key === picked.value) ?? null);

const saving = ref(false);
const canSave = computed(() => !saving.value && !generating.value && !!pickedTake.value && form.idOk);

async function save() {
  const take = pickedTake.value;
  if (!canSave.value || !take) return;
  saving.value = true;
  error.value = null;
  const fd = new FormData();
  fd.append("file", take.blob, "design.wav");
  try {
    await submitVoice(form, fd);
    modal.value?.close();
  } catch (err) {
    error.value = errorSpec(err);
    saving.value = false;
  }
}

function onKey(e: KeyboardEvent) {
  if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
  e.preventDefault();
  if (pickedTake.value && !e.shiftKey) save();
  else generate();
}

onBeforeUnmount(() => abort?.abort());
const contentLang = (s: string) => scriptLang(s) ?? undefined;
</script>

<template>
  <Modal ref="modal" title="design.title" size="lg" @closed="emit('closed')">
    <div class="add-voice" @keydown="onKey">
      <label class="field">
        <span class="field-label">{{ tk("design.instruct") }}</span>
        <textarea
          v-model="instruct"
          class="input input-multiline"
          rows="3"
          maxlength="1000"
          spellcheck="false"
          :lang="contentLang(instruct)"
          :placeholder="tk('design.instructPlaceholder')"
          data-autofocus
        ></textarea>
      </label>
      <div v-if="!instruct" class="design-examples">
        <button
          v-for="id in EXAMPLES"
          :key="id"
          type="button"
          class="chip"
          @click="instruct = tk(`design.example.${id}.text`)"
        >
          {{ tk(`design.example.${id}.label`) }}
        </button>
      </div>
      <label class="field">
        <span class="field-label">{{ tk("design.text") }}</span>
        <input v-model="text" type="text" class="input" maxlength="500" autocomplete="off" :lang="contentLang(text)" />
      </label>
      <div class="design-bar">
        <button
          type="button"
          class="btn"
          :class="{ 'btn-primary': !takes.length }"
          :disabled="!canGenerate"
          @click="generate"
        >
          <template v-if="generating">
            <span class="spinner"></span><span>{{ tk(coldStart ? "design.loadingModel" : "design.generating") }}</span>
          </template>
          <template v-else>
            <Icon :name="takes.length ? 'refresh' : 'sparkle'" />
            <span>{{ tk(takes.length ? "design.again" : "design.generate") }}</span>
          </template>
        </button>
        <span v-if="designer" class="design-model mono">{{ designer.name }}</span>
      </div>

      <div v-if="takes.length" class="design-takes" role="radiogroup" :aria-label="tk('design.takes')">
        <div
          v-for="(take, i) in takes"
          :key="take.key"
          class="design-take"
          :class="{ 'is-picked': take.key === picked }"
        >
          <button
            type="button"
            class="design-pick"
            role="radio"
            :aria-checked="take.key === picked"
            :aria-label="tk(['design.pick', { n: takes.length - i }])"
            @click="pick(take)"
          >
            <span class="design-pick-dot" aria-hidden="true"><Icon v-if="take.key === picked" name="check" /></span>
            <span class="num">{{ takes.length - i }}</span>
          </button>
          <Player :source="take.blob" :autoplay="i === 0" :label="['design.pick', { n: takes.length - i }]" />
        </div>
      </div>

      <template v-if="takes.length">
        <VoiceFields :form="form" />
      </template>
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
