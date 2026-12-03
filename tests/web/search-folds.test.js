// The folds of the search settings without a browser: which groups there are, when they open, what
// their titles name, and that every field and button of the dialog is still in the page.

import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { documentElement: {} };
const { setLanguage } = await import("../../web/i18n.js");
const { dialogHtml, narrowParts, slowParts } = await import("../../web/shell.js");
const { toggleExplanations } = await import("../../web/search-folds.js");
setLanguage("en");

const search = (changes = {}) => ({ mode: "gateway", interface: "", subnet: "", port: "502", gateway: "", gatewayRtu: false, serialPort: "", baud: "9600", frame: "8E1", from: "1", to: "247", timeout: "", retries: "0", ...changes });
const stateOf = (changes = {}, extra = {}) => ({
  menu: "search", search: search(changes), adapters: [], serialPorts: [], info: { serial: true }, searchFolds: {}, explanations: false, listened: null, asking: null, findingSettings: false, scan: { finished: true }, ...extra,
});
const expanded = (html, name) => new RegExp(`id="fold-${name}"[^>]*aria-expanded="(true|false)"`).exec(html)?.[1];

test("a group is closed while nothing in it is set, open when something is, and its title names it", () => {
  const empty = dialogHtml(stateOf());
  assert.equal(expanded(empty, "narrow"), "false");
  assert.equal(expanded(empty, "slow"), "false");
  const set = dialogHtml(stateOf({ from: "3", to: "20", timeout: "1000" }));
  assert.equal(expanded(set, "narrow"), "true");
  assert.equal(expanded(set, "slow"), "true");
  assert.match(set, /Narrow the search · first unit 3, last unit 20/);
  assert.match(set, /Slow devices · wait 1000 ms/);
  assert.deepEqual(narrowParts(search({ from: "1", to: "247" })), []);
  assert.deepEqual(slowParts(search({ mode: "serial", retries: "2" })), ["retries 2"]);
  assert.deepEqual(slowParts(search({ mode: "gateway", retries: "2" })), [], "retries exist on a line only");
});

test("a group opened or closed by hand stays so", () => {
  const opened = dialogHtml(stateOf({}, { searchFolds: { narrow: true } }));
  assert.equal(expanded(opened, "narrow"), "true");
  const closed = dialogHtml(stateOf({ timeout: "500" }, { searchFolds: { slow: false } }));
  assert.equal(expanded(closed, "slow"), "false");
  assert.match(closed, /Slow devices · wait 500 ms/);
});

test("the explanations are hidden until switched on", () => {
  const state = stateOf();
  assert.doesNotMatch(dialogHtml(state), /class="hint"|class="sub"/);
  assert.match(dialogHtml(state), /Show explanations/);
  toggleExplanations(state);
  const shown = dialogHtml(state);
  assert.match(shown, /Hide explanations/);
  assert.match(shown, /class="hint"/);
  assert.match(shown, /class="sub"/);
});

test("every field and button of the search settings is still in the dialog", () => {
  const fields = {
    tcp: ["search-interface", "search-subnet", "search-port"],
    gateway: ["search-gateway", "search-rtu", "search-from", "search-to", "search-timeout"],
    serial: ["search-port-serial", "search-baud", "search-frame", "search-from", "search-to", "search-timeout", "search-retries"],
  };
  for (const [mode, ids] of Object.entries(fields)) {
    const html = dialogHtml(stateOf({ mode }));
    for (const id of ids) assert.match(html, new RegExp(`id="${id}"`), `${mode}: ${id}`);
    for (const act of ["search", "close-menu", "search-mode", "explanations"]) assert.match(html, new RegExp(`data-act="${act}"`), `${mode}: ${act}`);
  }
  const serial = dialogHtml(stateOf({ mode: "serial" }));
  for (const act of ["listen", "find-settings", "other-settings-ask"]) assert.match(serial, new RegExp(`data-act="${act}"`), act);
  assert.doesNotMatch(dialogHtml(stateOf({ mode: "gateway" })), /search-retries|data-act="listen"/);
});

test("the group of the line opens while it shows a result", () => {
  assert.equal(expanded(dialogHtml(stateOf({ mode: "serial" })), "line"), "false");
  assert.equal(expanded(dialogHtml(stateOf({ mode: "serial" }, { findingSettings: true, scan: { finished: false } })), "line"), "true");
});

test("the serial line warning shows without explanations, other modes have none", () => {
  const warning = /Listen first: another master on the line would collide/;
  assert.match(dialogHtml(stateOf({ mode: "serial" })), warning);
  assert.doesNotMatch(dialogHtml(stateOf({ mode: "gateway" })), warning);
  assert.doesNotMatch(dialogHtml(stateOf({ mode: "tcp" })), warning);
});
