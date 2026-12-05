// The keyboard, after bacnetio's keys.js: Escape closes or clears the choice, arrows move through
// lists and menus (with Shift they stretch the choice), digits choose the areas, Tab stays inside a
// dialog; F5, F2, Ctrl+A, Ctrl+C and Ctrl+F work the rows and the search.

import { actions } from "./actions.js";
import { changeValue } from "./change-value.js";
import { closeContextMenu, openContextMenuFromKeyboard } from "./context-actions.js";
import { cursorRow, drawCursor, setCursor } from "./cursor.js";
import { printable } from "./print.js";
import { chooseAllShown, clearChoice, copyRows, currentList, moveChoice } from "./selection-actions.js";
import { attempt, go, render, selectedDevice, state } from "./store.js";

/** Rows whose choice replaces the list: the arrows mark, Enter opens. */
const LEADS_AWAY = new Set(["select-device", "open-profile", "found-open"]);
const PAGE_ROWS = 10;
const MOVE_KEYS = { ArrowDown: 1, ArrowUp: -1, PageDown: PAGE_ROWS, PageUp: -PAGE_ROWS, Home: -Infinity, End: Infinity };

/** The list the keys move in: the one with a chosen or marked row, else the first with rows. */
function listRows() {
  const lists = [...document.querySelectorAll("#work .rows[role=listbox]")]
    .map((list) => [...list.querySelectorAll(".row[data-act]")])
    .filter((rows) => rows.length);
  return lists.find((rows) => rows.some((row) => row.matches(".active, .cursor"))) ?? lists[0] ?? [];
}

/** Moves the chosen (or marked) row of the list on screen by that many rows. */
function moveSelection(step) {
  const rows = listRows();
  if (!rows.length) return;
  const index = rows.findIndex((row) => row.matches(".active, .cursor"));
  const next = rows[Math.max(0, Math.min(rows.length - 1, index + step))];
  if (LEADS_AWAY.has(next.dataset.act)) {
    rows[index]?.classList.remove("cursor");
    setCursor(next);
    drawCursor();
  } else {
    // draws the page anew before it waits for anything, so the chosen row is there to scroll to
    attempt(() => actions[next.dataset.act](next));
  }
  document.querySelector("#work .rows .row.active, #work .rows .row.cursor")?.scrollIntoView({ block: "nearest" });
}

/** What F5 does here: reads the open device or the explorer's range again; null where the browser's reload stays. */
function readAgain() {
  if (state.area === "workspace" && selectedDevice()?.profile) return () => actions["read-device"]();
  if (state.area === "explorer" && state.explorer.key && !state.explorer.busy) return () => actions.explore();
  return null;
}

/** An arrow, Page, Home or End key: moves the choice of a list that has one, else the mark. With Shift it stretches the choice. */
function moveInList(step, extend) {
  const list = currentList();
  if (!list) { moveSelection(step); return; }
  // the devices lead away when chosen: a plain arrow only marks, a Shift arrow chooses a range
  if (list === "devices" && !extend) {
    delete state.choice.devices;
    moveSelection(step);
    render();
    return;
  }
  moveChoice(list, step, extend);
}

/** Up and down move through an open list menu. */
function moveInMenu(event) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return false;
  // an open list menu takes the arrows wherever the focus is, as long as nothing is typed
  // a context menu lies over a menu that is still open, so it comes first
  const menu = document.querySelector(".context-menu") ?? document.querySelector(".menu[role=listbox], .menu[role=menu]");
  if (!menu || event.target.closest?.("input, select, textarea")) return false;
  const items = [...menu.querySelectorAll("button:not(:disabled), a")];
  const at = items.indexOf(document.activeElement);
  const next = event.key === "ArrowDown" ? Math.min(at + 1, items.length - 1) : Math.max(at - 1, 0);
  items[next]?.focus();
  return true;
}

/** Tab stays inside an open dialog. */
function keepInDialog(event) {
  const box = document.querySelector(".modal-box");
  if (!box || event.key !== "Tab") return false;
  const fields = [...box.querySelectorAll("button, select, input, a[href], summary")].filter((field) => !field.disabled && field.offsetParent);
  const [first, last] = [fields[0], fields[fields.length - 1]];
  if (!box.contains(document.activeElement)) first?.focus();
  else if (event.shiftKey && document.activeElement === first) last.focus();
  else if (!event.shiftKey && document.activeElement === last) first.focus();
  else return false;
  return true;
}

const aiAsks = () => Boolean(state.ai?.requests?.length);

/** Closes and draws what lies on top, for Escape and the Android back key; false when it closed nothing. */
function closeTopmost(typing = false) {
  // the AI's request to write lies over everything else and is answered only by its buttons:
  // nothing may answer it or close, unseen, what lies beneath it (a context menu included)
  if (aiAsks()) return false;
  if (state.contextMenu) { closeContextMenu(); return true; }
  if (state.leaving) state.leaving = false;
  else if (state.printing) state.printing = false;
  else if (state.compare) state.compare = null;
  else if (state.importing) state.importing = null;
  // the question of the search settings lies in their dialog, so it goes before the dialog
  else if (state.menu === "search" && state.asking?.kind === "other-settings") state.asking = null;
  else if (state.menu) state.menu = null;
  else if (state.asking) state.asking = null;
  // the choice of rows goes before the details, which stay open beside the list on a desktop
  else if (!typing && clearChoice()) { /* nothing more to close */ }
  else if (state.selectedPoint) state.selectedPoint = null;
  else if (state.deviceDetailOpen) state.deviceDetailOpen = false;
  else return false;
  render();
  return true;
}

/** One page back, towards the site's device list; false when this is it. */
function stepBack() {
  if (state.area === "workspace" && state.selected) {
    state.selected = null;
    render();
  } else if (state.area !== "workspace") go("workspace");
  else return false;
  return true;
}

/**
 * The Android app's back key: one step back in the page, or the answer that there is none, with
 * the values still written so the app can say so.
 */
export function backKey() {
  // under the AI's request no page changes and the app does not ask to be left
  const stepped = closeTopmost() || aiAsks() || stepBack();
  return JSON.stringify({ stepped, held: state.journal.standing });
}

/** A key that belongs to the control it was pressed on, not to the list. */
const ownKeys = (target) => Boolean(target.closest?.("button, a, summary, [role=separator], [tabindex]:not(.rows)"));

document.addEventListener("keydown", (event) => {
  const typing = event.target.closest?.("input, select, textarea");
  if (event.key === "Escape") {
    closeTopmost(typing);
    return;
  }
  if (state.contextMenu) {
    if (moveInMenu(event)) event.preventDefault();
    else if (event.key === "Tab") closeContextMenu();
    return;
  }
  if (moveInMenu(event) || keepInDialog(event)) {
    event.preventDefault();
    return;
  }
  if (event.key === "Enter" && event.target.id === "write-value") {
    attempt(() => actions[state.asking?.kind === "raw-write" ? "raw-write-check" : "write-check"]());
    return;
  }
  if (event.key === "Enter" && event.target.dataset?.writeMany !== undefined) {
    attempt(() => actions["raw-write-many-check"]());
    return;
  }
  // the browser would print the list with modbusio around it: the print view is made for paper
  if ((event.ctrlKey || event.metaKey) && event.key === "p" && printable(state) && !state.printing) {
    event.preventDefault();
    state.printing = true;
    render();
    window.print();
    return;
  }
  // as in a desktop program: Ctrl+F goes to the search of the list on screen
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key === "f") {
    const field = document.getElementById("point-filter") ?? document.getElementById("site-search");
    if (!field) return;
    event.preventDefault();
    field.focus();
    field.select();
    return;
  }
  // F5 reads again what is open, as the button does, instead of loading modbusio anew
  if (event.key === "F5") {
    const read = readAgain();
    if (read) {
      event.preventDefault();
      attempt(read);
    }
    return;
  }
  if ((event.key === "F10" && event.shiftKey) || event.key === "ContextMenu") {
    if (!typing && openContextMenuFromKeyboard()) event.preventDefault();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !typing) {
    if (event.key === "a" && chooseAllShown()) event.preventDefault();
    // text the user marked in the details is copied as text; the rows only when none is marked
    if (event.key === "c" && !window.getSelection().toString()) {
      event.preventDefault();
      copyRows();
    }
    return;
  }
  if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === "F2") {
    event.preventDefault();
    attempt(changeValue);
    return;
  }
  const number = Number(event.key);
  if (number >= 1 && number <= state.areas.length) { go(state.areas[number - 1]); return; }
  if (number === state.areas.length + 1) { go("settings"); return; }
  if (event.key === "?") { go("help"); return; }
  // / searches the whole site, f the list on screen
  const field = { "/": "site-search", f: "point-filter" }[event.key];
  if (field && document.getElementById(field)) {
    event.preventDefault();
    document.getElementById(field).focus();
    return;
  }
  // a dialog or a question lies over the list
  if (state.menu === "search" || state.importing || ownKeys(event.target)) return;
  if (MOVE_KEYS[event.key]) {
    event.preventDefault();
    moveInList(MOVE_KEYS[event.key], event.shiftKey);
    return;
  }
  const marked = event.key === "Enter" ? cursorRow() : null;
  if (marked) attempt(() => actions[marked.dataset.act](marked));
});
