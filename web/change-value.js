// *Change value …* of the one row chosen, from F2 and the context menu: a writable point in the
// point list, a holding register or coil in the explorer. It opens the same question behind the
// session unlock as the button in the details; it never writes by itself.

import { actions } from "./actions.js";
import { chosenIds } from "./choice.js";
import { currentList } from "./selection-actions.js";
import { state } from "./store.js";

const WRITABLE_AREAS = ["holding_register", "coil"];

/** Whether the list on screen has exactly one row chosen that can be written. */
export function canChangeValue() {
  const list = currentList();
  const ids = list ? chosenIds(state, list) : [];
  if (ids.length !== 1) return false;
  if (list === "points") return Boolean(state.readings[state.selected]?.points.find((point) => point.name === ids[0])?.writable);
  return list === "registers" && WRITABLE_AREAS.includes(state.explorer.area);
}

export function changeValue() {
  if (!canChangeValue()) return;
  return actions[currentList() === "points" ? "ask-write" : "ask-raw-write"]();
}
