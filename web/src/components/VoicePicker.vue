<script setup lang="ts">
// 一个音色下拉加一个试听按钮（主音色和语气参考各用一个）
import { computed } from "vue";
import type { Spec } from "../i18n";
import { state, voiceAudioUrl, voiceById } from "../store";
import MiniPlayer from "./MiniPlayer.vue";
import Select from "./Select.vue";
import type { SelectOption } from "./types";

defineProps<{ label: Spec; previewLabel: Spec }>();
const model = defineModel<string | null>({ required: true });

const options = computed<SelectOption[]>(() =>
  state.voices.map((v) => ({ value: v.id, label: v.name, hintI18n: ["unit.seconds1", { s: v.duration }] })),
);
const url = computed(() => {
  const v = voiceById(model.value);
  return v ? voiceAudioUrl(v) : null;
});
</script>

<template>
  <Select v-model="model" :options="options" :label="label" placeholder="synth.voice.none" />
  <MiniPlayer :url="url" :label="previewLabel" :disabled="options.length === 0" />
</template>
