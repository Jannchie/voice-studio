<script setup lang="ts">
// 滑块：指针拖动（pointer capture）、方向键 / PageUp / PageDown / Home / End，值按步长对齐。
import { computed, ref } from "vue";
import { tk, type Spec } from "../i18n";
import { clamp, decimalsOf } from "../lib/util";

const props = withDefaults(
  defineProps<{
    modelValue: number;
    min?: number;
    max?: number;
    step?: number;
    label?: Spec;
    color?: string;
    format?: (v: number) => string;
    disabled?: boolean;
  }>(),
  { min: 0, max: 1, step: 0.05, label: "", color: "", format: (v: number) => v.toFixed(2), disabled: false },
);
const emit = defineEmits<{ "update:modelValue": [value: number] }>();

const dragging = ref(false);
const decimals = computed(() => decimalsOf(props.step));
const snap = (x: number) =>
  +(Math.round((clamp(x, props.min, props.max) - props.min) / props.step) * props.step + props.min).toFixed(
    decimals.value,
  );
const value = computed(() => snap(props.modelValue));
const percent = computed(() => ((value.value - props.min) / (props.max - props.min)) * 100);

function set(x: number) {
  const n = snap(x);
  if (n === value.value) return;
  emit("update:modelValue", n);
}

let track: HTMLElement | null = null;
const fromPointer = (e: PointerEvent) => {
  if (!track) return;
  const r = track.getBoundingClientRect();
  set(props.min + ((e.clientX - r.left) / r.width) * (props.max - props.min));
};

function onDown(e: PointerEvent) {
  if (e.button !== 0 || props.disabled) return;
  e.preventDefault();
  const root = e.currentTarget as HTMLElement;
  track = root.querySelector(".slider-track");
  root.focus();
  root.setPointerCapture(e.pointerId);
  dragging.value = true;
  fromPointer(e);
}
function onMove(e: PointerEvent) {
  if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) fromPointer(e);
}
function onEnd(e: PointerEvent) {
  const root = e.currentTarget as HTMLElement;
  if (root.hasPointerCapture(e.pointerId)) root.releasePointerCapture(e.pointerId);
  dragging.value = false;
}
function onKey(e: KeyboardEvent) {
  if (props.disabled) return;
  const { step, min, max } = props;
  const big = (max - min) / 5;
  const delta = (
    { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: big, PageDown: -big } as Record<
      string,
      number
    >
  )[e.key];
  if (delta !== undefined) {
    e.preventDefault();
    set(value.value + delta);
  } else if (e.key === "Home") {
    e.preventDefault();
    set(min);
  } else if (e.key === "End") {
    e.preventDefault();
    set(max);
  }
}
</script>

<template>
  <div
    class="slider"
    :class="{ 'is-zero': value === min, 'is-dragging': dragging }"
    role="slider"
    :tabindex="disabled ? -1 : 0"
    :aria-label="label ? tk(label) : undefined"
    :aria-valuemin="min"
    :aria-valuemax="max"
    :aria-valuenow="value"
    :aria-valuetext="format(value)"
    :aria-disabled="disabled ? 'true' : undefined"
    :style="color ? { '--slider-color': color } : undefined"
    @pointerdown="onDown"
    @pointermove="onMove"
    @pointerup="onEnd"
    @pointercancel="onEnd"
    @keydown="onKey"
  >
    <div class="slider-track">
      <div class="slider-fill" :style="{ width: `${percent}%` }"></div>
      <div class="slider-thumb" :style="{ left: `${percent}%` }"></div>
    </div>
  </div>
</template>
