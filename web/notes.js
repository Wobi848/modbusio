// The notes above a list: one line each, the technical text behind Details, Hide into the status bar.
// Copied from bacnetio (web/notes.js), adapted: Modbus notes sit above three lists (devices,
// points, registers), so what is hidden is what the page shows.

import { h } from "./html.js";
import { counted, noteLine, noteText, t } from "./i18n.js";

/**
 * The fields that say which thing a note is about; measured values (counts, times) are not among
 * them. A field that names what a note is about, added to `Note` in src/diagnosis.rs, belongs here
 * too, or two such notes would share their Hide and Details.
 */
const IDENTITY_FIELDS = ["code", "subnet", "address", "line", "port", "unit", "area", "first", "last", "cause",
  "after", "exception", "order", "settings", "trunk"];

/** What names a note across redraws: its code and what it is about, never a value that changes from one reading to the next. */
export function noteKey(note) {
  return JSON.stringify(IDENTITY_FIELDS.map((field) => note[field] ?? null));
}

/** The colour of a note: warnings and faults keep theirs, everything else informs. */
const NOTE_LEVELS = { points_failed: "warn", explore_stopped: "err" };

/** A device's notes: the server's, and "points could not be read" as a note of the same kind. */
export function readingNotes(reading) {
  const failed = reading?.failed ? [{ code: "points_failed", failed: reading.failed, text: counted("pts.failed", reading.failed) }] : [];
  return [...failed, ...(reading?.notes ?? [])];
}

/** An exploration that stopped early, as a note: in words, the server's text behind Details. */
export function stoppedNotes(result) {
  return result?.stopped ? [{ code: "explore_stopped", cause: result.stopped.code, text: result.stopped.text }] : [];
}

/** The notes the current page shows above its list. */
export function pageNotes(state) {
  if (state.area === "workspace") return state.selected ? readingNotes(state.readings[state.selected]) : state.scan.notes ?? [];
  if (state.area === "explorer") return [...(state.explorer.result?.notes ?? []), ...stoppedNotes(state.explorer.result)];
  return [];
}

/** What a hiding belongs to: the page and, there, the device. */
const pageId = (state) => `${state.area}:${state.area === "explorer" ? state.explorer.key : state.selected ?? ""}`;

/** Hidden only for the page it was hidden on, and only while no note arrives that was not there. */
function areHidden(state, notes) {
  const hidden = state.notesHidden;
  return Boolean(hidden) && hidden.page === pageId(state) && notes.every((note) => hidden.keys.includes(noteKey(note)));
}

/** Hide: the notes of this page now go into the status bar. */
export function hideNotes(state) {
  state.notesHidden = { page: pageId(state), keys: pageNotes(state).map(noteKey) };
}

/** One note: its line (or its whole text, where that already is one line), and the buttons.
 * `extra` gives a button of the page for this note. */
function noteHtml(state, note, extra) {
  const line = noteLine(note);
  const key = noteKey(note);
  const open = line !== null && state.noteDetails.includes(key);
  const details = line === null ? "" : `<button type="button" class="quiet" data-act="note-details" data-note="${h(key)}" aria-expanded="${open}">${t("note.details")}</button>`;
  return `<div class="strip ${NOTE_LEVELS[note.code] ?? "info"} note">
    <span class="note-line">${h(line ?? noteText(note))}</span>
    <span class="note-acts">${extra(note)}${details}<button type="button" class="quiet" data-act="hide-notes">${t("note.hide")}</button></span>
    ${open ? `<p class="note-technical">${h(noteText(note))}</p>` : ""}
  </div>`;
}

/** The notes of a list as strips; none while they are hidden in the status bar. */
export function noteStripsHtml(state, notes, extra = () => "") {
  if (!notes?.length || areHidden(state, pageNotes(state))) return "";
  return notes.map((note) => noteHtml(state, note, extra)).join("");
}

/** In the status bar: the hidden notes of this page, from where they open again. */
export function hiddenNotesHtml(state) {
  const notes = pageNotes(state);
  const count = notes.length;
  if (!count || !areHidden(state, notes)) return "";
  return `<button type="button" class="chip warn notes-chip" data-act="show-notes">${count === 1 ? t("notes.one") : t("notes.many", { n: count })}</button>`;
}

/** A new search or reading brings the notes back. */
export function showNotesAgain(state) {
  state.notesHidden = null;
  state.noteDetails = [];
}
