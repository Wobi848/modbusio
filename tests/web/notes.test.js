// Notes in one line (docs/concept-bacnetio-sync-2.md, A.4): the line of a note with technical
// text, what the status bar counts, and that a new search or reading brings hidden notes back.

import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { documentElement: {} };
const { LANGUAGE_FILES, noteLine, noteText, setLanguage } = await import("../../web/i18n.js");
const { hiddenNotesHtml, noteKey, noteStripsHtml, pageNotes, showNotesAgain } = await import("../../web/notes.js");

const failed = { code: "line_failed", line: "COM3", reason: "os error 98", text: "Asking on COM3 stopped: os error 98." };
const gateway = { code: "gateway", address: "10.0.0.7:502", text: "10.0.0.7:502 is a gateway: search the units behind it." };
const pageState = (extra = {}) => ({
  area: "workspace", selected: null, readings: {}, scan: { notes: [failed, gateway] }, explorer: { result: null },
  notesHidden: false, noteDetails: [], ...extra,
});

test("a note with technical text has a line of its own in every language, without the technical text", () => {
  const english = LANGUAGE_FILES.en.noteLines;
  const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join(",");
  assert.ok(Object.keys(english).length > 0);
  for (const [language, file] of Object.entries(LANGUAGE_FILES)) {
    assert.deepEqual(Object.keys(file.noteLines), Object.keys(english), `${language}: other lines than English`);
    for (const [code, text] of Object.entries(file.noteLines)) {
      assert.equal(placeholders(text), placeholders(english[code]), `${language}: ${code} has other placeholders`);
      assert.ok(!text.includes("{reason}"), `${language}: ${code} puts the technical reason into the line`);
    }
  }
});

test("the line says what happened and what to do; a note that already is one sentence has none", () => {
  setLanguage("en");
  assert.equal(noteLine(failed), "Asking on COM3 stopped. Check the connection and the cable, then search again.");
  assert.equal(noteLine(gateway), null);
  setLanguage("de");
  assert.match(noteLine(failed), /^Die Abfrage auf COM3 brach ab\./);
  setLanguage("en");
});

test("the technical text stays behind Details and opens only for the note asked", () => {
  const state = pageState();
  const visible = (html) => html.replace(/<[^>]*>/g, " ");
  assert.ok(!visible(noteStripsHtml(state, state.scan.notes)).includes("os error"));
  assert.equal(noteStripsHtml(state, state.scan.notes).match(/data-act="note-details"/g).length, 1);
  state.noteDetails = [noteKey(failed)];
  const html = noteStripsHtml(state, state.scan.notes);
  assert.match(html, /<p class="note-technical">Asking on COM3 stopped: os error 98\.<\/p>/);
  assert.match(html, /aria-expanded="true"/);
  assert.equal(noteText(failed), failed.text);
});

test("hidden notes leave the list and show as a count in the status bar", () => {
  const state = pageState({ notesHidden: true });
  assert.equal(noteStripsHtml(state, state.scan.notes), "");
  assert.match(hiddenNotesHtml(state), /data-act="show-notes">2 notes</);
  assert.match(hiddenNotesHtml({ ...state, scan: { notes: [gateway] } }), />1 note</);
  assert.equal(hiddenNotesHtml(pageState()), "", "nothing hidden, no count");
  assert.equal(hiddenNotesHtml({ ...state, scan: { notes: [] } }), "", "no notes, no count");
});

test("the count is that of the page: the device's reading, the registers, or none", () => {
  const reading = { notes: [gateway] };
  assert.deepEqual(pageNotes(pageState({ selected: "k", readings: { k: reading } })), [gateway]);
  assert.deepEqual(pageNotes(pageState({ area: "explorer", explorer: { result: { notes: [failed] } } })), [failed]);
  assert.deepEqual(pageNotes(pageState({ area: "watch" })), []);
});

test("a new search or reading shows hidden notes again, closed", () => {
  const state = pageState({ notesHidden: true, noteDetails: [noteKey(failed)] });
  showNotesAgain(state);
  assert.equal(state.notesHidden, false);
  assert.deepEqual(state.noteDetails, []);
});
