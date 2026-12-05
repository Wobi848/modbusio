// One redraw can wait for a held pointer, so a poll with nothing to draw on screen must not take
// that place. The browser side of every live view is tests/ui/28-live-clicks.

import { test } from "node:test";
import assert from "node:assert/strict";

const listeners = {};
const on = (type, listener) => { listeners[type] = listener; };
globalThis.document = { documentElement: {}, addEventListener: on };
globalThis.window = { addEventListener: on };
globalThis.matchMedia = () => ({ matches: true });
const heard = { running: true, started_ms: 1, exchanges: [{ number: 1 }], frames: [] };
globalThis.fetch = async () => ({ ok: true, text: async () => JSON.stringify(heard) });
const { drawWhenReleased, installPointerHold, state } = await import("../../web/store.js");
const { pollAnalyser } = await import("../../web/analyser-actions.js");
installPointerHold();

test("the analyser heard on another page leaves the waiting redraw in place", async () => {
  state.area = "workspace";
  state.analyser.heard = { ...heard, exchanges: [], frames: [] };
  let drawn = 0;
  listeners.pointerdown({ button: 0 });
  drawWhenReleased(() => { drawn += 1; });
  await pollAnalyser();
  listeners.pointerup();
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(drawn, 1);
});
