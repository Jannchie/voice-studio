<script setup lang="ts">
// 悬浮提示：给任何元素加 data-tip="文字" 即可；鼠标悬停（350ms 后）或键盘聚焦时出现。全应用只挂一个。
import { nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from "vue";
import { clamp } from "../lib/util";

const tip = useTemplateRef<HTMLDivElement>("tip");
const text = ref("");
const shown = ref(false);
let target: HTMLElement | null = null;
let timer = 0;

async function show(el: HTMLElement) {
  const value = el.dataset.tip;
  if (!value) return;
  target = el;
  text.value = value;
  shown.value = true;
  await nextTick();
  const node = tip.value;
  if (!node || target !== el) return;
  const r = el.getBoundingClientRect();
  const w = node.offsetWidth,
    h = node.offsetHeight;
  const above = r.top - h - 8 >= 4;
  node.style.left = `${clamp(r.left + r.width / 2 - w / 2, 6, innerWidth - w - 6)}px`;
  node.style.top = `${above ? r.top - h - 8 : r.bottom + 8}px`;
}
function hide() {
  clearTimeout(timer);
  target = null;
  shown.value = false;
}

const closestTip = (e: Event) => (e.target as Element | null)?.closest?.<HTMLElement>("[data-tip]") ?? null;
function onOver(e: PointerEvent) {
  if (e.pointerType === "touch") return;
  const el = closestTip(e);
  if (el === target) return;
  hide();
  if (el) timer = window.setTimeout(() => show(el), 350);
}
function onFocusIn(e: FocusEvent) {
  const el = closestTip(e);
  if (el && el.matches(":focus-visible")) show(el);
}

onMounted(() => {
  document.addEventListener("pointerover", onOver);
  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("focusout", hide);
  document.addEventListener("pointerdown", hide, true);
  document.addEventListener("scroll", hide, true);
});
onBeforeUnmount(() => {
  document.removeEventListener("pointerover", onOver);
  document.removeEventListener("focusin", onFocusIn);
  document.removeEventListener("focusout", hide);
  document.removeEventListener("pointerdown", hide, true);
  document.removeEventListener("scroll", hide, true);
});
</script>

<template>
  <Teleport to="body">
    <div v-if="shown" ref="tip" class="tooltip" role="tooltip">{{ text }}</div>
  </Teleport>
</template>
