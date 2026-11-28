// 发合成请求：一次性（/v1/tts）和流式（/v1/tts/stream，边收边用 Web Audio 排队播放）。

import { claimPlayback, releasePlayback } from "../../lib/audio";
import { postJSON, type Take } from "../../store";

export type Body = Take["body"];
export type TakeResult = Pick<Take, "blob" | "ext" | "engine" | "duration" | "wall" | "elapsed" | "rtf" | "firstChunk">;

export interface JobHooks {
  signal: AbortSignal;
  /** 收到第一段音频（流式）或整段音频（一次性） */
  onAudio(firstChunk?: number): void;
  /** 流式：每收到一段 PCM 就推给实时波形 */
  onSamples?(samples: Float32Array, sampleRate: number): void;
}

export async function runOnce(body: Body, hooks: JobHooks, t0: number): Promise<{ item: TakeResult }> {
  const res = await postJSON("/v1/tts", body, { signal: hooks.signal });
  const blob = await res.blob();
  hooks.onAudio();
  return {
    item: {
      blob,
      ext: body.format,
      engine: res.headers.get("X-Engine") || body.engine,
      duration: Number(res.headers.get("X-Audio-Duration")),
      elapsed: Number(res.headers.get("X-Elapsed")),
      rtf: Number(res.headers.get("X-RTF")),
      wall: (performance.now() - t0) / 1000,
    },
  };
}

// 流式：解析长度未知的 PCM16 WAV，边收边用 Web Audio 排队播放。
// 返回的 handoff 是“还没播完的部分从第几秒接着播”，交给记录卡片里的播放器；null 表示已经播完或被打断。
export async function runStream(
  body: Body,
  hooks: JobHooks,
  t0: number,
): Promise<{ item: TakeResult; handoff: number | null }> {
  const res = await postJSON("/v1/tts/stream", { ...body, format: "wav" }, { signal: hooks.signal });
  const reader = res.body!.getReader();
  const ctx = new AudioContext();
  let stopped = false;
  const owner = {
    pause() {
      stopped = true;
      ctx.close().catch(() => {});
    },
  };
  claimPlayback(owner);
  let header: Uint8Array | null = null;
  let sampleRate = 0;
  let pending = new Uint8Array(0);
  let playAt = 0;
  let scheduled = 0;
  let firstChunk: number | null = null;
  const parts: Uint8Array[] = [];
  const concat = (a: Uint8Array, b: Uint8Array) => {
    const c = new Uint8Array(a.length + b.length);
    c.set(a);
    c.set(b, a.length);
    return c;
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      pending = concat(pending, value);
      if (!header) {
        if (pending.length < 44) continue;
        header = pending.slice(0, 44);
        sampleRate = new DataView(header.buffer).getUint32(24, true);
        pending = pending.slice(44);
      }
      const usable = pending.length - (pending.length % 2);
      if (!usable) continue;
      const pcm = pending.slice(0, usable);
      pending = pending.slice(usable);
      parts.push(pcm);
      if (firstChunk === null) {
        firstChunk = (performance.now() - t0) / 1000;
        hooks.onAudio(firstChunk);
      }
      const view = new DataView(pcm.buffer);
      const samples = new Float32Array(usable / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
      hooks.onSamples?.(samples, sampleRate);
      if (!stopped) {
        const buf = ctx.createBuffer(1, samples.length, sampleRate);
        buf.copyToChannel(samples, 0);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        playAt = Math.max(playAt, ctx.currentTime + 0.06);
        src.start(playAt);
        playAt += buf.duration;
        scheduled += buf.duration;
      }
    }
  } catch (err) {
    owner.pause();
    releasePlayback(owner);
    throw err;
  }
  if (!header || !parts.length) {
    owner.pause();
    releasePlayback(owner);
    throw Object.assign(new Error("no audio"), { spec: "synth.error.noAudio" });
  }
  const total = parts.reduce((n, p) => n + p.length, 0);
  const fixed = new Uint8Array(header);
  const dv = new DataView(fixed.buffer);
  dv.setUint32(4, 36 + total, true);
  dv.setUint32(40, total, true);
  // 还没播完的部分交给记录卡片里的播放器接着播
  let handoff: number | null = null;
  if (!stopped) {
    const remaining = Math.max(0, playAt - ctx.currentTime);
    handoff = remaining > 0.15 ? Math.max(0, scheduled - remaining) : null;
    if (handoff != null) {
      ctx.close().catch(() => {});
      releasePlayback(owner);
    } else {
      setTimeout(
        () => {
          ctx.close().catch(() => {});
          releasePlayback(owner);
        },
        remaining * 1000 + 200,
      );
    }
  }
  const duration = total / 2 / sampleRate;
  const wall = (performance.now() - t0) / 1000;
  return {
    handoff,
    item: {
      blob: new Blob([fixed as BlobPart, ...(parts as BlobPart[])], { type: "audio/wav" }),
      ext: "wav",
      engine: res.headers.get("X-Engine") || body.engine,
      duration,
      wall,
      firstChunk,
    },
  };
}
