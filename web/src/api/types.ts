// 接口的请求类型来自 schema.d.ts（`pnpm gen:api` 从后端的 /openapi.json 生成，不要手改）。
// 后端的响应没有声明模型，所以响应类型在这里手写，字段和 runtime.py / voices.py / domain.py 对应。

import type { components } from "./schema";

type Schemas = components["schemas"];

export type TTSRequest = Schemas["TTSIn"];
export type EmotionRequest = NonNullable<TTSRequest["emotion"]>;
export type VoiceForm = Schemas["Body_create_voice_v1_voices_post"];
export type DesignRequest = Schemas["DesignIn"];

export type EmotionMode = "vector" | "reference" | "text";

/** 引擎专有参数的描述（domain.OptionSpec.to_dict） */
export interface OptionSpec {
  type: "bool" | "int" | "float";
  default: boolean | number;
  /** 语言代码 -> 说明 */
  description: Record<string, string>;
  min?: number;
  max?: number;
  step?: number;
}

/** domain.Capabilities.to_dict */
export interface Capabilities {
  languages: string[];
  emotion_modes: EmotionMode[];
  emotions: string[];
  streaming: boolean;
  seed: boolean;
  options: Record<string, OptionSpec>;
}

/** runtime.EngineHandle.describe：GET /v1/engines 里的一项 */
export interface Engine {
  name: string;
  adapter: string;
  loaded: boolean;
  queue: number;
  capabilities: Capabilities;
  info: Record<string, unknown> | null;
}

export interface EngineList {
  default: string | null;
  engines: Engine[];
}

/** design.DesignCapabilities.to_dict */
export interface DesignCapabilities {
  languages: string[];
  seed: boolean;
  options: Record<string, OptionSpec>;
}

/** runtime.DesignerHandle.describe：GET /v1/designers 里的一项 */
export interface Designer extends Omit<Engine, "capabilities"> {
  capabilities: DesignCapabilities;
}

/** voices.Voice.to_dict：GET /v1/voices 里的一项 */
export interface Voice {
  id: string;
  name: string;
  duration: number;
  /** Unix 秒 */
  created_at: number;
  note: string;
}
