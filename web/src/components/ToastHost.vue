<script setup lang="ts">
import { toasts } from "../lib/toast";
import Toast from "./Toast.vue";
</script>

<template>
  <Teleport to="body">
    <div class="toasts" role="status" aria-live="polite">
      <Toast v-for="item in toasts" :key="item.id" :item="item" />
    </div>
  </Teleport>
</template>
