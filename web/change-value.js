// *Change value …* of the rows chosen, from F2 and the context menu: one writable point in the
// point list, one or several holding registers or coils in the explorer, the chosen points of the
// watch list (docs/concept-change-many.md). It opens the same question behind the
// session unlock as the button in the details; it never writes by itself.

import { actions } from "./actions.js";
import { chosenIds } from "./choice.js";
import { currentList } from "./selection-actions.js";
import { state } from "./store.js";

const WRITABLE_AREAS = ["holding_register", "coil"];

/** Whether the list on screen has a row chosen that can be written: one point, or registers. */
export function canChangeValue() {
  const list = currentList();
  const ids = list ? chosenIds(state, list) : [];
  if (list === "registers") return ids.length > 0 && WRITABLE_AREAS.includes(state.explorer.area);
  if (list === "watch") return ids.some((id) => state.watchValues[id]?.writable);
  return ids.length === 1 && list === "points" && Boolean(state.readings[state.selected]?.points.find((point) => point.name === ids[0])?.writable);
}

export function changeValue() {
  if (!canChangeValue()) return;
  if (currentList() === "points") return actions["ask-write"]();
  if (currentList() === "watch") return actions["change-chosen"]();
  return actions[chosenIds(state, "registers").length > 1 ? "ask-raw-write-many" : "ask-raw-write"]();
}
