// The rows chosen in a list, as the views draw them. A list is named: points (a device's points),
// devices (the device list), profile-points (the editor of a profile), registers (the explorer) and
// watch (the watch list, a row's id `key|point`).
// A row of such a list carries `data-id`, its list's `.rows` carries `data-list`; the choosing
// itself is in selection-actions.js.

import { h } from "./html.js";
import { t } from "./i18n.js";

/** The one row the details show, for the lists where one chosen row has its own details. */
const SINGLE = {
  points: (state) => state.selectedPoint,
  "profile-points": (state) => state.pointIndex,
  registers: (state) => state.explorer.row,
  devices: () => null,
  watch: () => null,
};

/** The lists where a plain click on a row opens it instead of choosing it. */
export const LEADING_AWAY = ["devices", "watch"];

/** The ids of the chosen rows of a list, as text. */
export function chosenIds(state, list) {
  const several = state.choice[list]?.chosen ?? [];
  // the devices and the watch list lead away when a row is clicked, so only several are chosen there
  if (several.length > 1 || LEADING_AWAY.includes(list)) return several;
  const one = SINGLE[list](state);
  return one === null || one === undefined ? [] : [String(one)];
}

export const isChosen = (state, list, id) => chosenIds(state, list).includes(String(id));

/** The attributes that make a `.rows` the keyboard's and the mouse's list. */
export const listAttributes = (list) => `id="list-${list}" data-list="${list}" tabindex="0" aria-multiselectable="true"`;

/** The class of a list while its tick boxes are on. */
export const pickingClass = (state) => (state.selecting ? " picking" : "");

/** The tick box in front of a row's first cell while choosing several without Ctrl and Shift. */
export function pickBox(state, list, id, name) {
  if (!state.selecting) return "";
  return `<input type="checkbox" class="pick" tabindex="-1" aria-label="${h(t("sel.pick", { name }))}"${isChosen(state, list, id) ? " checked" : ""}>`;
}
