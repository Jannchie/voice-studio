<script setup lang="ts">
// 引擎：状态、能力、加载 / 卸载、选择本次使用的引擎。
import { reactive } from "vue";
import Icon from "../../components/Icon.vue";
import { tk } from "../../i18n";
import type { Engine } from "../../api/types";
import { confirmDialog } from "../../lib/dialog";
import { goto } from "../../lib/route";
import { toast } from "../../lib/toast";
import { errorArg, refreshEngines, request, setEngine, state } from "../../store";
import EngineCard from "./EngineCard.vue";

const pending = reactive(new Map<string, "load" | "unload">());
const openDetails = reactive(new Set<string>());

async function act(name: string, kind: "load" | "unload") {
  if (pending.has(name)) return;
  pending.set(name, kind);
  try {
    await request(`/v1/engines/${encodeURIComponent(name)}/${kind}`, { method: "POST" });
    toast([kind === "load" ? "engine.loaded" : "engine.unloaded", { name }], { type: "ok" });
  } catch (err) {
    toast([kind === "load" ? "engine.loadFailed" : "engine.unloadFailed", { msg: errorArg(err) }], { type: "error" });
  } finally {
    await refreshEngines().catch(() => {});
    pending.delete(name);
  }
}

async function power(e: Engine) {
  if (!e.loaded) return act(e.name, "load");
  const ok = await confirmDialog({
    title: ["engine.unloadTitle", { name: e.name }],
    body: e.queue > 0 ? "engine.unloadBodyBusy" : "engine.unloadBody",
    confirm: "engine.unload",
  });
  if (ok) act(e.name, "unload");
}

function use(name: string) {
  setEngine(name);
  toast(["engine.nowUsing", { name }], { type: "ok" });
}

function toggleDetails(name: string, open: boolean) {
  if (open) openDetails.add(name);
  else openDetails.delete(name);
}
</script>

<template>
  <section class="view" tabindex="-1" :aria-label="tk('nav.engines')">
    <div class="page scroll">
      <div class="page-inner">
        <header class="view-head">
          <h1>{{ tk("engines.title") }}</h1>
        </header>
        <div v-if="!state.online" class="offline alert alert-error" role="alert">
          <Icon name="alert-triangle" /><span class="alert-text">{{ tk("engines.offline") }}</span>
        </div>
        <div class="engine-list">
          <div v-if="!state.engines.length" class="empty">
            <h3>{{ tk(state.online ? "engines.empty.none" : "engines.empty.offline") }}</h3>
          </div>
          <EngineCard
            v-for="e in state.engines"
            :key="e.name"
            :engine="e"
            :doing="pending.get(e.name)"
            :details-open="openDetails.has(e.name)"
            @power="power(e)"
            @use="use(e.name)"
            @go="goto('synth')"
            @update:details-open="toggleDetails(e.name, $event)"
          />
        </div>
      </div>
    </div>
  </section>
</template>
