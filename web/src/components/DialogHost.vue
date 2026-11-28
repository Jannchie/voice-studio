<script setup lang="ts">
// 显示 confirmDialog() 排进来的确认框。危险操作默认把焦点放在“取消”上，避免手快按回车误删
import { tk } from "../i18n";
import { confirms, type ConfirmRequest } from "../lib/dialog";
import Modal from "./Modal.vue";

const accepted = new Set<number>();
function finish(c: ConfirmRequest) {
  const ok = accepted.delete(c.id);
  c.resolve(ok);
}
function accept(c: ConfirmRequest, close: () => void) {
  accepted.add(c.id);
  close();
}
</script>

<template>
  <Teleport to="body">
    <Modal
      v-for="c in confirms"
      :key="c.id"
      :title="c.title"
      role="alertdialog"
      size="sm"
      :closable="false"
      @close="finish(c)"
      @closed="c.remove()"
    >
      <p v-if="c.body" class="dialog-text">{{ tk(c.body) }}</p>
      <template #footer="{ close }">
        <button type="button" class="btn" :data-autofocus="c.danger ? '' : undefined" @click="close">
          <span>{{ tk(c.cancel) }}</span>
        </button>
        <button
          type="button"
          class="btn"
          :class="c.danger ? 'btn-danger' : 'btn-primary'"
          :data-autofocus="c.danger ? undefined : ''"
          @click="accept(c, close)"
        >
          <span>{{ tk(c.confirm) }}</span>
        </button>
      </template>
    </Modal>
  </Teleport>
</template>
