// Registers read again (docs/concept-bacnetio-sync-2.md, F.1): what an answer changes in the
// explorer's rows, the counts and marks, and the period on a serial line.

import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { documentElement: {}, addEventListener() {} };
globalThis.window = { addEventListener() {} };
const { MARKED_MS, addressesWithData, markedFor, period, takeAnswer } = await import("../../web/explore-again.js");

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

test("on a serial line the period is never shorter than a round; on TCP it is the rate chosen", () => {
  assert.deepEqual(period("0.5", { serial_line: true, took_ms: 1400 }), { ms: 1400, clamped: true });
  assert.deepEqual(period("2", { serial_line: true, took_ms: 1400 }), { ms: 2000, clamped: false });
  assert.deepEqual(period("0.5", { serial_line: false, took_ms: 1400 }), { ms: 500, clamped: false });
});
