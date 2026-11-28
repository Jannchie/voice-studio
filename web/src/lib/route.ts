// 路由：用 location.hash（#/synth、#/voices、#/design、#/engines）。标题在词典里：nav.<route>

import { ref } from "vue";

export const ROUTES = ["synth", "voices", "design", "engines"] as const;
export type Route = (typeof ROUTES)[number];

const routeOf = (): Route => {
  const r = location.hash.replace(/^#\/?/, "");
  return (ROUTES as readonly string[]).includes(r) ? (r as Route) : "synth";
};

export const route = ref<Route>(routeOf());
addEventListener("hashchange", () => {
  route.value = routeOf();
});

// 同步改 route（不等 hashchange），好让调用方紧接着在新页面上操作焦点
export function goto(r: Route) {
  route.value = r;
  if (routeOf() !== r) location.hash = `#/${r}`;
}
