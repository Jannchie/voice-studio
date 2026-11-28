<script setup lang="ts">
// 分段选择（单选组）。方向键在可用项之间移动并直接选中，Home / End 跳到两头。
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";
import { tk, type Spec } from "../i18n";
import Icon from "./Icon.vue";
import type { SegOption } from "./types";

const props = withDefaults(
  defineProps<{
    options: SegOption[];
    modelValue: string | null;
    label?: Spec;
    size?: "sm" | "";
    iconOnly?: boolean;
  }>(),
  { label: "", size: "", iconOnly: false },
);
const emit = defineEmits<{ "update:modelValue": [value: string] }>();

const items = useTemplateRef<HTMLButtonElement[]>("items");
// 选中值先记在本地：外面的 modelValue 要等下一次渲染才更新，连续快速点击时以本地为准
const current = ref(props.modelValue);
watch(
  () => props.modelValue,
  (v) => (current.value = v),
);
const text = (o: SegOption) => (o.i18n ? tk(o.i18n) : (o.label ?? ""));

// 没有选中项时，让第一个可用项可以被 Tab 到
const tabStop = computed(() => {
  const i = props.options.findIndex((o) => o.value === current.value);
  return i >= 0 ? i : props.options.findIndex((o) => !o.disabled);
});

function pick(i: number | undefined, focus = false) {
  if (i == null) return;
  const o = props.options[i];
  if (!o || o.disabled) return;
  const changed = o.value !== current.value;
  current.value = o.value;
  if (changed) emit("update:modelValue", o.value);
  if (focus) nextTick(() => items.value?.find((b) => Number(b.dataset.i) === i)?.focus());
}

function onKey(e: KeyboardEvent, from: number) {
  const opts = props.options;
  const d = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[e.key];
  let i = from;
  if (d) {
    e.preventDefault();
    for (let k = 0; k < opts.length; k++) {
      i = (i + d + opts.length) % opts.length;
      if (!opts[i].disabled) break;
    }
    pick(i, true);
  } else if (e.key === "Home" || e.key === "End") {
    e.preventDefault();
    const list = opts.map((o, k) => (o.disabled ? -1 : k)).filter((k) => k >= 0);
    pick(e.key === "Home" ? list[0] : list.at(-1), true);
  } else if (e.key === " " || e.key === "Enter") {
    e.preventDefault();
    pick(i, true);
  }
}
</script>

<template>
  <div
    class="seg"
    :class="[size ? `seg-${size}` : '', { 'seg-icons': iconOnly }]"
    role="radiogroup"
    :aria-label="label ? tk(label) : undefined"
  >
    <button
      v-for="(o, i) in options"
      ref="items"
      :key="o.value"
      type="button"
      class="seg-item"
      role="radio"
      :data-i="i"
      :aria-checked="o.value === current"
      :tabindex="i === tabStop ? 0 : -1"
      :aria-disabled="o.disabled ? 'true' : undefined"
      :data-tip="o.tip ? tk(o.tip) : undefined"
      :aria-label="iconOnly ? text(o) : undefined"
      @click="pick(i, true)"
      @keydown="onKey($event, i)"
    >
      <Icon v-if="o.icon" :name="o.icon" />
      <span v-if="!iconOnly">{{ text(o) }}</span>
    </button>
  </div>
</template>
