<script setup lang="ts">
// 合成工作台：左边写字调参数，右边是生成记录。窄屏时两边合成一个面板，用“编辑 / 记录”切换。
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from "vue";
import Icon from "../../components/Icon.vue";
import Segmented from "../../components/Segmented.vue";
import Select from "../../components/Select.vue";
import VoicePicker from "../../components/VoicePicker.vue";
import type { SegOption, SelectOption } from "../../components/types";
import { t, tk, type Spec } from "../../i18n";
import type { OptionSpec } from "../../api/types";
import { confirmDialog } from "../../lib/dialog";
import { toast } from "../../lib/toast";
import {
  addHistory,
  clearHistory,
  currentEngine,
  engineByName,
  errorSpec,
  refreshEngines,
  refreshVoices,
  removeHistory,
  setEngine,
  state,
  voiceById,
  type Take,
} from "../../store";
import { composeRequest, draft, type StrengthMode } from "./draft";
import EmotionCard from "./EmotionCard.vue";
import { textLang } from "./lang";
import MoreSettings from "./MoreSettings.vue";
import PendingTake from "./PendingTake.vue";
import { randomSeed } from "./seed";
import { runOnce, runStream, type Body, type JobHooks } from "./synthesize";
import TakeCard from "./TakeCard.vue";

// 开头的示例文字：标签和内容都在词典里（synth.sample.<id>.label / .text）
const SAMPLES = ["greeting", "narration", "intro", "other"];
const MAX_TEXT = 5000;

const textArea = useTemplateRef<HTMLTextAreaElement>("textArea");
const listEl = useTemplateRef<HTMLDivElement>("list");
const pendingRef = useTemplateRef<InstanceType<typeof PendingTake>>("pending");

const eng = computed(() => currentEngine());

// ---- 窄屏：编辑 / 记录 两个面板切换 ----------------------------------------

const pane = ref<"compose" | "history">("compose");
const paneOptions = computed<SegOption[]>(() => {
  const n = state.history.length;
  return [
    { value: "compose", i18n: "synth.pane.compose", icon: "pen" },
    { value: "history", i18n: n ? ["synth.pane.historyN", { n }] : "synth.pane.history", icon: "history" },
  ];
});
const narrow = () => matchMedia("(max-width: 1099px)").matches;

// ---- 文字 ------------------------------------------------------------------

const textInvalid = ref(false);
const lang = computed(() => textLang(draft.text, draft.language));
function setText(text: string) {
  draft.text = text;
  textInvalid.value = false;
}
// 填入示例文字；不给 id 就是清空
function useSample(id: string) {
  setText(id ? t(`synth.sample.${id}.text`) : "");
  textArea.value?.focus();
}

// ---- 音色 ------------------------------------------------------------------

// 音色列表刷新后，草稿里选的音色不在了就改选第一个
watch(
  () => state.voices,
  (voices) => {
    if (!voiceById(draft.voice)) draft.voice = voices[0]?.id ?? null;
    if (!voiceById(draft.refVoice)) draft.refVoice = voices[0]?.id ?? null;
  },
);

// ---- 引擎 ------------------------------------------------------------------

// 引擎专有参数的值是否合规（旧草稿或换了版本的引擎可能留下不合规的值）
function validOption(spec: OptionSpec, value: unknown) {
  if (spec.type === "bool") return typeof value === "boolean";
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  if (spec.type === "int" && !Number.isInteger(value)) return false;
  return value >= (spec.min ?? -Infinity) && value <= (spec.max ?? Infinity);
}

// 引擎或能力变了：把草稿里这个引擎不支持的设置改回来
function applyCaps() {
  const e = eng.value;
  if (!e) return;
  const caps = e.capabilities;
  if (draft.emoMode !== "none" && !caps.emotion_modes.includes(draft.emoMode)) {
    toast(["synth.emo.fallback", { engine: e.name, mode: { $t: `mode.${draft.emoMode}` } }]);
    draft.emoMode = "none";
  }
  const langs = caps.languages || [];
  if (draft.language !== "auto" && !langs.includes(draft.language)) draft.language = "auto";
  const specs = caps.options || {};
  const values = (draft.options[e.name] ??= {});
  for (const [k, v] of Object.entries(values)) {
    if (!specs[k] || !validOption(specs[k], v) || v === specs[k].default) delete values[k];
  }
}
// 每次轮询引擎状态都会拿到新对象，只在名字或能力真的变了时才调整
const capsKey = computed(() => (eng.value ? `${eng.value.name}|${JSON.stringify(eng.value.capabilities)}` : ""));
watch(capsKey, applyCaps, { immediate: true });

const engineOptions = computed<SelectOption[]>(() =>
  state.engines.map((e) => ({
    value: e.name,
    label: e.name,
    hintI18n: e.loaded ? "engine.status.ready" : "engine.status.unloaded",
  })),
);
const engineDot = computed(() => (state.busy ? "is-busy" : eng.value?.loaded ? "is-on" : ""));

// ---- 生成 ------------------------------------------------------------------

const error = ref<Spec | null>(null);
const showError = (spec: Spec) => (error.value = spec);
const hideError = () => (error.value = null);

interface Collected {
  body: Body;
  stream: boolean;
  seedRandom: boolean;
  autoplay: boolean;
}

// 从当前设置组装请求体；有问题时指出来并返回 null
function collect(): Collected | null {
  const e = eng.value;
  if (!e) {
    showError("synth.error.noEngine");
    return null;
  }
  const caps = e.capabilities;
  const text = draft.text.trim();
  if (!text) {
    textInvalid.value = true;
    showError("synth.error.noText");
    textArea.value?.focus();
    return null;
  }
  if (!voiceById(draft.voice)) {
    showError(state.voices.length ? "synth.error.noVoice" : "synth.error.noVoices");
    return null;
  }
  const stream = !!(caps.streaming && draft.stream);
  const body: Body = { text, voice: draft.voice!, engine: e.name, format: stream ? "wav" : draft.format };
  if (draft.language !== "auto" && (caps.languages.length === 0 || caps.languages.includes(draft.language)))
    body.language = draft.language;

  const mode = caps.emotion_modes.includes(draft.emoMode as StrengthMode) ? (draft.emoMode as StrengthMode) : null;
  if (mode) {
    const strength = draft.strength[mode];
    if (mode === "vector") {
      const weights: Record<string, number> = {};
      for (const [k, w] of Object.entries(draft.weights)) if (w > 0 && caps.emotions.includes(k)) weights[k] = w;
      if (Object.keys(weights).length) body.emotion = { type: "vector", weights, strength };
    } else if (mode === "reference") {
      if (!voiceById(draft.refVoice)) {
        showError("synth.error.noRef");
        return null;
      }
      body.emotion = { type: "reference", voice: draft.refVoice!, strength };
    } else {
      body.emotion = { type: "text", strength };
      if (draft.emoText.trim()) body.emotion.text = draft.emoText.trim();
    }
  }

  let seedRandom = false;
  if (caps.seed) {
    seedRandom = draft.seedMode !== "fixed" || draft.seed == null;
    body.seed = seedRandom ? randomSeed() : draft.seed;
  }
  const options: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(draft.options[e.name] || {}))
    if (caps.options[k] && validOption(caps.options[k], v)) options[k] = v;
  if (Object.keys(options).length) body.options = options;
  return { body, stream, seedRandom, autoplay: draft.autoplay };
}

// 正在进行的那一次生成；pending 是给界面看的部分
interface Job {
  abort: AbortController;
  loadedAtStart: boolean;
  gotAudio: boolean;
}
let job: Job | null = null;
const pending = ref<{ text: string; lang: string | null; status: Spec; elapsed: number; stream: boolean } | null>(null);
const playNext = shallowRef<{ id: string; autoplay: boolean; startAt: number } | null>(null);
const freshIds = new Set<string>();

// 模型还在加载的话，App 的轮询会更勤地刷新引擎状态，这里据此改提示
watch(
  () => eng.value?.loaded,
  (loaded) => {
    if (job && pending.value && !job.loadedAtStart && loaded && !job.gotAudio)
      pending.value.status = "synth.pending.loaded";
  },
);

async function generate(spec: Collected | null) {
  if (job) {
    toast("synth.busy");
    return;
  }
  if (!spec) return;
  hideError();
  const { body, stream } = spec;
  const e = engineByName(body.engine);
  const abort = new AbortController();
  const t0 = performance.now();
  const current: Job = { abort, loadedAtStart: !!e?.loaded, gotAudio: false };
  job = current;
  pending.value = {
    text: body.text,
    lang: textLang(body.text, body.language),
    status: current.loadedAtStart ? "synth.pending.generating" : "synth.pending.loading",
    elapsed: 0,
    stream,
  };
  nextTick(() => listEl.value && (listEl.value.scrollTop = 0));
  if (narrow()) pane.value = "history";
  state.busy = true;
  const timer = setInterval(() => {
    if (pending.value) pending.value.elapsed = (performance.now() - t0) / 1000;
  }, 100);

  const hooks: JobHooks = {
    signal: abort.signal,
    onAudio(firstChunk) {
      current.gotAudio = true;
      if (firstChunk != null && pending.value) pending.value.status = ["synth.pending.streaming", { s: firstChunk }];
    },
    onSamples: (samples, rate) => pendingRef.value?.push(samples, rate),
  };
  try {
    const result = stream ? await runStream(body, hooks, t0) : await runOnce(body, hooks, t0);
    const item: Take = {
      id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      createdAt: Date.now(),
      body,
      stream,
      seedRandom: !!spec.seedRandom,
      ...result.item,
    };
    pending.value = null;
    const handoff: number | null = "handoff" in result ? (result.handoff as number | null) : null;
    playNext.value = {
      id: item.id,
      autoplay: stream ? handoff != null : spec.autoplay !== false,
      startAt: handoff ?? 0,
    };
    freshIds.add(item.id);
    addHistory(item);
  } catch (err) {
    pending.value = null;
    if ((err as Error).name === "AbortError") toast("synth.cancelled");
    else {
      showError(errorSpec(err));
      if ((err as { status?: number }).status === 404) refreshVoices().catch(() => {}); // 多半是音色被别处删掉了
      if (narrow()) pane.value = "compose";
    }
  } finally {
    clearInterval(timer);
    job = null;
    state.busy = false;
    refreshEngines().catch(() => {});
  }
}

const busyLabel = computed(() =>
  pending.value ? tk(["synth.go.busy", { s: pending.value.elapsed }]) : tk("synth.go"),
);
const cancel = () => job?.abort.abort();
const submit = () => generate(collect());

// ---- 生成记录 --------------------------------------------------------------

function reuse(item: Take) {
  const b = item.body;
  draft.text = b.text;
  textInvalid.value = false;
  if (voiceById(b.voice)) draft.voice = b.voice;
  else toast(["history.voiceGone", { voice: b.voice }]);
  draft.language = b.language || "auto";
  const e = b.emotion;
  draft.emoMode = e?.type || "none";
  if (e) draft.strength[e.type] = e.strength ?? 1;
  if (e?.type === "vector") draft.weights = { ...e.weights };
  if (e?.type === "reference" && voiceById(e.voice)) draft.refVoice = e.voice;
  if (e?.type === "text") draft.emoText = e.text || "";
  if (b.seed != null && !item.seedRandom) {
    draft.seedMode = "fixed";
    draft.seed = b.seed;
  } else draft.seedMode = "random";
  draft.format = b.format || "wav";
  draft.stream = !!item.stream;
  draft.options[b.engine] = { ...((b.options || {}) as Record<string, boolean | number>) };
  if (engineByName(b.engine)) setEngine(b.engine);
  applyCaps();
  hideError();
  pane.value = "compose";
  nextTick(() => textArea.value?.focus());
  toast("history.reused", { type: "ok" });
}

function pinSeed(item: Take) {
  draft.seedMode = "fixed";
  draft.seed = item.body.seed ?? null;
  draft.moreOpen = true;
  toast(["history.seedPinned", { seed: item.body.seed }], { type: "ok" });
}

function rerun(item: Take) {
  const body = structuredClone(item.body);
  if (!voiceById(body.voice)) {
    toast(["history.voiceMissing", { voice: body.voice }], { type: "error" });
    return;
  }
  if (!engineByName(body.engine)) {
    toast(["history.engineMissing", { engine: body.engine }], { type: "error" });
    return;
  }
  if (item.seedRandom && body.seed != null) body.seed = randomSeed();
  generate({ body, stream: !!item.stream, seedRandom: item.seedRandom, autoplay: draft.autoplay });
}

async function clearAll() {
  const ok = await confirmDialog({
    title: "history.clearTitle",
    body: ["history.clearBody", { n: state.history.length }],
    confirm: "history.clear",
    danger: true,
  });
  if (ok) clearHistory();
}

const playFor = (item: Take) => (playNext.value?.id === item.id ? playNext.value : null);

// 音色库里点了“用它合成”
watch(composeRequest, async () => {
  pane.value = "compose";
  await nextTick();
  textArea.value?.focus();
});

const mac = /Mac|iPhone|iPad/.test(navigator.platform);

defineExpose({ submit });
</script>

<template>
  <section class="view synth" :data-pane="pane" tabindex="-1" :aria-label="tk('nav.synth')">
    <div class="pane-tabs">
      <Segmented v-model="pane" :options="paneOptions" label="synth.pane.label" />
    </div>
    <section class="composer" :aria-label="tk('synth.aria')">
      <div class="composer-scroll scroll">
        <div class="composer-inner">
          <header class="view-head">
            <h1>{{ tk("synth.title") }}</h1>
          </header>

          <div class="card text-card" :class="{ 'is-invalid': textInvalid }">
            <textarea
              ref="textArea"
              class="text-area scroll"
              :maxlength="MAX_TEXT"
              spellcheck="false"
              :lang="lang ?? undefined"
              :aria-label="tk('synth.text.aria')"
              :placeholder="tk('synth.text.placeholder')"
              :value="draft.text"
              @input="setText(($event.target as HTMLTextAreaElement).value)"
            ></textarea>
            <div class="text-foot">
              <div v-if="draft.text.length === 0" class="samples">
                <span class="samples-label">{{ tk("synth.samples.label") }}</span>
                <button v-for="id in SAMPLES" :key="id" type="button" class="chip" @click="useSample(id)">
                  {{ tk(`synth.sample.${id}.label`) }}
                </button>
              </div>
              <span class="spacer"></span>
              <button
                v-if="draft.text.length > 0"
                type="button"
                class="btn btn-ghost btn-sm text-clear"
                @click="useSample('')"
              >
                {{ tk("synth.text.clear") }}
              </button>
              <span class="counter num" :class="{ 'is-near': draft.text.length > MAX_TEXT * 0.9 }" aria-live="off">
                {{ tk(["synth.text.counter", { n: draft.text.length, max: MAX_TEXT }]) }}
              </span>
            </div>
          </div>

          <section class="card" aria-labelledby="synth-voice-h">
            <div class="card-head">
              <h2 id="synth-voice-h">{{ tk("synth.voice.title") }}</h2>
              <a class="link" href="#/voices"><span>{{ tk("synth.voice.manage") }}</span><Icon name="arrow-right" /></a>
            </div>
            <div v-if="!state.voicesLoaded || state.voices.length" class="voice-row">
              <VoicePicker v-model="draft.voice" label="synth.voice.title" preview-label="synth.voice.preview" />
            </div>
            <div v-else class="inline-empty voice-empty">
              <p>{{ tk("synth.voice.empty") }}</p>
              <a class="btn btn-primary btn-sm" href="#/voices"
                ><Icon name="plus" /><span>{{ tk("synth.voice.add") }}</span></a
              >
            </div>
          </section>

          <EmotionCard :engine="eng" />
          <div data-slot="more"><MoreSettings :engine="eng" /></div>
        </div>
      </div>

      <div class="composer-bar">
        <div v-if="error" class="alert alert-error" role="alert">
          <Icon name="alert-triangle" /><span class="alert-text">{{ tk(error) }}</span>
          <button type="button" class="icon-btn alert-close" :aria-label="tk('common.close')" @click="hideError">
            <Icon name="x" />
          </button>
        </div>
        <div class="bar-row">
          <div class="bar-engine">
            <span class="dot" :class="engineDot" aria-hidden="true"></span>
            <div data-slot="engine">
              <Select
                :model-value="state.engine"
                :options="engineOptions"
                label="synth.engine.label"
                size="sm"
                @update:model-value="setEngine"
              />
            </div>
          </div>
          <span class="spacer"></span>
          <span class="bar-hint" aria-hidden="true"><kbd>{{ mac ? "⌘" : "Ctrl" }}</kbd><kbd>Enter</kbd></span>
          <button v-if="pending" type="button" class="btn bar-cancel" @click="cancel">{{ tk("common.cancel") }}</button>
          <button
            type="button"
            class="btn btn-primary btn-lg bar-go"
            :class="{ 'is-busy': !!pending }"
            :disabled="!!pending"
            @click="submit"
          >
            <Icon name="sparkle" /><span class="bar-go-label">{{ busyLabel }}</span>
          </button>
        </div>
      </div>
    </section>

    <aside class="history" :aria-label="tk('history.title')">
      <header class="history-head">
        <h2>{{ tk("history.title") }}</h2>
        <span v-if="state.history.length" class="count num">{{ state.history.length }}</span>
        <span class="spacer"></span>
        <button v-if="state.history.length" type="button" class="btn btn-ghost btn-sm history-clear" @click="clearAll">
          {{ tk("history.clear") }}
        </button>
      </header>
      <div ref="list" class="history-list scroll">
        <PendingTake
          v-if="pending"
          ref="pending"
          :text="pending.text"
          :lang="pending.lang"
          :status="pending.status"
          :elapsed="pending.elapsed"
          :stream="pending.stream"
          @cancel="cancel"
        />
        <TakeCard
          v-for="item in state.history"
          :key="item.id"
          :item="item"
          :play="playFor(item)"
          :fresh="freshIds.has(item.id)"
          @delete="removeHistory(item.id)"
          @reuse="reuse(item)"
          @rerun="rerun(item)"
          @seed="pinSeed(item)"
        />
        <div v-if="!state.history.length && !pending" class="empty history-empty">
          <div class="empty-art" aria-hidden="true"><i v-for="n in 9" :key="n"></i></div>
          <h3>{{ tk("history.empty.title") }}</h3>
        </div>
      </div>
    </aside>
  </section>
</template>
