// Several points changed at once (docs/concept-change-many.md): the form, the confirmation, the
// run and its result, in the place of the list they were chosen in. The server checks the set,
// reads each old value and writes one point after the other (/api/write-points); the actions are
// in change-many-actions.js.

import { unlockHtml } from "./asking.js";
import { h } from "./html.js";
import { counted, currentLocale, errorText, localNumber, t } from "./i18n.js";
import { deviceName } from "./store.js";

/** The most points of one set (`write_points::MOST_POINTS`). */
export const MOST_POINTS = 100;

/**
 * The rows of a change from the chosen points (`{key, point, answer}`, `answer` as `/api/values`
 * gives it): each with the value it holds now as the field's start. A point its profile does not
 * mark writable stays in the list, left out with the reason.
 */
export function changeRows(points) {
  return points.map(({ key, point, answer }) => ({
    key,
    point,
    unit: answer?.unit ?? "",
    type: answer?.type ?? "",
    now: answer?.reading ?? null,
    writable: Boolean(answer?.writable),
    value: answer?.reading?.value === undefined || answer?.reading?.value === null ? "" : String(answer.reading.value),
  }));
}

/** The rows that take part: writable ones. */
export const writableRows = (rows) => rows.filter((row) => row.writable);

/** One value for all is offered when every writable row shares unit and type. */
export function sameKind(rows) {
  const writable = writableRows(rows);
  return writable.length > 1 && writable.every((row) => row.unit === writable[0].unit && row.type === writable[0].type);
}

/** What the server is asked to write: each writable row with its own value, or the one for all. */
export function writesOf(change) {
  return writableRows(change.rows).map((row) => ({ key: row.key, point: row.point, value: change.all ? change.allValue : row.value }));
}

/** The rows of the check to write, and those left out with why (holds it already, not read). */
export function splitChecked(checked) {
  const go = checked.filter((row) => !row.error && !row.holds);
  const out = checked.filter((row) => row.error || row.holds);
  return { go, out };
}

/** The chosen devices that take part in *Change a point on these devices …*: those of the first
 * chosen device's profile; the others with why they are left out. */
export function devicesOfOneProfile(devices, keys) {
  const chosen = keys.map((key) => devices.find((device) => device.key === key)).filter(Boolean);
  const profile = chosen.find((device) => device.profile)?.profile ?? null;
  const taking = chosen.filter((device) => profile && device.profile === profile).map((device) => device.key);
  const leftOut = chosen.filter((device) => !profile || device.profile !== profile)
    .map((device) => ({ key: device.key, reason: device.profile ? "many.otherProfile" : "many.noProfile" }));
  return { profile, keys: taking, leftOut };
}

/** Whether a device of the set is on a serial line, directly, over RTU over TCP, or behind a gateway. */
export function onSerialLine(site, keys) {
  const gateways = new Set((site.gateways ?? []).map((gateway) => gateway.address));
  return keys.some((key) => {
    const device = site.devices.find((item) => item.key === key);
    if (!device) return false;
    const address = key.replace(/^tcp:/, "").replace(/\/\d+$/, "");
    return device.kind !== "tcp" || gateways.has(address);
  });
}

/** How many rows of a run end in each way. */
export function tally(run) {
  const count = (...states) => run.rows.filter((row) => states.includes(row.state)).length;
  return { done: run.rows.filter((row) => !["waiting", "writing"].includes(row.state)).length, written: count("written", "kept"), refused: count("refused"), notSent: count("not_sent", "not_tried") };
}

/** How far a running set is, for its head and the status bar. */
export const setProgressText = (run) => t("many.progress", { done: tally(run).done, n: run.rows.length });

/** The ids of the set's writes that stand, to put back as one. */
export const standingIds = (run) => run.rows.filter((row) => ["written", "kept"].includes(row.state) && row.entry).map((row) => row.entry.id);

const nameOf = (state, key) => {
  const device = state.site.devices.find((item) => item.key === key);
  return device ? deviceName(device) : key;
};

const nowText = (row) => (row.now?.text ? localNumber(row.now.text) : "–");

function formHtml(state, change) {
  const writable = writableRows(change.rows);
  const kinds = sameKind(change.rows);
  const unit = writable[0]?.unit ? ` ${h(writable[0].unit)}` : "";
  const modes = kinds ? `<div class="many-modes">
      <label class="check"><input type="radio" name="many-mode" data-many-mode="all"${change.all ? " checked" : ""}> ${t("many.forAll")}</label>
      ${change.all ? `<input id="many-all" class="mono" data-many-all value="${h(change.allValue)}" autocomplete="off" aria-label="${h(t("many.forAll"))}">${unit}` : ""}
      <label class="check"><input type="radio" name="many-mode" data-many-mode="each"${change.all ? "" : " checked"}> ${t("many.each")}</label></div>` : "";
  // one point on several devices: which point of the profile, and the devices left out
  const pointChoice = change.points ? `<div class="many-modes"><label class="form-field inline">${t("many.point")}<select id="many-point" data-many-point>${change.points.map((name) => `<option${name === change.point ? " selected" : ""}>${h(name)}</option>`).join("")}</select></label></div>` : "";
  const leftOut = (change.leftOut ?? []).map((row) => `<div class="row mmany missing"><span class="cut">${h(nameOf(state, row.key))}</span><span class="name">–</span><span class="num">–</span><span>–</span><span class="hint">${t(row.reason)}</span></div>`).join("");
  const rows = change.rows.map((row, index) => {
    const unit = row.unit ? ` ${h(row.unit)}` : "";
    const field = !row.writable ? "–"
      : change.all ? `${h(change.allValue || "–")}${change.allValue ? unit : ""}`
        : `<input id="many-value-${index}" class="mono" data-many-value="${index}" value="${h(row.value)}" autocomplete="off" aria-label="${h(t("many.valueOf", { point: row.point }))}">${unit}`;
    return `<div class="row mmany${row.writable ? "" : " missing"}"><span class="cut">${h(nameOf(state, row.key))}</span><span class="name">${h(row.point)}</span><span class="num">${h(nowText(row))}</span><span class="many-new">${field}</span><span class="hint">${row.writable ? "" : t("many.notWritable")}</span></div>`;
  }).join("");
  const go = state.unlocked
    ? `<button type="button" data-act="many-check"${writable.length ? "" : " disabled"}>${t("many.check")}</button><button type="button" class="quiet" data-act="many-close">${t("cancel")}</button>`
    : "";
  const profile = change.profileName ? `<span class="hint">${h(t("many.profileOf", { name: change.profileName }))}</span>` : "";
  return `<div class="many-head"><h2>${counted("many.title", writable.length)}</h2>${profile}</div>${pointChoice}${modes}
    <div class="rows"><div class="row mmany head"><span>${t("col.device")}</span><span>${t("col.name")}</span><span class="num">${t("many.colNow")}</span><span>${t("many.colNew")}</span><span></span></div>${rows}${leftOut}</div>
    ${state.unlocked ? `<div class="actions">${go}</div>` : unlockHtml("many-close")}`;
}

function confirmHtml(state, change) {
  const { go, out } = splitChecked(change.checked);
  const time = change.readAt ? change.readAt.toLocaleTimeString(currentLocale(), { timeStyle: "medium" }) : "";
  const rows = go.map((row) => `<div class="row mmany"><span class="cut">${h(nameOf(state, row.key))}</span><span class="name">${h(row.point)}</span><span class="num">${h(localNumber(row.before_text))}</span><span class="num many-new">${h(localNumber(row.text))}</span><span></span></div>`).join("");
  const left = out.map((row) => `<div class="row mmany missing"><span class="cut">${h(nameOf(state, row.key))}</span><span class="name">${h(row.point)}</span><span class="num">${h(row.before_text ? localNumber(row.before_text) : "–")}</span><span class="num">–</span><span class="hint">${row.holds ? t("many.holds") : h(t("many.notRead", { reason: errorText(row.error) }))}</span></div>`).join("");
  const table = `<div class="rows"><div class="row mmany head"><span>${t("col.device")}</span><span>${t("col.name")}</span><span class="num">${t("many.colOld", { time })}</span><span class="num">${t("many.colNew")}</span><span></span></div>${rows}${left}</div>`;
  if (!go.length) {
    return `${table}<div class="ask" role="group"><b>${t("many.nothing")}</b><div class="actions"><button type="button" data-act="many-back">${t("many.back")}</button><button type="button" class="quiet" data-act="many-close">${t("cancel")}</button></div></div>`;
  }
  const serial = onSerialLine(state.site, go.map((row) => row.key)) ? `<span class="hint">${t("many.serial")}</span>` : "";
  const question = `<div class="ask" role="group"><b>${counted("many.confirmTitle", go.length)}</b><span>${t("many.confirmWhy")}</span>${serial}
    <div class="actions"><button type="button" data-act="many-write"${change.sending ? " disabled" : ""}>${t("many.write")}</button><button type="button" class="quiet" data-act="many-back">${t("many.back")}</button></div></div>`;
  return `${table}${question}`;
}

/** A row of the run in words: what came of it. */
export function resultText(row) {
  if (row.state === "written") return t("many.written", { before: localNumber(row.entry?.before_text ?? "–"), value: localNumber(row.text) });
  if (row.state === "kept") return t("many.kept");
  if (row.state === "refused") return t("many.refused", { reason: errorText(row.error ?? "") });
  if (row.state === "writing") return t("many.writing");
  if (row.state === "waiting") return t("many.waiting");
  return errorText(row.error ?? "");
}

const RESULT_CLASS = { written: "ok", kept: "warn", refused: "err", not_sent: "", not_tried: "", writing: "info", waiting: "" };

function runHtml(state, change) {
  const run = change.run;
  const counts = tally(run);
  const rows = run.rows.map((row) => `<div class="row mmany"><span class="cut">${h(nameOf(state, row.key))}</span><span class="name">${h(row.point)}</span><span class="num">${h(localNumber(row.text))}</span><span class="chip ${RESULT_CLASS[row.state] ?? ""}">${h(resultText(row))}</span><span></span></div>`).join("");
  const table = `<div class="rows"><div class="row mmany head"><span>${t("col.device")}</span><span>${t("col.name")}</span><span class="num">${t("many.colNew")}</span><span>${t("many.colResult")}</span><span></span></div>${rows}</div>`;
  if (run.running) {
    const stop = run.stopping ? `<span class="hint">${t("many.stopping")}</span>` : `<button type="button" class="tonal" data-act="many-stop">${t("many.stop")}</button>`;
    return `<div class="many-head"><h2>${setProgressText(run)}</h2>${stop}</div>${table}`;
  }
  const standing = standingIds(run).length;
  const back = change.puttingBack
    ? `<div class="ask" role="group"><b>${counted("many.putBackTitle", standing)}</b><span>${t("many.putBackWhy")}</span>
      <div class="actions"><button type="button" data-act="many-put-back-go">${t("many.putBackGo")}</button><button type="button" class="quiet" data-act="many-put-back-cancel">${t("cancel")}</button></div></div>`
    : `<div class="actions">${standing ? `<button type="button" class="tonal" data-act="many-put-back">${t("many.putBack")}</button>` : ""}<button type="button" class="quiet" data-act="many-close">${t("many.close")}</button></div>`;
  return `<div class="many-head"><h2>${t("many.summary", counts)}</h2></div>${table}${back}`;
}

/** The change in the place of its list, by step. */
export function changeManyHtml(state) {
  const change = state.changeMany;
  const body = change.run ? runHtml(state, change) : change.checked ? confirmHtml(state, change) : formHtml(state, change);
  // started from a device's points: its name in every row would only repeat the title
  return `<section class="change-many${["watch", "devices"].includes(change.place) ? "" : " one-device"}" data-keep="change-many">${body}</section>`;
}
