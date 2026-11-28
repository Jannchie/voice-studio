<script setup lang="ts">
// 裁剪器：在整段录音的波形上拖两个把手选出一段；也可以拖动选区整体平移、用方向键微调。
// 选区由外面持有（start / end），这里每次调整都通过 change 回报；选区太短时不改，
// 但仍然回报一次当前选区，好让外面把显示同步回来。
import { computed, markRaw, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";
import { formatValue, t, tk } from "../i18n";
import {
  claimPlayback,
  computePeaks,
  drawBars,
  getWaveColors,
  peakGain,
  redrawTick,
  releasePlayback,
  setupCanvas,
} from "../lib/audio";
import { clamp } from "../lib/util";

const props = withDefaults(defineProps<{ buffer: AudioBuffer; start: number; end: number; maxLength?: number }>(), {
  maxLength: 30,
});
const emit = defineEmits<{ change: [start: number, end: number]; playing: [playing: boolean] }>();

const root = useTemplateRef<HTMLDivElement>("root");
const stage = useTemplateRef<HTMLDivElement>("stage");
const canvas = useTemplateRef<HTMLCanvasElement>("canvas");

const total = props.buffer.duration;
const peaks = markRaw(computePeaks(props.buffer.getChannelData(0), 1200));
const gain = peakGain(peaks);
const MIN = Math.min(1, total);
const a = computed(() => clamp(props.start, 0, total));
const b = computed(() => clamp(props.end, 0, total));
const playhead = ref<number | null>(null);
const clock = (s: number) => formatValue(s, "clock");

const round = (x: number) => Math.round(x * 100) / 100;

function draw() {
  const c = canvas.value && setupCanvas(canvas.value);
  if (!c || !root.value) return;
  const { accent, rest } = getWaveColors(root.value);
  const lo = a.value,
    hi = b.value;
  drawBars(c.ctx, c.w, c.h, peaks, (p) => (p * total >= lo && p * total <= hi ? accent : rest), gain);
}

function set(na: number, nb: number) {
  na = clamp(na, 0, total);
  nb = clamp(nb, 0, total);
  if (nb - na >= MIN - 1e-6) {
    stop();
    emit("change", round(na), round(nb));
  } else {
    emit("change", a.value, b.value);
  }
}

const toTime = (e: PointerEvent) => {
  const r = stage.value!.getBoundingClientRect();
  return clamp((e.clientX - r.left) / r.width, 0, 1) * total;
};

type DragMove = (time: number, origin: { t: number; a: number; b: number }) => void;
function drag(e: PointerEvent, onMove: DragMove) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const target = e.currentTarget as HTMLElement;
  target.focus?.();
  target.setPointerCapture(e.pointerId);
  const origin = { t: toTime(e), a: a.value, b: b.value };
  const move = (ev: PointerEvent) => onMove(toTime(ev), origin);
  const up = () => {
    target.removeEventListener("pointermove", move);
    target.removeEventListener("pointerup", up);
    target.removeEventListener("pointercancel", up);
  };
  target.addEventListener("pointermove", move);
  target.addEventListener("pointerup", up);
  target.addEventListener("pointercancel", up);
}
const dragStart = (e: PointerEvent) => drag(e, (time) => set(Math.min(time, b.value - MIN), b.value));
const dragEnd = (e: PointerEvent) => drag(e, (time) => set(a.value, Math.max(time, a.value + MIN)));
const dragRegion = (e: PointerEvent) =>
  drag(e, (time, o) => {
    const len = o.b - o.a;
    const na = clamp(o.a + (time - o.t), 0, total - len);
    set(na, na + len);
  });
// 点在选区外：把较近的把手移过去
function onStageDown(e: PointerEvent) {
  if (e.button !== 0 || (e.target as Element).closest(".trimmer-region")) return;
  const time = toTime(e);
  if (Math.abs(time - a.value) < Math.abs(time - b.value)) set(Math.min(time, b.value - MIN), b.value);
  else set(a.value, Math.max(time, a.value + MIN));
}

const keyStep = (e: KeyboardEvent) => (e.shiftKey ? 1 : 0.1);
const arrow = (e: KeyboardEvent) => ({ ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 })[e.key as "ArrowUp"];
function onStartKey(e: KeyboardEvent) {
  const d = arrow(e);
  if (d) {
    e.preventDefault();
    set(Math.min(a.value + d * keyStep(e), b.value - MIN), b.value);
  } else if (e.key === "PageUp") {
    e.preventDefault();
    set(Math.min(a.value + 5, b.value - MIN), b.value);
  } else if (e.key === "PageDown") {
    e.preventDefault();
    set(a.value - 5, b.value);
  } else if (e.key === "Home") {
    e.preventDefault();
    set(0, b.value);
  }
}
function onEndKey(e: KeyboardEvent) {
  const d = arrow(e);
  if (d) {
    e.preventDefault();
    set(a.value, Math.max(b.value + d * keyStep(e), a.value + MIN));
  } else if (e.key === "PageUp") {
    e.preventDefault();
    set(a.value, b.value + 5);
  } else if (e.key === "PageDown") {
    e.preventDefault();
    set(a.value, Math.max(b.value - 5, a.value + MIN));
  } else if (e.key === "End") {
    e.preventDefault();
    set(a.value, total);
  }
}

// ---- 试听选区

let actx: AudioContext | null = null;
let node: AudioBufferSourceNode | null = null;
let raf = 0;
const owner = { pause: () => stop() };
const playing = ref(false);

function stop() {
  if (!node) return;
  cancelAnimationFrame(raf);
  node.onended = null;
  try {
    node.stop();
  } catch {
    /* 已经停了 */
  }
  node = null;
  playhead.value = null;
  playing.value = false;
  releasePlayback(owner);
  emit("playing", false);
}
function play() {
  stop();
  claimPlayback(owner);
  actx ??= new AudioContext();
  actx.resume?.();
  node = actx.createBufferSource();
  node.buffer = props.buffer;
  node.connect(actx.destination);
  const ctx = actx;
  const t0 = ctx.currentTime,
    from = a.value,
    len = b.value - a.value;
  node.start(0, from, len);
  node.onended = stop;
  playing.value = true;
  emit("playing", true);
  const tick = () => {
    playhead.value = from + Math.min(len, ctx.currentTime - t0);
    raf = requestAnimationFrame(tick);
  };
  tick();
}

let ro: ResizeObserver | null = null;
onMounted(() => {
  ro = new ResizeObserver(draw);
  ro.observe(canvas.value!);
  draw();
});
watch([a, b, redrawTick], draw);
onBeforeUnmount(() => {
  stop();
  ro?.disconnect();
  actx?.close().catch(() => {});
});

defineExpose({ set, play, stop, playing, total });
</script>

<template>
  <div ref="root" class="trimmer" :class="{ 'is-over': b - a > maxLength + 0.001 }">
    <div ref="stage" class="trimmer-stage" @pointerdown="onStageDown">
      <canvas ref="canvas" class="trimmer-wave" aria-hidden="true"></canvas>
      <div
        class="trimmer-region"
        :style="{ left: `${(a / total) * 100}%`, width: `${((b - a) / total) * 100}%` }"
        @pointerdown="dragRegion"
      >
        <div
          class="trimmer-handle is-start"
          role="slider"
          tabindex="0"
          :aria-label="tk('trim.startHandle')"
          aria-valuemin="0"
          :aria-valuemax="total.toFixed(1)"
          :aria-valuenow="round(a)"
          :aria-valuetext="t('unit.seconds1', { s: a })"
          @pointerdown="dragStart"
          @keydown="onStartKey"
        >
          <span></span>
        </div>
        <div
          class="trimmer-handle is-end"
          role="slider"
          tabindex="0"
          :aria-label="tk('trim.endHandle')"
          aria-valuemin="0"
          :aria-valuemax="total.toFixed(1)"
          :aria-valuenow="round(b)"
          :aria-valuetext="t('unit.seconds1', { s: b })"
          @pointerdown="dragEnd"
          @keydown="onEndKey"
        >
          <span></span>
        </div>
      </div>
      <div v-if="playhead != null" class="trimmer-playhead" :style="{ left: `${(playhead / total) * 100}%` }"></div>
    </div>
    <div class="trimmer-axis num"><span>0:00</span><span>{{ clock(total) }}</span></div>
  </div>
</template>
