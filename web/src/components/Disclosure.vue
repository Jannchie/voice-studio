<script setup lang="ts">
// 折叠区。summary 是一组 i18n 规格，显示时用间隔号连起来（间隔号由 CSS 加）
import { tk, type Spec } from "../i18n";
import { nextId } from "../lib/util";
import Icon from "./Icon.vue";

const props = withDefaults(defineProps<{ title: Spec; summary?: Spec[]; open?: boolean }>(), {
  summary: () => [],
  open: false,
});
const emit = defineEmits<{ "update:open": [open: boolean] }>();
const id = nextId("disc");
</script>

<template>
  <div class="disclosure" :class="{ 'is-open': open }">
    <button
      type="button"
      class="disclosure-head"
      :aria-expanded="open"
      :aria-controls="id"
      @click="emit('update:open', !props.open)"
    >
      <Icon name="chevron-down" class="disclosure-chevron" />
      <span class="disclosure-title">{{ tk(title) }}</span>
      <span class="disclosure-summary">
        <span v-for="(part, i) in summary" :key="i">{{ tk(part) }}</span>
      </span>
    </button>
    <div :id="id" class="disclosure-body" :hidden="!open">
      <slot />
    </div>
  </div>
</template>
