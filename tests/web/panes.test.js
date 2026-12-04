// The three panes, the title bar of one line and the quiet point list, without a browser:
// `node --test tests/web/*.test.js`. The browser side of the same functions is tests/ui/19-panes.

import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { documentElement: {} };
const { setLanguage } = await import("../../web/i18n.js");
const { areaCounts, changedNames, shownPoints, viewCounts } = await import("../../web/point-views.js");
const { nextbarHtml, sideHtml } = await import("../../web/shell.js");
const { leaveHtml } = await import("../../web/leave.js");
const { viewWorkspace } = await import("../../web/workspace.js");
const { AREAS, state, windowTitle } = await import("../../web/store.js");

const KEY = "tcp:10.0.0.5:502/1";
const OTHER = "tcp:10.0.0.5:502/2";
const SERIAL = "serial:COM3:9600:8E1/3";
const point = (name, area, address, extra = {}) => ({ name, group: "", area, address, count: 1, type: "u16", unit: "", factor: 1, reading: { text: "1", value: 1, raw: [1] }, ...extra });
const POINTS = [
  point("Flow", "holding_register", 0, { group: "Water" }),
  point("Return", "holding_register", 2, { group: "Water", reading: { error: "exception_02" } }),
  point("Run", "coil", 0, { group: "Control" }),
  point("Level", "input_register", 4),
];

function reset() {
  setLanguage("en");
  Object.assign(state, {
    area: "workspace", areas: AREAS, info: { serial: true }, scan: { finished: true, notes: [], devices: [] }, menu: null, asking: null, leaving: false,
    site: { id: "s", name: "Muster", devices: [
      { key: KEY, line: "10.0.0.5:502", unit: 1, name: "Heat meter", profile: "p", profile_name: "EM", points: 4, limits: { most_registers: 125 } },
      { key: OTHER, line: "10.0.0.5:502", unit: 2, name: "Heat meter 2", profile: "p", profile_name: "EM", points: 4, limits: { most_registers: 125 } },
      { key: SERIAL, line: "COM3 9600 8E1", unit: 3, name: "Drive", profile: null, points: 0 },
    ] },
    sites: [{ id: "s", name: "Muster", open: true, devices: 3 }], selected: null, selectedLine: null, selectedPoint: null, collapsed: {},
    readings: {}, watch: [], recording: { series: [], running: false }, journal: { entries: [], standing: 0 }, pointFilter: "", pointView: "all", pointAreas: [],
    profiles: [], sorts: {}, siteSearch: "", live: false, compare: null, printing: false, unlocked: false,
  });
}

test("the list shows what the search, the view and the ticked areas let through", () => {
  reset();
  state.journal = { entries: [{ id: 1, device: KEY, point: "Flow", standing: true }, { id: 2, device: KEY, point: "Run", standing: false }, { id: 3, device: OTHER, point: "Level", standing: true }], standing: 2 };
  const names = () => shownPoints(state, KEY, POINTS).map((one) => one.name);
  assert.deepEqual(names(), ["Flow", "Return", "Run", "Level"]);
  state.pointView = "faults";
  assert.deepEqual(names(), ["Return"]);
  state.pointView = "changed";
  assert.deepEqual(names(), ["Flow"], "only a value written on this device and not put back");
  assert.deepEqual([...changedNames(state, OTHER)], ["Level"]);
  state.pointView = "all";
  state.pointAreas = ["coil", "input_register"];
  assert.deepEqual(names(), ["Run", "Level"]);
  state.pointFilter = "level";
  assert.deepEqual(names(), ["Level"]);
});

test("the views and the Areas menu count what the device has", () => {
  reset();
  state.journal = { entries: [{ device: KEY, point: "Flow", standing: true }], standing: 1 };
  assert.deepEqual(viewCounts(state, KEY, POINTS), { all: 4, faults: 1, changed: 1 });
  assert.deepEqual(areaCounts(POINTS), [["holding_register", 2], ["input_register", 1], ["coil", 1]], "only areas the device has, discrete inputs left out");
});

test("the window title names the open device, the site and modbusio, each once", () => {
  reset();
  assert.equal(windowTitle(state, { title: "Heat meter" }), "Heat meter · Muster · modbusio");
  assert.equal(windowTitle(state, { title: "Muster" }), "Muster · modbusio", "the site's own list is not named twice");
  assert.equal(windowTitle({ site: { name: "" } }, { title: "Problems" }), "Problems · modbusio");
});

test("the navigation pane holds the site, the search, the devices by wire, the areas, then settings and help", () => {
  reset();
  const html = sideHtml(state);
  const order = ["site-switch", 'id="site-search"', 'data-area="workspace"', 'role="tree"', 'data-area="explorer"', 'data-area="analyser"', 'href="#/settings"', 'href="#/help"'].map((part) => html.indexOf(part));
  assert.ok(order.every((at) => at >= 0), `a part is missing: ${order}`);
  assert.deepEqual(order, [...order].sort((a, b) => a - b), "in the order of the concept");
  assert.equal((html.match(/data-act="select-line"/g) ?? []).length, 2, "a wire for the TCP address, one for the serial port");
  assert.match(html, /data-act="select-device" data-key="tcp:10\.0\.0\.5:502\/1"/);
  assert.match(html, /<a href="#\/workspace" data-area="workspace" data-act="select-device" data-key="" aria-current="page"/, "the site's own row is the page you are on");
  state.selected = KEY;
  assert.doesNotMatch(sideHtml(state), /data-area="workspace"[^>]*aria-current/, "with a device open the tree's row is the current one");
  state.areas = AREAS.filter((area) => area !== "analyser");
  assert.doesNotMatch(sideHtml(state), /data-area="analyser"/, "no bus analyser where there is no serial port (Android)");
});

test("a wire folds shut, shows its uneven settings and a device its problems", () => {
  reset();
  state.site.devices[0].line = "COM3 9600 8E1";
  state.site.devices[0].key = "serial:COM3:9600:8E1/1";
  state.site.devices[1].line = "COM3 19200 8E1";
  state.site.devices[1].key = "serial:COM3:19200:8E1/2";
  state.readings = { [SERIAL]: { points: [point("A", "coil", 0, { reading: { error: "x" } }), point("B", "coil", 1)] } };
  state.site.devices[2].profile = "p";
  const html = sideHtml(state);
  assert.match(html, /chip err" title="devices on this wire are not all set alike">⚠ 1/, "the fault mark of the wire");
  assert.match(html, /class="chip err" title="1 problems on this device">1<\/span><span class="count mono">3/, "the problem mark of a device");
  state.collapsed = { COM3: true };
  assert.doesNotMatch(sideHtml(state), /data-key="serial:COM3/, "the devices of a folded wire are not listed");
  assert.match(sideHtml(state), /data-act="toggle-line" data-line="COM3" aria-expanded="false"/);
});

test("the site menu offers leaving, and the question names the values not put back", () => {
  reset();
  state.menu = "sites";
  assert.match(sideHtml(state), /id="site-choice-leave"[^>]*data-act="leave">Leave the site</);
  assert.equal(leaveHtml(state), "");
  state.leaving = true;
  state.journal = { entries: [], standing: 2 };
  const asked = leaveHtml(state);
  assert.match(asked, /You wrote 2 values and did not put them back/);
  for (const act of ["leave-stay", "leave-anyway", "leave-show"]) assert.match(asked, new RegExp(`data-act="${act}"`));
  state.journal.standing = 1;
  assert.match(leaveHtml(state), /You wrote one value/);
});

test("the title bar is one line: title, facts, Read again and More …", () => {
  reset();
  state.selected = KEY;
  state.readings[KEY] = { points: POINTS, failed: 1, notes: [], readAt: new Date(2026, 11, 4, 9, 14, 5) };
  const view = viewWorkspace(state);
  assert.equal(view.title, "Heat meter");
  assert.match(view.lead, /profile EM, 4 points/);
  assert.match(view.lead, /read 09:14:05/);
  const bar = nextbarHtml(view);
  assert.equal((bar.match(/<h1>/g) ?? []).length, 1);
  assert.match(bar, /data-act="read-device">Read again/);
  assert.match(bar, /id="more-menu"[^>]*aria-expanded="false">More …/);
  assert.doesNotMatch(bar, /print-open|toggle-live/, "closed, the menu holds nothing on the bar");
  assert.doesNotMatch(view.lead, /Choose|Search for/, "no sentence of explanation among the facts");
});

test("More … of a device holds live values, the device's data, exports, compare and print", () => {
  reset();
  state.selected = KEY;
  state.readings[KEY] = { points: POINTS, failed: 0, notes: [], readAt: new Date() };
  state.menu = "more";
  const menu = nextbarHtml(viewWorkspace(state));
  for (const part of ['data-act="toggle-live"', 'data-act="open-device-detail"', "/api/points.csv?key=", "/api/points.xlsx?key=", `data-act="compare-start" data-key="${OTHER}"`, 'data-act="print-open"']) {
    assert.ok(menu.includes(part), `${part} is in the menu`);
  }
  state.readings = {};
  const unread = nextbarHtml(viewWorkspace(state));
  assert.doesNotMatch(unread, /toggle-live|print-open|Read again/, "nothing to switch live or print before the device is read");
});

test("More … of the device list holds Add device, the exports and, for a wire, removing it", () => {
  reset();
  state.menu = "more";
  const all = nextbarHtml(viewWorkspace(state));
  for (const part of ['data-act="add-device-menu"', 'id="export-devices-csv"', 'id="export-site-xlsx"', 'id="export-site-json"']) assert.ok(all.includes(part), part);
  assert.doesNotMatch(all, /ask-remove-line/);
  state.selectedLine = "10.0.0.5:502";
  const wire = viewWorkspace(state);
  assert.equal(wire.title, "10.0.0.5:502");
  assert.match(nextbarHtml(wire), /data-act="ask-remove-line"/);
  assert.equal(wire.lead, "2 devices on this line.");
});

test("the point list is quiet: only its search, the views and the Areas menu above it", () => {
  reset();
  state.selected = KEY;
  state.readings[KEY] = { points: POINTS, failed: 0, notes: [] };
  state.journal = { entries: [{ device: KEY, point: "Flow", standing: true }], standing: 1 };
  const { html } = viewWorkspace(state);
  const toolbar = html.slice(html.indexOf('<div class="toolbar">'), html.indexOf('<div class="rows"'));
  assert.equal((toolbar.match(/<button/g) ?? []).length, 5, "back on a phone, three views, Areas");
  assert.match(toolbar, /id="point-filter"/);
  assert.match(toolbar, /data-view="all"[^>]*>All <span class="n ">4/);
  assert.match(toolbar, /data-view="faults"[^>]*>Faults <span class="n err">1/);
  assert.match(toolbar, /data-view="changed"[^>]*>Changed by you <span class="n warn">1/);
  assert.match(toolbar, /id="areas-menu"[^>]*>Areas ▾/);
  assert.doesNotMatch(toolbar, /print-open|read-device|toggle-live/);
  assert.match(html, /class="row mpoints err"[^>]*data-point="Return"/, "a point in fault is marked for bold");
  assert.match(html, /class="row mpoints changed"[^>]*data-point="Flow"/, "a point changed by you is marked for bold");
  assert.match(html, /class="row mpoints"[^>]*data-point="Run"/, "the others carry no mark");
  assert.match(html, /<div class="row group" data-group="Water" role="presentation"><span class="name">Water<\/span><span class="count">2<\/span>/, "a group is a line with its count");
});

test("the Areas menu ticks areas and says which are chosen", () => {
  reset();
  state.selected = KEY;
  state.readings[KEY] = { points: POINTS, failed: 0, notes: [] };
  state.menu = "areas";
  state.pointAreas = ["coil"];
  const { html } = viewWorkspace(state);
  assert.match(html, /id="area-holding_register"[^>]*><span class="mono sub">HR<\/span><span>Holding registers<\/span><span class="n">2</);
  assert.match(html, /id="area-coil"[^>]*checked/);
  assert.match(html, /class="quiet chosen" data-act="areas-menu"[^>]*>Areas · coil ▾/);
  assert.doesNotMatch(html, /Run<\/span>.*Flow/s);
  assert.doesNotMatch(html, /data-point="Flow"/, "holding registers are out of the list");
});
