<script setup lang="ts">
// 音频播放器：波形画在 canvas 上，点击、拖动或方向键跳转；同一时间只播放一个。
// lazy：滚到可见时才下载、解码出波形（音色库里很多张卡片时用）。
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";
import { formatValue, t, tk, type Spec } from "../i18n";
import {
  claimPlayback,
  computePeaks,
  decodeAudio,
  drawBars,
  getWaveColors,
  peakGain,
  peaksCache,
  redrawTick,
  releasePlayback,
  setupCanvas,
} from "../lib/audio";
import { clamp } from "../lib/util";
import Icon from "./Icon.vue";

const props = withDefaults(
  defineProps<{ source: Blob | string; autoplay?: boolean; startAt?: number; lazy?: boolean; label?: Spec }>(),
  { autoplay: false, startAt: 0, lazy: false, label: "player.audio" },
);

const root = useTemplateRef<HTMLDivElement>("root");
const canvas = useTemplateRef<HTMLCanvasElement>("canvas");

const isBlob = props.source instanceof Blob;
const url = isBlob ? URL.createObjectURL(props.source as Blob) : (props.source as string);
const audio = new Audio();
audio.preload = props.lazy ? "none" : "auto";
audio.src = url;

const playing = ref(false);
const current = ref(0);
const knownDuration = ref(0);
const metaTick = ref(0); // audio.duration 不是响应式的，元数据到了以后靠它刷新
let peaks: Float32Array | null = null;
let gain = 1;
let raf = 0;
let loaded = false;
let dead = false;

const duration = () => (Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : knownDuration.value);
const total = computed(() => {
  void metaTick.value;
  return duration();
});
const progress = () => {
  const d = duration();
  return d ? audio.currentTime / d : 0;
};
const what = computed(() => ({ $t: props.label }));
const clock = (s: number) => formatValue(s, "clock");
const timeText = computed(() =>
  !playing.value && current.value === 0 ? clock(total.value) : `${clock(current.value)} / ${clock(total.value)}`,
);
const percent = computed(() => (total.value ? Math.round((current.value / total.value) * 100) : 0));

const owner = { pause: () => audio.pause() };

function play() {
  if (dead) return;
  claimPlayback(owner);
  load();
  return audio.play().catch(() => {});
}

// 波形每一帧都要画，所以这里只画，不碰响应式状态
function draw() {
  const c = canvas.value && setupCanvas(canvas.value);
  if (!c || !root.value) return;
  const { accent, rest } = getWaveColors(root.value);
  const at = progress();
  drawBars(c.ctx, c.w, c.h, peaks, (p) => (p <= at ? accent : rest), gain);
}
// 时间文字和无障碍数值：时间真的变了才更新（timeupdate、跳转、播放 / 暂停）
function paintProgress() {
  current.value = audio.currentTime;
  metaTick.value++;
}
const refresh = () => {
  draw();
  paintProgress();
};

function tick() {
  draw();
  if (!audio.paused && !dead) raf = requestAnimationFrame(tick);
}

async function load() {
  if (loaded) return;
  loaded = true;
  const hit = isBlob ? null : peaksCache.get(url);
  if (hit) {
    ({ peaks, gain } = hit);
    knownDuration.value = hit.duration;
  } else {
    try {
      const buf = isBlob ? await (props.source as Blob).arrayBuffer() : await (await fetch(url)).arrayBuffer();
      const decoded = await decodeAudio(buf);
      knownDuration.value = decoded.duration;
      peaks = computePeaks(decoded.getChannelData(0));
      gain = peakGain(peaks);
      if (!isBlob) peaksCache.set(url, { peaks, gain, duration: knownDuration.value });
    } catch {
      peaks = null;
    }
  }
  if (!dead) refresh();
}

const toggle = () => (audio.paused ? play() : audio.pause());

audio.addEventListener("play", () => {
  playing.value = true;
  cancelAnimationFrame(raf);
  paintProgress();
  tick();
});
audio.addEventListener("pause", () => {
  playing.value = false;
  refresh();
});
audio.addEventListener("ended", () => {
  audio.currentTime = 0;
  refresh();
});
audio.addEventListener("loadedmetadata", refresh);
audio.addEventListener("timeupdate", paintProgress);

function seekTo(time: number) {
  const d = duration();
  if (!d) return;
  load();
  audio.currentTime = clamp(time, 0, Math.max(0, d - 0.01));
  refresh();
}
function seekPointer(e: PointerEvent) {
  const r = canvas.value!.getBoundingClientRect();
  seekTo(clamp((e.clientX - r.left) / r.width, 0, 1) * duration());
}
function onDown(e: PointerEvent) {
  if (e.button !== 0) return;
  canvas.value!.setPointerCapture(e.pointerId);
  seekPointer(e);
}
function onMove(e: PointerEvent) {
  if (canvas.value!.hasPointerCapture(e.pointerId)) seekPointer(e);
}
function onKey(e: KeyboardEvent) {
  const d = duration();
  const stepS = Math.max(0.5, d / 20);
  if (e.key === "ArrowRight" || e.key === "ArrowUp") {
    e.preventDefault();
    seekTo(audio.currentTime + stepS);
  } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
    e.preventDefault();
    seekTo(audio.currentTime - stepS);
  } else if (e.key === "Home") {
    e.preventDefault();
    seekTo(0);
  } else if (e.key === "End") {
    e.preventDefault();
    seekTo(d);
  } else if (e.key === " " || e.key === "Enter") {
    e.preventDefault();
    toggle();
  }
}

let ro: ResizeObserver | null = null;
let io: IntersectionObserver | null = null;
watch(redrawTick, refresh);

onMounted(() => {
  ro = new ResizeObserver(draw);
  ro.observe(canvas.value!);
  if (props.lazy) {
    io = new IntersectionObserver((entries) => {
      if (entries.some((x) => x.isIntersecting)) {
        io?.disconnect();
        load();
      }
    });
    io.observe(root.value!);
  } else {
    load();
  }
  if (props.autoplay) {
    if (props.startAt > 0) audio.currentTime = props.startAt;
    play();
  }
});

onBeforeUnmount(() => {
  dead = true;
  audio.pause();
  audio.removeAttribute("src");
  cancelAnimationFrame(raf);
  ro?.disconnect();
  io?.disconnect();
  releasePlayback(owner);
  if (isBlob) URL.revokeObjectURL(url);
});

defineExpose({ url, play, pause: () => audio.pause() });
</script>

<template>
  <div ref="root" class="player" :class="{ 'is-playing': playing }">
    <button
      type="button"
      class="player-btn"
      :aria-label="tk([playing ? 'player.pause' : 'player.play', { what }])"
      @click="toggle"
    >
      <Icon :name="playing ? 'pause' : 'play'" />
    </button>
    <canvas
      ref="canvas"
      class="player-wave"
      role="slider"
      tabindex="0"
      :aria-label="tk(['player.progress', { what }])"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-valuenow="percent"
      :aria-valuetext="t('player.position', { cur: current, total })"
      @pointerdown="onDown"
      @pointermove="onMove"
      @keydown="onKey"
    ></canvas>
    <span class="player-time num">{{ timeText }}</span>
  </div>
</template>
