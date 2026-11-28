import { scriptLang } from "../../store";

// 合成文本用哪种字形：指定了语言就按它，否则看文字本身
export const textLang = (text: string, language?: string | null) =>
  language && language !== "auto" ? language : scriptLang(text, { hanAs: "zh" });
