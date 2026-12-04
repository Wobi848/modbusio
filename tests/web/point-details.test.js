// A point's details (docs/concept-bacnetio-sync-2.md, A.2): the address in both conventions and the
// readings of the same registers in the other word orders.

import { test } from "node:test";
import assert from "node:assert/strict";
import { addressText, modiconAddress, rawText, readingsInOrders } from "../../web/point-details.js";

test("the address is given in both conventions", () => {
  assert.equal(addressText("holding_register", 10), "HR 10 (40011)");
  assert.equal(addressText("input_register", 0), "IR 0 (30001)");
  assert.equal(addressText("coil", 4), "coil 4 (00005)");
  assert.equal(addressText("discrete_input", 4), "DI 4 (10005)");
  assert.equal(addressText("holding_register", 10, 2), "HR 10–11 (40011–40012)");
});

test("addresses from 9999 on take six digits, as the convention does", () => {
  assert.equal(modiconAddress("holding_register", 9998), "49999");
  assert.equal(modiconAddress("holding_register", 9999), "410000");
  assert.equal(modiconAddress("holding_register", 65535), "465536");
});

const float = (order, raw) => ({ type: "f32", factor: 1, offset: 0, effective_order: order, reading: { raw } });

test("a float is read in each word order; the one in use is marked", () => {
  // 63.2 as float32 is 0x427C 0xCCCD; a CDAB device sends the low word first
  const readings = readingsInOrders(float("CDAB", ["CCCD", "427C"]));
  assert.deepEqual(readings.map((item) => item.order), ["ABCD", "CDAB", "BADC", "DCBA"]);
  assert.equal(readings.find((item) => item.order === "CDAB").value, 63.2);
  assert.deepEqual(readings.filter((item) => item.inUse).map((item) => item.order), ["CDAB"]);
  assert.notEqual(readings.find((item) => item.order === "ABCD").value, 63.2);
});

test("whole numbers follow the order and are scaled", () => {
  const point = { type: "u32", factor: 0.1, offset: 0, effective_order: "ABCD", reading: { raw: ["0001", "0002"] } };
  const valueIn = (order) => readingsInOrders(point).find((item) => item.order === order).value;
  assert.equal(valueIn("ABCD"), 6553.8); // 0x00010002 = 65538, × 0.1
  assert.equal(valueIn("CDAB"), 13107.3); // 0x00020001 = 131073, × 0.1
  assert.equal(valueIn("BADC"), 1677773); // 0x01000200 = 16777728, × 0.1, to seven digits

});

test("a point that two registers do not make has no other readings", () => {
  assert.deepEqual(readingsInOrders({ type: "u16", factor: 1, offset: 0, reading: { raw: ["0001"] } }), []);
  assert.deepEqual(readingsInOrders({ type: "f32", factor: 1, offset: 0, scale_register: 5, reading: { raw: ["0001", "0002"] } }), []);
  assert.deepEqual(readingsInOrders({ type: "f32", factor: 1, offset: 0 }), []);
});

test("the raw registers are shown in hex", () => {
  assert.equal(rawText({ raw: ["CCCD", "427C"] }), "0xCCCD 0x427C");
  assert.equal(rawText(undefined), "");
});
