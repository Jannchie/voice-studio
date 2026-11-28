<script setup lang="ts">
// 正在生成的那一条：占位动画、状态、计时、取消。流式时收到第一段音频后把占位动画换成实时波形。
import { ref, useTemplateRef } from "vue";
import LiveWave from "../../components/LiveWave.vue";
import { tk, type Spec } from "../../i18n";

defineProps<{ text: string; lang: string | null; status: Spec; elapsed: number; stream: boolean }>();
const emit = defineEmits<{ cancel: [] }>();

const wave = useTemplateRef<InstanceType<typeof LiveWave>>("wave");
const live = ref(false);

function push(samples: Float32Array, sampleRate: number) {
  live.value = true;
  wave.value?.push(samples, sampleRate);
}
defineExpose({ push });
</script>

<template>
  <article class="take is-pending" aria-busy="true">
    <p class="take-text" :lang="lang ?? undefined">{{ text }}</p>
    <div class="pending-wave" :class="{ 'is-idle': !live }">
      <template v-if="!live"><i v-for="n in 28" :key="n"></i></template>
      <LiveWave v-if="stream" v-show="live" ref="wave" />
    </div>
    <div class="pending-row">
      <span class="spinner" aria-hidden="true"></span>
      <span class="pending-status" role="status">{{ tk(status) }}</span>
      <span class="pending-time num">{{ tk(["unit.seconds1", { s: elapsed }]) }}</span>
      <button type="button" class="btn btn-sm pending-cancel" @click="emit('cancel')">{{ tk("common.cancel") }}</button>
    </div>
  </article>
</template>
