// *Write …* of one profile point, *Put back* and the AI's request: the question closed or the
// confirmation clicked twice while the server answers; a decimal comma in raw values. Without a browser: `node --test tests/web/*.test.js`.

import { test } from "node:test";
import assert from "node:assert/strict";

const element = () => ({ innerHTML: "", querySelector: () => null, querySelectorAll: () => [], classList: { toggle() {} }, scrollTop: 0 });
globalThis.document = {
  documentElement: {}, body: element(), activeElement: null, addEventListener() {},
  getElementById: () => element(), querySelector: () => null, querySelectorAll: () => [],
};
globalThis.window = { addEventListener() {} };
globalThis.history = { replaceState() {} };
globalThis.location = { hash: "" };
globalThis.localStorage = { getItem: () => null, setItem() {} };

/** Requests sent to the server; each is answered after a moment, so a second click can come first. */
const sent = [];
globalThis.fetch = (path, options) => {
  sent.push({ path, body: options.body ? JSON.parse(options.body) : null });
  const answers = {
    "/api/write": { text: "5", before_text: "4" },
    "/api/journal": { entries: [], standing: 0 },
    "/api/restore": { results: [] },
    "/api/ai-requests/answer": {},
  };
  const answer = answers[path] ?? { unlocked: true, points: [] };
  return new Promise((resolve) => setTimeout(() => resolve({ ok: true, text: async () => JSON.stringify(answer) }), 20));
};

const { actions } = await import("../../web/actions.js");
const { answerAiRequest } = await import("../../web/ai-access-actions.js");
const { typedDecimal } = await import("../../web/i18n.js");
const { manyRequest } = await import("../../web/write-many.js");
const { registerFrame, registerView, state } = await import("../../web/store.js");
const empty = () => "";
registerFrame({ side: empty, nextbar: empty, status: empty, dialog: empty });
registerView("workspace", () => ({ title: "", html: "" }));

function ask(step) {
  sent.length = 0;
  Object.assign(state, {
    area: "workspace", selected: "tcp:sim/1", selectedPoint: "Setpoint", unlocked: true,
    site: { devices: [{ key: "tcp:sim/1" }] }, readings: {},
    asking: { kind: "write", point: "Setpoint", step, value: "5" },
  });
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

test("a second click on the confirmation does not write the point again", async () => {
  ask("confirm");
  const first = actions.write();
  const second = actions.write();
  await Promise.all([first, second]).catch(() => {});
  assert.equal(sent.filter((request) => request.path === "/api/write").length, 1);
});

test("closing the question while the value is checked does not fail afterwards", async () => {
  ask("value");
  const checking = actions["write-check"]();
  await settle();
  state.asking = null;
  await assert.doesNotReject(checking);
  assert.equal(state.asking, null);
});

const sentTo = (path) => sent.filter((request) => request.path === path);

test("a second click on Put back all does not put back again", async () => {
  ask("confirm");
  state.asking = { kind: "restore", all: true };
  await Promise.all([actions.restore(), actions.restore()]);
  assert.equal(sentTo("/api/restore").length, 1);
});

test("a second click on Allow does not answer the AI twice", async () => {
  sent.length = 0;
  state.ai = { requests: [{ id: 7 }] };
  await Promise.all([answerAiRequest(7, true), answerAiRequest(7, true)]);
  assert.equal(sentTo("/api/ai-requests/answer").length, 1);
  assert.deepEqual(state.ai.requests, []);
});

test("several raw values typed with a decimal comma are sent with a point", () => {
  const request = manyRequest({ key: "k", area: "holding_register", addresses: [0], type: "f32", order: "abcd", values: ["21,5"] });
  assert.deepEqual(request.values, ["21.5"]);
});

test("only a number with a decimal comma changes", () => {
  assert.equal(typedDecimal("-3,25"), "-3.25");
  assert.equal(typedDecimal("21.5"), "21.5");
  assert.equal(typedDecimal("0x1F"), "0x1F");
  assert.equal(typedDecimal("On"), "On");
  assert.equal(typedDecimal("1,2,3"), "1,2,3");
});
