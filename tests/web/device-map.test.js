// Map the device (docs/concept-bacnetio-sync-2.md, B, step 9): the ranges by area as the page
// shows them, what *Open in Registers* explores, and the question before a slow line.

import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { documentElement: {}, addEventListener() {} };
globalThis.window = { addEventListener() {} };
globalThis.localStorage = { getItem: () => null, setItem() {} };
const { answersEverywhere, areaRows, exploreRange, mapHtml, percentDone, rangeText } = await import("../../web/device-map.js");
const { EXPLORE_AREAS } = await import("../../web/explorer.js");

const report = (more = {}) => ({
  key: "tcp:127.0.0.2:5020/1", finished: true, area: null, done: 262144, total: 262144, requests: 5321,
  ranges: [
    { area: "holding_register", start: 0, end: 119 },
    { area: "holding_register", start: 1000, end: 1063 },
    { area: "input_register", start: 0, end: 49 },
  ],
  refused: [{ area: "discrete_input", code: "exception_01" }],
  mapped: ["holding_register", "input_register", "coil"],
  stopped: null, stopped_by_user: false,
  ...more,
});

test("a range reads as the trade writes it", () => {
  assert.equal(rangeText({ area: "holding_register", start: 1000, end: 1063 }), "HR 1000–1063");
  assert.equal(rangeText({ area: "input_register", start: 7, end: 7 }), "IR 7");
});

test("every area shows its ranges, none, refused or not mapped", () => {
  const rows = areaRows(report(), EXPLORE_AREAS);
  assert.deepEqual(rows.map((row) => [row.area, row.state, row.ranges.length]), [
    ["holding_register", "ranges", 2], ["input_register", "ranges", 1], ["coil", "none", 0], ["discrete_input", "refused", 0],
  ]);
  assert.equal(rows[3].code, "exception_01");
  const stopped = areaRows(report({ mapped: ["holding_register"], refused: [], stopped_by_user: true }), EXPLORE_AREAS);
  assert.deepEqual(stopped.map((row) => row.state), ["ranges", "ranges", "open", "open"]);
  assert.equal(stopped[1].partly, true, "input registers not asked to their end");
  assert.equal(stopped[0].partly, false);
});

test("Open in Registers explores the range from its start, at most 2000 addresses", () => {
  assert.deepEqual(exploreRange({ area: "holding_register", start: 1000, end: 1063 }), { area: "holding_register", start: "1000", count: "64" });
  assert.deepEqual(exploreRange({ area: "input_register", start: 0, end: 65535 }), { area: "input_register", start: "0", count: "2000" });
});

test("progress in percent of all four areas", () => {
  assert.equal(percentDone({ done: 65536, total: 262144 }), 25);
  assert.equal(percentDone({ done: 0, total: 0 }), 0);
});

test("the map lists each range with its button; a slow line is asked first", () => {
  const state = { explorer: { map: report() }, asking: null };
  const html = mapHtml(state, EXPLORE_AREAS, "Meter");
  assert.equal((html.match(/data-act="open-range"/g) ?? []).length, 3);
  assert.match(html, /HR 1000–1063/);
  assert.match(html, /Map of Meter/);
  assert.match(html, /data-act="close-map"/);
  const running = mapHtml({ explorer: { map: report({ finished: false, area: "input_register", done: 98304 }) }, asking: null }, EXPLORE_AREAS, "Meter");
  assert.match(running, /Mapping … 37 % · Input registers · ranges found: 3/);
  assert.match(running, /data-act="stop-map"/);
  const asking = mapHtml({ explorer: { map: null }, asking: { kind: "map", key: "k", minutes: 7, requests: 5248, answerMs: 80 } }, EXPLORE_AREAS, "");
  assert.match(asking, /about 7 min: about 5248 read requests at 80 ms each/);
  assert.match(asking, /a whole wait for each request without answer/);
  assert.match(asking, /data-act="map-start"/);
});

test("an area answering at every address says that a range means nothing there", () => {
  const everywhere = [{ area: "coil", start: 0, end: 65535 }];
  assert.equal(answersEverywhere(everywhere), true);
  assert.equal(answersEverywhere([{ area: "coil", start: 0, end: 9999 }]), false);
  const html = mapHtml({ explorer: { map: report({ ranges: everywhere }) }, asking: null }, EXPLORE_AREAS, "IO");
  assert.equal((html.match(/answers every address/g) ?? []).length, 1);
  assert.doesNotMatch(mapHtml({ explorer: { map: report() }, asking: null }, EXPLORE_AREAS, "Meter"), /answers every address/);
});

test("an area asked to its end without ranges says none found", () => {
  const html = mapHtml({ explorer: { map: report() }, asking: null }, EXPLORE_AREAS, "Meter");
  assert.match(html, /data-area="coil"><b>Coils<\/b><span class="hint">none found</);
});

test("requests without answer are counted, a lost report is said while the map goes on", () => {
  const quiet = mapHtml({ explorer: { map: report() }, asking: null }, EXPLORE_AREAS, "Meter");
  assert.doesNotMatch(quiet, /without answer/);
  const slow = mapHtml({ explorer: { map: report({ finished: false, timeouts: 12 }) }, asking: null }, EXPLORE_AREAS, "Meter");
  assert.match(slow, /Requests without answer: 12\./);
  const lost = mapHtml({ explorer: { map: report({ finished: false, lost: "Failed to fetch" }) }, asking: null }, EXPLORE_AREAS, "Meter");
  assert.match(lost, /class="strip err" data-strip="map">Mapping/);
  assert.match(lost, /No report from modbusio \(Failed to fetch\); asking again\./);
  assert.match(lost, /data-act="stop-map"/, "Stop stays");
  const removed = mapHtml({ explorer: { map: report({ stopped: { code: "device_removed", text: "" } }) }, asking: null }, EXPLORE_AREAS, "Meter");
  assert.match(removed, /The map ended early: device taken off the site\./);
});
