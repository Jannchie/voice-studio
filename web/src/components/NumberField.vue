<script setup lang="ts">
// 数字框：自带加减按钮（按住连续加减），不用浏览器的 number 输入。
// 失焦或回车时提交。echo：外面可能拒绝或改写提交的值（比如裁剪选区太短）时打开，提交后按外面的值重新显示。
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import { tk, type Spec } from "../i18n";
import { clamp } from "../lib/util";
import Icon from "./Icon.vue";

const props = withDefaults(
  defineProps<{
    modelValue: number | null;
    min?: number;
    max?: number;
    step?: number;
    decimals?: number;
    placeholder?: string;
    placeholderI18n?: Spec;
    label?: Spec;
    suffix?: Spec;
    allowEmpty?: boolean;
    /** 空着时按加减从这个值开始 */
    base?: number | null;
    echo?: boolean;
  }>(),
  {
    min: -Infinity,
    max: Infinity,
    step: 1,
    decimals: 0,
    placeholder: "",
    placeholderI18n: "",
    label: "",
    suffix: "",
    allowEmpty: false,
    base: null,
    echo: false,
  },
);
const emit = defineEmits<{ "update:modelValue": [value: number | null] }>();

const fmt = (x: number | null) => (x == null ? "" : props.decimals ? x.toFixed(props.decimals) : String(Math.round(x)));
const norm = (x: number | null) => (x == null ? null : +clamp(x, props.min, props.max).toFixed(props.decimals));

let v = norm(props.modelValue);
const text = ref(fmt(v));

watch(
  () => props.modelValue,
  (x) => {
    v = norm(x);
    text.value = fmt(v);
  },
);

function commit(x: number | null) {
  let n = x;
  if (n == null || Number.isNaN(n)) n = props.allowEmpty ? null : v;
  if (n != null) n = norm(n);
  const changed = n !== v;
  v = n;
  text.value = fmt(v);
  if (changed) {
    emit("update:modelValue", v);
    if (!props.echo) return;
    nextTick(() => {
      v = norm(props.modelValue);
      text.value = fmt(v);
    });
  }
}

const parse = () => {
  const raw = text.value.trim().replace(/[，,]/g, ".");
  return raw === "" ? null : Number(raw);
};
const bump = (d: number) => {
  const cur = parse() ?? v;
  commit(cur == null ? (props.base ?? (Number.isFinite(props.min) ? props.min : 0)) : cur + d);
};

function onKey(e: KeyboardEvent) {
  if (e.key === "ArrowUp") {
    e.preventDefault();
    bump(e.shiftKey ? props.step * 10 : props.step);
  } else if (e.key === "ArrowDown") {
    e.preventDefault();
    bump(e.shiftKey ? -props.step * 10 : -props.step);
  } else if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
    commit(parse());
  }
}

// 按住连续加减
let timer = 0;
const stop = () => {
  clearTimeout(timer);
  timer = 0;
};
function hold(e: PointerEvent, d: number) {
  if (e.button !== 0) return;
  e.preventDefault();
  bump(d * props.step);
  let delay = 380;
  const again = () => {
    bump(d * props.step);
    delay = Math.max(50, delay * 0.8);
    timer = window.setTimeout(again, delay);
  };
  timer = window.setTimeout(again, delay);
}
// 键盘或辅助技术触发的 click（指针点击已在 pointerdown 处理）
function onClick(e: MouseEvent, d: number) {
  if (e.detail === 0) bump(d * props.step);
}
onBeforeUnmount(stop);
</script>

<template>
  <div class="numfield">
    <button
      type="button"
      class="numfield-btn"
      tabindex="-1"
      :aria-label="tk('common.decrease')"
      @pointerdown="hold($event, -1)"
      @pointerup="stop"
      @pointerleave="stop"
      @pointercancel="stop"
      @click="onClick($event, -1)"
    >
      <Icon name="minus" />
    </button>
    <input
      v-model="text"
      type="text"
      class="numfield-input num"
      :inputmode="decimals ? 'decimal' : 'numeric'"
      role="spinbutton"
      autocomplete="off"
      spellcheck="false"
      :aria-label="label ? tk(label) : undefined"
      :placeholder="placeholderI18n ? tk(placeholderI18n) : placeholder"
      :aria-valuenow="modelValue ?? undefined"
      :aria-valuemin="Number.isFinite(min) ? min : undefined"
      :aria-valuemax="Number.isFinite(max) ? max : undefined"
      @blur="commit(parse())"
      @keydown="onKey"
    />
    <span v-if="suffix" class="numfield-suffix">{{ tk(suffix) }}</span>
    <button
      type="button"
      class="numfield-btn"
      tabindex="-1"
      :aria-label="tk('common.increase')"
      @pointerdown="hold($event, 1)"
      @pointerup="stop"
      @pointerleave="stop"
      @pointercancel="stop"
      @click="onClick($event, 1)"
    >
      <Icon name="plus" />
    </button>
  </div>
</template>
