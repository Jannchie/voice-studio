// 确认对话框：confirmDialog() 返回 Promise<boolean>，DialogHost.vue 负责显示。

import { reactive } from "vue";
import type { Spec } from "../i18n";

export interface ConfirmOptions {
  title: Spec;
  body?: Spec;
  confirm?: Spec;
  cancel?: Spec;
  danger?: boolean;
}
export interface ConfirmRequest extends Required<Omit<ConfirmOptions, "body">> {
  id: number;
  body: Spec | null;
  /** 用户做了选择（对话框开始收起） */
  resolve(ok: boolean): void;
  /** 离场动画播完，可以撤掉了 */
  remove(): void;
}

export const confirms = reactive<ConfirmRequest[]>([]);
let seq = 0;

export function confirmDialog({
  title,
  body,
  confirm = "common.ok",
  cancel = "common.cancel",
  danger = false,
}: ConfirmOptions) {
  return new Promise<boolean>((resolve) => {
    const id = ++seq;
    confirms.push({
      id,
      title,
      body: body ?? null,
      confirm,
      cancel,
      danger,
      resolve,
      remove: () => {
        const i = confirms.findIndex((x) => x.id === id);
        if (i >= 0) confirms.splice(i, 1);
      },
    });
  });
}
