// Own traffic (docs/concept-bacnetio-sync-2.md, F.2): the page's list, filter and words.

import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { documentElement: {}, addEventListener() {} };
globalThis.window = { addEventListener() {} };
const { outcomeText, shownExchanges, serverRestarted, takeTraffic, trafficChanged, trafficCard, NO_TRAFFIC } = await import("../../web/traffic.js");
const { bytesHtml } = await import("../../web/analyser.js");

const exchange = (number, device, outcome = { kind: "answered" }) => ({
  number, at_ms: 1_700_000_000_000 + number, device, unit: 1, function: 3, rtu: false,
  request: "00 01 00 00 00 06 01 03 00 00 00 02", answer: "00 01 00 00 00 07 01 03 04 00 01 00 02", answer_us: 1500, outcome,
});
const counters = (requests) => ({ requests, answers: requests, exceptions: 0, timeouts: 0, damaged: 0 });

test("new exchanges are added to the held ones and the oldest go beyond what the server keeps", () => {
  const held = { ...NO_TRAFFIC, exchanges: [exchange(1, "a"), exchange(2, "a")] };
  const next = takeTraffic(held, { counters: counters(3), kept: 3, exchanges: [exchange(3, "a"), exchange(4, "a")] });
  assert.deepEqual(next.exchanges.map((item) => item.number), [2, 3, 4]);
  assert.equal(next.counters.requests, 3);
});

test("the page draws again only for new exchanges or changed counters", () => {
  const held = { ...NO_TRAFFIC, counters: counters(1), exchanges: [exchange(1, "a")] };
  assert.equal(trafficChanged(held, { counters: counters(1), exchanges: [] }), false);
  assert.equal(trafficChanged(held, { counters: counters(2), exchanges: [] }), true);
  assert.equal(trafficChanged(held, { counters: counters(1), exchanges: [exchange(2, "a")] }), true);
});

test("the device filter keeps one device's exchanges, newest first", () => {
  const traffic = { ...NO_TRAFFIC, exchanges: [exchange(1, "a"), exchange(2, "b"), exchange(3, "a")], device: "a" };
  assert.deepEqual(shownExchanges(traffic).map((item) => item.number), [3, 1]);
  assert.deepEqual(shownExchanges({ ...traffic, device: "" }).map((item) => item.number), [3, 2, 1]);
});

test("every way an exchange can end is said in words", () => {
  assert.equal(outcomeText({ kind: "answered" }), "answered");
  assert.equal(outcomeText({ kind: "exception", code: 2 }), "exception 02: no data at this address");
  assert.equal(outcomeText({ kind: "exception", code: 11 }), "exception 0B: device behind gateway silent");
  assert.equal(outcomeText({ kind: "timeout" }), "no answer");
  assert.equal(outcomeText({ kind: "damaged" }), "damaged answer");
  assert.equal(outcomeText({ kind: "failed", code: "closed" }), "connection closed");
  assert.equal(outcomeText({ kind: "cancelled" }), "Cancelled");
});

test("a Modbus TCP frame is named by the MBAP header's parts, an RTU frame by unit, function, data and CRC", () => {
  const tcp = bytesHtml("00 01 00 00 00 06 01 03 00 00 00 02", true);
  for (const label of ["Transaction", "Protocol", "Length", "Unit", "Function", "Data"]) assert.match(tcp, new RegExp(`<small>${label}</small>`));
  assert.doesNotMatch(tcp, /CRC/);
  const rtu = bytesHtml("01 03 00 00 00 02 C4 0B");
  for (const label of ["Unit", "Function", "Data", "CRC"]) assert.match(rtu, new RegExp(`<small>${label}</small>`));
});

test("the card shows request and answer of each exchange, a timeout without answer bytes, and a disabled save while empty", () => {
  const timeout = { ...exchange(2, "a", { kind: "timeout" }), answer: "", answer_us: null };
  const traffic = { ...NO_TRAFFIC, counters: counters(2), exchanges: [exchange(1, "a"), timeout] };
  const html = trafficCard(traffic, [{ key: "a", name: "Drive" }], (device) => device.name);
  assert.equal((html.match(/class="traffic-exchange"/g) ?? []).length, 2);
  assert.match(html, /no answer/);
  assert.match(html, /No answer bytes\./);
  assert.match(html, /href="\/api\/traffic\.pcapng"/);
  assert.match(html, /<option value="a">Drive<\/option>/);
  const filtered = trafficCard({ ...traffic, device: "a" }, [], String);
  assert.match(filtered, /href="\/api\/traffic\.pcapng\?device=a"/);
  const empty = trafficCard(NO_TRAFFIC, [], String);
  assert.match(empty, /Nothing sent yet\./);
  assert.match(empty, /<button type="button" class="quiet" disabled>Save for Wireshark/);
});

test("every text of the card exists in every language", async () => {
  const { LANGUAGE_FILES } = await import("../../web/i18n.js");
  const keys = ["title", "lead", "requests", "answers", "exceptions", "timeouts", "damaged", "reset", "resetDone", "device", "allDevices", "save", "none", "shown", "after", "noAnswerBytes", "transactionPart", "protocolPart", "lengthPart"].map((name) => `tr.${name}`);
  for (const [language, file] of Object.entries(LANGUAGE_FILES)) {
    for (const key of keys) assert.ok(file.texts[key], `${language}: ${key}`);
  }
});

test("a restarted server is noticed by its start time, not by the numbers", () => {
  const held = { ...NO_TRAFFIC, exchanges: [exchange(500, "a")] };
  assert.equal(serverRestarted(held, { started_ms: 10 }), false, "nothing held from a server yet");
  const known = takeTraffic(held, { counters: counters(1), kept: 2000, started_ms: 10, exchanges: [] });
  assert.equal(known.started, 10);
  assert.equal(serverRestarted(known, { started_ms: 10 }), false);
  assert.equal(serverRestarted(known, { started_ms: 99 }), true);
});
