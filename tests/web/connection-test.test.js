// Test connection (docs/concept-bacnetio-sync-2.md, F.6): each result of the answer in words, and
// every line has its text in every language.

import { test } from "node:test";
import assert from "node:assert/strict";
import { testLines } from "../../web/connection-test.js";

globalThis.document = { documentElement: {}, addEventListener() {} };
globalThis.window = { addEventListener() {} };
const { LANGUAGE_FILES } = await import("../../web/i18n.js");

const keys = (answer) => testLines(answer).map((line) => [line.ok, line.key]);

test("on TCP the connect and the read each have a line, with the times", () => {
  const lines = testLines({ connect: { ok: true, ms: 4 }, read: { ok: true, ms: 23 } });
  assert.deepEqual(lines, [
    { ok: true, key: "conn.connectOk", params: { ms: 4 } },
    { ok: true, key: "conn.readOk", params: { ms: 23 } },
  ]);
});

test("on a serial port there is the read only", () => {
  assert.deepEqual(keys({ connect: null, read: { ok: true, ms: 80 } }), [[true, "conn.readOk"]]);
  // an open connection is used, not cut, and said so
  assert.deepEqual(keys({ connect: { ok: true, open: true }, read: { ok: true, ms: 3 } }), [[true, "conn.alreadyOpen"], [true, "conn.readOk"]]);
});

test("refused, no answer and other failures of the connect are told apart; no read follows", () => {
  assert.deepEqual(keys({ connect: { ok: false, code: "refused" }, read: null }), [[false, "conn.refused"]]);
  assert.deepEqual(keys({ connect: { ok: false, code: "timeout" }, read: null }), [[false, "conn.connectNoAnswer"]]);
  assert.deepEqual(keys({ connect: { ok: false, code: "open", text: "x" }, read: null }), [[false, "conn.connectFailed"]]);
});

test("no answer, an exception and other failures of the read are told apart", () => {
  const read = (fields) => keys({ connect: { ok: true, ms: 1 }, read: { ok: false, ...fields } })[1];
  assert.deepEqual(read({ code: "timeout" }), [false, "conn.readNoAnswer"]);
  assert.deepEqual(read({ code: "exception_02" }), [true, "conn.readException"]);
  assert.deepEqual(read({ code: "crc", text: "x" }), [false, "conn.readFailed"]);
});

test("every line and the button have their text in every language", () => {
  const used = ["conn.test", "conn.testing", "conn.target", "conn.connectOk", "conn.alreadyOpen", "conn.refused", "conn.connectNoAnswer",
    "conn.connectFailed", "conn.readOk", "conn.readNoAnswer", "conn.readException", "conn.readFailed"];
  for (const [language, file] of Object.entries(LANGUAGE_FILES)) {
    for (const key of used) assert.ok(file.texts[key], `${language}: ${key}`);
  }
});
