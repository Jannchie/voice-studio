// 浮层的全局协调：同一时间只开一个下拉菜单；对话框按 Esc 时先让菜单自己关。

export interface OpenMenu {
  close(): void;
  contains(node: Node): boolean;
  menuContains(node: Node): boolean;
}

let openMenu: OpenMenu | null = null;

export const isMenuOpen = () => openMenu !== null;

export function setOpenMenu(menu: OpenMenu | null) {
  if (openMenu && openMenu !== menu) openMenu.close();
  openMenu = menu;
}
export function clearOpenMenu(menu: OpenMenu) {
  if (openMenu === menu) openMenu = null;
}

document.addEventListener(
  "pointerdown",
  (e) => {
    if (openMenu && !openMenu.contains(e.target as Node)) openMenu.close();
  },
  true,
);
addEventListener("resize", () => openMenu?.close());
document.addEventListener(
  "scroll",
  (e) => {
    if (openMenu && !openMenu.menuContains(e.target as Node)) openMenu.close();
  },
  true,
);
