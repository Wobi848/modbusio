// The decimals of a profile point: the editor's field, what a profile may hold, the details.

import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { documentElement: {} };
const { draftProblem, profileActions } = await import("../../web/profile-actions.js");
const { t } = await import("../../web/i18n.js");
const { state } = await import("../../web/store.js");

const point = { name: "Flow", group: "", area: "holding_register", address: 0, type: "f32", factor: 1, offset: 0, unit: "°C" };

/** What the point holds after `value` was typed into the field. */
function typed(value) {
  state.profileDraft = { name: "P", points: [{ ...point }] };
  state.pointIndex = 0;
  profileActions.onField({ dataset: { pointField: "decimals" }, value });
  return state.profileDraft;
}

test("an empty field means no decimals, a whole number from 0 to 6 is taken", () => {
  assert.equal(typed("").points[0].decimals, undefined);
  for (const [value, kept] of [["0", 0], ["2", 2], ["6", 6]]) {
    const draft = typed(value);
    assert.equal(draft.points[0].decimals, kept);
    assert.equal(draftProblem(draft), null);
  }
});

test("anything else is refused in words before saving", () => {
  for (const value of ["7", "-1", "1,5", "two"]) {
    assert.equal(draftProblem(typed(value)), t("prof.badDecimals", { point: "Flow", most: 6 }), value);
  }
});
