// The live redraw waits while the pointer is down, so a click on a row is not lost, but never
// for long. The browser side is tests/ui/08-analyser.

import { test } from "node:test";
import assert from "node:assert/strict";

const listeners = {};
const on = (type, listener) => { listeners[type] = listener; };
globalThis.document = { documentElement: {}, addEventListener: on };
globalThis.window = { addEventListener: on };
globalThis.matchMedia = () => ({ matches: true });
const { HOLD_MOST_MS, drawWhenReleased, installPointerHold } = await import("../../web/store.js");
installPointerHold();
const settled = () => new Promise((resolve) => setTimeout(resolve));

test("a redraw waits for the release, and only the last one is drawn", async () => {
  const drawn = [];
  listeners.pointerdown({ button: 0 });
  drawWhenReleased(() => drawn.push(1));
  drawWhenReleased(() => drawn.push(2));
  assert.deepEqual(drawn, []);
  listeners.pointerup();
  await settled();
  assert.deepEqual(drawn, [2]);
  drawWhenReleased(() => drawn.push(3));
  assert.deepEqual(drawn, [2, 3], "drawn at once while nothing is pressed");
});

test("a cancelled press, a lost focus or another button let it draw", async () => {
  for (const release of [() => listeners.pointercancel(), () => listeners.blur(), () => listeners.dragend()]) {
    const drawn = [];
    listeners.pointerdown({ button: 0 });
    drawWhenReleased(() => drawn.push(1));
    release();
    await settled();
    assert.deepEqual(drawn, [1]);
  }
  const drawn = [];
  listeners.pointerdown({ button: 2 });
  drawWhenReleased(() => drawn.push(1));
  assert.deepEqual(drawn, [1], "the right button holds nothing back");
});

test("a release the page never hears of holds the drawing back no longer than the limit", () => {
  const drawn = [];
  listeners.pointerdown({ button: 0 });
  drawWhenReleased(() => drawn.push(1), Date.now() + 1000);
  assert.deepEqual(drawn, []);
  drawWhenReleased(() => drawn.push(2), Date.now() + HOLD_MOST_MS + 1);
  assert.deepEqual(drawn, [2]);
  drawWhenReleased(() => drawn.push(3));
  assert.deepEqual(drawn, [2, 3], "the press counts as let go after that");
});
