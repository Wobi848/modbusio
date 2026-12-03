// Registers read again (docs/concept-bacnetio-sync-2.md, F.1): what an answer changes in the
// explorer's rows, the counts and marks, and the period on a serial line.

import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { documentElement: {}, addEventListener() {} };
globalThis.window = { addEventListener() {} };
const memory = {};
globalThis.localStorage = { getItem: (key) => memory[key] ?? null, setItem: (key, value) => { memory[key] = value; } };
const { MARKED_MS, addressesWithData, markedFor, pause, takeAnswer } = await import("../../web/explore-again.js");
const { recall, state } = await import("../../web/store.js");

const row = (address, value) => ({ address, value, error: value === null ? "exception_02" : null });
const explorer = () => ({
  result: { rows: [row(0, 1), row(1, 2), row(2, null), row(3, 4)] },
  changes: {},
  moved: {},
});

test("only the addresses with data are read again", () => {
  assert.deepEqual(addressesWithData(explorer().result), [0, 1, 3]);
});

test("a changed value is counted and marked, an unchanged one is not", () => {
  const shown = explorer();
  takeAnswer(shown, { rows: [row(0, 1), row(1, 5), row(3, 4)] }, 1000);
  takeAnswer(shown, { rows: [row(0, 1), row(1, 6), row(3, 4)] }, 2000);
  assert.deepEqual(shown.changes, { 1: 2 });
  assert.equal(shown.result.rows[1].value, 6);
  assert.equal(markedFor(shown, 1, 2500), 500);
  assert.equal(markedFor(shown, 1, 2000 + MARKED_MS), null, "the mark fades after a few seconds");
  assert.equal(markedFor(shown, 0, 2500), null);
});

test("a register that failed this time keeps its last value and is not counted", () => {
  const shown = explorer();
  const missed = takeAnswer(shown, { rows: [row(0, 1), { address: 1, value: null, error: "timeout" }, row(3, 4)] }, 1000);
  assert.equal(missed, 1);
  assert.equal(shown.result.rows[1].value, 2);
  assert.deepEqual(shown.changes, {});
  assert.equal(shown.result.rows[2].value, null, "a gap stays a gap");
});

test("on TCP the next round starts when the rate chosen is over", () => {
  assert.deepEqual(pause("1", { serial_line: false, took_ms: 300 }, 300), { ms: 700, clamped: false });
  assert.deepEqual(pause("0.5", { serial_line: false, took_ms: 1400 }, 1400), { ms: 0, clamped: false });
  assert.deepEqual(pause("1", null, 200), { ms: 800, clamped: false }, "modbusio itself not reached");
});

test("on a serial line the pause after a round is never shorter than the round", () => {
  assert.deepEqual(pause("0.5", { serial_line: true, took_ms: 1400 }, 1400), { ms: 1400, clamped: true }, "never right away");
  assert.deepEqual(pause("1", { serial_line: true, took_ms: 600 }, 600), { ms: 600, clamped: true }, "the line stays at most half busy");
  assert.deepEqual(pause("2", { serial_line: true, took_ms: 400 }, 400), { ms: 1600, clamped: false });
});

test("on a serial line a round without answer is followed by at least the rate chosen", () => {
  const silent = { serial_line: true, took_ms: 1000, stopped: { code: "timeout", text: "no answer" } };
  assert.deepEqual(pause("2", silent, 1000), { ms: 2000, clamped: false });
  assert.deepEqual(pause("0.5", silent, 1000), { ms: 1000, clamped: false });
});

test("a rate remembered that is not offered falls back to 1 s", () => {
  for (const every of ["0", "0.01", "abc", 3, null]) {
    state.explorer.every = "1";
    memory["modbusio.memory"] = JSON.stringify({ explorer: { every } });
    recall();
    assert.equal(state.explorer.every, "1", `remembered ${every}`);
  }
  memory["modbusio.memory"] = JSON.stringify({ explorer: { every: "5" } });
  recall();
  assert.equal(state.explorer.every, "5");
});
