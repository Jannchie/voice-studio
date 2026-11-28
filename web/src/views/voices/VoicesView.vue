<script setup lang="ts">
// 音色库：试听、添加（拖入录音并裁剪，或用文字描述生成）、删除。整个页面都能接住拖进来的文件。
import { computed, onBeforeUnmount, ref, useTemplateRef } from "vue";
import Dropzone from "../../components/Dropzone.vue";
import Icon from "../../components/Icon.vue";
import { tk } from "../../i18n";
import type { Voice } from "../../api/types";
import { confirmDialog } from "../../lib/dialog";
import { toast } from "../../lib/toast";
import { errorSpec, refreshVoices, request, state } from "../../store";
import { synthWithVoice } from "../synth/draft";
import AddVoiceDialog from "./AddVoiceDialog.vue";
import DesignVoiceDialog from "./DesignVoiceDialog.vue";
import VoiceCard from "./VoiceCard.vue";

const zone = useTemplateRef<InstanceType<typeof Dropzone>>("zone");
const list = computed(() => [...state.voices].sort((a, b) => b.created_at - a.created_at));

// ---- 添加

const adding = ref<{ key: number; file: File } | null>(null);
let seq = 0;
function openAdd(file: File | undefined) {
  if (!file) return;
  if (file.type && !/^(audio|video)\//.test(file.type) && !/\.(wav|flac|ogg|mp3|m4a|aac|opus|webm)$/i.test(file.name)) {
    toast(["voices.notAudio", { name: file.name }], { type: "error" });
    return;
  }
  adding.value = { key: ++seq, file };
}
const designing = ref(false);

// ---- 删除

async function remove(v: Voice) {
  const ok = await confirmDialog({
    title: ["voices.deleteTitle", { name: v.name }],
    body: "voices.deleteBody",
    confirm: "common.delete",
    danger: true,
  });
  if (!ok) return;
  try {
    await request(`/v1/voices/${encodeURIComponent(v.id)}`, { method: "DELETE" });
    toast(["voices.deleted", { name: v.name }], { type: "ok" });
  } catch (err) {
    toast(errorSpec(err), { type: "error" });
  }
  refreshVoices().catch(() => {});
}

// ---- 整页拖放

const veil = ref(false);
let depth = 0;
const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types || [])].includes("Files");
function onDragEnter(e: DragEvent) {
  if (!hasFiles(e)) return;
  e.preventDefault();
  depth++;
  veil.value = true;
}
function onDragOver(e: DragEvent) {
  if (hasFiles(e)) e.preventDefault();
}
function onDragLeave() {
  if (--depth <= 0) {
    depth = 0;
    veil.value = false;
  }
}
// 捕获阶段先把遮罩收起来：拖放区自己处理 drop 时会阻止冒泡
const hideVeil = () => {
  depth = 0;
  veil.value = false;
};
function onDrop(e: DragEvent) {
  if (!hasFiles(e)) return;
  e.preventDefault();
  openAdd(e.dataTransfer?.files[0]);
}
addEventListener("dragend", hideVeil);
onBeforeUnmount(() => removeEventListener("dragend", hideVeil));
</script>

<template>
  <section
    class="view"
    tabindex="-1"
    :aria-label="tk('nav.voices')"
    @dragenter="onDragEnter"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop.capture="hideVeil"
    @drop="onDrop"
  >
    <div class="page scroll">
      <div class="page-inner">
        <header class="view-head has-actions">
          <div>
            <h1>{{ tk("voices.title") }}</h1>
          </div>
          <div class="head-actions">
            <button v-if="state.designers.length" type="button" class="btn" @click="designing = true">
              <Icon name="sparkle" /><span>{{ tk("design.open") }}</span>
            </button>
            <button type="button" class="btn btn-primary add-btn" @click="zone?.open()">
              <Icon name="plus" /><span>{{ tk("voices.add") }}</span>
            </button>
          </div>
        </header>
        <div class="voice-grid" :class="{ 'is-empty': state.voices.length === 0 }">
          <Dropzone ref="zone" class="voice-drop" title="dropzone.title" sub="voices.drop.sub" @file="openAdd" />
          <VoiceCard
            v-for="v in list"
            :key="`${v.id}|${v.created_at}`"
            :voice="v"
            @use="synthWithVoice(v.id)"
            @delete="remove(v)"
          />
        </div>
      </div>
    </div>
    <div v-if="veil" class="drop-veil">
      <div><Icon name="upload" /><strong>{{ tk("voices.veil.title") }}</strong></div>
    </div>
    <Teleport to="body">
      <AddVoiceDialog v-if="adding" :key="adding.key" :file="adding.file" @closed="adding = null" />
      <DesignVoiceDialog v-if="designing" @closed="designing = false" />
    </Teleport>
  </section>
</template>
