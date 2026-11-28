<script setup lang="ts">
// 一条生成记录：正文（超过三行可展开）、播放器、标签、统计和操作。
import { computed, onMounted, ref, useTemplateRef } from "vue";
import Icon from "../../components/Icon.vue";
import Player from "../../components/Player.vue";
import { th, tk, type Spec } from "../../i18n";
import { PRESETS, sameWeights, scriptLang, voiceName, type Take } from "../../store";
import { textLang } from "./lang";

const props = defineProps<{ item: Take; play: { autoplay: boolean; startAt: number } | null; fresh: boolean }>();
const emit = defineEmits<{ delete: []; reuse: []; rerun: []; seed: [] }>();

const textEl = useTemplateRef<HTMLParagraphElement>("text");
const player = useTemplateRef<InstanceType<typeof Player>>("player");
const expanded = ref(false);
const overflow = ref(false);

const b = props.item.body;
const lang = textLang(b.text, b.language);
const voice = computed(() => voiceName(b.voice));

// 一条记录的语气，写成 i18n 规格
const emotion = computed<Spec>(() => {
  const e = b.emotion;
  if (!e) return "take.emo.default";
  if (e.type === "vector") {
    const preset = PRESETS.find((p) => sameWeights(p.weights, e.weights));
    if (preset) return `preset.${preset.id}`;
    const top = Object.entries(e.weights)
      .filter(([, w]) => w > 0)
      .sort((x, y) => y[1] - x[1])
      .slice(0, 2);
    if (!top.length) return "take.emo.default";
    const [first, second] = top;
    return second
      ? [
          "take.emo.two",
          { a: { $t: `emotion.${first[0]}` }, wa: first[1], b: { $t: `emotion.${second[0]}` }, wb: second[1] },
        ]
      : ["take.emo.one", { a: { $t: `emotion.${first[0]}` }, wa: first[1] }];
  }
  if (e.type === "reference") return ["take.emo.reference", { name: voiceName(e.voice) }];
  return e.text ? ["take.emo.text", { text: e.text }] : "take.emo.auto";
});

const stats = computed<{ spec: Spec; tip?: Spec }[]>(() => {
  const it = props.item;
  return it.stream
    ? [
        { spec: ["take.duration", { s: it.duration }] },
        { spec: ["take.firstChunk", { s: it.firstChunk }] },
        { spec: ["take.wall", { s: it.wall }] },
      ]
    : [
        { spec: ["take.duration", { s: it.duration }] },
        { spec: ["take.elapsed", { s: it.elapsed }] },
        { spec: ["take.rtf", { v: it.rtf }], tip: "take.rtfTip" },
      ];
});

function download() {
  const it = props.item;
  const d = new Date(it.createdAt);
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const a = document.createElement("a");
  a.href = player.value?.url || URL.createObjectURL(it.blob);
  a.download = `${it.body.voice}_${stamp}.${it.ext}`;
  document.body.append(a);
  a.click();
  a.remove();
}

onMounted(() => {
  requestAnimationFrame(() => {
    const el = textEl.value;
    if (el && el.scrollHeight > el.clientHeight + 2) overflow.value = true;
  });
});
</script>

<template>
  <article class="take" :class="{ 'is-new': fresh, 'is-expanded': expanded }">
    <div class="take-top">
      <p ref="text" class="take-text" :lang="lang ?? undefined">{{ b.text }}</p>
      <button
        type="button"
        class="icon-btn take-del"
        :aria-label="tk('history.delete')"
        :data-tip="tk('common.delete')"
        @click="emit('delete')"
      >
        <Icon name="x" />
      </button>
    </div>
    <button v-if="overflow" type="button" class="take-more" @click="expanded = !expanded">
      {{ tk(expanded ? "history.collapse" : "history.expand") }}
    </button>
    <Player
      ref="player"
      :source="item.blob"
      :autoplay="!!play?.autoplay"
      :start-at="play?.startAt || 0"
      :lazy="!play"
      label="player.result"
    />
    <div class="take-tags">
      <span class="tag"><Icon name="mic" /><span :lang="scriptLang(voice) ?? undefined">{{ voice }}</span></span>
      <span class="tag">{{ tk(emotion) }}</span>
      <button
        v-if="b.seed != null"
        type="button"
        class="tag tag-btn"
        :aria-label="tk(['history.pinSeedAria', { seed: b.seed }])"
        :data-tip="tk('history.pinSeed')"
        @click="emit('seed')"
      >
        <Icon name="lock" /><span class="num">{{ b.seed }}</span>
      </button>
      <span v-if="item.stream" class="tag">{{ tk(["history.engineStream", { engine: item.engine }]) }}</span>
      <span v-else class="tag">{{ item.engine }}</span>
    </div>
    <div class="take-stats num">
      <span
        v-for="(s, i) in stats"
        :key="i"
        :data-tip="s.tip ? tk(s.tip) : undefined"
        :tabindex="s.tip ? 0 : undefined"
        v-html="th(s.spec)"
      ></span>
      <span class="take-clock">{{ tk(["fmt.when", { at: item.createdAt }]) }}</span>
    </div>
    <div class="take-actions">
      <button type="button" class="btn btn-sm" :data-tip="tk('history.reuseTip')" @click="emit('reuse')">
        <Icon name="sliders" /><span>{{ tk("history.reuse") }}</span>
      </button>
      <button type="button" class="btn btn-sm" :data-tip="tk('history.rerunTip')" @click="emit('rerun')">
        <Icon name="refresh" /><span>{{ tk("history.rerun") }}</span>
      </button>
      <span class="spacer"></span>
      <button type="button" class="btn btn-sm" @click="download">
        <Icon name="download" /><span>{{ tk("history.download") }}</span>
      </button>
    </div>
  </article>
</template>
