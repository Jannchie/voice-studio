<script setup lang="ts">
// 一个引擎：状态、能力、参数说明和运行信息、加载 / 卸载、选为本次使用的引擎。
// 音色设计模型也用这张卡片，只是没有语气控制、流式播放和“选为本次使用”。
// 参数名、运行信息来自服务端，原样显示；参数说明是多语言的，按界面语言挑。
import { computed } from "vue";
import Disclosure from "../../components/Disclosure.vue";
import Icon from "../../components/Icon.vue";
import { tk, type Spec } from "../../i18n";
import type { Designer, Engine } from "../../api/types";
import { EMOTION_MODES, sortLanguages, state } from "../../store";

const props = defineProps<{ engine: Engine | Designer; doing: "load" | "unload" | undefined; detailsOpen: boolean }>();
const emit = defineEmits<{ power: []; use: []; go: []; "update:detailsOpen": [open: boolean] }>();

const caps = computed(() => props.engine.capabilities);
// 只有合成引擎才有的能力；设计模型为 null
const synthCaps = computed(() => ("emotion_modes" in caps.value ? caps.value : null));
const current = computed(() => !!synthCaps.value && props.engine.name === state.engine);
const isDefault = computed(() => !!synthCaps.value && props.engine.name === state.serverDefault);

const status = computed<[string, Spec]>(() => {
  const e = props.engine;
  if (props.doing === "load") return ["is-busy", "engine.status.loading"];
  if (props.doing === "unload") return ["is-busy", "engine.status.unloading"];
  if (e.queue > 1) return ["is-busy", ["engine.status.queued", { n: e.queue }]];
  if (e.queue > 0) return ["is-busy", "engine.status.working"];
  return e.loaded ? ["is-on", "engine.status.ready"] : ["", "engine.status.unloaded"];
});

const sub = computed<{ text?: string; spec?: Spec }>(() => {
  const e = props.engine;
  const text = [e.info?.model, e.info?.device].filter(Boolean).join(" · ");
  if (text) return { text };
  return e.adapter === "fake" ? { spec: "engine.fakeDesc" } : { text: e.adapter };
});

const options = computed(() => Object.entries(caps.value.options || {}));
const info = computed(() => Object.entries(props.engine.info || {}).filter(([, v]) => v != null && v !== ""));
</script>

<template>
  <article class="engine-card" :class="{ 'is-current': current }">
    <header class="engine-head">
      <div class="engine-title">
        <h2>{{ engine.name }}</h2>
        <p>{{ sub.spec ? tk(sub.spec) : sub.text }}</p>
      </div>
      <span class="status" :class="status[0]"
        ><i class="dot" :class="status[0]"></i><span>{{ tk(status[1]) }}</span></span
      >
    </header>
    <div v-if="current || isDefault" class="engine-badges">
      <span v-if="current" class="badge badge-accent"
        ><Icon name="check" /><span>{{ tk("engine.badge.current") }}</span></span
      >
      <span v-if="isDefault" class="badge">{{ tk("engine.badge.default") }}</span>
    </div>
    <dl class="caps">
      <div>
        <dt>{{ tk("engine.cap.languages") }}</dt>
        <dd>
          <template v-if="caps.languages.length">
            <span v-for="l in sortLanguages(caps.languages)" :key="l" class="tag">{{
              tk(["fmt.lang", { code: l }])
            }}</span>
          </template>
          <span v-else class="tag">{{ tk("engine.anyLanguage") }}</span>
        </dd>
      </div>
      <div v-if="synthCaps">
        <dt>{{ tk("engine.cap.emotion") }}</dt>
        <dd>
          <span
            v-for="m in EMOTION_MODES"
            :key="m"
            class="tag"
            :class="{ 'is-off': !synthCaps.emotion_modes.includes(m) }"
          >
            {{ tk(`mode.${m}`) }}
          </span>
        </dd>
      </div>
      <div>
        <dt>{{ tk("engine.cap.other") }}</dt>
        <dd>
          <span v-if="synthCaps" class="tag" :class="{ 'is-off': !synthCaps.streaming }">{{
            tk("engine.cap.streaming")
          }}</span>
          <span class="tag" :class="{ 'is-off': !caps.seed }">{{ tk("engine.cap.seed") }}</span>
        </dd>
      </div>
    </dl>
    <Disclosure
      v-if="options.length || info.length"
      class="disclosure-sub"
      title="engine.details"
      :summary="options.length ? [['engine.optionCount', { n: options.length }]] : []"
      :open="detailsOpen"
      @update:open="emit('update:detailsOpen', $event)"
    >
      <div class="engine-details">
        <template v-if="options.length">
          <h3>{{ tk("engine.options") }}</h3>
          <dl class="kvs">
            <div v-for="[k, spec] in options" :key="k" class="kv">
              <dt><code class="mono">{{ k }}</code></dt>
              <dd>{{ tk(["fmt.raw", { v: { $l: spec.description } }]) }}</dd>
            </div>
          </dl>
        </template>
        <template v-if="info.length">
          <h3>{{ tk("engine.info") }}</h3>
          <dl class="kvs">
            <div v-for="[k, v] in info" :key="k" class="kv">
              <dt><code class="mono">{{ k }}</code></dt>
              <dd class="mono break">{{ v }}</dd>
            </div>
          </dl>
        </template>
      </div>
    </Disclosure>
    <footer class="engine-foot">
      <!-- 同一个按钮元素换内容，加载状态变化时键盘焦点不会丢 -->
      <button
        type="button"
        class="btn btn-sm"
        :aria-disabled="doing ? 'true' : undefined"
        @click="!doing && emit('power')"
      >
        <template v-if="doing">
          <span class="spinner"></span><span>{{ tk(doing === "load" ? "engine.loading" : "engine.unloading") }}</span>
        </template>
        <template v-else-if="engine.loaded"><Icon name="power" /><span>{{ tk("engine.unload") }}</span></template>
        <template v-else><Icon name="zap" /><span>{{ tk("engine.load") }}</span></template>
      </button>
      <span class="spacer"></span>
      <button
        v-if="synthCaps"
        type="button"
        class="btn btn-sm"
        :class="{ 'btn-primary': current }"
        @click="current ? emit('go') : emit('use')"
      >
        <template v-if="current"><span>{{ tk("engine.go") }}</span><Icon name="arrow-right" /></template>
        <template v-else>{{ tk("engine.use") }}</template>
      </button>
    </footer>
  </article>
</template>
