// Write … with several registers or coils chosen in Registers (docs/concept-bacnetio-sync-2.md,
// F.4): which choices can be written at once, the values each takes, the request and the
// confirmation naming each address with its old and new value.

import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { documentElement: {}, addEventListener() {} };
globalThis.window = { addEventListener() {} };
globalThis.localStorage = { getItem: () => null, setItem() {} };
const { confirmLines, manyProblem, manyRequest, placeMoved, startAsking, valueStarts, withType, writeManyHtml } = await import("../../web/write-many.js");

const registers = { key: "tcp:127.0.0.3:5020/2", area: "holding_register", order: "ABCD" };
const coils = { ...registers, area: "coil" };
const rows = [{ address: 2, value: 300 }, { address: 3, value: 300 }, { address: 4, value: 12 }, { address: 5, value: 0 }];

test("only addresses next to one another, and no more than one write carries, are written at once", () => {
  assert.equal(manyProblem("holding_register", [2, 3, 4]), null);
  assert.equal(manyProblem("holding_register", [2, 4]), "ex.manyGaps");
  assert.equal(manyProblem("holding_register", Array.from({ length: 124 }, (_, index) => index)), "ex.manyMost");
  assert.equal(manyProblem("coil", Array.from({ length: 1968 }, (_, index) => index)), null);
  assert.equal(manyProblem("coil", Array.from({ length: 1969 }, (_, index) => index)), "ex.manyMost");
});

test("one value per address starts from what each holds; a typed one takes its registers", () => {
  const asking = startAsking(registers, [2, 3, 4, 5], rows);
  assert.deepEqual([asking.type, asking.values], ["u16", ["300", "300", "12", "0"]]);
  assert.deepEqual(startAsking(coils, [0, 1], [{ address: 0, value: true }, { address: 1, value: false }]).values, ["1", "0"]);
  assert.deepEqual(valueStarts([2, 3, 4, 5], "f32"), { starts: [2, 4], rest: 0 });
  assert.deepEqual(valueStarts([2, 3, 4], "u32"), { starts: [2], rest: 1 });
  assert.deepEqual(valueStarts([2, 3], "f64"), { starts: [], rest: 2 });
  assert.deepEqual(withType(asking, "f32", rows).values, ["", ""]);
  assert.deepEqual(withType(withType(asking, "f32", rows), "u16", rows).values, ["300", "300", "12", "0"]);
});

test("the request names the first address, the type and the word order kept with the question", () => {
  const asking = { ...startAsking(registers, [2, 3], rows), type: "u32", order: "CDAB", values: ["655370"] };
  assert.deepEqual(manyRequest(asking), {
    key: "tcp:127.0.0.3:5020/2", area: "holding_register", address: 2, type: "u32", order: "CDAB", values: ["655370"], confirm_raw: true,
  });
});

test("the confirmation lists each address with its old and new value", () => {
  const asking = { ...startAsking(registers, [2, 3], rows), type: "u32", checked: { texts: ["655370"], registers: [10, 10] } };
  assert.deepEqual(confirmLines("holding_register", asking, rows), [
    { place: "HR 2", before: "300", after: "10", text: "655370" },
    { place: "HR 3", before: "300", after: "10", text: "" },
  ]);
  const coilsAsked = { ...startAsking(coils, [0, 1], []), checked: { texts: ["1", "0"], registers: [1, 0] } };
  assert.deepEqual(confirmLines("coil", coilsAsked, [{ address: 0, value: false }]).map((line) => [line.before, line.after]), [["off", "on"], ["–", "off"]]);
});

test("a question for another device or area, or a confirmation for another word order, is not sent", () => {
  const asking = startAsking(registers, [2, 3], rows);
  assert.equal(placeMoved(asking, registers), false);
  assert.equal(placeMoved(asking, { ...registers, order: "CDAB" }), false, "the order is chosen while the values are typed");
  assert.equal(placeMoved(asking, { ...registers, key: "tcp:127.0.0.4:502/1" }), true);
  assert.equal(placeMoved(asking, coils), true);
  const confirmed = { ...asking, step: "confirm", order: "ABCD" };
  assert.equal(placeMoved(confirmed, registers), false);
  assert.equal(placeMoved(confirmed, { ...registers, order: "CDAB" }), true);
  assert.equal(writeManyHtml({ unlocked: true, asking: confirmed, explorer: { ...registers, order: "CDAB", result: { rows } } }), "");
});

test("nothing but the unlock is asked while writing is locked", () => {
  const explorer = { ...registers, result: { rows } };
  const asking = startAsking(registers, [2, 3], rows);
  assert.match(writeManyHtml({ unlocked: false, asking, explorer }), /data-act="unlock"/);
  const form = writeManyHtml({ unlocked: true, asking, explorer });
  assert.equal((form.match(/data-write-many="/g) ?? []).length, 2);
  assert.match(writeManyHtml({ unlocked: true, asking: withType(asking, "f64", rows), explorer }), /data-act="raw-write-many-check" disabled/);
});
