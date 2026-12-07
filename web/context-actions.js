// What the context menu holds for each place it opens at, and what its entries do. Every entry is
// also reachable without the menu (a button, a key); the menu is a shortcut. After bacnetio's
// context-actions.js.

import { actions, readDevice } from "./actions.js";
import { canChangeValue, changeValue } from "./change-value.js";
import { chosenIds } from "./choice.js";
import { SEPARATOR } from "./context-menu.js";
import { chosenGateways } from "./gateway-units.js";
import { cursorRow } from "./cursor.js";
import { t } from "./i18n.js";
import { chooseGroup, chooseRow, chosenRows, copyRows, currentList, recordChosen, watchChosen } from "./selection-actions.js";
import { render, selectedDevice, state } from "./store.js";
import { isRecorded, isWatched } from "./watch-record.js";

const focusList = () => document.querySelector("#work .rows[data-list]")?.focus({ preventScroll: true });

export function openContextMenu(x, y, items) {
  state.contextMenu = { x, y, items };
  render();
  document.querySelector(".context-menu button:not(:disabled)")?.focus();
}

export function closeContextMenu() {
  if (!state.contextMenu) return;
  state.contextMenu = null;
  render();
  focusList();
}

export function runContextItem(index) {
  const item = state.contextMenu?.items[index];
  if (!item || item === SEPARATOR || item.disabled?.()) return;
  state.contextMenu = null;
  // the list gets the focus back first, so that the redraw of the entry keeps it there
  focusList();
  item.run();
  render();
}

const onlyOne = (list) => chosenIds(state, list).length === 1;
const copyRowsItem = { label: t("ctx.copyRows"), hint: "Ctrl+C", run: copyRows };

/** The chosen points: change, watch, record, read, copy, where they are, the device's data. */
function pointItems() {
  const points = () => chosenRows("points");
  const allOn = (isOn) => () => points().length > 0 && points().every((point) => isOn(state.selected, point.name));
  return [
    { label: t(chosenIds(state, "points").length > 1 ? "many.changeChosen" : "ctx.changeValue"), hint: "F2", disabled: () => !canChangeValue(), run: changeValue },
    SEPARATOR,
    { label: t("pt.watch"), checked: allOn(isWatched), run: watchChosen },
    { label: t("pt.record"), checked: allOn(isRecorded), run: recordChosen },
    SEPARATOR,
    { label: t("pts.readAgain"), hint: "F5", run: () => readDevice() },
    copyRowsItem,
    { label: t("pt.showInRegisters"), disabled: () => !onlyOne("points"), run: () => actions["show-in-registers"]({ dataset: { area: points()[0].area, address: points()[0].address } }) },
    SEPARATOR,
    { label: t("dev.details"), run: () => actions["open-device-detail"]() },
  ];
}

/** A device of the list or of the navigation pane: open, read again, copy, its data. */
function deviceItems(keys) {
  const one = keys.length === 1;
  const device = () => state.site.devices.find((item) => item.key === keys[0]);
  const open = () => actions["select-device"]({ dataset: { key: keys[0] } });
  const gateways = chosenGateways(state.site, keys).length;
  const behindGateways = gateways ? [{ label: t("gw.searchChosen", { n: gateways }), disabled: () => !state.scan.finished, run: () => actions["gateway-units"]({ dataset: { which: "chosen" } }) }, SEPARATOR] : [];
  const onDevices = one ? [] : [{ label: t("many.onDevices"), hint: "F2", disabled: () => !canChangeValue(), run: changeValue }, SEPARATOR];
  return [
    ...behindGateways,
    ...onDevices,
    { label: t("ctx.open"), hint: "Enter", disabled: () => !one || !device(), run: open },
    { label: t("pts.readAgain"), disabled: () => !one || !device()?.profile, run: () => { open(); return readDevice(); } },
    SEPARATOR,
    copyRowsItem,
    { label: t("dev.details"), disabled: () => !one || !device(), run: () => { open(); actions["open-device-detail"](); } },
  ];
}

/** The chosen registers of the explorer: into the profile, change, read again, copy. */
function registerItems() {
  const { explorer } = state;
  return [
    { label: t("sel.addToProfile"), run: () => (onlyOne("registers") ? actions["add-to-profile"]() : actions["add-selected"]()) },
    { label: t("ctx.changeValue"), hint: "F2", disabled: () => !canChangeValue(), run: changeValue },
    SEPARATOR,
    { label: t("pts.readAgain"), hint: "F5", disabled: () => explorer.busy || !explorer.key, run: () => actions.explore() },
    copyRowsItem,
  ];
}

/** The chosen points of a profile in the editor. */
function profilePointItems() {
  const one = () => !onlyOne("profile-points");
  return [
    copyRowsItem,
    SEPARATOR,
    { label: t("prof.duplicate"), disabled: one, run: () => actions["duplicate-point"]() },
    { label: t("prof.removePoint"), disabled: one, run: () => actions["remove-point"]() },
  ];
}

/** The chosen points of the watch list: open one, change them, copy, take them off the list. */
function watchItems() {
  const rows = () => chosenRows("watch");
  const one = () => rows().length !== 1;
  return [
    { label: t("ctx.open"), disabled: one, run: () => actions["open-watched"]({ dataset: { key: rows()[0].key, point: rows()[0].point } }) },
    { label: t("many.changeChosen"), hint: "F2", disabled: () => !rows().some((row) => row.answer?.writable), run: () => actions["change-chosen"]() },
    SEPARATOR,
    copyRowsItem,
    { label: t("many.removeChosen"), run: () => actions["unwatch-chosen"]() },
  ];
}

/** A wire of the navigation pane: open it, or take it off the site (which asks first). */
function wireItems(line) {
  const open = () => actions["select-line"]({ dataset: { line } });
  return [
    { label: t("ctx.open"), run: open },
    { label: t("dev.removeLine"), run: () => { open(); actions["ask-remove-line"](); } },
  ];
}

const ITEMS = { points: pointItems, registers: registerItems, "profile-points": profilePointItems, watch: watchItems };

/** The menu of the list's chosen rows. */
const itemsOf = (list) => (list === "devices" ? deviceItems(chosenIds(state, "devices")) : ITEMS[list]());

/** Opens the menu of what the right click is on; false where the browser's own menu stays. */
export function openContextMenuFor(event) {
  const target = event.target;
  if (target.closest("input, textarea, select, .context-menu")) return false;
  const row = target.closest(".rows[data-list] .row[data-id]");
  const group = target.closest(".rows[data-list] .row.group[data-group]");
  const node = target.closest(".node[data-act]");
  if (row) {
    const list = row.closest(".rows[data-list]").dataset.list;
    if (!chosenIds(state, list).includes(row.dataset.id)) chooseRow(row);
    openContextMenu(event.clientX, event.clientY, itemsOf(list));
  } else if (group) {
    chooseGroup(group);
    openContextMenu(event.clientX, event.clientY, pointItems());
  } else if (node?.dataset.act === "select-device") {
    openContextMenu(event.clientX, event.clientY, deviceItems([node.dataset.key]));
  } else if (node?.dataset.act === "select-line") {
    openContextMenu(event.clientX, event.clientY, wireItems(node.dataset.line));
  } else {
    return false;
  }
  return true;
}

/** Shift+F10 and the menu key: the menu of the chosen row, below that row. */
export function openContextMenuFromKeyboard() {
  const list = currentList();
  if (!list || !chosenIds(state, list).length) return false;
  const cursor = list === "devices" ? cursorRow() : null;
  const id = cursor?.dataset.id ?? state.choice[list]?.cursor ?? chosenIds(state, list).at(-1);
  const row = [...document.querySelectorAll(`#work .rows[data-list="${list}"] .row[data-id]`)].find((item) => item.dataset.id === String(id));
  if (!row) return false;
  const box = row.getBoundingClientRect();
  openContextMenu(box.left + 40, box.bottom, itemsOf(list));
  return true;
}
