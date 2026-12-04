// The "More …" menu of the title bar: what a page offers beside its one next step and its main
// button, as bacnetio's (web/points.js, moreMenu) puts it. The page hands in its entries.

import { t } from "./i18n.js";

/** The button and, while it is open, the menu with these entries. */
export function moreHtml(state, entries) {
  const open = state.menu === "more";
  const menu = open ? `<div class="menu end exports" role="menu">${entries}</div>` : "";
  return `<span class="menu-host"><button type="button" id="more-menu" class="quiet" data-act="more-menu" aria-haspopup="menu" aria-expanded="${open}">${t("more")}</button>${menu}</span>`;
}

/** A line between groups of entries. */
export const MORE_SEPARATOR = '<hr role="separator">';
