// What the buttons of a change of several points do (docs/concept-change-many.md): open it from the
// chosen rows, check at the server, confirm, run, stop, put the set back. The view is in
// change-many.js.

import { api } from "./api.js";
import { MOST_POINTS, changeRows, devicesOfOneProfile, sameKind, splitChecked, standingIds, writableRows, writesOf } from "./change-many.js";
import { chosenIds } from "./choice.js";
import { chosenShownPoints } from "./chosen-detail.js";
import { counted, t } from "./i18n.js";
import { refreshSession } from "./session.js";
import { currentList } from "./selection-actions.js";
import { attempt, go, render, selectDevice, state, toast } from "./store.js";

/** The log anew, for the set's writes in *Changed by you*. */
async function reloadJournal() {
  state.journal = (await attempt(api.journal)) ?? state.journal;
}

/** The device a set was started from, read anew so that its list shows what was written; the
 * watch list reads by itself. */
async function readPlace(place) {
  if (place === "watch" || place === "devices") return;
  const answer = await attempt(() => api.read(place));
  if (answer) state.readings[place] = { ...answer, readAt: new Date() };
}

/** The watched points chosen, with what the list last read of each. */
function chosenWatched() {
  const chosen = new Set(chosenIds(state, "watch"));
  return state.watch
    .filter((item) => chosen.has(`${item.key}|${item.point}`))
    .map((item) => ({ ...item, answer: state.watchValues[`${item.key}|${item.point}`] }));
}

/** The chosen points of the open device, with what it last read of each. */
const chosenOfDevice = () => chosenShownPoints(state).map((point) => ({ key: state.selected, point: point.name, answer: point }));

/** Opens the form for the chosen points of the list on screen, in its place (`watch` or the
 * device's key); refused with a note when none can be written. */
export async function openChangeMany() {
  const place = currentList() === "points" ? state.selected : "watch";
  const rows = changeRows(place === "watch" ? chosenWatched() : chosenOfDevice());
  if (!writableRows(rows).length) { toast(t("many.noneWritable"), true); return; }
  if (writableRows(rows).length > MOST_POINTS) { toast(t("many.tooMany", { n: MOST_POINTS }), true); return; }
  await refreshSession();
  state.changeMany = { place, rows, all: sameKind(rows), allValue: "", checked: null, readAt: null, run: null, puttingBack: false };
  render();
}

/** The rows of one point on each device taking part, with what each holds now. */
async function rowsOfPoint(keys, point) {
  const answers = await attempt(() => api.values(keys.map((key) => ({ key, point }))));
  return changeRows(keys.map((key) => ({ key, point, answer: answers?.find((answer) => answer.key === key && !answer.error) })));
}

/** *Change a point on these devices …*: the writable points of the profile to choose from, the
 * first of them chosen. */
async function openOnDevices() {
  const { profile, keys, leftOut } = devicesOfOneProfile(state.site.devices, chosenIds(state, "devices"));
  if (!profile) { toast(t("many.noProfileChosen"), true); return; }
  if (keys.length > MOST_POINTS) { toast(t("many.tooMany", { n: MOST_POINTS }), true); return; }
  const whole = (await attempt(() => api.profile(profile)))?.profile;
  if (!whole) return;
  const points = whole.points.filter((point) => point.writable).map((point) => point.name);
  if (!points.length) { toast(t("many.noneWritableInProfile", { name: whole.name }), true); return; }
  await refreshSession();
  const rows = await rowsOfPoint(keys, points[0]);
  state.changeMany = { place: "devices", profileName: whole.name, keys, leftOut, points, point: points[0], rows, all: sameKind(rows), allValue: "", checked: null, readAt: null, run: null, puttingBack: false };
  render();
}

/** Another point of the profile chosen: its rows anew; what was typed for all stays. */
async function choosePoint(point) {
  const change = state.changeMany;
  change.point = point;
  const rows = await rowsOfPoint(change.keys, point);
  if (state.changeMany !== change || change.point !== point) return;
  change.rows = rows;
  change.all = sameKind(rows);
  render();
}

/** The status bar's chip of a running set: back to where it shows. */
function showChangeMany() {
  const { place } = state.changeMany;
  if (place === "watch") { go("watch"); return; }
  selectDevice(place === "devices" ? null : place);
  go("workspace");
}

/** The fields of the form, kept as typed (actions.js passes each input here): whether to draw
 * anew, or null for a field of another form. */
export function onManyField(element) {
  const change = state.changeMany;
  const { dataset } = element;
  if (!change) return null;
  if (dataset.manyValue !== undefined) { change.rows[Number(dataset.manyValue)].value = element.value; return false; }
  // the rows show the value for all as it is typed; the field keeps focus and caret when drawn anew
  if (dataset.manyAll !== undefined) { change.allValue = element.value; return true; }
  if (dataset.manyMode !== undefined) { change.all = dataset.manyMode === "all"; return true; }
  if (dataset.manyPoint !== undefined) { choosePoint(element.value); return false; }
  return null;
}

async function check() {
  const change = state.changeMany;
  const writes = writesOf(change);
  if (writes.some((write) => String(write.value).trim() === "")) { toast(t("many.empty"), true); return; }
  const answer = await attempt(() => api.writePoints({ writes, check: true }));
  // closed while the server read the old values: nothing left to confirm
  if (!answer || state.changeMany !== change) return;
  change.checked = answer.rows.map((row, index) => ({ ...row, value: writes[index].value }));
  change.readAt = new Date();
  render();
}

async function write() {
  const change = state.changeMany;
  // the button is off while sending: a second click cannot start the set twice
  if (!change?.checked || change.sending) return;
  const { go } = splitChecked(change.checked);
  change.sending = true;
  render();
  const run = await attempt(() => api.writePoints({ writes: go.map((row) => ({ key: row.key, point: row.point, value: row.value, before: row.before })) }));
  change.sending = false;
  if (state.changeMany !== change) return;
  if (run) change.run = run;
  render();
}

/** Once a tick while a set runs: its rows anew, wherever the page is, and the log once it ends.
 * Whether anything changed. */
export async function pollChangeMany() {
  const change = state.changeMany;
  if (!change?.run?.running) return false;
  const run = await api.writePointsRun();
  if (state.changeMany !== change || run.group !== change.run.group) return false;
  change.run = run;
  if (!run.running) await Promise.all([reloadJournal(), readPlace(change.place)]);
  return true;
}

/** At the page's start: a set still running at the server is shown again, with Stop; in the watch
 * list, since the page no longer knows where it was started. */
export async function resumeChangeMany() {
  const run = await attempt(api.writePointsRun);
  if (run?.running) state.changeMany = { place: "watch", rows: [], all: false, allValue: "", checked: null, readAt: null, run, puttingBack: false };
}

async function putBack() {
  const change = state.changeMany;
  const ids = standingIds(change.run);
  change.puttingBack = false;
  render();
  const answer = await attempt(() => api.restore({ ids }));
  await Promise.all([reloadJournal(), readPlace(change.place)]);
  if (!answer) return;
  const failed = answer.results.filter((result) => result.error || result.entry?.error).length;
  toast(failed ? t("many.putBackFailed", { n: failed }) : counted("many.putBackDone", ids.length), failed > 0);
  state.changeMany = null;
  render();
}

export const changeManyActions = {
  "change-chosen": () => openChangeMany(),
  "change-on-devices": () => openOnDevices(),
  "many-check": () => check(),
  "many-back": () => { state.changeMany.checked = null; render(); },
  "many-write": () => write(),
  "many-stop": async () => {
    const run = await attempt(api.writePointsStop);
    if (run && state.changeMany?.run) { state.changeMany.run = run; render(); }
  },
  "many-put-back": () => { state.changeMany.puttingBack = true; render(); },
  "many-put-back-go": () => putBack(),
  "many-put-back-cancel": () => { state.changeMany.puttingBack = false; render(); },
  "many-close": () => { state.changeMany = null; render(); },
  "many-show": () => showChangeMany(),
};
