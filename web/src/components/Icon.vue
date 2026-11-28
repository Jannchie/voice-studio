<script setup lang="ts">
// 引用 lib/icons.ts 里登记的图标；颜色跟随文字
import { icons, type IconName } from "../lib/icons";

defineProps<{ name: IconName }>();
</script>

<template>
  <svg
    class="icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    v-html="icons[name]"
  />
</template>
