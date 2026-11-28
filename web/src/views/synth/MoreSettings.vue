<script setup lang="ts">
// 更多设置：语言、随机种子、文件格式、流式、自动播放，以及引擎专有参数。
// 引擎专有参数的类型、默认值、范围、步长和多语言说明都由服务端给出（capabilities.options），这里照着渲染；
// 草稿里只记改过的值，和默认值相同就不记、不发送。
import { computed } from "vue";
import Disclosure from "../../components/Disclosure.vue";
import Icon from "../../components/Icon.vue";
import NumberField from "../../components/NumberField.vue";
import Segmented from "../../components/Segmented.vue";
import Select from "../../components/Select.vue";
import Toggle from "../../components/Toggle.vue";
import type { SegOption, SelectOption } from "../../components/types";
import { tk, type Spec } from "../../i18n";
import type { Engine, OptionSpec } from "../../api/types";
import { sortLanguages } from "../../store";
import { decimalsOf } from "../../lib/util";
import { draft, type OptionValue } from "./draft";
import { MAX_SEED, randomSeed } from "./seed";

const props = defineProps<{ engine: Engine | null }>();
const caps = computed(() => props.engine?.capabilities ?? null);

const languages = computed(() => caps.value?.languages ?? []);
const langOptions = computed<SelectOption[]>(() => [
  { value: "auto", i18n: "synth.lang.auto" },
  ...sortLanguages(languages.value).map((l) => ({ value: l, i18n: ["fmt.lang", { code: l }] as const, hint: l })),
]);

const seedOptions: SegOption[] = [
  { value: "random", i18n: "synth.seed.random" },
  { value: "fixed", i18n: "synth.seed.fixed" },
];
function setSeedMode(v: string) {
  draft.seedMode = v as "random" | "fixed";
  if (v === "fixed" && draft.seed == null) draft.seed = randomSeed();
}

const canStream = computed(() => !!caps.value?.streaming);
const streamOn = computed(() => canStream.value && draft.stream);
const formatOptions = computed<SegOption[]>(() => [
  { value: "wav", label: "WAV" },
  { value: "flac", label: "FLAC", disabled: streamOn.value, tip: streamOn.value ? "synth.format.streamTip" : null },
]);

// ---- 引擎专有参数

const specs = computed<Record<string, OptionSpec>>(() => caps.value?.options ?? {});
const values = computed(() => (props.engine ? (draft.options[props.engine.name] ?? {}) : {}));
const changed = computed(() => Object.keys(values.value).length);

function setOption(name: string, spec: OptionSpec, v: OptionValue | null) {
  const eng = props.engine;
  if (!eng) return;
  const vals = (draft.options[eng.name] ??= {});
  if (v == null || v === spec.default) delete vals[name];
  else vals[name] = v;
}
function resetOptions() {
  if (props.engine) draft.options[props.engine.name] = {};
}
// 数字：空着就是默认值（占位文字显示它），步长没给时整数按 1、小数按 0.1
const stepOf = (spec: OptionSpec) => spec.step ?? (spec.type === "int" ? 1 : 0.1);
const decimalsOfSpec = (spec: OptionSpec) => (spec.type === "int" ? 0 : decimalsOf(stepOf(spec)));

const summary = computed<Spec[]>(() => {
  const c = caps.value;
  if (!c) return [];
  const parts: Spec[] = [];
  if (languages.value.length)
    parts.push(draft.language === "auto" ? "synth.sum.langAuto" : ["fmt.lang", { code: draft.language }]);
  if (c.seed) parts.push(draft.seedMode === "fixed" ? "synth.sum.seedFixed" : "synth.sum.seedRandom");
  parts.push(c.streaming && draft.stream ? "synth.sum.stream" : ["fmt.raw", { v: draft.format.toUpperCase() }]);
  if (changed.value) parts.push(["synth.sum.opts", { n: changed.value }]);
  return parts;
});
</script>

<template>
  <Disclosure v-model:open="draft.moreOpen" class="card card-flush" title="synth.more.title" :summary="summary">
    <div class="settings">
      <div v-if="languages.length" class="setting" data-row="language">
        <div class="setting-text"><span>{{ tk("synth.lang.label") }}</span></div>
        <div class="setting-ctl">
          <Select v-model="draft.language" :options="langOptions" label="synth.lang.label" size="sm" />
        </div>
      </div>

      <div v-if="caps?.seed" class="setting" data-row="seed">
        <div class="setting-text"><span>{{ tk("synth.seed.label") }}</span></div>
        <div class="setting-ctl seed-ctl">
          <Segmented
            :model-value="draft.seedMode"
            :options="seedOptions"
            label="synth.seed.label"
            size="sm"
            @update:model-value="setSeedMode"
          />
          <template v-if="draft.seedMode === 'fixed'">
            <NumberField
              v-model="draft.seed"
              class="seed-field"
              label="synth.seed.value"
              :min="0"
              :max="MAX_SEED"
              :step="1"
            />
            <button
              type="button"
              class="icon-btn"
              :aria-label="tk('synth.seed.reroll')"
              :data-tip="tk('synth.seed.reroll')"
              @click="draft.seed = randomSeed()"
            >
              <Icon name="dices" />
            </button>
          </template>
        </div>
      </div>

      <div class="setting" data-row="format">
        <div class="setting-text"><span>{{ tk("synth.format.label") }}</span></div>
        <div class="setting-ctl">
          <Segmented
            :model-value="streamOn ? 'wav' : draft.format"
            :options="formatOptions"
            label="synth.format.label"
            size="sm"
            @update:model-value="draft.format = $event as 'wav' | 'flac'"
          />
        </div>
      </div>

      <div class="setting" data-row="stream">
        <div class="setting-text">
          <span>{{ tk("synth.stream.label") }}</span>
          <small v-if="!canStream" class="stream-hint">{{ tk("synth.stream.unsupported") }}</small>
        </div>
        <div class="setting-ctl">
          <Toggle
            :model-value="streamOn"
            label="synth.stream.label"
            bare
            :disabled="!canStream"
            @update:model-value="draft.stream = $event"
          />
        </div>
      </div>

      <div v-if="!streamOn" class="setting" data-row="autoplay">
        <div class="setting-text"><span>{{ tk("synth.autoplay.label") }}</span></div>
        <div class="setting-ctl">
          <Toggle v-model="draft.autoplay" label="synth.autoplay.label" bare />
        </div>
      </div>

      <div data-slot="opts">
        <Disclosure
          v-if="Object.keys(specs).length"
          v-model:open="draft.optsOpen"
          class="disclosure-sub"
          title="synth.opts.title"
          :summary="[changed ? ['synth.opts.changed', { n: changed }] : 'synth.opts.default']"
        >
          <div class="opts">
            <div v-for="(spec, name) in specs" :key="`${engine?.name}|${name}`" class="setting opt">
              <div class="setting-text">
                <code class="mono">{{ name }}</code>
                <small>{{ tk(["fmt.raw", { v: { $l: spec.description } }]) }}</small>
              </div>
              <div class="setting-ctl">
                <Toggle
                  v-if="spec.type === 'bool'"
                  :model-value="(values[name] ?? spec.default) as boolean"
                  :label="['fmt.raw', { v: name }]"
                  bare
                  @update:model-value="setOption(name, spec, $event)"
                />
                <NumberField
                  v-else
                  :model-value="(values[name] as number | undefined) ?? null"
                  :label="['fmt.raw', { v: name }]"
                  allow-empty
                  :placeholder="(spec.default as number).toFixed(decimalsOfSpec(spec))"
                  :base="spec.default as number"
                  :min="spec.min ?? -Infinity"
                  :max="spec.max ?? Infinity"
                  :step="stepOf(spec)"
                  :decimals="decimalsOfSpec(spec)"
                  @update:model-value="setOption(name, spec, $event)"
                />
              </div>
            </div>
            <button v-if="changed" type="button" class="btn btn-ghost btn-sm opts-reset" @click="resetOptions">
              {{ tk("synth.opts.reset") }}
            </button>
          </div>
        </Disclosure>
      </div>
    </div>
  </Disclosure>
</template>
