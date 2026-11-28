import type { Spec } from "../i18n";
import type { IconName } from "../lib/icons";

// 文字约定：界面文案传 i18n 规格（i18n / hintI18n / tip），用户内容（音色名、引擎名……）传字面量（label / hint）。

export interface SelectOption {
  value: string;
  label?: string;
  i18n?: Spec;
  hint?: string;
  hintI18n?: Spec;
  /** 用户内容的语言，决定汉字字形 */
  lang?: string;
  disabled?: boolean;
}

export interface SegOption {
  value: string;
  label?: string;
  i18n?: Spec;
  icon?: IconName;
  disabled?: boolean;
  tip?: Spec | null;
}
