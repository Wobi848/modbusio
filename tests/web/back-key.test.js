// The Android back key closes what Escape closes, then goes back a page; Cancel in the search
// settings forgets their question. Without a browser: `node --test tests/web/*.test.js`. The
// browser side is tests/ui/29-back-key.

import { test } from "node:test";
import assert from "node:assert/strict";

const listeners = {};
const element = () => ({ innerHTML: "", querySelector: () => null, querySelectorAll: () => [], classList: { toggle() {} }, scrollTop: 0 });
/** The list on screen, named as `data-list` names it; null where the page has none. */
let listOnScreen = null;
globalThis.document = {
  documentElement: {},
  body: element(),
  activeElement: null,
  addEventListener: (type, listener) => { listeners[type] = listener; },
  getElementById: () => element(),
  querySelector: (selector) => (selector === "#work .rows[data-list]" && listOnScreen ? { dataset: { list: listOnScreen } } : null),
  querySelectorAll: () => [],
};
globalThis.window = { addEventListener() {} };
globalThis.history = { replaceState() {} };
globalThis.location = { hash: "" };

const { actions, closeMenu } = await import("../../web/actions.js");
const { backKey } = await import("../../web/keys.js");
const { registerFrame, registerView, state } = await import("../../web/store.js");

const empty = () => "";
registerFrame({ side: empty, nextbar: empty, status: empty, dialog: empty });
for (const area of ["workspace", "settings"]) registerView(area, () => ({ title: "", html: "" }));

function reset(changes = {}) {
  listOnScreen = null;
  Object.assign(state, {
    area: "workspace", selected: null, selectedPoint: null, deviceDetailOpen: false, menu: null, asking: null, leaving: false,
    printing: false, compare: null, importing: null, contextMenu: null, ai: null, choice: {}, journal: { entries: [], standing: 2 },
    ...changes,
  });
}

const back = () => JSON.parse(backKey());
const escape = () => listeners.keydown({ key: "Escape", target: {} });

/** Everything that can be open, topmost first: what closes it, and whether it still is open. */
const LAYERS = [
  ["context menu", () => state.contextMenu !== null],
  ["leaving question", () => state.leaving],
  ["print view", () => state.printing],
  ["comparison", () => state.compare !== null],
  ["register list import", () => state.importing !== null],
  ["question of the search settings", () => state.asking !== null],
  ["search settings", () => state.menu !== null],
  ["data of a point", () => state.selectedPoint !== null],
  ["data of a device", () => state.deviceDetailOpen],
];
const ALL_OPEN = {
  contextMenu: { x: 0, y: 0, items: [] }, leaving: true, printing: true, compare: {}, importing: {},
  asking: { kind: "other-settings" }, menu: "search", selectedPoint: "Flow", deviceDetailOpen: true,
};
const open = () => LAYERS.filter(([, isOpen]) => isOpen()).map(([name]) => name);

for (const [key, press] of [["Escape", escape], ["the back key", back]]) {
  test(`${key} closes one layer at a time, the topmost first`, () => {
    reset(structuredClone(ALL_OPEN));
    for (let closed = 1; closed <= LAYERS.length; closed += 1) {
      press();
      assert.deepEqual(open(), LAYERS.slice(closed).map(([name]) => name), `after press ${closed}`);
    }
  });
}

test("the back key neither closes nor answers the AI's write request, nor what lies beneath it", () => {
  const requests = [{ id: 1 }];
  const menu = { x: 0, y: 0, items: [] };
  reset({ ai: { requests }, contextMenu: menu, menu: "search", area: "settings", selected: "k" });
  assert.deepEqual(back(), { stepped: true, held: 2 }, "the app must not ask to be left either");
  assert.deepEqual([state.ai.requests, state.contextMenu, state.menu, state.area, state.selected], [requests, menu, "search", "settings", "k"]);
  assert.deepEqual(requests, [{ id: 1 }]);
});

test("the back key clears the choice of rows before the details", () => {
  reset({ selected: "k", selectedPoint: "Flow" });
  listOnScreen = "points";
  assert.equal(back().stepped, true);
  assert.deepEqual([state.selectedPoint, state.selected], [null, "k"]);
});

test("with nothing open the back key goes back a page, then says there is no step left", () => {
  reset({ area: "settings", selected: "k" });
  assert.equal(back().stepped, true);
  assert.equal(state.area, "workspace");
  assert.equal(back().stepped, true);
  assert.equal(state.selected, null);
  assert.deepEqual(back(), { stepped: false, held: 2 });
});

test("Cancel in the search settings forgets the question asked in them", () => {
  reset({ menu: "search", asking: { kind: "other-settings" } });
  actions["close-menu"]();
  assert.deepEqual([state.menu, state.asking], [null, null]);
});

test("a search started from its settings forgets their question as well", () => {
  // the search closes the dialog through closeMenu, as Cancel does
  reset({ menu: "search", asking: { kind: "other-settings" } });
  closeMenu();
  assert.deepEqual([state.menu, state.asking], [null, null]);
});

test("closing another menu leaves a question of the page alone", () => {
  reset({ menu: "sites", asking: { kind: "remove-device" } });
  actions["close-menu"]();
  assert.deepEqual(state.asking, { kind: "remove-device" });
});
