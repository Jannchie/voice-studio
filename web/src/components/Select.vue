<script setup lang="ts">
// 下拉选择。菜单挂在 body 上用 fixed 定位，不会被滚动容器裁掉；指针、键盘、ARIA 都自己实现。
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from "vue";
import { tk, type Spec } from "../i18n";
import type { IconName } from "../lib/icons";
import { clearOpenMenu, setOpenMenu, type OpenMenu } from "../lib/overlay";
import { clamp, nextId } from "../lib/util";
import Icon from "./Icon.vue";
import type { SelectOption } from "./types";

const props = withDefaults(
  defineProps<{
    options: SelectOption[];
    modelValue: string | null;
    placeholder?: Spec;
    label?: Spec;
    leading?: IconName;
    size?: "sm" | "";
    disabled?: boolean;
  }>(),
  { placeholder: "common.select", label: "", leading: undefined, size: "", disabled: false },
);
const emit = defineEmits<{ "update:modelValue": [value: string] }>();

const id = nextId("sel");
const trigger = useTemplateRef<HTMLButtonElement>("trigger");
const root = useTemplateRef<HTMLDivElement>("root");
const menu = useTemplateRef<HTMLDivElement>("menu");
const isOpen = ref(false);
const active = ref(-1);
let typed = "";
let typedAt = 0;

const selected = computed(() => props.options.find((o) => o.value === props.modelValue) ?? null);
const text = (o: SelectOption) => (o.i18n ? tk(o.i18n) : (o.label ?? ""));
const hint = (o: SelectOption) => (o.hintI18n ? tk(o.hintI18n) : o.hint);

const api: OpenMenu = {
  close,
  contains: (n) => !!(root.value?.contains(n) || menu.value?.contains(n)),
  menuContains: (n) => !!menu.value?.contains(n),
};

function scrollActive() {
  nextTick(() => menu.value?.querySelector(".is-active")?.scrollIntoView({ block: "nearest" }));
}

// 定位直接写在菜单的 style 上（模板里不绑定 style，Vue 不会去动它）
function place() {
  const t = trigger.value,
    m = menu.value;
  if (!t || !m) return;
  const r = t.getBoundingClientRect();
  m.style.minWidth = `${r.width}px`;
  m.style.maxWidth = `${Math.max(r.width, Math.min(360, innerWidth - 16))}px`;
  const below = innerHeight - r.bottom - 12;
  const above = r.top - 12;
  const want = Math.min(m.scrollHeight + 2, 320);
  const up = below < want && above > below;
  m.style.maxHeight = `${Math.max(120, Math.min(320, up ? above : below))}px`;
  const w = m.offsetWidth;
  m.style.left = `${clamp(r.left, 8, innerWidth - w - 8)}px`;
  if (up) {
    m.style.top = "";
    m.style.bottom = `${innerHeight - r.top + 6}px`;
  } else {
    m.style.bottom = "";
    m.style.top = `${r.bottom + 6}px`;
  }
  m.classList.toggle("is-up", up);
}

async function open() {
  if (props.disabled || isOpen.value) return;
  setOpenMenu(api);
  isOpen.value = true;
  active.value = props.options.findIndex((o) => o.value === props.modelValue);
  if (active.value < 0) active.value = props.options.findIndex((o) => !o.disabled);
  await nextTick();
  place();
  scrollActive();
}

function close() {
  if (!isOpen.value) return;
  isOpen.value = false;
  clearOpenMenu(api);
}

function choose(i: number) {
  const o = props.options[i];
  if (!o || o.disabled) return;
  const changed = o.value !== props.modelValue;
  close();
  trigger.value?.focus();
  if (changed) emit("update:modelValue", o.value);
}

function move(d: number, from = active.value) {
  const opts = props.options;
  if (!opts.length) return;
  let i = from;
  for (let k = 0; k < opts.length; k++) {
    i = (i + d + opts.length) % opts.length;
    if (!opts[i].disabled) break;
  }
  active.value = i;
  scrollActive();
}

function typeahead(ch: string) {
  const now = performance.now();
  typed = now - typedAt > 600 ? ch : typed + ch;
  typedAt = now;
  const q = typed.toLowerCase();
  const i = props.options.findIndex((o) => !o.disabled && text(o).toLowerCase().startsWith(q));
  if (i >= 0) {
    active.value = i;
    scrollActive();
  }
}

function onKey(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (!isOpen.value) {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
      e.preventDefault();
      open();
    }
    return;
  }
  if (e.key === "ArrowDown") {
    e.preventDefault();
    move(1);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    move(-1);
  } else if (e.key === "Home") {
    e.preventDefault();
    move(1, -1);
  } else if (e.key === "End") {
    e.preventDefault();
    move(-1, 0);
  } else if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    choose(active.value);
  } else if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    close();
  } else if (e.key === "Tab") close();
  else if (e.key.length === 1) typeahead(e.key);
}

function onPointerMove(i: number) {
  if (i !== active.value && !props.options[i].disabled) active.value = i;
}

watch(
  () => props.disabled,
  (d) => d && close(),
);
// 菜单开着时选项变了（比如轮询刷新了引擎状态），重新定位
watch(
  () => props.options,
  () => isOpen.value && nextTick(place),
);
onBeforeUnmount(close);
</script>

<template>
  <div ref="root" class="select" :class="[size ? `select-${size}` : '', { 'is-open': isOpen }]">
    <button
      ref="trigger"
      type="button"
      class="select-trigger"
      role="combobox"
      aria-haspopup="listbox"
      :aria-expanded="isOpen"
      :aria-controls="`${id}-menu`"
      :aria-label="label ? tk(label) : undefined"
      :aria-activedescendant="isOpen && active >= 0 ? `${id}-o${active}` : undefined"
      :disabled="disabled"
      @click="isOpen ? close() : open()"
      @keydown="onKey"
    >
      <Icon v-if="leading" :name="leading" class="select-leading" />
      <span class="select-value">
        <template v-if="selected">
          <span class="select-label" :lang="selected.lang">{{ text(selected) }}</span>
          <small v-if="hint(selected)" class="num">{{ hint(selected) }}</small>
        </template>
        <span v-else class="select-label is-placeholder">{{ tk(placeholder) }}</span>
      </span>
      <Icon name="chevron-down" class="select-chevron" />
    </button>
    <Teleport to="body">
      <div
        v-if="isOpen"
        :id="`${id}-menu`"
        ref="menu"
        class="menu"
        role="listbox"
        :aria-label="label ? tk(label) : undefined"
        @pointerdown.prevent
      >
        <template v-if="options.length">
          <div
            v-for="(o, i) in options"
            :id="`${id}-o${i}`"
            :key="o.value"
            class="menu-item"
            :class="{ 'is-active': i === active }"
            role="option"
            :aria-selected="o.value === modelValue"
            :aria-disabled="o.disabled ? 'true' : undefined"
            @pointermove="onPointerMove(i)"
            @click="choose(i)"
          >
            <span class="menu-item-text">
              <span :lang="o.lang">{{ text(o) }}</span>
              <small v-if="hint(o)" class="num">{{ hint(o) }}</small>
            </span>
            <Icon name="check" class="menu-check" />
          </div>
        </template>
        <div v-else class="menu-empty">{{ tk(placeholder) }}</div>
      </div>
    </Teleport>
  </div>
</template>
