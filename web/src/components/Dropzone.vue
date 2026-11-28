<script setup lang="ts">
// 文件拖放区。隐藏的 <input type=file> 只用来唤起系统文件选择器，外观和拖放全部自己做。
import { ref, useTemplateRef } from "vue";
import { tk, type Spec } from "../i18n";
import { nextId } from "../lib/util";
import Icon from "./Icon.vue";

withDefaults(defineProps<{ title: Spec; sub: Spec; accept?: string }>(), { accept: "audio/*,.wav,.flac,.ogg,.mp3" });
const emit = defineEmits<{ file: [file: File] }>();

const input = useTemplateRef<HTMLInputElement>("input");
const subId = nextId("dz");
const over = ref(false);
let depth = 0;

const open = () => input.value?.click();

function onKey(e: KeyboardEvent) {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    open();
  }
}
function onChange() {
  const el = input.value!;
  const f = el.files?.[0];
  el.value = "";
  if (f) emit("file", f);
}
function onEnter(e: DragEvent) {
  e.preventDefault();
  depth++;
  over.value = true;
}
function onLeave() {
  if (--depth <= 0) {
    depth = 0;
    over.value = false;
  }
}
function onDrop(e: DragEvent) {
  e.preventDefault();
  e.stopPropagation();
  depth = 0;
  over.value = false;
  const f = e.dataTransfer?.files?.[0];
  if (f) emit("file", f);
}

defineExpose({ open });
</script>

<template>
  <div
    class="dropzone"
    :class="{ 'is-over': over }"
    role="button"
    tabindex="0"
    :aria-label="tk(title)"
    :aria-describedby="subId"
    @click="open"
    @keydown="onKey"
    @dragenter="onEnter"
    @dragover.prevent
    @dragleave="onLeave"
    @drop="onDrop"
  >
    <input ref="input" type="file" :accept="accept" hidden tabindex="-1" @click.stop @change="onChange" />
    <span class="dropzone-icon"><Icon name="upload" /></span>
    <span class="dropzone-title">{{ tk(title) }}</span>
    <span :id="subId" class="dropzone-sub">{{ tk(sub) }}</span>
  </div>
</template>
