<script setup lang="ts">
import Icon from "../../components/Icon.vue";
import Player from "../../components/Player.vue";
import { tk } from "../../i18n";
import type { Voice } from "../../api/types";
import { scriptLang, voiceAudioUrl } from "../../store";

defineProps<{ voice: Voice }>();
const emit = defineEmits<{ use: []; delete: [] }>();

const hueOf = (s: string) => {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.codePointAt(0)!) % 360;
  return h;
};
// 名字、备注这类用户内容：有假名就标成日语，其余跟界面走
const contentLang = (text: string) => scriptLang(text) ?? undefined;
</script>

<template>
  <article class="voice-card">
    <header class="voice-head">
      <span class="avatar" :style="{ '--hue': hueOf(voice.id) }" aria-hidden="true" :lang="contentLang(voice.name)">
        {{ [...voice.name][0] || "?" }}
      </span>
      <div class="voice-title">
        <h3 :lang="contentLang(voice.name)">{{ voice.name }}</h3>
        <code class="mono">{{ voice.id }}</code>
      </div>
      <button
        type="button"
        class="icon-btn voice-del"
        :aria-label="tk(['voices.deleteAria', { name: voice.name }])"
        :data-tip="tk('common.delete')"
        @click="emit('delete')"
      >
        <Icon name="trash" />
      </button>
    </header>
    <Player :source="voiceAudioUrl(voice)" lazy :label="['voices.playerLabel', { name: voice.name }]" />
    <p v-if="voice.note" class="voice-note" :lang="contentLang(voice.note)">{{ voice.note }}</p>
    <footer class="voice-foot">
      <span class="voice-meta num">{{ tk(["voices.meta", { s: voice.duration, at: voice.created_at * 1000 }]) }}</span>
      <button type="button" class="btn btn-sm" @click="emit('use')">
        <span>{{ tk("voices.use") }}</span><Icon name="arrow-right" />
      </button>
    </footer>
  </article>
</template>
