// 提示条：toast(规格, { type, action }) 往队列里加一条，ToastHost.vue 负责显示和定时收起。

import { reactive } from "vue";
import type { Spec } from "../i18n";

export type ToastType = "info" | "ok" | "error";
export interface ToastAction {
  label: Spec;
  run(): void;
}
export interface ToastItem {
  id: number;
  message: Spec;
  type: ToastType;
  action: ToastAction | null;
  leaving: boolean;
}

export const toasts = reactive<ToastItem[]>([]);
let seq = 0;

export function dismissToast(id: number) {
  const item = toasts.find((x) => x.id === id);
  if (!item || item.leaving) return;
  item.leaving = true;
  setTimeout(() => {
    const i = toasts.findIndex((x) => x.id === id);
    if (i >= 0) toasts.splice(i, 1);
  }, 160);
}

export function toast(
  message: Spec,
  { type = "info", action = null }: { type?: ToastType; action?: ToastAction | null } = {},
) {
  const id = ++seq;
  toasts.push({ id, message, type, action, leaving: false });
  while (toasts.length > 4) toasts.shift();
  return () => dismissToast(id);
}
