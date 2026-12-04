// Direction by RTS in the serial search settings without a browser: the group *Adapter*, off by
// default, and what it puts into the requests (docs/concept-bacnetio-sync-2.md, F.5).

import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { documentElement: {} };
const { setLanguage } = await import("../../web/i18n.js");
const { dialogHtml, adapterParts } = await import("../../web/shell.js");
const { searchRequest, otherSettingsRequest } = await import("../../web/actions.js");
const { rtsDelays, rtsFields } = await import("../../web/rts.js");
const { state } = await import("../../web/store.js");
setLanguage("en");

const search = (changes = {}) => ({ ...state.search, mode: "serial", serialPort: "/dev/ttyUSB0", baud: "19200", frame: "8E1", ...changes });
const stateOf = (changes = {}) => ({
  menu: "search", search: search(changes), adapters: [], serialPorts: [], info: { serial: true }, searchFolds: {}, explanations: false, listened: null, asking: null, findingSettings: false, scan: { finished: true },
});
const expanded = (html, name) => new RegExp(`id="fold-${name}"[^>]*aria-expanded="(true|false)"`).exec(html)?.[1];

test("direction by RTS is off by default, folded under Adapter, with its fields in the page", () => {
  assert.equal(state.search.rts, false);
  const html = dialogHtml(stateOf());
  assert.equal(expanded(html, "adapter"), "false");
  assert.match(html, />\s*<span[^>]*>▸<\/span><span>Adapter<\/span>/);
  assert.match(html, /id="search-rts" data-search-check="rts"(?! checked)/);
  assert.match(html, /id="search-rts-before"/);
  assert.match(html, /id="search-rts-after"/);
  assert.equal(expanded(dialogHtml({ ...stateOf(), search: { ...search(), mode: "tcp" } }), "adapter"), undefined, "a network search has no serial adapter");
});

test("when it is on the group is open and its title names the delays", () => {
  const html = dialogHtml(stateOf({ rts: true, rtsBefore: "3", rtsAfter: "5" }));
  assert.equal(expanded(html, "adapter"), "true");
  assert.match(html, /Adapter · RTS 3\/5 ms/);
  assert.match(html, /id="search-rts"[^>]* checked/);
  assert.deepEqual(adapterParts(search()), []);
});

test("the searches say what the adapter is: the delays when on, null when off, never in the line's text", () => {
  assert.equal(searchRequest(search()).body.endpoint, "serial:/dev/ttyUSB0:19200:8E1");
  assert.equal(searchRequest(search()).body.rts, null);
  const on = searchRequest(search({ rts: true, rtsBefore: "3", rtsAfter: "" })).body;
  assert.equal(on.endpoint, "serial:/dev/ttyUSB0:19200:8E1", "the device key does not change with RTS");
  assert.deepEqual(on.rts, { before_ms: 3, after_ms: 0 });
  assert.deepEqual(otherSettingsRequest(search({ rts: true, rtsBefore: "1", rtsAfter: "4" })).body.rts, { before_ms: 1, after_ms: 4 });
  assert.equal(otherSettingsRequest(search()).body.rts, null);
  assert.deepEqual(rtsDelays(search({ rts: true })), { rts: { before_ms: 2, after_ms: 2 } });
});

test("the fields of a port come from the site: its delays, or off with 2 ms each when the site has none", () => {
  const site = { rts: { COM3: { before_ms: 5, after_ms: 7 } } };
  assert.deepEqual(rtsFields(site, "COM3"), { rts: true, rtsBefore: "5", rtsAfter: "7" });
  assert.deepEqual(rtsFields(site, "COM4"), { rts: false, rtsBefore: "2", rtsAfter: "2" });
  assert.deepEqual(rtsFields({}, "COM3"), { rts: false, rtsBefore: "2", rtsAfter: "2" }, "an older site answer has no RTS");
});

test("a delay that is no number of milliseconds up to 1000 is refused in words", () => {
  for (const bad of ["-1", "1001", "2.5", "abc"]) {
    assert.ok(searchRequest(search({ rts: true, rtsAfter: bad })).error, bad);
    assert.ok(rtsDelays(search({ rts: true, rtsBefore: bad })).error, bad);
  }
  assert.equal(rtsDelays(search({ rts: false, rtsBefore: "abc" })).error, undefined, "off: the delays are not looked at");
});
