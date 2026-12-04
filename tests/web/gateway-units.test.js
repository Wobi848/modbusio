// The units behind gateways as a second step, without a browser: which gateways the list shows,
// which ones the chosen rows stand for, the menu with its two choices, and the narrowed search's fold.

import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { documentElement: {} };
const { setLanguage } = await import("../../web/i18n.js");
const { chosenGateways, gatewayRowHtml, gatewayRowId, gatewayUnitsMenuHtml, listedGateways } = await import("../../web/gateway-units.js");
const { dialogHtml, narrowParts } = await import("../../web/shell.js");
setLanguage("en");

const site = {
  devices: [{ key: "tcp:10.0.0.9:502/1" }, { key: "tcp:10.0.0.20:502/1" }, { key: "tcp:10.0.0.5:502/1" }],
  gateways: [
    { address: "10.0.0.9:502", units_searched: false },
    { address: "10.0.0.20:502", units_searched: true },
    { address: "10.0.0.30:502", units_searched: true },
  ],
};

test("a gateway shows in the list until its units are searched, and after when none answered", () => {
  assert.deepEqual(listedGateways(site).map((gateway) => gateway.address), ["10.0.0.9:502", "10.0.0.30:502"]);
  assert.deepEqual(listedGateways(site, "10.0.0.9:502").map((gateway) => gateway.address), ["10.0.0.9:502"]);
  assert.deepEqual(listedGateways({ devices: [] }), [], "an old site without gateways");
  const state = { choice: {}, selecting: false };
  assert.match(gatewayRowHtml(state, site.gateways[0]), /units not searched/);
  assert.match(gatewayRowHtml(state, site.gateways[2]), /no unit answered/);
});

test("the chosen gateways are those chosen and those whose devices are chosen, each once", () => {
  assert.deepEqual(chosenGateways(site, [gatewayRowId("10.0.0.30:502"), "tcp:10.0.0.9:502/1", "tcp:10.0.0.9:502/2"]), ["10.0.0.9:502", "10.0.0.30:502"]);
  assert.deepEqual(chosenGateways(site, ["tcp:10.0.0.5:502/1", "serial:COM3:9600:8E1/1"]), [], "a device on no gateway");
});

test("the menu offers all gateways and the chosen ones, while the site has gateways", () => {
  const state = (changes = {}) => ({ site, menu: "gateway-units", scan: { finished: true }, ...changes });
  const menu = gatewayUnitsMenuHtml(state(), ["tcp:10.0.0.9:502/1"]);
  assert.match(menu, /Search units behind gateways ▾/);
  assert.match(menu, /Of all gateways \(3\)/);
  assert.match(menu, /data-which="chosen">Of the chosen ones \(1\)/);
  assert.match(gatewayUnitsMenuHtml(state(), []), /data-which="chosen" disabled title="Choose gateways/, "nothing chosen: off, with what to do");
  assert.match(gatewayUnitsMenuHtml(state({ scan: { finished: false } }), []), /aria-expanded="true" disabled/, "not while a search runs");
  assert.equal(gatewayUnitsMenuHtml(state({ site: { devices: [], gateways: [] } }), []), "");
});

test("a TCP search narrows to addresses in its own fold, named in its title", () => {
  const search = { mode: "tcp", interface: "", subnet: "", addresses: "10.0.0.21, 10.0.0.20-40", port: "502", gateway: "", gatewayRtu: false, serialPort: "", baud: "9600", frame: "8E1", from: "1", to: "247", timeout: "", retries: "0" };
  assert.deepEqual(narrowParts(search), ["only 10.0.0.21, 10.0.0.20-40"]);
  assert.deepEqual(narrowParts({ ...search, addresses: " " }), []);
  const html = dialogHtml({ menu: "search", search, adapters: [], serialPorts: [], info: {}, searchFolds: {}, explanations: false, scan: { finished: true } });
  assert.match(html, /id="search-addresses"/);
  assert.match(html, /id="fold-narrow"[^>]*aria-expanded="true"/);
  assert.match(html, /Narrow the search · only 10\.0\.0\.21, 10\.0\.0\.20-40/);
});
