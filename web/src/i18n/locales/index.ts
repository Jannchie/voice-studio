// 界面语言的登记表。加一种语言：照着 en.ts 写一个词典（$code 是 BCP-47 代码，$name 是这种语言
// 自己的叫法），然后在这里 import 并加进数组。顺序就是语言选择器里的顺序。
// 启动时 i18n/index.ts 会把各词典的键互相比对，缺了哪个键会在控制台提醒，并回退到英文。

import zhCN from "./zh-CN";
import en from "./en";
import ja from "./ja";

export type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
export type Dictionary = { $code: string; $name: string } & Record<string, string | PluralForms>;

const LOCALES: Dictionary[] = [zhCN, en, ja];
export default LOCALES;
