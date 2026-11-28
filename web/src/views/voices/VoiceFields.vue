<script setup lang="ts">
// 名称、ID、覆盖、备注四个字段，状态在 voiceForm.ts 的 useVoiceForm 里。
import { useTemplateRef } from "vue";
import Checkbox from "../../components/Checkbox.vue";
import { tk } from "../../i18n";
import type { VoiceForm } from "./voiceForm";

const props = withDefaults(defineProps<{ form: VoiceForm; autofocus?: boolean }>(), { autofocus: false });
const nameInput = useTemplateRef<HTMLInputElement>("nameInput");
defineExpose({ selectName: () => nameInput.value?.select() });

function onId() {
  props.form.idTouched = true;
}
</script>

<template>
  <div class="form-grid">
    <label class="field">
      <span class="field-label">{{ tk("voices.add.name") }}</span>
      <input
        ref="nameInput"
        v-model="form.name"
        type="text"
        class="input f-name"
        maxlength="40"
        autocomplete="off"
        :data-autofocus="autofocus ? '' : undefined"
      />
    </label>
    <label class="field">
      <span class="field-label"><span>ID</span><small>{{ tk("voices.add.idHint") }}</small></span>
      <input
        v-model="form.id"
        type="text"
        class="input mono f-id"
        :class="{ 'is-invalid': !form.idOk }"
        maxlength="64"
        autocomplete="off"
        spellcheck="false"
        autocapitalize="off"
        @input="onId"
      />
    </label>
  </div>
  <p v-if="form.idError && !(form.existing && form.overwrite)" class="field-error id-error">{{ tk(form.idError) }}</p>
  <div v-if="form.existing">
    <Checkbox v-model="form.overwrite" label="voices.add.overwrite" />
  </div>
  <label class="field">
    <span class="field-label"><span>{{ tk("voices.add.note") }}</span><small>{{ tk("common.optional") }}</small></span>
    <input
      v-model="form.note"
      type="text"
      class="input f-note"
      maxlength="120"
      autocomplete="off"
      :placeholder="tk('voices.add.notePlaceholder')"
    />
  </label>
</template>
