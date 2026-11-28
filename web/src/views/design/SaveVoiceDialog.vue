<script setup lang="ts">
// 把一段设计结果保存进音色库：只填名称、ID、备注（默认是这段的描述）。
import { ref, useTemplateRef } from "vue";
import Icon from "../../components/Icon.vue";
import Modal from "../../components/Modal.vue";
import { tk, type Spec } from "../../i18n";
import { errorSpec } from "../../store";
import VoiceFields from "../voices/VoiceFields.vue";
import { submitVoice, useVoiceForm } from "../voices/voiceForm";
import type { DesignTake } from "./design";

const props = defineProps<{ take: DesignTake }>();
const emit = defineEmits<{ closed: [] }>();
const modal = useTemplateRef<InstanceType<typeof Modal>>("modal");

const form = useVoiceForm("");
form.note = props.take.instruct.slice(0, 120);
const saving = ref(false);
const error = ref<Spec | null>(null);

async function save() {
  if (saving.value || !form.idOk) return;
  saving.value = true;
  error.value = null;
  const fd = new FormData();
  fd.append("file", props.take.blob, "design.wav");
  try {
    await submitVoice(form, fd);
    modal.value?.close();
  } catch (err) {
    error.value = errorSpec(err);
    saving.value = false;
  }
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Enter" && !e.isComposing && (e.target as HTMLElement).tagName === "INPUT") {
    e.preventDefault();
    save();
  }
}
</script>

<template>
  <Modal ref="modal" title="design.save.title" @closed="emit('closed')">
    <div class="add-voice" @keydown="onKey">
      <VoiceFields :form="form" autofocus />
      <div v-if="error" class="alert alert-error" role="alert">
        <Icon name="alert-triangle" /><span class="alert-text">{{ tk(error) }}</span>
      </div>
    </div>
    <template #footer="{ close }">
      <button type="button" class="btn" @click="close">{{ tk("common.cancel") }}</button>
      <button type="button" class="btn btn-primary" :disabled="saving || !form.idOk" @click="save">
        <Icon name="check" /><span>{{ tk(saving ? "voices.add.saving" : "voices.add.save") }}</span>
      </button>
    </template>
  </Modal>
</template>
