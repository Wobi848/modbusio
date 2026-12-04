// The notes above a list: one line each, the technical text behind Details, Hide into the status bar.
// Copied from bacnetio (web/notes.js), adapted: Modbus notes sit above three lists (devices,
// points, registers), so what is hidden is what the page shows.

import { h } from "./html.js";
import { noteLine, noteText, t } from "./i18n.js";

/** What names a note across redraws: its code with its values, not its place in the list. */
export function noteKey(note) {
  const { text, ...own } = note;
  return JSON.stringify(own);
}

/** The notes the current page shows above its list. */
export function pageNotes(state) {
  if (state.area === "workspace") return (state.selected ? state.readings[state.selected]?.notes : state.scan.notes) ?? [];
  if (state.area === "explorer") return state.explorer.result?.notes ?? [];
  return [];
}

/** One note: its line (or its whole text, where that already is one line), and the buttons.
 * `extra` gives a button of the page for this note. */
function noteHtml(state, note, extra) {
  const line = noteLine(note);
  const key = noteKey(note);
  const open = line !== null && state.noteDetails.includes(key);
  const details = line === null ? "" : `<button type="button" class="quiet" data-act="note-details" data-note="${h(key)}" aria-expanded="${open}">${t("note.details")}</button>`;
  return `<div class="strip info note">
    <span class="note-line">${h(line ?? noteText(note))}</span>
    <span class="note-acts">${extra(note)}${details}<button type="button" class="quiet" data-act="hide-notes">${t("note.hide")}</button></span>
    ${open ? `<p class="note-technical">${h(noteText(note))}</p>` : ""}
  </div>`;
}

/** The notes of a list as strips; none while they are hidden in the status bar. */
export function noteStripsHtml(state, notes, extra = () => "") {
  if (state.notesHidden || !notes?.length) return "";
  return notes.map((note) => noteHtml(state, note, extra)).join("");
}

/** In the status bar: the hidden notes of this page, from where they open again. */
export function hiddenNotesHtml(state) {
  const count = pageNotes(state).length;
  if (!state.notesHidden || !count) return "";
  return `<button type="button" class="chip warn notes-chip" data-act="show-notes">${count === 1 ? t("notes.one") : t("notes.many", { n: count })}</button>`;
}

/** A new search or reading brings the notes back. */
export function showNotesAgain(state) {
  state.notesHidden = false;
  state.noteDetails = [];
}
