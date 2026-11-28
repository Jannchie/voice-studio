<script setup lang="ts">
// 只有一个播放 / 停止按钮的小播放器（用在下拉框旁边试听音色）
import { onBeforeUnmount, ref, watch } from "vue";
import { tk, type Spec } from "../i18n";
import { claimPlayback, releasePlayback } from "../lib/audio";
import Icon from "./Icon.vue";

const props = withDefaults(defineProps<{ url: string | null; label?: Spec; disabled?: boolean }>(), {
  label: "player.preview",
  disabled: false,
});

const audio = new Audio();
const playing = ref(false);
let currentUrl: string | null = null;
const owner = { pause: () => audio.pause() };

for (const ev of ["play", "pause", "ended"]) audio.addEventListener(ev, () => (playing.value = !audio.paused));

function onClick() {
  if (!audio.paused) {
    audio.pause();
    audio.currentTime = 0;
    return;
  }
  const url = props.url;
  if (!url) return;
  if (url !== currentUrl) {
    audio.src = url;
    currentUrl = url;
  }
  claimPlayback(owner);
  audio.currentTime = 0;
  audio.play().catch(() => {});
}

// 换了音色或被禁用时停下
watch(
  () => [props.url, props.disabled],
  () => audio.pause(),
);
onBeforeUnmount(() => {
  audio.pause();
  releasePlayback(owner);
});
defineExpose({ pause: () => audio.pause() });
</script>

<template>
  <button
    type="button"
    class="icon-btn mini-player"
    :class="{ 'is-playing': playing }"
    :aria-label="tk(label)"
    :data-tip="tk(label)"
    :disabled="disabled"
    @click="onClick"
  >
    <Icon :name="playing ? 'stop' : 'play'" />
  </button>
</template>
