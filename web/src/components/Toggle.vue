<script setup lang="ts">
// 开关。bare：只画开关本身，文字由外面的行来提供（label 仍作为无障碍名称）
import { tk, type Spec } from "../i18n";

const props = withDefaults(defineProps<{ modelValue: boolean; label?: Spec; bare?: boolean; disabled?: boolean }>(), {
  label: "",
  bare: false,
  disabled: false,
});
const emit = defineEmits<{ "update:modelValue": [value: boolean] }>();
</script>

<template>
  <button
    type="button"
    class="switch"
    :class="{ 'switch-bare': bare }"
    role="switch"
    :aria-checked="modelValue"
    :aria-label="bare && label ? tk(label) : undefined"
    :disabled="disabled"
    @click="emit('update:modelValue', !props.modelValue)"
  >
    <span v-if="!bare" class="switch-text"><span class="switch-label">{{ tk(label) }}</span></span>
    <span class="switch-track"><span class="switch-thumb"></span></span>
  </button>
</template>
