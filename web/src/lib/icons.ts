// 图标来自 Jannchie Icons（https://icons.jannchie.com，npm 包 @jannchie/icons-svg，MIT）。
// 用到哪个就在这里 import 哪个：构建时把 SVG 原文打进包里，运行时不请求 CDN，也不会带上用不到的图标。
// 名字以包里的 names.json 为准；IconName 由这张表推出，写错名字会在类型检查时报出来。

import alertTriangle from "@jannchie/icons-svg/svg/alert-triangle.svg?raw";
import arrowRight from "@jannchie/icons-svg/svg/arrow-right.svg?raw";
import audioLines from "@jannchie/icons-svg/svg/audio-lines.svg?raw";
import check from "@jannchie/icons-svg/svg/check.svg?raw";
import chevronDown from "@jannchie/icons-svg/svg/chevron-down.svg?raw";
import contrast from "@jannchie/icons-svg/svg/contrast.svg?raw";
import cpu from "@jannchie/icons-svg/svg/cpu.svg?raw";
import dices from "@jannchie/icons-svg/svg/dices.svg?raw";
import download from "@jannchie/icons-svg/svg/download.svg?raw";
import history from "@jannchie/icons-svg/svg/history.svg?raw";
import info from "@jannchie/icons-svg/svg/info.svg?raw";
import languages from "@jannchie/icons-svg/svg/languages.svg?raw";
import lock from "@jannchie/icons-svg/svg/lock.svg?raw";
import mic from "@jannchie/icons-svg/svg/mic.svg?raw";
import minus from "@jannchie/icons-svg/svg/minus.svg?raw";
import moon from "@jannchie/icons-svg/svg/moon.svg?raw";
import pause from "@jannchie/icons-svg/svg/pause.svg?raw";
import pen from "@jannchie/icons-svg/svg/pen.svg?raw";
import play from "@jannchie/icons-svg/svg/play.svg?raw";
import plus from "@jannchie/icons-svg/svg/plus.svg?raw";
import power from "@jannchie/icons-svg/svg/power.svg?raw";
import refresh from "@jannchie/icons-svg/svg/refresh.svg?raw";
import sliders from "@jannchie/icons-svg/svg/sliders.svg?raw";
import sparkle from "@jannchie/icons-svg/svg/sparkle.svg?raw";
import stop from "@jannchie/icons-svg/svg/stop.svg?raw";
import sun from "@jannchie/icons-svg/svg/sun.svg?raw";
import trash from "@jannchie/icons-svg/svg/trash.svg?raw";
import upload from "@jannchie/icons-svg/svg/upload.svg?raw";
import wand from "@jannchie/icons-svg/svg/wand.svg?raw";
import x from "@jannchie/icons-svg/svg/x.svg?raw";
import zap from "@jannchie/icons-svg/svg/zap.svg?raw";

// 包里的每个 SVG 都是 24×24、描边 1.5 的同一套外框，外框由 Icon.vue 提供，这里只留里面的图形
const inner = (svg: string) =>
  svg
    .replace(/^[\s\S]*?<svg[^>]*>/, "")
    .replace(/<\/svg>\s*$/, "")
    .trim();

const raw = {
  "alert-triangle": alertTriangle,
  "arrow-right": arrowRight,
  "audio-lines": audioLines,
  check,
  "chevron-down": chevronDown,
  contrast,
  cpu,
  dices,
  download,
  history,
  info,
  languages,
  lock,
  mic,
  minus,
  moon,
  pause,
  pen,
  play,
  plus,
  power,
  refresh,
  sliders,
  sparkle,
  stop,
  sun,
  trash,
  upload,
  wand,
  x,
  zap,
};

export type IconName = keyof typeof raw;
export const icons = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, inner(v)])) as Record<IconName, string>;
