// Choosing rows as in a file manager (docs/concept-bacnetio-sync-2.md, A.3), without a browser:
// `node --test tests/web/*.test.js`. The browser side is tests/ui/15-selection.

import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { documentElement: {} };
const { setLanguage } = await import("../../web/i18n.js");
const { choose, moveFrom, rangeBetween } = await import("../../web/selection.js");
const { chosenIds } = await import("../../web/choice.js");
const { deviceRowsText, pointRowsText, profilePointRowsText, registerRowsText } = await import("../../web/rows-text.js");
const { chosenHtml } = await import("../../web/chosen-detail.js");
const { viewWorkspace } = await import("../../web/workspace.js");
const { viewExplorer } = await import("../../web/explorer.js");
const { AREAS, state } = await import("../../web/store.js");

const KEY = "tcp:10.0.0.5:502/1";
const point = (name, address, extra = {}) => ({ name, group: "", area: "holding_register", address, count: 1, type: "u16", unit: "", factor: 1, reading: { text: "7", value: 7, raw: [7] }, ...extra });
const POINTS = [point("Alpha", 0), point("Beta", 1, { unit: "A" }), point("Gamma", 2), point("Delta", 3)];
const SHOWN = ["Alpha", "Beta", "Gamma", "Delta"];

function reset() {
  setLanguage("en");
  Object.assign(state, {
    area: "workspace", areas: AREAS, info: { serial: true }, scan: { finished: true, notes: [], devices: [] }, menu: null, asking: null,
    site: { id: "s", name: "Muster", devices: [{ key: KEY, name: "Meter", line: "10.0.0.5:502", unit: 1, profile: "p", profile_name: "P", points: 4 }] },
    selected: KEY, selectedLine: null, selectedPoint: null, readings: { [KEY]: { points: POINTS, failed: 0, notes: [] } },
    pointFilter: "", pointView: "all", pointAreas: [], pointFolds: {}, sorts: {}, watch: [], choice: {}, selecting: false,
    recording: { series: [], interval: 10, running: false }, journal: { entries: [], standing: 0 },
  });
}

test("a click chooses one row, Ctrl+click adds or takes away, Shift+click chooses a range", () => {
  let now = { shown: SHOWN, chosen: [], anchor: null };
  now = { ...now, ...choose(now, "Beta") };
  assert.deepEqual(now.chosen, ["Beta"]);
  now = { ...now, ...choose(now, "Delta", { toggle: true }) };
  assert.deepEqual(now.chosen, ["Beta", "Delta"]);
  now = { ...now, ...choose(now, "Beta", { toggle: true }) };
  assert.deepEqual(now.chosen, ["Delta"]);
  now = { ...now, ...choose(now, "Alpha") };
  now = { ...now, ...choose(now, "Gamma", { range: true }) };
  assert.deepEqual(now.chosen, ["Alpha", "Beta", "Gamma"], "a range from the row clicked first");
  assert.deepEqual(rangeBetween(SHOWN, "Delta", "Beta"), ["Beta", "Gamma", "Delta"], "either order");
});

test("the arrows move inside the list and stop at its ends", () => {
  assert.equal(moveFrom(SHOWN, "Beta", 1), "Gamma");
  assert.equal(moveFrom(SHOWN, "Alpha", -1), "Alpha");
  assert.equal(moveFrom(SHOWN, "Delta", Infinity), "Delta");
  assert.equal(moveFrom(SHOWN, null, 1), "Alpha", "with none chosen yet the first row");
});

test("one chosen row is the one the details show, several are the choice itself", () => {
  reset();
  assert.deepEqual(chosenIds(state, "points"), []);
  state.selectedPoint = "Beta";
  assert.deepEqual(chosenIds(state, "points"), ["Beta"]);
  state.choice.points = { chosen: ["Alpha", "Gamma"], anchor: "Alpha", cursor: "Gamma" };
  assert.deepEqual(chosenIds(state, "points"), ["Alpha", "Gamma"]);
  state.explorer.row = 5;
  assert.deepEqual(chosenIds(state, "registers"), ["5"], "the explorer's one row");
  assert.deepEqual(chosenIds(state, "devices"), [], "a device is opened by a click, not chosen");
});

test("a chosen row is drawn active; several chosen show their count and what applies to all", () => {
  reset();
  state.choice.points = { chosen: ["Alpha", "Gamma"], anchor: "Alpha", cursor: "Gamma" };
  const { html } = viewWorkspace(state);
  assert.equal((html.match(/class="row mpoints active"/g) ?? []).length, 2);
  assert.match(html, /<b>2 chosen<\/b>/);
  assert.match(html, /data-act="watch-chosen" aria-pressed="false">Watch/);
  assert.match(html, /data-act="record-chosen" aria-pressed="false">Record/);
  assert.match(html, /data-act="copy-rows">Copy rows/);
  assert.doesNotMatch(html, /add-selected/, "adding to a profile is for registers");
});

test("the row says watched or recorded in its state column, and the buttons show when all chosen are on", () => {
  reset();
  state.choice.points = { chosen: ["Alpha", "Beta"], anchor: "Alpha", cursor: "Beta" };
  state.watch = [{ key: KEY, point: "Alpha" }, { key: KEY, point: "Beta" }];
  state.recording.series = [{ device: KEY, point: "Beta" }];
  const { html } = viewWorkspace(state);
  const rowOf = (name) => html.slice(html.indexOf(`data-point="${name}"`)).split("</div>")[0];
  assert.match(rowOf("Alpha"), /chip accent state">watched/);
  assert.doesNotMatch(rowOf("Alpha"), /recorded/);
  assert.match(rowOf("Beta"), /chip accent state">recorded/);
  assert.doesNotMatch(rowOf("Gamma"), /watched|recorded/);
  assert.doesNotMatch(html, /class="quick|quick-watch|quick-record/, "the switches of the list are gone");
  assert.match(html, /data-act="watch-chosen" aria-pressed="true"/, "all chosen are watched");
  assert.match(html, /data-act="record-chosen" aria-pressed="false"/, "only one of two is recorded");
});

test("Copy rows gives tab-separated lines a spreadsheet takes as cells", () => {
  assert.equal(pointRowsText([POINTS[1], { ...POINTS[0], group: "Water", reading: { error: "exception_02" } }]), "\tBeta\tHR 1\t7\tA\nWater\tAlpha\tHR 0\texception_02\t");
  assert.equal(deviceRowsText([{ name: "Meter", line: "10.0.0.5:502", unit: 1, profile_name: "P", vendor: "ACME", product: "M1" }]), "Meter\t10.0.0.5:502\t1\tP\tACME M1");
  assert.equal(registerRowsText("holding_register", [{ address: 3, value: 7, signed: 7, hex: "0007", text: "" }]), "HR 3\t7\t7\t0007\t");
  assert.equal(registerRowsText("coil", [{ address: 3, value: true }, { address: 4, value: false }]), "coil 3\t1\ncoil 4\t0");
  assert.equal(profilePointRowsText([{ name: "Flow", group: "Water", area: "input_register", address: 9, type: "f32", factor: 1, unit: "m3" }]), "Flow\tWater\tIR 9\tf32\t1\tm3");
});

test("several registers chosen offer Add selected to profile … with the type and order the explorer suggests", () => {
  reset();
  state.explorer.key = KEY;
  state.explorer.order = "CDAB";
  state.explorer.result = { found: 3, key: KEY, area: "holding_register", rows: [10, 11, 12].map((address) => ({ address, value: address, signed: address, hex: "000A", text: "", pairs: [] })) };
  state.choice.registers = { chosen: ["10", "11"], anchor: "10", cursor: "11" };
  let { html } = viewExplorer(state);
  assert.equal((html.match(/class="row registers active"/g) ?? []).length, 2);
  assert.match(html, /<b>2 chosen<\/b>/);
  assert.match(html, /data-act="add-selected">Add selected to profile …/);
  assert.match(html, /data-act="copy-rows"/);
  assert.doesNotMatch(html, /data-act="watch-chosen"/, "watching is for points");
  state.explorer.addingMany = { group: "" };
  html = viewExplorer(state).html;
  assert.match(html, /as u16, word order CDAB\. Nothing is written to the device/);
  assert.match(html, /data-act="save-selected">Add 2 points/);
  state.explorer.area = "coil";
  assert.match(chosenHtml(state, "registers"), /as bool/);
});

test("several devices and several profile points chosen offer Copy rows", () => {
  reset();
  state.choice.devices = { chosen: [KEY, "tcp:10.0.0.5:502/2"], anchor: KEY, cursor: KEY };
  assert.match(chosenHtml(state, "devices"), /<b>2 chosen<\/b>[\s\S]*data-act="copy-rows"/);
  state.choice["profile-points"] = { chosen: ["0", "1", "2"], anchor: "0", cursor: "2" };
  assert.match(chosenHtml(state, "profile-points"), /<b>3 chosen<\/b>/);
});

test("with the tick boxes on every row has one, and a chosen row's box is ticked", () => {
  reset();
  state.selecting = true;
  state.choice.points = { chosen: ["Beta", "Delta"], anchor: "Beta", cursor: "Delta" };
  const { html } = viewWorkspace(state);
  assert.equal((html.match(/<input type="checkbox" class="pick"/g) ?? []).length, 4);
  assert.equal((html.match(/class="pick"[^>]*checked/g) ?? []).length, 2);
  assert.match(html, /class="rows picking"/);
  state.selecting = false;
  assert.doesNotMatch(viewWorkspace(state).html, /class="pick"/);
});
