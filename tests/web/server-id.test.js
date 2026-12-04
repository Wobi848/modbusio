// Report Server ID in a device's details (docs/concept-bacnetio-sync-2.md, F.3): the run
// indicator and a refusal in words, the bytes as hex and text.

import { test } from "node:test";
import assert from "node:assert/strict";
import { bytesText, refusalKey, runIndicatorKey } from "../../web/server-id.js";

test("the run indicator is said in words, and that it could not be told where there is none", () => {
  assert.equal(runIndicatorKey("on"), "dev.runOn");
  assert.equal(runIndicatorKey("off"), "dev.runOff");
  assert.equal(runIndicatorKey(null), "dev.runUnknown");
});

test("exception 01 says the device does not offer the function; other refusals keep their words", () => {
  assert.equal(refusalKey("exception_01"), "dev.serverIdNotOffered");
  assert.equal(refusalKey("exception_04"), null);
  assert.equal(refusalKey("timeout"), null);
});

test("bytes show as hex with their text where any is printable", () => {
  assert.equal(bytesText({ hex: "46 55 2D 37", text: "FU-7" }), "46 55 2D 37 · FU-7");
  assert.equal(bytesText({ hex: "07", text: "" }), "07");
  assert.equal(bytesText({ hex: "", text: "" }), "–");
});
