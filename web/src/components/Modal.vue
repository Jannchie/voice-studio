<script setup lang="ts">
// 对话框：挂在 body 上；Esc 关闭（下拉菜单开着时先让菜单关）、Tab 在对话框里循环、点背景关闭，
// 关闭后焦点回到打开前的位置。打开时聚焦带 data-autofocus 的元素，没有就聚焦对话框本身。
// 由父组件用 v-if 控制显示。关闭时先发 close（结果马上可用），播完 140ms 的离场动画再发 closed，
// 父组件收到 closed 再把它撤掉。
import { onBeforeUnmount, onMounted, ref, useTemplateRef } from "vue";
import { tk, type Spec } from "../i18n";
import { isMenuOpen } from "../lib/overlay";
import { nextId } from "../lib/util";
import Icon from "./Icon.vue";

withDefaults(
  defineProps<{ title: Spec; role?: "dialog" | "alertdialog"; size?: "sm" | "lg" | ""; closable?: boolean }>(),
  { role: "dialog", size: "", closable: true },
);
const emit = defineEmits<{ close: []; closed: [] }>();

const id = nextId("dlg");
const backdrop = useTemplateRef<HTMLDivElement>("backdrop");
const dialog = useTemplateRef<HTMLDivElement>("dialog");
const prev = document.activeElement as HTMLElement | null;
let closed = false;
const leaving = ref(false);

const FOCUSABLE =
  'button:not([disabled]):not([tabindex="-1"]), [href], input:not([disabled]):not([hidden]):not([tabindex="-1"]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]):not([aria-disabled="true"])';

function close() {
  if (closed) return;
  closed = true;
  leaving.value = true;
  document.removeEventListener("keydown", onKey, true);
  if (prev?.isConnected) prev.focus?.();
  emit("close");
  setTimeout(() => emit("closed"), 140);
}

function onKey(e: KeyboardEvent) {
  const root = backdrop.value;
  if (!root || !dialog.value) return;
  // 上面还叠着别的对话框
  if (
    root.nextElementSibling?.classList.contains("backdrop") &&
    !root.nextElementSibling.classList.contains("is-leaving")
  )
    return;
  if (e.key === "Escape") {
    if (isMenuOpen()) return;
    e.preventDefault();
    close();
  } else if (e.key === "Tab") {
    const list = [...dialog.value.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null);
    if (!list.length) {
      e.preventDefault();
      return;
    }
    const first = list[0],
      last = list[list.length - 1];
    if (!dialog.value.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    } else if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
}

let downOnBackdrop = false;
const onPointerDown = (e: PointerEvent) => (downOnBackdrop = e.target === backdrop.value);
const onClick = (e: MouseEvent) => {
  if (e.target === backdrop.value && downOnBackdrop) close();
};

onMounted(() => {
  document.addEventListener("keydown", onKey, true);
  const d = dialog.value!;
  (d.querySelector<HTMLElement>("[data-autofocus]") || d).focus();
});
onBeforeUnmount(() => document.removeEventListener("keydown", onKey, true));

defineExpose({ close });
</script>

<template>
  <div ref="backdrop" class="backdrop" :class="{ 'is-leaving': leaving }" @pointerdown="onPointerDown" @click="onClick">
    <div
      ref="dialog"
      class="dialog"
      :class="size ? `dialog-${size}` : ''"
      :role="role"
      aria-modal="true"
      :aria-labelledby="`${id}-title`"
      tabindex="-1"
    >
      <header class="dialog-head">
        <h2 :id="`${id}-title`">{{ tk(title) }}</h2>
        <button
          v-if="closable"
          type="button"
          class="icon-btn dialog-close"
          :aria-label="tk('common.close')"
          @click="close"
        >
          <Icon name="x" />
        </button>
      </header>
      <div class="dialog-body"><slot /></div>
      <footer v-if="$slots.footer" class="dialog-foot"><slot name="footer" :close="close" /></footer>
    </div>
  </div>
</template>
