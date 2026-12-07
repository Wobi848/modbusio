// AI access (docs/concept-ai.md): the card's second switch, the request window with each place,
// its old and new value and the AI's reason, the countdown, and the leaving check naming writes
// the AI asked for.

import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { documentElement: {}, addEventListener() {} };
globalThis.window = { addEventListener() {} };
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.location = { port: "8082" };
const { aiCardHtml, aiChipHtml, aiRequestHtml, deviceAddress, deviceOf, mcpUrl, placeText, secondsLeft, sinceLastPoll } = await import("../../web/ai-access.js");
const { byAiText } = await import("../../web/leave.js");

const DRIVE = "tcp:127.0.0.3:5020/2";
const site = { devices: [{ key: DRIVE, name: "Drive", line: "127.0.0.3:5020", unit: 2 }] };
const place = { device: DRIVE, point: "Set frequency", area: "holding_register", address: 1, before: [2500], before_text: "25 Hz", written: [3000], text: "30 Hz" };
const ON = { ai_access: true };
const request = { id: "abc", tool: "write_point", places: [place], reason: "<b>test</b>", read_ms: 0, expires_ms: 60000 };

test("a device is named by its name on the site, else by its key", () => {
  assert.equal(deviceOf(site.devices, DRIVE), "Drive");
  assert.equal(deviceOf(site.devices, "tcp:10.0.0.1:502/1"), "tcp:10.0.0.1:502/1");
  assert.equal(deviceOf(site.devices, null), "");
  assert.equal(mcpUrl(8082), "http://127.0.0.1:8082/mcp");
});

test("a place names its point and its area with the address", () => {
  assert.equal(placeText(place), "Set frequency · HR 1");
  assert.equal(placeText({ ...place, point: null, area: "coil", address: 7 }), "coil 7");
});

test("a request counts down to 0 and never below", () => {
  assert.equal(secondsLeft(request, 0), 60);
  assert.equal(secondsLeft(request, 59001), 1);
  assert.equal(secondsLeft(request, 70000), 0);
});

test("the request window shows old and new value and the reason as text, with Allow and Refuse", () => {
  const html = aiRequestHtml({ site, ai: { requests: [request, { ...request, id: "next" }] } }, 30000);
  assert.match(html, /<td>Drive<br><span[^>]*>127\.0\.0\.3:5020 · unit 2<\/span><\/td>/);
  assert.match(html, /25 Hz.*<b>30 Hz<\/b>/s);
  assert.match(html, /&lt;b&gt;test&lt;\/b&gt;/, "the AI's words are never markup");
  assert.match(html, /data-act="ai-answer" data-id="abc" data-allow="true"/);
  assert.match(html, /data-allow="false"/);
  assert.match(html, /30 s/);
  assert.match(html, /1 more requests wait/);
  assert.equal(aiRequestHtml({ site, ai: { requests: [] } }), "");
});

test("AI may write is offered only with AI access on, and only to check while writing is unlocked", () => {
  const off = aiCardHtml({ site, info: ON, unlocked: true, ai: { on: false, calls: [] } });
  assert.doesNotMatch(off, /ai-may-write/);
  const locked = aiCardHtml({ site, info: ON, unlocked: false, ai: { on: true, may_write: false, calls: [] } });
  assert.match(locked, /id="ai-may-write" disabled/);
  // unlocking asks first, with the question every write asks
  assert.match(locked, /data-act="ai-unlock-ask"/);
  assert.doesNotMatch(locked, /data-act="unlock"/);
  const asking = aiCardHtml({ site, info: ON, unlocked: false, asking: { kind: "ai-unlock" }, ai: { on: true, may_write: false, calls: [] } });
  assert.match(asking, /Unlock writing for this session\?/);
  assert.match(asking, /Writing changes the plant/);
  assert.match(asking, /data-act="unlock"/);
  assert.match(asking, /data-act="cancel-ask"/);
  const open = aiCardHtml({ site, info: ON, unlocked: true, ai: { on: true, may_write: true, calls: [] } });
  assert.match(open, /id="ai-may-write" checked>/);
  assert.doesNotMatch(open, /data-act="(ai-unlock-ask|unlock)"/);
});

test("the card is not offered where the system has no AI access (Android)", () => {
  assert.equal(aiCardHtml({ site, info: { ai_access: false }, ai: { on: false, calls: [] } }), "");
  assert.match(aiCardHtml({ site, info: { ai_access: true }, ai: { on: false, calls: [] } }), /class="card ai-access"/);
});

test("the card is hidden unless /api/info says ai_access is true", () => {
  assert.equal(aiCardHtml({ site, ai: { on: false, calls: [] } }), "");
  assert.equal(aiCardHtml({ site, info: null, ai: { on: false, calls: [] } }), "");
  assert.equal(aiCardHtml({ site, info: {}, ai: { on: false, calls: [] } }), "");
});

test("a request names two devices of the same name by their addresses", () => {
  const twins = { devices: [{ key: "tcp:10.0.0.1:502/1", name: "Pump", line: "10.0.0.1:502", unit: 1 }, { key: "rtu:/dev/ttyUSB0/3", name: "Pump", line: "/dev/ttyUSB0", unit: 3 }] };
  assert.equal(deviceAddress(twins.devices, "rtu:/dev/ttyUSB0/3"), "/dev/ttyUSB0 · unit 3");
  assert.equal(deviceAddress(twins.devices, "tcp:9.9.9.9:502/1"), "tcp:9.9.9.9:502/1");
  const html = aiRequestHtml({ site: twins, ai: { requests: [{ ...request, places: [{ ...place, device: "rtu:/dev/ttyUSB0/3" }] }] } });
  assert.match(html, /Pump<br><span[^>]*>\/dev\/ttyUSB0 · unit 3/);
});

test("a device without a name, or not on the site, is named by its address once", () => {
  const unnamed = { devices: [{ key: DRIVE, line: "127.0.0.3:5020", unit: 2 }] };
  const html = aiRequestHtml({ site: unnamed, ai: { requests: [request] } });
  assert.match(html, /<td>127\.0\.0\.3:5020 · unit 2<\/td>/);
  assert.doesNotMatch(html, /ai-address/);
  const gone = aiRequestHtml({ site: { devices: [] }, ai: { requests: [request] } });
  assert.doesNotMatch(gone, /ai-address/);
});

test("the status bar asks for attention while the AI asks to write", () => {
  assert.equal(aiChipHtml({ site, ai: { on: false } }), "");
  assert.match(aiChipHtml({ site, ai: { on: true, requests: [request], reading: { device: DRIVE } } }), /AI asks to write.*reading Drive/s);
});

test("the leaving check names the standing writes the AI asked for", () => {
  assert.equal(byAiText([{ standing: true }]), "");
  assert.equal(byAiText([{ standing: true, by: "ai" }, { standing: false, by: "ai" }]), "One of them was asked for by the AI.");
  assert.equal(byAiText([{ standing: true, by: "ai" }, { standing: true, by: "ai" }]), "2 of them were asked for by the AI.");
});

test("the page loads anew after the AI's latest call, also once the list of 20 is full", () => {
  const call = (time, tool, result) => ({ time, tool, device: null, result });
  const full = Array.from({ length: 20 }, (_, index) => call(index, "status", "answered"));
  const wrote = { calls: [...full.slice(1), call(20, "write_point", "written")] };
  assert.deepEqual(sinceLastPoll({ calls: full }, wrote), { written: true, site: false });
  assert.deepEqual(sinceLastPoll(wrote, wrote), { written: false, site: false }, "nothing new");
  const saved = { calls: [...wrote.calls.slice(1), call(21, "save_profile", "answered")] };
  assert.deepEqual(sinceLastPoll(wrote, saved), { written: false, site: true });
  const failed = { calls: [...wrote.calls.slice(1), call(21, "use_profile", "error")] };
  assert.deepEqual(sinceLastPoll(wrote, failed), { written: false, site: false });
  assert.deepEqual(sinceLastPoll(null, { calls: [] }), { written: false, site: false });
});
