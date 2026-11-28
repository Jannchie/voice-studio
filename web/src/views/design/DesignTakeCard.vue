<script setup lang="ts">
// 一段设计结果：描述、试读文本、播放器、种子和耗时，以及“保存为音色”。
import Icon from "../../components/Icon.vue";
import Player from "../../components/Player.vue";
import { th, tk } from "../../i18n";
import { scriptLang } from "../../store";
import type { DesignTake } from "./design";

defineProps<{ take: DesignTake; autoplay: boolean }>();
const emit = defineEmits<{ save: []; reuse: []; delete: [] }>();
const lang = (s: string) => scriptLang(s) ?? undefined;
</script>

<template>
  <article class="take">
    <div class="take-top">
      <p class="take-text" :lang="lang(take.instruct)">{{ take.instruct }}</p>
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
    <Player :source="take.blob" :autoplay="autoplay" label="player.result" />
    <div class="take-tags">
      <span class="tag" :lang="lang(take.text)">{{ take.text }}</span>
      <span class="tag"><Icon name="lock" /><span class="num">{{ take.seed }}</span></span>
      <span class="tag">{{ take.designer }}</span>
    </div>
    <div class="take-stats num">
      <span v-html="th(['take.duration', { s: take.duration }])"></span>
      <span v-html="th(['take.elapsed', { s: take.elapsed }])"></span>
      <span class="take-clock">{{ tk(["fmt.when", { at: take.createdAt }]) }}</span>
    </div>
    <div class="take-actions">
      <button type="button" class="btn btn-sm" @click="emit('reuse')">
        <Icon name="sliders" /><span>{{ tk("design.reuse") }}</span>
      </button>
      <span class="spacer"></span>
      <button type="button" class="btn btn-sm btn-primary" @click="emit('save')">
        <Icon name="plus" /><span>{{ tk("design.saveAsVoice") }}</span>
      </button>
    </div>
  </article>
</template>
