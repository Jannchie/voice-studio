// 界面语言的登记表。加一种语言：照着 en.js 写一个词典（$code 是 BCP-47 代码，$name 是这种语言
// 自己的叫法），然后在这里 import 并加进数组。顺序就是语言选择器里的顺序。
// 启动时 i18n.js 会把各词典的键互相比对，缺了哪个键会在控制台提醒，并回退到英文。

import zhCN from "./zh-CN.js";
import en from "./en.js";
import ja from "./ja.js";

export default [zhCN, en, ja];
