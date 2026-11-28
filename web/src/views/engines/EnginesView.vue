<script setup lang="ts">
// 引擎：状态、能力、加载 / 卸载、选择本次使用的引擎；下面另列音色设计模型。
import { reactive } from "vue";
import Icon from "../../components/Icon.vue";
import { tk } from "../../i18n";
import type { Designer, Engine } from "../../api/types";
import { confirmDialog } from "../../lib/dialog";
import { goto } from "../../lib/route";
import { toast } from "../../lib/toast";
import { errorArg, refreshEngines, request, setEngine, state } from "../../store";
import EngineCard from "./EngineCard.vue";

// 引擎和设计模型可能同名，按“接口前缀/名字”区分
type Kind = "engines" | "designers";
const pending = reactive(new Map<string, "load" | "unload">());
const openDetails = reactive(new Set<string>());

async function act(group: Kind, name: string, kind: "load" | "unload") {
  const key = `${group}/${name}`;
  if (pending.has(key)) return;
  pending.set(key, kind);
  try {
    await request(`/v1/${group}/${encodeURIComponent(name)}/${kind}`, { method: "POST" });
    toast([kind === "load" ? "engine.loaded" : "engine.unloaded", { name }], { type: "ok" });
  } catch (err) {
    toast([kind === "load" ? "engine.loadFailed" : "engine.unloadFailed", { msg: errorArg(err) }], { type: "error" });
  } finally {
    await refreshEngines().catch(() => {});
    pending.delete(key);
  }
}

async function power(group: Kind, e: Engine | Designer) {
  if (!e.loaded) return act(group, e.name, "load");
  const ok = await confirmDialog({
    title: ["engine.unloadTitle", { name: e.name }],
    body: e.queue > 0 ? "engine.unloadBodyBusy" : "engine.unloadBody",
    confirm: "engine.unload",
  });
  if (ok) act(group, e.name, "unload");
}

function use(name: string) {
  setEngine(name);
  toast(["engine.nowUsing", { name }], { type: "ok" });
}

function toggleDetails(key: string, open: boolean) {
  if (open) openDetails.add(key);
  else openDetails.delete(key);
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
            :doing="pending.get(`engines/${e.name}`)"
            :details-open="openDetails.has(`engines/${e.name}`)"
            @power="power('engines', e)"
            @use="use(e.name)"
            @go="goto('synth')"
            @update:details-open="toggleDetails(`engines/${e.name}`, $event)"
          />
        </div>
        <template v-if="state.designers.length">
          <h2 class="engines-section">{{ tk("engines.designers") }}</h2>
          <div class="engine-list">
            <EngineCard
              v-for="d in state.designers"
              :key="d.name"
              :engine="d"
              :doing="pending.get(`designers/${d.name}`)"
              :details-open="openDetails.has(`designers/${d.name}`)"
              @power="power('designers', d)"
              @update:details-open="toggleDetails(`designers/${d.name}`, $event)"
            />
          </div>
        </template>
      </div>
    </div>
  </section>
</template>
