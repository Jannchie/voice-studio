<script setup lang="ts">
// 语气：默认 / 情感调配（八种情感的权重 + 预设）/ 参考另一段录音 / 用文字描述。
// 引擎不支持的方式和情感会禁用或藏起来。
import { computed } from "vue";
import Icon from "../../components/Icon.vue";
import Segmented from "../../components/Segmented.vue";
import Slider from "../../components/Slider.vue";
import VoicePicker from "../../components/VoicePicker.vue";
import type { SegOption } from "../../components/types";
import { tk } from "../../i18n";
import type { Engine } from "../../api/types";
import { EMOTION_MODES, EMOTIONS, PRESETS, sameWeights, type Weights } from "../../store";
import { draft, type EmoMode, type StrengthMode } from "./draft";

const props = defineProps<{ engine: Engine | null }>();
const caps = computed(() => props.engine?.capabilities ?? null);

const modeOptions = computed<SegOption[]>(() => {
  const c = caps.value;
  if (!c) return [];
  return [
    { value: "none", i18n: "mode.none" },
    ...EMOTION_MODES.map((m) => {
      const ok = c.emotion_modes.includes(m);
      return {
        value: m,
        i18n: `mode.${m}`,
        disabled: !ok,
        tip: ok ? null : (["synth.emo.unsupported", { engine: props.engine!.name }] as const),
      };
    }),
  ];
});

const emotions = computed(() => EMOTIONS.filter((id) => !caps.value || caps.value.emotions.includes(id)));
const presets = computed(() =>
  PRESETS.filter((p) => !caps.value || Object.keys(p.weights).every((k) => caps.value!.emotions.includes(k))),
);

const sum = computed(() => Object.values(draft.weights).reduce((n, w) => n + w, 0));
const max = computed(() => Math.max(0, ...Object.values(draft.weights)));
// 只在权重偏高时提示一句，其余情况不显示
const tooHigh = computed(() => max.value >= 0.8 || sum.value > 1.05);

function setWeights(w: Weights) {
  draft.weights = { ...w };
}
function setWeight(id: string, v: number) {
  if (v > 0) draft.weights[id] = v;
  else delete draft.weights[id];
}

const strengthLabel = (mode: StrengthMode) => (mode === "vector" ? "synth.strength.overall" : "synth.strength.label");
const pct = (v: number) => `${Math.round(v * 100)}%`;
</script>

<template>
  <section class="card" aria-labelledby="synth-emo-h">
    <div class="card-head">
      <h2 id="synth-emo-h">{{ tk("synth.emo.title") }}</h2>
    </div>
    <div data-slot="emo-mode">
      <Segmented
        :model-value="draft.emoMode"
        :options="modeOptions"
        label="synth.emo.modeLabel"
        @update:model-value="draft.emoMode = $event as EmoMode"
      />
    </div>
    <div v-if="draft.emoMode === 'none'" class="emo-panel"></div>

    <div v-else-if="draft.emoMode === 'vector'" class="emo-panel">
      <div class="presets" role="group" :aria-label="tk('synth.emo.presets')">
        <button
          v-for="p in presets"
          :key="p.id"
          type="button"
          class="chip"
          :aria-pressed="sameWeights(p.weights, draft.weights)"
          @click="setWeights(p.weights)"
        >
          {{ tk(`preset.${p.id}`) }}
        </button>
        <button v-if="sum > 0" type="button" class="chip chip-quiet" @click="setWeights({})">
          {{ tk("synth.emo.zero") }}
        </button>
      </div>
      <div class="emo-grid">
        <div
          v-for="id in emotions"
          :key="id"
          class="emo-row"
          :class="{ 'is-on': (draft.weights[id] || 0) > 0 }"
          :style="{ '--emo': `var(--emo-${id})` }"
        >
          <span class="emo-name"><i class="emo-dot"></i><span>{{ tk(`emotion.${id}`) }}</span></span>
          <Slider
            :model-value="draft.weights[id] || 0"
            :label="['synth.emo.weightOf', { name: { $t: `emotion.${id}` } }]"
            :color="`var(--emo-${id})`"
            @update:model-value="setWeight(id, $event)"
          />
          <span class="emo-val num">{{ tk(["fmt.fixed2", { v: draft.weights[id] || 0 }]) }}</span>
        </div>
      </div>
      <div class="strength-row">
        <div class="strength">
          <span class="strength-label"><span>{{ tk(strengthLabel("vector")) }}</span></span>
          <Slider v-model="draft.strength.vector" :label="strengthLabel('vector')" :format="pct" />
          <span class="strength-val num">{{ tk(["fmt.percent", { v: draft.strength.vector }]) }}</span>
        </div>
      </div>
      <p v-if="tooHigh" class="hint emo-tip">
        <Icon name="alert-triangle" /><span>{{ tk("synth.emo.tip.high") }}</span>
      </p>
    </div>

    <div v-else-if="draft.emoMode === 'reference'" class="emo-panel">
      <div class="field">
        <span class="field-label">{{ tk("synth.emo.refLabel") }}</span>
        <div class="voice-row">
          <VoicePicker v-model="draft.refVoice" label="synth.emo.refLabel" preview-label="synth.emo.refPreview" />
        </div>
      </div>
      <div class="strength-row">
        <div class="strength">
          <span class="strength-label"><span>{{ tk(strengthLabel("reference")) }}</span></span>
          <Slider v-model="draft.strength.reference" :label="strengthLabel('reference')" :format="pct" />
          <span class="strength-val num">{{ tk(["fmt.percent", { v: draft.strength.reference }]) }}</span>
        </div>
      </div>
    </div>

    <div v-else-if="draft.emoMode === 'text'" class="emo-panel">
      <label class="field">
        <span class="field-label">{{ tk("synth.emo.textLabel") }}</span>
        <input
          v-model="draft.emoText"
          type="text"
          class="input emo-text"
          maxlength="200"
          autocomplete="off"
          :placeholder="tk('synth.emo.textPlaceholder')"
        />
      </label>
      <div class="strength-row">
        <div class="strength">
          <span class="strength-label"><span>{{ tk(strengthLabel("text")) }}</span></span>
          <Slider v-model="draft.strength.text" :label="strengthLabel('text')" :format="pct" />
          <span class="strength-val num">{{ tk(["fmt.percent", { v: draft.strength.text }]) }}</span>
        </div>
      </div>
    </div>
  </section>
</template>
