<script setup lang="ts">
// 实时波形：流式生成时一边收一边画。一根竖条对应 40ms 的峰值，只画最近放得下的那些。
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from "vue";
import { barCount, drawBars, getWaveColors, redrawTick, setupCanvas } from "../lib/audio";

const canvas = useTemplateRef<HTMLCanvasElement>("canvas");
const PER_BAR = 0.04;
const peaks: number[] = [];
let carry = 0,
  carryPeak = 0;

// 还没收到的位置留空
function draw() {
  const c = canvas.value && setupCanvas(canvas.value);
  if (!c) return;
  const n = barCount(c.w);
  const recent = peaks.slice(-n);
  const shown = new Float32Array(n);
  shown.set(recent);
  const { accent } = getWaveColors(canvas.value!);
  drawBars(c.ctx, c.w, c.h, shown, (p) => (p * n < recent.length ? accent : "transparent"), 2.2);
}

function push(samples: Float32Array, sampleRate: number) {
  const per = Math.max(1, Math.floor(sampleRate * PER_BAR));
  for (let i = 0; i < samples.length; i++) {
    const s = Math.abs(samples[i]);
    if (s > carryPeak) carryPeak = s;
    if (++carry >= per) {
      peaks.push(carryPeak);
      carry = 0;
      carryPeak = 0;
    }
  }
  draw();
}

let ro: ResizeObserver | null = null;
onMounted(() => {
  ro = new ResizeObserver(draw);
  ro.observe(canvas.value!);
});
onBeforeUnmount(() => ro?.disconnect());
watch(redrawTick, draw);
defineExpose({ push });
</script>

<template>
  <canvas ref="canvas" class="live-wave" aria-hidden="true"></canvas>
</template>
