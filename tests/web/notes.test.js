// Notes in one line (docs/concept-bacnetio-sync-2.md, A.4): the line of a note with technical
// text, what the status bar counts, and that a new search or reading brings hidden notes back.

import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { documentElement: {} };
const { LANGUAGE_FILES, noteLine, noteText, setLanguage } = await import("../../web/i18n.js");
const { hideNotes, hiddenNotesHtml, noteKey, readingNotes, stoppedNotes, noteStripsHtml, pageNotes, showNotesAgain } = await import("../../web/notes.js");

const failed = { code: "line_failed", line: "COM3", reason: "os error 98", text: "Asking on COM3 stopped: os error 98." };
const gateway = { code: "gateway", address: "10.0.0.7:502", text: "10.0.0.7:502 is a gateway: search the units behind it." };
const pageState = (extra = {}) => ({
  area: "workspace", selected: null, readings: {}, scan: { notes: [failed, gateway] }, explorer: { result: null },
  notesHidden: null, noteDetails: [], ...extra,
});

const hidden = (state = pageState()) => (hideNotes(state), state.notesHidden);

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
  const state = pageState({ notesHidden: hidden() });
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
  const state = pageState({ notesHidden: hidden(), noteDetails: [noteKey(failed)] });
  showNotesAgain(state);
  assert.equal(state.notesHidden, null);
  assert.deepEqual(state.noteDetails, []);
});

test("Hide belongs to its page: another device or an unseen note shows its notes", () => {
  const state = pageState();
  hideNotes(state);
  assert.equal(noteStripsHtml(state, state.scan.notes), "");
  const other = { ...state, selected: "k2", readings: { k2: { notes: [gateway] } } };
  assert.match(noteStripsHtml(other, other.readings.k2.notes), /note-line/, "another device's notes are not hidden unseen");
  assert.equal(hiddenNotesHtml(other), "");
  const arrived = { ...state, scan: { notes: [failed, gateway, { code: "gateway", address: "10.0.0.8:502", text: "x" }] } };
  assert.match(noteStripsHtml(arrived, arrived.scan.notes), /note-line/, "a note not seen before shows");
  assert.equal(hiddenNotesHtml(arrived), "");
});

test("points that could not be read are a note of the page, with Hide", () => {
  setLanguage("en");
  const reading = { failed: 2, notes: [gateway] };
  const state = pageState({ selected: "k", readings: { k: reading } });
  assert.equal(pageNotes(state).length, 2);
  const html = noteStripsHtml(state, readingNotes(reading));
  assert.match(html, /2 points could not be read/);
  assert.equal(html.match(/data-act="hide-notes"/g).length, 2);
  hideNotes(state);
  assert.match(hiddenNotesHtml(state), />2 notes</);
});

test("an exploration that stopped is a note in words, the server's text behind Details", () => {
  setLanguage("en");
  const result = { notes: [], stopped: { code: "open", text: "connection refused (os error 111)" } };
  const [note] = stoppedNotes(result);
  assert.equal(noteLine(note), "Exploring stopped: cannot connect. Check the connection and the device, then explore again.");
  assert.equal(noteText(note), "connection refused (os error 111)");
  const state = pageState({ area: "explorer", explorer: { key: "k", result } });
  assert.ok(!noteStripsHtml(state, stoppedNotes(result)).includes("os error"));
  assert.deepEqual(stoppedNotes({ notes: [] }), []);
});

test("Hide and Details stay while live readings bring other values for the same notes", () => {
  setLanguage("en");
  const slow = (max_ms, failedCount) => ({ failed: failedCount, notes: [{ code: "slow_answers", unit: 3, max_ms, median_ms: max_ms / 2, text: "slow" }] });
  const state = pageState({ selected: "k", readings: { k: slow(900, 2) } });
  state.noteDetails = [noteKey(readingNotes(state.readings.k)[1])];
  hideNotes(state);
  state.readings.k = slow(1200, 3);
  assert.equal(noteStripsHtml(state, readingNotes(state.readings.k)), "", "still hidden");
  assert.match(hiddenNotesHtml(state), />2 notes</);
  state.notesHidden = null;
  assert.match(noteStripsHtml(state, readingNotes(state.readings.k)), /aria-expanded="true"/, "Details stay open");
});

test("warnings and faults keep their colour, other notes inform", () => {
  setLanguage("en");
  const state = pageState({ selected: "k", readings: { k: { failed: 1, notes: [gateway] } } });
  const html = noteStripsHtml(state, readingNotes(state.readings.k));
  assert.match(html, /strip warn note/);
  assert.match(html, /strip info note/);
  const stopped = { notes: [], stopped: { code: "open", text: "x" } };
  assert.match(noteStripsHtml(pageState({ area: "explorer", explorer: { key: "k", result: stopped } }), stoppedNotes(stopped)), /strip err note/);
});
