// The register explorer (concept section 5.3): which addresses exist, what each register could
// mean, and taking what was found into the device's profile.

import { chosenIds, isChosen, listAttributes, pickBox, pickingClass } from "./choice.js";
import { chosenHtml } from "./chosen-detail.js";
import { h } from "./html.js";
import { detailBorder } from "./panels.js";
import { askHtml, unlockHtml } from "./asking.js";
import { codeText, localNumber, t } from "./i18n.js";
import { noteStripsHtml, stoppedNotes } from "./notes.js";
import { RATES, deviceName, registerView } from "./store.js";
import { areaShort, chooseSeveralButton } from "./workspace.js";
import { isBits } from "./point-details.js";
import { markedFor } from "./explore-again.js";
import { mapHtml } from "./device-map.js";
import { placeMoved } from "./write-many.js";

export const EXPLORE_AREAS = ["holding_register", "input_register", "coil", "discrete_input"];
export const ORDERS = ["ABCD", "CDAB", "BADC", "DCBA"];
export const TYPES = ["u16", "s16", "u32", "s32", "u64", "s64", "f32", "f64", "bool"];


function formHtml(state) {
  const explorer = state.explorer;
  const devices = state.site.devices.map((device) =>
    `<option value="${h(device.key)}"${device.key === explorer.key ? " selected" : ""}>${h(deviceName(device))} · ${h(device.line)} · ${device.unit}</option>`).join("");
  const areas = EXPLORE_AREAS.map((area) => `<option value="${area}"${area === explorer.area ? " selected" : ""}>${t(`area.${area}`)}</option>`).join("");
  const orders = ORDERS.map((order) => `<option${order === explorer.order ? " selected" : ""}>${order}</option>`).join("");
  return `<div class="toolbar explore-form">
    <label class="form-field">${t("col.device")}<select id="explore-key" data-explorer="key">${devices || `<option value="">${t("ex.noDevice")}</option>`}</select></label>
    <label class="form-field">${t("ex.area")}<select id="explore-area" data-explorer="area">${areas}</select></label>
    <label class="form-field">${t("ex.start")}<input id="explore-start" data-explorer="start" class="mono" inputmode="numeric" value="${h(explorer.start)}"></label>
    <label class="form-field">${t("ex.count")}<input id="explore-count" data-explorer="count" class="mono" inputmode="numeric" value="${h(explorer.count)}"></label>
    ${isBits(explorer.area) ? "" : `<label class="form-field">${t("ex.order")}<select id="explore-order" data-explorer="order">${orders}</select></label>`}
    <div class="end"><button type="button" data-act="explore"${explorer.busy || !explorer.key ? " disabled" : ""}>${explorer.busy ? t("ex.busy") : t("ex.go")}</button>${againHtml(explorer)}${mapButtonHtml(explorer)}</div></div>`;
}

const seconds = (every) => t("ex.seconds", { seconds: localNumber(every) });

/** *Read every* beside *Explore*: the rate, and the button that starts or stops reading again. */
function againHtml(explorer) {
  const rates = RATES.map((rate) => `<option value="${rate}"${rate === explorer.every ? " selected" : ""}>${seconds(rate)}</option>`).join("");
  const button = explorer.again
    ? `<button type="button" class="tonal" data-act="stop-reading-again">${t("ex.againStop")}</button>`
    : `<button type="button" class="tonal" data-act="read-again"${explorer.busy || !explorer.result?.found ? " disabled" : ""}>${t("ex.againGo")}</button>`;
  return `<label class="form-field">${t("ex.every")}<select id="explore-every" data-explorer="every">${rates}</select></label>${button}`;
}

/** What reading again is doing: running, slowed to the line, or not answered. */
function againStrips(explorer) {
  const run = explorer.again;
  if (!run) return [];
  const failure = run.failure && (run.failure.code ? codeText(run.failure.code) : run.failure.text);
  return [
    `<div class="strip info" data-strip="again">${t("ex.againRunning", { count: run.addresses.length, every: seconds(explorer.every) })}</div>`,
    ...(run.clamped ? [`<div class="strip">${t("ex.againClamped", { took: seconds((run.clamped.took / 1000).toFixed(1)), period: seconds((run.clamped.period / 1000).toFixed(1)) })}</div>`] : []),
    ...(failure ? [`<div class="strip err" data-strip="again-failing">${t("ex.againFailing", { reason: h(failure) })}</div>`]
      : run.missed ? [`<div class="strip">${t("ex.againMissed", { count: run.missed })}</div>`] : []),
  ];
}

/** *Map the device*: off while a map runs or no device is chosen. */
function mapButtonHtml(explorer) {
  const running = explorer.map && !explorer.map.finished;
  return `<button type="button" class="tonal" data-act="map-device"${running || !explorer.key ? " disabled" : ""}>${t("ex.mapGo")}</button>`;
}

/** The device a map is of, as the device list names it. */
function mappedDeviceText(state) {
  const key = state.explorer.map?.key ?? state.asking?.key;
  const device = state.site.devices.find((item) => item.key === key);
  return device ? deviceName(device) : key ?? "";
}

const pair = (row, order) => row.pairs?.find((reading) => reading.order === order);

/** The class and style of a row that can be chosen; a value that changed lately is marked, its
 * fading carried on across drawings. */
function rowAttributes(state, address) {
  const { explorer } = state;
  const active = isChosen(state, "registers", address) ? " active" : "";
  const counting = explorer.changes ? " counting" : "";
  const since = markedFor(explorer, address, Date.now());
  if (since === null) return `class="row registers${active}${counting}"`;
  return `class="row registers${active}${counting} moved" style="animation-delay: -${Math.round(since)}ms"`;
}

const changesHtml = (explorer, address) => (explorer.changes ? `<span class="mono num">${explorer.changes[address] ?? 0}</span>` : "");

function rowHtml(state, row) {
  const explorer = state.explorer;
  const attributes = rowAttributes(state, row.address);
  const address = `${areaShort(explorer.area)} ${row.address}`;
  if (row.value === null || row.value === undefined) {
    return `<div class="row registers missing" role="row"><span class="mono">${areaShort(explorer.area)} ${row.address}</span><span class="hint">${h(codeText(row.error))}</span></div>`;
  }
  if (isBits(explorer.area)) {
    return `<div ${attributes} data-act="explore-row" data-address="${row.address}" data-id="${row.address}" role="option"><span class="mono">${pickBox(state, "registers", row.address, address)}${address}</span><span class="mono">${row.value ? t("on") : t("off")}</span>${changesHtml(explorer, row.address)}</div>`;
  }
  const reading = pair(row, explorer.order);
  return `<div ${attributes} data-act="explore-row" data-address="${row.address}" data-id="${row.address}" role="option">
    <span class="mono">${pickBox(state, "registers", row.address, address)}${address}</span><span class="mono num">${row.value}</span><span class="mono num">${row.signed}</span>
    <span class="mono">${row.hex}</span><span class="mono">${h(row.text ?? "")}</span>
    <span class="mono num${reading && !reading.plausible ? " dim" : ""}">${reading ? h(localNumber(reading.float)) : ""}</span><span class="mono num">${reading ? reading.u32 : ""}</span>${changesHtml(explorer, row.address)}</div>`;
}

function tableHtml(state) {
  const result = state.explorer.result;
  if (!result) {
    if (state.explorer.map) return "";
    const choose = state.explorer.key ? "" : `<div class="actions"><button type="button" data-act="go" data-area="workspace">${t("ex.chooseDevice")}</button></div>`;
    return `<div class="empty"><h2>${t("ex.emptyTitle")}</h2><p>${t("ex.lead")} ${t("ex.emptyLead")}</p>${choose}</div>`;
  }
  const bits = isBits(state.explorer.area);
  const counting = state.explorer.changes;
  const changes = counting ? `<span class="num">${t("ex.changes")}</span>` : "";
  const headClass = `row registers head${counting ? " counting" : ""}`;
  const head = bits
    ? `<div class="${headClass}" role="row"><span>${t("col.address")}</span><span>${t("col.value")}</span>${changes}</div>`
    : `<div class="${headClass}" role="row"><span>${t("col.address")}</span><span class="num">u16</span><span class="num">s16</span><span>hex</span><span>${t("ex.text")}</span><span class="num">f32 ${state.explorer.order}</span><span class="num">u32 ${state.explorer.order}</span>${changes}</div>`;
  const shown = state.explorer.showMissing ? result.rows : result.rows.filter((row) => row.value !== null && row.value !== undefined);
  const missing = result.rows.length - result.found;
  const strips = [
    `<div class="strip info">${t("ex.found", { found: result.found, missing })} <button type="button" class="quiet" data-act="toggle-missing">${state.explorer.showMissing ? t("ex.hideMissing") : t("ex.showMissing")}</button> ${chooseSeveralButton(state)}</div>`,
    noteStripsHtml(state, [...(result.notes ?? []), ...stoppedNotes(result)], (note) => (note.code === "word_order" && note.order !== state.explorer.order
      ? `<button type="button" class="quiet" data-act="explore-order" data-order="${note.order}">${t("ex.useOrder", { order: note.order })}</button>` : "")),
    ...againStrips(state.explorer),
  ].join("");
  return `<div class="strips">${strips}</div><div class="rows${pickingClass(state)}" data-keep="registers" ${listAttributes("registers")} role="listbox">${head}${shown.map((row) => rowHtml(state, row)).join("")}</div>`;
}

/** One word order's readings of a register and the next. Only the order chosen above is shown as
 * plausible: in a swapped order two unrelated registers often make a float of a likely size
 * (2498 and 123 read in BADC as −34.37), so a plausible size alone says little. */
export function pairHtml(reading, chosen) {
  const inUse = reading.order === chosen;
  return `<dt class="mono${inUse ? " in-use" : ""}">${reading.order}</dt><dd class="mono${inUse && reading.plausible ? "" : " dim"}">
    <span class="float">${h(localNumber(reading.float))}</span><span class="ints"><span class="whole">u32 ${reading.u32}</span><span class="whole">s32 ${reading.s32}</span></span></dd>`;
}

function detailHtml(state) {
  if (chosenIds(state, "registers").length > 1) return chosenHtml(state, "registers");
  const explorer = state.explorer;
  const row = explorer.result?.rows.find((item) => item.address === explorer.row);
  if (!row) return `<aside class="detail"><p class="hint">${t("ex.choose")}</p></aside>`;
  const back = `<button type="button" class="quiet back" data-act="explore-close">← ${t("back")}</button>`;
  const pairs = (row.pairs ?? []).map((reading) => pairHtml(reading, explorer.order)).join("");
  const adding = explorer.adding;
  const types = TYPES.filter((type) => (isBits(explorer.area) ? type === "bool" : type !== "bool"))
    .map((type) => `<option${type === adding?.type ? " selected" : ""}>${type}</option>`).join("");
  const form = !adding
    ? `<div class="actions"><button type="button" class="tonal" data-act="add-to-profile">${t("ex.addPoint")}</button>${explorer.area === "holding_register" || explorer.area === "coil" ? `<button type="button" class="quiet" data-act="ask-raw-write">${t("ex.write")}</button>` : ""}</div>`
    : `<div class="ask add-point"><b>${t("ex.addPoint")}</b>
      <label class="form-field">${t("col.name")}<input id="add-point-name" data-adding="name" value="${h(adding.name)}"></label>
      <label class="form-field">${t("pt.group")}<input id="add-point-group" data-adding="group" value="${h(adding.group)}"></label>
      <label class="form-field">${t("pt.type")}<select id="add-point-type" data-adding="type">${types}</select></label>
      ${isBits(explorer.area) ? "" : `<label class="form-field">${t("pt.factor")}<input id="add-point-factor" data-adding="factor" class="mono" value="${h(adding.factor)}"></label>
      <label class="form-field">${t("pt.unit")}<input id="add-point-unit" data-adding="unit" value="${h(adding.unit)}"></label>`}
      ${explorer.area === "holding_register" || explorer.area === "coil" ? `<label class="check"><input type="checkbox" data-adding-check="writable"${adding.writable ? " checked" : ""}> ${t("pt.writable")}</label>` : ""}
      <div class="actions"><button type="button" data-act="save-point">${t("ex.savePoint")}</button><button type="button" class="quiet" data-act="cancel-add">${t("cancel")}</button></div></div>`;
  return `<aside class="detail${state.selecting ? "" : " open"}" data-keep="register-detail">${back}
    <div class="dhead"><b class="mono">${areaShort(explorer.area)} ${row.address}</b><span class="sub mono">${row.hex ?? (row.value ? t("on") : t("off"))}</span></div>
    ${row.pairs?.length ? `<h3>${t("ex.withNext")}</h3><dl class="facts pairs">${pairs}</dl>` : ""}
    ${form}
    ${rawWriteHtml(state, row)}
  </aside>`;
}

/** Writing a register without a profile point: unlock, value, a confirmation naming the address. */
function rawWriteHtml(state, row) {
  const asking = state.asking;
  if (asking?.kind !== "raw-write" || asking.address !== row.address || placeMoved(asking, state.explorer)) return "";
  if (!state.unlocked) return unlockHtml();
  const place = `${areaShort(state.explorer.area)} ${row.address}`;
  if (asking.step === "confirm") {
    return askHtml(t("ex.rawConfirm", { value: asking.value, place }), t("ex.rawWhy"), [["raw-write", t("write.do")]]);
  }
  return `<div class="ask" role="group"><b>${t("ex.rawTitle", { place })}</b><span class="hint">${isBits(state.explorer.area) ? t("write.onOff") : t("ex.rawHint")}</span>
    <label class="form-field">${t("write.value")}<input id="write-value" class="mono" value="${h(asking.value ?? "")}" autocomplete="off"></label>
    <div class="actions"><button type="button" data-act="raw-write-check">${t("write.next")}</button><button type="button" class="quiet" data-act="cancel-ask">${t("cancel")}</button></div></div>`;
}

export function viewExplorer(state) {
  return {
    title: t("tab.explorer"),
    next: null,
    html: `<div class="split"><section class="listwrap">${detailBorder()}${formHtml(state)}${mapHtml(state, EXPLORE_AREAS, mappedDeviceText(state))}${tableHtml(state)}</section>${detailHtml(state)}</div>`,
  };
}

registerView("explorer", viewExplorer);
