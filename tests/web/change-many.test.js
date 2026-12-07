// Several watched points changed at once (docs/concept-change-many.md): which rows take part, when
// one value for all is offered, what the server is asked, what the check leaves out, the serial
// warning, the run in words and what is put back.

import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { documentElement: {}, addEventListener() {} };
globalThis.window = { addEventListener() {} };
globalThis.localStorage = { getItem: () => null, setItem() {} };
const { changeManyHtml, changeRows, devicesOfOneProfile, onSerialLine, resultText, sameKind, splitChecked, standingIds, tally, writableRows, writesOf } = await import("../../web/change-many.js");

const answer = (value, unit = "Hz", writable = true, type = "u16") => ({ writable, unit, type, reading: { value, text: `${value} ${unit}` } });
const chosen = [
  { key: "tcp:10.0.0.5:502/1", point: "Set frequency", answer: answer(30) },
  { key: "tcp:10.0.0.6:502/1", point: "Set frequency", answer: answer(40) },
  { key: "tcp:10.0.0.6:502/1", point: "Output frequency", answer: answer(39.8, "Hz", false) },
];

test("each chosen point starts from what it holds; one its profile does not mark writable is left out", () => {
  const rows = changeRows(chosen);
  assert.deepEqual(rows.map((row) => row.value), ["30", "40", "39.8"]);
  assert.deepEqual(writableRows(rows).map((row) => row.key), ["tcp:10.0.0.5:502/1", "tcp:10.0.0.6:502/1"]);
  assert.equal(changeRows([{ key: "k", point: "p", answer: undefined }])[0].writable, false);
});

test("one value for all only where every writable point shares unit and type", () => {
  assert.equal(sameKind(changeRows(chosen)), true);
  assert.equal(sameKind(changeRows([chosen[0], { ...chosen[1], answer: answer(1, "%") }])), false);
  assert.equal(sameKind(changeRows([chosen[0], { ...chosen[1], answer: answer(1, "Hz", true, "f32") }])), false);
  // a single writable point has nothing to share
  assert.equal(sameKind(changeRows([chosen[0], chosen[2]])), false);
});

test("the server is asked for the writable points, with their own values or the one for all", () => {
  const rows = changeRows(chosen);
  rows[1].value = "45";
  assert.deepEqual(writesOf({ rows, all: false, allValue: "" }).map((write) => write.value), ["30", "45"]);
  assert.deepEqual(writesOf({ rows, all: true, allValue: "50" }), [
    { key: "tcp:10.0.0.5:502/1", point: "Set frequency", value: "50" },
    { key: "tcp:10.0.0.6:502/1", point: "Set frequency", value: "50" },
  ]);
});

test("the check leaves out a point holding its value already and one that could not be read", () => {
  const checked = [
    { key: "a", point: "p", before: [300], holds: false },
    { key: "b", point: "p", before: [500], holds: true },
    { key: "c", point: "p", error: "timeout" },
  ];
  const { go, out } = splitChecked(checked);
  assert.deepEqual(go.map((row) => row.key), ["a"]);
  assert.deepEqual(out.map((row) => row.key), ["b", "c"]);
});

test("a set reaching a serial line is named: directly, over RTU over TCP, or behind a gateway", () => {
  const site = {
    devices: [
      { key: "tcp:10.0.0.5:502/1", kind: "tcp" },
      { key: "tcp:10.0.0.9:502/3", kind: "tcp" },
      { key: "serial:/dev/ttyUSB0:9600:8N1/4", kind: "serial" },
      { key: "rtu-tcp:10.0.0.7:4001/2", kind: "rtu-tcp" },
    ],
    gateways: [{ address: "10.0.0.9:502" }],
  };
  assert.equal(onSerialLine(site, ["tcp:10.0.0.5:502/1"]), false);
  assert.equal(onSerialLine(site, ["tcp:10.0.0.5:502/1", "tcp:10.0.0.9:502/3"]), true);
  assert.equal(onSerialLine(site, ["serial:/dev/ttyUSB0:9600:8N1/4"]), true);
  assert.equal(onSerialLine(site, ["rtu-tcp:10.0.0.7:4001/2"]), true);
});

const run = {
  group: 7,
  running: false,
  stopping: false,
  rows: [
    { key: "a", point: "p", text: "50 Hz", state: "written", entry: { id: 11, before_text: "30 Hz" } },
    { key: "b", point: "p", text: "50 Hz", state: "kept", entry: { id: 12, before_text: "40 Hz" } },
    { key: "c", point: "p", text: "50 Hz", state: "refused", error: "exception 02", entry: { id: 13 } },
    { key: "d", point: "p", text: "50 Hz", state: "not_sent", error: "not sent: stopped" },
  ],
};

test("a run counts how each point ended, and puts back only what was written", () => {
  assert.deepEqual(tally(run), { done: 4, written: 2, refused: 1, notSent: 1 });
  assert.deepEqual(tally({ rows: [{ state: "writing" }, { state: "waiting" }, { state: "written" }] }).done, 1);
  assert.deepEqual(standingIds(run), [11, 12]);
});

test("each point of a run says what came of it", () => {
  assert.equal(resultText(run.rows[0]), "written, was 30 Hz");
  assert.equal(resultText(run.rows[1]), "written, but the device holds another value");
  assert.equal(resultText(run.rows[2]), "refused: exception 02");
  assert.equal(resultText(run.rows[3]), "not sent: stopped");
});

const state = (changeMany, unlocked = true) => ({ unlocked, changeMany, site: { devices: [], gateways: [] } });

test("the form asks to unlock first, and its Cancel closes the change", () => {
  const change = { rows: changeRows(chosen), all: false, allValue: "", checked: null, run: null };
  const locked = changeManyHtml(state(change, false));
  assert.match(locked, /data-act="unlock"/);
  assert.match(locked, /data-act="many-close"/);
  assert.doesNotMatch(locked, /data-act="many-check"/);
  const open = changeManyHtml(state(change));
  assert.match(open, /Change 2 points/);
  assert.equal((open.match(/data-many-value=/g) ?? []).length, 2);
  assert.match(open, /not writable in its profile/);
});

test("the confirmation names old and new value; a run shows Stop, its end Put back", () => {
  const checked = [{ key: "a", point: "p", text: "50 Hz", before: [300], before_text: "30 Hz", holds: false, value: "50" }];
  const confirm = changeManyHtml(state({ rows: [], checked, readAt: null, run: null }));
  assert.match(confirm, /Write 1 point\?/);
  assert.match(confirm, /30 Hz[\s\S]*50 Hz/);
  assert.match(changeManyHtml(state({ rows: [], run: { ...run, running: true } })), /data-act="many-stop"/);
  const ended = changeManyHtml(state({ rows: [], run, puttingBack: false }));
  assert.match(ended, /data-act="many-put-back"/);
  assert.match(changeManyHtml(state({ rows: [], run, puttingBack: true })), /Put back 2 points to their old values\?/);
});

test("one point on several devices: those of the first chosen device's profile take part, the others are named", () => {
  const devices = [
    { key: "a", profile: null },
    { key: "b", profile: "rc200" },
    { key: "c", profile: "rc200" },
    { key: "d", profile: "fu7" },
  ];
  assert.deepEqual(devicesOfOneProfile(devices, ["a", "b", "c", "d", "gateway:10.0.0.9:502"]), {
    profile: "rc200",
    keys: ["b", "c"],
    leftOut: [{ key: "a", reason: "many.noProfile" }, { key: "d", reason: "many.otherProfile" }],
  });
  assert.equal(devicesOfOneProfile(devices, ["a"]).profile, null);
});

test("the form of one point on several devices offers the profile's writable points and names those left out", () => {
  const rows = changeRows([{ key: "b", point: "Comfort", answer: answer(21, "°C") }, { key: "c", point: "Comfort", answer: answer(22, "°C") }]);
  const html = changeManyHtml(state({ place: "devices", profileName: "RC200", points: ["Comfort", "Eco"], point: "Comfort", leftOut: [{ key: "d", reason: "many.otherProfile" }], rows, all: true, allValue: "" }));
  assert.match(html, /profile RC200/);
  assert.match(html, /<option selected>Comfort<\/option><option>Eco<\/option>/);
  assert.match(html, /another profile: left out/);
  assert.match(html, /id="many-all"/);
});

const { setsOf, standingOfSet } = await import("../../web/journal-sets.js");

test("Changed by you: a set's lines stand together, a line of no set alone", () => {
  const entries = [
    { id: 1 },
    { id: 2, group: 7, standing: true },
    { id: 3, group: 7, standing: false },
    { id: 4, group: 9, standing: true },
    { id: 5 },
  ];
  assert.deepEqual(setsOf(entries).map((part) => [part.group, part.entries.map((entry) => entry.id)]), [[null, [1]], [7, [2, 3]], [9, [4]], [null, [5]]]);
  assert.deepEqual(standingOfSet(entries, 7).map((entry) => entry.id), [2]);
});
