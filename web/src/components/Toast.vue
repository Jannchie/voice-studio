<script setup lang="ts">
// 一条提示：错误停 6 秒，其余 3.2 秒；指针停在上面时不收起
import { onBeforeUnmount, onMounted } from "vue";
import { tk } from "../i18n";
import { dismissToast, type ToastItem } from "../lib/toast";
import Icon from "./Icon.vue";

const props = defineProps<{ item: ToastItem }>();
let timer = 0;
const remove = () => {
  clearTimeout(timer);
  dismissToast(props.item.id);
};
const arm = () => {
  timer = window.setTimeout(remove, props.item.type === "error" ? 6000 : 3200);
};
const hold = () => clearTimeout(timer);
const run = () => {
  props.item.action?.run();
  remove();
};
onMounted(arm);
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <div
    class="toast"
    :class="[`toast-${item.type}`, { 'is-leaving': item.leaving }]"
    @pointerenter="hold"
    @pointerleave="arm"
  >
    <Icon :name="item.type === 'error' ? 'alert-triangle' : item.type === 'ok' ? 'check' : 'info'" />
    <span class="toast-text">{{ tk(item.message) }}</span>
    <button v-if="item.action" type="button" class="toast-action" @click="run">{{ tk(item.action.label) }}</button>
    <button type="button" class="icon-btn toast-close" :aria-label="tk('toast.close')" @click="remove">
      <Icon name="x" />
    </button>
  </div>
</template>
