// 波形和音频的公共部分：解码、编码 WAV、画竖条、“同一时间只播一个”，以及主题 / 语言切换时的重画信号。

import { ref, watch } from "vue";
import { locale } from "../i18n";
import { clamp } from "./util";

// ---- 重画信号 ----------------------------------------------------------------

// 主题或语言切换时需要重画 canvas。波形的两个颜色也在这时重新读：
// getComputedStyle 不便宜，平时用缓存，不跟着每一帧去取。
export const redrawTick = ref(0);
let waveColors: { accent: string; rest: string } | null = null;
export function getWaveColors(node: Element) {
  if (waveColors) return waveColors;
  const style = getComputedStyle(node);
  const colors = {
    accent: style.getPropertyValue("--accent").trim(),
    rest: style.getPropertyValue("--wave-rest").trim(),
  };
  if (colors.accent) waveColors = colors; // 元素还没挂到页面上时读不到，先不缓存
  return colors;
}
const redrawAll = () => {
  waveColors = null;
  redrawTick.value++;
};
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redrawAll);
watch(locale, redrawAll);
new MutationObserver(redrawAll).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["data-theme"],
});

// ---- 播放权 ------------------------------------------------------------------

export interface PlaybackOwner {
  pause(): void;
}

let nowPlaying: PlaybackOwner | null = null;
export function stopAllAudio() {
  nowPlaying?.pause();
  nowPlaying = null;
}
// 播放器之外的声音来源（比如流式播放）也参与“同一时间只播一个”
export function claimPlayback(owner: PlaybackOwner) {
  if (nowPlaying && nowPlaying !== owner) nowPlaying.pause();
  nowPlaying = owner;
}
export function releasePlayback(owner: PlaybackOwner) {
  if (nowPlaying === owner) nowPlaying = null;
}

// ---- 解码 / 编码 -------------------------------------------------------------

const PEAK_BUCKETS = 600;

export function computePeaks(samples: Float32Array, buckets = PEAK_BUCKETS): Float32Array {
  const out = new Float32Array(buckets);
  const size = samples.length / buckets;
  for (let i = 0; i < buckets; i++) {
    const a = Math.floor(i * size),
      b = Math.max(a + 1, Math.floor((i + 1) * size));
    const stride = Math.max(1, Math.floor((b - a) / 64));
    let peak = 0;
    for (let j = a; j < b && j < samples.length; j += stride) {
      const s = Math.abs(samples[j]);
      if (s > peak) peak = s;
    }
    out[i] = peak;
  }
  return out;
}

export const peakGain = (peaks: ArrayLike<number>) => {
  let m = 0;
  for (let i = 0; i < peaks.length; i++) if (peaks[i] > m) m = peaks[i];
  return m > 0.01 ? 0.92 / m : 1;
};

let decodeCtx: OfflineAudioContext | null = null;
export async function decodeAudio(arrayBuffer: ArrayBuffer): Promise<AudioBuffer> {
  decodeCtx ??= new OfflineAudioContext(1, 1, 44100);
  return decodeCtx.decodeAudioData(arrayBuffer);
}

// 把 AudioBuffer 里 [start, end] 秒这一段混成单声道，编码成 16 位 PCM 的 WAV（采样率不变）。
// 上传裁剪好的音色时用：不管原文件多大，传上去的只有选中的那几秒。
export function encodeWav(buffer: AudioBuffer, start = 0, end = buffer.duration): Blob {
  const rate = buffer.sampleRate;
  const from = clamp(Math.round(start * rate), 0, buffer.length);
  const n = clamp(Math.round(end * rate), from, buffer.length) - from;
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  const out = new DataView(new ArrayBuffer(44 + n * 2));
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) out.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  out.setUint32(4, 36 + n * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, 1, true);
  out.setUint32(24, rate, true);
  out.setUint32(28, rate * 2, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  ascii(36, "data");
  out.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (const ch of channels) sum += ch[from + i];
    const sample = clamp(sum / channels.length, -1, 1);
    out.setInt16(44 + i * 2, sample < 0 ? sample * 32768 : sample * 32767, true);
  }
  return new Blob([out], { type: "audio/wav" });
}

// ---- 画波形 ------------------------------------------------------------------

export function setupCanvas(canvas: HTMLCanvasElement) {
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (!w || !h) return null;
  const dpr = devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

// 把 peaks 画成一排圆角竖条；colorAt(中心位置 0..1) 决定每条的颜色
const BAR = 3,
  GAP = 2;
export const barCount = (w: number) => Math.max(1, Math.floor((w + GAP) / (BAR + GAP)));
export function drawBars(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  peaks: ArrayLike<number> | null,
  colorAt: (p: number) => string,
  gain = 1,
) {
  const n = barCount(w);
  for (let i = 0; i < n; i++) {
    let peak = 0;
    if (peaks) {
      const a = Math.floor((i / n) * peaks.length),
        b = Math.max(a + 1, Math.floor(((i + 1) / n) * peaks.length));
      for (let j = a; j < b; j++) if (peaks[j] > peak) peak = peaks[j];
    }
    const bh = Math.max(BAR, Math.min(1, peak * gain) * h);
    ctx.fillStyle = colorAt((i + 0.5) / n);
    ctx.beginPath();
    ctx.roundRect(i * (BAR + GAP), (h - bh) / 2, BAR, bh, BAR / 2);
    ctx.fill();
  }
}

// 音色试听的波形按地址缓存，列表重画时不用重新下载
export const peaksCache = new Map<string, { peaks: Float32Array; gain: number; duration: number }>();
