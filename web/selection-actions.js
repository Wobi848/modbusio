// Choosing rows as in a file manager, in the points, the devices, the profile's points, the
// registers of the explorer and the watch list, and what acts on the choice: copy, watch, record.
// How a click or an arrow changes a choice is in selection.js; the views read the choice through
// choice.js.
// After bacnetio's selection-actions.js.

import { copyText } from "./clipboard.js";
import { LEADING_AWAY, chosenIds } from "./choice.js";
import { cursorRow, setCursor } from "./cursor.js";
import { t } from "./i18n.js";
import { deviceRowsText, pointRowsText, profilePointRowsText, registerRowsText, watchRowsText } from "./rows-text.js";
import { choose, modifiersOf, moveFrom } from "./selection.js";
import { deviceName, remember, render, state, toast } from "./store.js";
import { isRecorded, isWatched, setRecorded, setWatched } from "./watch-record.js";

const rowsOf = (list) => document.querySelectorAll(`#work .rows[data-list="${list}"] .row[data-id]`);

/** The ids of the rows on screen in a list, in the order they are shown. */
export const shownIds = (list) => [...rowsOf(list)].map((row) => row.dataset.id);

/** The list on screen, if the page has one. */
export const currentList = () => document.querySelector("#work .rows[data-list]")?.dataset.list ?? null;

/** What a chosen row of each list stands for. */
const ROW_OF = {
  points: (id) => state.readings[state.selected]?.points.find((point) => point.name === id),
  devices: (id) => state.site.devices.find((device) => device.key === id),
  "profile-points": (id) => state.profileDraft?.points[Number(id)],
  registers: (id) => state.explorer.result?.rows.find((row) => row.address === Number(id)),
  watch: (id) => {
    const item = state.watch.find((one) => `${one.key}|${one.point}` === id);
    const device = state.site.devices.find((one) => one.key === item?.key);
    return item && { ...item, device: device ? deviceName(device) : item.key, answer: state.watchValues[id] };
  },
};

const ROWS_TEXT = {
  points: pointRowsText,
  devices: deviceRowsText,
  "profile-points": profilePointRowsText,
  registers: (rows) => registerRowsText(state.explorer.area, rows),
  watch: watchRowsText,
};

/** The rows chosen in a list, in the order they are shown. */
export function chosenRows(list) {
  const chosen = new Set(chosenIds(state, list));
  return shownIds(list).filter((id) => chosen.has(id)).map(ROW_OF[list]).filter(Boolean);
}

/** Where one chosen row shows its details, the others none: what the single-row state of each list says. */
function showOneOf(list, ids) {
  const one = ids.length === 1 ? ids[0] : null;
  if (list === "points") {
    state.selectedPoint = one;
    if (one !== null) state.deviceDetailOpen = false;
    state.asking = null;
  } else if (list === "profile-points") {
    state.pointIndex = one === null ? null : Number(one);
  } else if (list === "registers") {
    state.explorer.row = one === null ? null : Number(one);
    state.explorer.adding = null;
    state.explorer.addingMany = null;
    state.asking = null;
  } else if (list === "devices" && !ids.length) {
    // the data of a chosen device end with the choice, also where they were open as the overlay
    state.deviceDetailOpen = false;
  }
}

/** Makes these rows the choice of a list, without drawing. */
export function setChoice(list, ids, anchor, cursor = anchor) {
  state.choice[list] = { chosen: ids, anchor, cursor };
  showOneOf(list, ids);
}

function focusList(list) {
  document.getElementById(`list-${list}`)?.focus({ preventScroll: true });
}

function chooseRows(list, ids, anchor, cursor = anchor) {
  setChoice(list, ids, anchor, cursor);
  render();
  focusList(list);
  if (cursor !== null) document.querySelector(`#work .rows[data-list="${list}"] .row[data-id="${CSS.escape(String(cursor))}"]`)?.scrollIntoView({ block: "nearest" });
}

const anchorOf = (list) => state.choice[list]?.anchor ?? chosenIds(state, list)[0] ?? null;

/**
 * A click on a row: Ctrl adds or takes away one, Shift chooses a range; with the tick boxes on a
 * click is a tick. False when the click is not for choosing: a plain click on a device opens it.
 */
export function clickRow(row, event) {
  const list = row.closest(".rows[data-list]")?.dataset.list;
  if (!list) return false;
  const keys = modifiersOf(event);
  if (state.selecting && !keys.range) keys.toggle = true;
  if (LEADING_AWAY.includes(list) && !keys.toggle && !keys.range) return false;
  const id = row.dataset.id;
  const next = choose({ shown: shownIds(list), chosen: chosenIds(state, list), anchor: anchorOf(list) }, id, keys);
  if (list === "devices") setCursor(row);
  chooseRows(list, next.chosen, next.anchor, id);
  return true;
}

/** Makes the row the only one chosen, as a right-click on a row that is not chosen does; a device row is chosen, not opened. */
export function chooseRow(row) {
  const list = row.closest(".rows[data-list]").dataset.list;
  if (list === "devices") setCursor(row);
  chooseRows(list, [row.dataset.id], row.dataset.id);
}

/** Arrow, Page and Home/End keys: move the choice, or with Shift stretch it from where it began. */
export function moveChoice(list, step, extend) {
  const shown = shownIds(list);
  const from = list === "devices" ? cursorRow()?.dataset.id ?? null : state.choice[list]?.cursor ?? chosenIds(state, list).at(-1) ?? null;
  const next = moveFrom(shown, from, step);
  if (next === null) return;
  const result = choose({ shown, chosen: chosenIds(state, list), anchor: anchorOf(list) ?? from }, next, { range: extend });
  if (list === "devices") {
    const row = [...rowsOf(list)].find((item) => item.dataset.id === next);
    if (row) setCursor(row);
  }
  chooseRows(list, result.chosen, result.anchor, next);
}

/** Ctrl+A: every row of the list on screen. */
export function chooseAllShown() {
  const list = currentList();
  if (!list) return false;
  const ids = shownIds(list);
  if (!ids.length) return false;
  chooseRows(list, ids, ids[0], ids.at(-1));
  return true;
}

/** The rows of a group of the point list: those below its heading up to the next one. */
export function groupRowIds(groupRow) {
  const ids = [];
  for (let row = groupRow.nextElementSibling; row && !row.classList.contains("group"); row = row.nextElementSibling) {
    if (row.dataset.id) ids.push(row.dataset.id);
  }
  return ids;
}

/** A right-click on a group chooses all of its points. */
export function chooseGroup(groupRow) {
  const ids = groupRowIds(groupRow);
  if (ids.length) chooseRows("points", ids, ids[0], ids.at(-1));
}

/** Esc: clears the choice of the list on screen; false when nothing is chosen. */
export function clearChoice() {
  const list = currentList();
  if (!list || !chosenIds(state, list).length) return false;
  setChoice(list, [], null, null);
  return true;
}

/** Ctrl+C and *Copy rows*: the chosen rows as tab-separated lines. */
export function copyRows() {
  const list = currentList();
  const rows = list ? chosenRows(list) : [];
  if (rows.length) copyText(ROWS_TEXT[list](rows), t("ctx.copiedRows", { n: rows.length }));
}

/** *Watch* on all chosen points: on for all, or off when all are on already. */
export function watchChosen() {
  const device = state.selected;
  const points = chosenRows("points");
  if (!points.length) return;
  const on = !points.every((point) => isWatched(device, point.name));
  for (const point of points) setWatched(device, point.name, on);
  toast(t(on ? "sel.watched" : "sel.unwatched", { n: points.length }));
  render();
}

/** *Remove chosen* in the watch list. */
export function unwatchChosen() {
  const chosen = new Set(chosenIds(state, "watch"));
  if (!chosen.size) return;
  state.watch = state.watch.filter((item) => !chosen.has(`${item.key}|${item.point}`));
  remember();
  setChoice("watch", [], null, null);
  toast(t("sel.unwatched", { n: chosen.size }));
  render();
}

/** *Record* on all chosen points, the same way; the server takes one request after the other, each answer is the whole recording. */
export async function recordChosen() {
  const device = state.selected;
  const points = chosenRows("points");
  if (!points.length) return;
  const on = !points.every((point) => isRecorded(device, point.name));
  let failed = 0;
  for (const point of points.filter((one) => isRecorded(device, one.name) !== on)) {
    if (!(await setRecorded(device, point.name, on))) failed += 1;
  }
  // a refused one has shown its error already; the message counts only what was done
  if (failed < points.length) toast(t(on ? "sel.recorded" : "sel.unrecorded", { n: points.length - failed }));
  render();
}

/** *More → Choose several*: the tick boxes for choosing without Ctrl and Shift. */
function toggleSelecting() {
  state.selecting = !state.selecting;
  state.menu = null;
  const list = currentList();
  if (!state.selecting && list) setChoice(list, [], null, null);
  render();
}

export const selectionActions = {
  "clear-choice": () => { clearChoice(); render(); },
  "watch-chosen": () => watchChosen(),
  "unwatch-chosen": () => unwatchChosen(),
  "record-chosen": () => recordChosen(),
  "copy-rows": () => copyRows(),
  "choose-several": () => toggleSelecting(),
};
