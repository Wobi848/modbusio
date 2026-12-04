// The right column only when something is chosen, and a device's data in it, without a browser.
// The browser side is tests/ui/20-device-data.

import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { documentElement: {} };
globalThis.matchMedia = () => ({ matches: true });
const { setLanguage } = await import("../../web/i18n.js");
const { viewWorkspace } = await import("../../web/workspace.js");
const { AREAS, state } = await import("../../web/store.js");

const KEY = "tcp:10.0.0.5:502/1";
const OTHER = "tcp:10.0.0.5:502/2";
const POINT = { name: "Flow", group: "", area: "holding_register", address: 0, count: 1, type: "u16", unit: "", factor: 1, offset: 0, reading: { text: "1", value: 1, raw: [1] } };

function reset() {
  setLanguage("en");
  Object.assign(state, {
    area: "workspace", areas: AREAS, info: { serial: true }, scan: { finished: true, notes: [], devices: [] }, menu: null, asking: null, leaving: false,
    site: { id: "s", name: "Muster", devices: [
      { key: KEY, line: "10.0.0.5:502", unit: 1, name: "Heat meter", profile: "p", profile_name: "EM", points: 1, limits: { most_registers: 125 }, server_id: "07" },
      { key: OTHER, line: "10.0.0.5:502", unit: 2, name: "Heat meter 2", profile: "p", profile_name: "EM", points: 1 },
    ] },
    sites: [{ id: "s", name: "Muster", open: true, devices: 2 }], selected: null, selectedLine: null, selectedPoint: null, collapsed: {}, choice: {},
    readings: {}, watch: [], recording: { series: [], running: false }, journal: { entries: [], standing: 0 }, pointFilter: "", pointView: "all", pointAreas: [],
    profiles: [], sorts: {}, siteSearch: "", live: false, compare: null, printing: false, deviceDetailOpen: false, pointFolds: {},
  });
}

const html = () => viewWorkspace(state).html;

test("the device list has no column until a device is chosen", () => {
  reset();
  assert.doesNotMatch(html(), /<aside/);
  state.choice = { devices: { chosen: [KEY] } };
  assert.match(html(), /<aside class="detail[^"]*"[^>]*data-keep="device-detail"/);
});

test("the point list has no column until a point is chosen or the device data are asked for", () => {
  reset();
  state.selected = KEY;
  state.readings[KEY] = { points: [POINT], failed: 0, notes: [], readAt: new Date() };
  assert.doesNotMatch(html(), /<aside/);
  state.deviceDetailOpen = true;
  const data = html();
  for (const part of ["device-name", "device-profile", "compare-with", 'data-act="read-device"', 'data-act="explore-device"', 'data-act="import-for-device"', 'data-act="identify"', 'data-act="server-id"', 'data-act="ask-remove-device"', 'data-act="close-device-data"', "/api/points.csv?key="]) {
    assert.ok(data.includes(part), `${part} is in the device data`);
  }
  assert.match(data, /at most 125 registers/);
  state.deviceDetailOpen = false;
  state.selectedPoint = "Flow";
  assert.match(html(), /point-detail/);
});
