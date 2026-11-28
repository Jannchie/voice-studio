<script setup lang="ts">
// 音色设计工作台：左边写声音描述和试读文本，右边是生成结果，挑满意的一段保存进音色库。
// 布局沿用合成页（.synth 的两栏和窄屏切换）。同一段描述每次生成的声音都不同，所以保存的是录音本身。
import { computed, onBeforeUnmount, ref, watch } from "vue";
import Icon from "../../components/Icon.vue";
import Segmented from "../../components/Segmented.vue";
import type { SegOption } from "../../components/types";
import { t, tk, type Spec } from "../../i18n";
import type { DesignRequest } from "../../api/types";
import { errorSpec, postJSON, refreshEngines, scriptLang, state } from "../../store";
import { randomSeed } from "../synth/seed";
import PendingTake from "../synth/PendingTake.vue";
import { addTake, design, removeTake, type DesignTake } from "./design";
import DesignTakeCard from "./DesignTakeCard.vue";
import SaveVoiceDialog from "./SaveVoiceDialog.vue";

const EXAMPLES = ["bright", "deep", "gentle"] as const;
const MAX_INSTRUCT = 1000;

const designer = computed(() => state.designers[0] ?? null);
const sampleText = computed(() => design.text || t("design.sampleText"));

// ---- 窄屏：编辑 / 结果 两个面板切换

const pane = ref<"compose" | "history">("compose");
const paneOptions = computed<SegOption[]>(() => {
  const n = design.takes.length;
  return [
    { value: "compose", i18n: "synth.pane.compose", icon: "pen" },
    { value: "history", i18n: n ? ["design.pane.takesN", { n }] : "design.pane.takes", icon: "history" },
  ];
});
const narrow = () => matchMedia("(max-width: 1099px)").matches;

// ---- 生成

const pending = ref<{ text: string; status: Spec; elapsed: number } | null>(null);
const error = ref<Spec | null>(null);
const playId = ref<string | null>(null); // 刚生成的那段自动播放
let abort: AbortController | null = null;
let timer = 0;

async function submit() {
  if (pending.value) return;
  const instruct = design.instruct.trim();
  if (!instruct) {
    error.value = "design.instructRequired";
    return;
  }
  error.value = null;
  const cold = !designer.value?.loaded;
  const body: DesignRequest = { instruct, text: sampleText.value.trim(), seed: randomSeed() };
  const t0 = performance.now();
  pending.value = { text: instruct, status: cold ? "design.loadingModel" : "design.generating", elapsed: 0 };
  timer = window.setInterval(() => {
    if (pending.value) pending.value.elapsed = (performance.now() - t0) / 1000;
  }, 100);
  if (narrow()) pane.value = "history";
  abort = new AbortController();
  try {
    const res = await postJSON("/v1/voices/design", body, { signal: abort.signal });
    const take: DesignTake = {
      id: crypto.randomUUID(),
      createdAt: Date.now(),
      instruct,
      text: body.text,
      seed: body.seed!,
      designer: res.headers.get("X-Designer") || designer.value?.name || "",
      blob: await res.blob(),
      duration: Number(res.headers.get("X-Audio-Duration")),
      elapsed: Number(res.headers.get("X-Elapsed")),
    };
    addTake(take);
    playId.value = take.id;
  } catch (err) {
    if ((err as Error).name !== "AbortError") {
      error.value = errorSpec(err);
      if (narrow()) pane.value = "compose";
    }
  } finally {
    clearInterval(timer);
    pending.value = null;
    abort = null;
    if (cold) refreshEngines().catch(() => {});
  }
}

function cancel() {
  abort?.abort();
}

function reuse(take: DesignTake) {
  design.instruct = take.instruct;
  design.text = take.text === t("design.sampleText") ? "" : take.text;
  if (narrow()) pane.value = "compose";
}

// ---- 保存

const saving = ref<{ key: number; take: DesignTake } | null>(null);
let seq = 0;
const save = (take: DesignTake) => (saving.value = { key: ++seq, take });

watch(
  () => design.instruct,
  () => {
    if (error.value === "design.instructRequired") error.value = null;
  },
);
onBeforeUnmount(() => {
  abort?.abort();
  clearInterval(timer);
});

const lang = (s: string) => scriptLang(s) ?? undefined;
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
defineExpose({ submit });
</script>

<template>
  <section class="view synth" :data-pane="pane" tabindex="-1" :aria-label="tk('nav.design')">
    <div class="pane-tabs">
      <Segmented v-model="pane" :options="paneOptions" label="synth.pane.label" />
    </div>
    <section class="composer" :aria-label="tk('nav.design')">
      <div class="composer-scroll scroll">
        <div class="composer-inner">
          <header class="view-head">
            <h1>{{ tk("design.title") }}</h1>
          </header>

          <div class="card text-card" :class="{ 'is-invalid': error === 'design.instructRequired' }">
            <textarea
              v-model="design.instruct"
              class="text-area design-instruct scroll"
              :maxlength="MAX_INSTRUCT"
              spellcheck="false"
              :lang="lang(design.instruct)"
              :aria-label="tk('design.instruct')"
              :placeholder="tk('design.instructPlaceholder')"
            ></textarea>
            <div class="text-foot">
              <div v-if="!design.instruct" class="samples">
                <span class="samples-label">{{ tk("synth.samples.label") }}</span>
                <button
                  v-for="id in EXAMPLES"
                  :key="id"
                  type="button"
                  class="chip"
                  @click="design.instruct = t(`design.example.${id}.text`)"
                >
                  {{ tk(`design.example.${id}.label`) }}
                </button>
              </div>
              <span class="spacer"></span>
              <button
                v-if="design.instruct"
                type="button"
                class="btn btn-ghost btn-sm text-clear"
                @click="design.instruct = ''"
              >
                {{ tk("synth.text.clear") }}
              </button>
              <span class="counter num" aria-live="off">
                {{ tk(["synth.text.counter", { n: design.instruct.length, max: MAX_INSTRUCT }]) }}
              </span>
            </div>
          </div>

          <section class="card" aria-labelledby="design-text-h">
            <div class="card-head">
              <h2 id="design-text-h">{{ tk("design.text") }}</h2>
            </div>
            <input
              v-model="design.text"
              type="text"
              class="input"
              maxlength="500"
              autocomplete="off"
              :lang="lang(sampleText)"
              :aria-label="tk('design.text')"
              :placeholder="t('design.sampleText')"
            />
          </section>
        </div>
      </div>

      <div class="composer-bar">
        <div v-if="error" class="alert alert-error" role="alert">
          <Icon name="alert-triangle" /><span class="alert-text">{{ tk(error) }}</span>
          <button type="button" class="icon-btn alert-close" :aria-label="tk('common.close')" @click="error = null">
            <Icon name="x" />
          </button>
        </div>
        <div class="bar-row">
          <div v-if="designer" class="bar-engine">
            <span class="dot" :class="{ 'is-on': designer.loaded }" aria-hidden="true"></span>
            <span class="design-model">{{ designer.name }}</span>
          </div>
          <span class="spacer"></span>
          <span class="bar-hint" aria-hidden="true"><kbd>{{ mac ? "⌘" : "Ctrl" }}</kbd><kbd>Enter</kbd></span>
          <button v-if="pending" type="button" class="btn bar-cancel" @click="cancel">{{ tk("common.cancel") }}</button>
          <button
            type="button"
            class="btn btn-primary btn-lg bar-go"
            :class="{ 'is-busy': !!pending }"
            :disabled="!!pending || !designer"
            @click="submit"
          >
            <Icon name="wand" /><span class="bar-go-label">{{
              pending ? tk(["synth.go.busy", { s: pending.elapsed }]) : tk("design.generate")
            }}</span>
          </button>
        </div>
      </div>
    </section>

    <aside class="history" :aria-label="tk('design.takes')">
      <header class="history-head">
        <h2>{{ tk("design.takes") }}</h2>
        <span v-if="design.takes.length" class="count num">{{ design.takes.length }}</span>
      </header>
      <div class="history-list scroll">
        <PendingTake
          v-if="pending"
          :text="pending.text"
          :lang="scriptLang(pending.text)"
          :status="pending.status"
          :elapsed="pending.elapsed"
          :stream="false"
          @cancel="cancel"
        />
        <DesignTakeCard
          v-for="take in design.takes"
          :key="take.id"
          :take="take"
          :autoplay="take.id === playId"
          @save="save(take)"
          @reuse="reuse(take)"
          @delete="removeTake(take.id)"
        />
        <div v-if="!design.takes.length && !pending" class="empty history-empty">
          <div class="empty-art" aria-hidden="true"><i v-for="n in 9" :key="n"></i></div>
          <h3>{{ tk("design.empty") }}</h3>
        </div>
      </div>
    </aside>
    <Teleport to="body">
      <SaveVoiceDialog v-if="saving" :key="saving.key" :take="saving.take" @closed="saving = null" />
    </Teleport>
  </section>
</template>
