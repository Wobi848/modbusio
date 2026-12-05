// *Write …* of one profile point: the question closed or the confirmation clicked twice while the
// server answers. Without a browser: `node --test tests/web/*.test.js`.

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
  const answer = path === "/api/write" ? { text: "5", before_text: "4" } : path === "/api/journal" ? { entries: [], standing: 0 } : { unlocked: true, points: [] };
  return new Promise((resolve) => setTimeout(() => resolve({ ok: true, text: async () => JSON.stringify(answer) }), 20));
};

const { actions } = await import("../../web/actions.js");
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
