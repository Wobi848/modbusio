// Copied from bacnetio (web/context-menu.js), adapted: the menu is drawn with the dialogs (app.js) and
// placed by store.js after each drawing.
// The context menu of rows, groups, tree nodes and devices: how it looks and where it stands. What
// it holds and does is in context-actions.js; the state in `state.contextMenu`.

import { h } from "./html.js";
import { t } from "./i18n.js";

/** Room kept between the menu and the window's edges. */
const EDGE = 8;

/** A line between two groups of entries. */
export const SEPARATOR = "-";

/**
 * The open menu as HTML: `{ x, y, items }`, each item `{ label, hint, run, disabled, checked }` or
 * SEPARATOR. `disabled` and `checked` are asked at every drawing, so an entry follows the state
 * (a point's details arriving). An entry that switches something on or off says so with a tick.
 */
export function contextMenuHtml(state) {
  const menu = state.contextMenu;
  if (!menu) return "";
  const entries = menu.items.map((item, index) => {
    if (item === SEPARATOR) return "<hr>";
    const checked = item.checked?.();
    const role = checked === undefined ? "menuitem" : "menuitemcheckbox";
    const state = checked === undefined ? "" : ` aria-checked="${checked}"`;
    // the empty cell keeps the labels of all entries in one column
    const tick = `<span class="tick" aria-hidden="true">${checked ? "✓" : ""}</span>`;
    return `<button type="button" class="plain" id="ctx-${index}" role="${role}"${state} data-ctx="${index}"${item.disabled?.() ? " disabled" : ""}>${tick}<span>${h(item.label)}</span><kbd>${h(item.hint ?? "")}</kbd></button>`;
  }).join("");
  return `<div class="context-menu" role="menu" aria-label="${t("ctx.label")}" style="left:${menu.x}px;top:${menu.y}px">${entries}</div>`;
}

/** Moves the menu inside the window when it would reach past an edge. */
export function placeContextMenu() {
  const menu = document.querySelector(".context-menu");
  if (!menu) return;
  const left = Math.min(parseFloat(menu.style.left), window.innerWidth - menu.offsetWidth - EDGE);
  const top = Math.min(parseFloat(menu.style.top), window.innerHeight - menu.offsetHeight - EDGE);
  menu.style.left = `${Math.max(EDGE, left)}px`;
  menu.style.top = `${Math.max(EDGE, top)}px`;
}
