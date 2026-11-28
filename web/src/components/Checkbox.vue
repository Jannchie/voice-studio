<script setup lang="ts">
// 复选框：和开关只是长相不同，状态记在 aria-checked 上，点一下翻转
import { tk, type Spec } from "../i18n";
import Icon from "./Icon.vue";

const props = defineProps<{ modelValue: boolean; label: Spec }>();
const emit = defineEmits<{ "update:modelValue": [value: boolean] }>();
</script>

<template>
  <button
    type="button"
    class="checkbox"
    role="checkbox"
    :aria-checked="modelValue"
    @click="emit('update:modelValue', !props.modelValue)"
  >
    <span class="checkbox-box"><Icon name="check" /></span><span class="checkbox-label">{{ tk(label) }}</span>
  </button>
</template>
