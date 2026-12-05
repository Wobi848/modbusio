// *Write …* with several registers or coils chosen in Registers (concept
// docs/concept-bacnetio-sync-2.md, F.4): one value per address, or one typed value over its
// registers, sent in one request. What may be written, the form and the confirmation naming each
// address with its old and new value; the buttons are in write-many-actions.js.

import { askHtml, unlockHtml } from "./asking.js";
import { h } from "./html.js";
import { t, typedDecimal } from "./i18n.js";
import { isBits } from "./point-details.js";
import { areaShort } from "./workspace.js";

/** The most items one write may carry (Modbus Application Protocol 1.1b3, 6.12 and 6.11); the
 * server refuses more as well, this only spares drawing a form it would refuse. */
export const MOST_WRITTEN = { holding_register: 123, coil: 1968 };
export const WRITE_TYPES = ["u16", "s16", "u32", "s32", "f32", "u64", "s64", "f64"];
const WORDS = { u16: 1, s16: 1, u32: 2, s32: 2, f32: 2, u64: 4, s64: 4, f64: 4, bool: 1 };

/** Why these addresses of a writable area cannot be written in one request, as a text key, or null. */
export function manyProblem(area, addresses) {
  if (addresses.some((address, index) => index > 0 && address !== addresses[index - 1] + 1)) return "ex.manyGaps";
  if (addresses.length > MOST_WRITTEN[area]) return "ex.manyMost";
  return null;
}

export const wordsOf = (type) => WORDS[type];

/** The first address of each value of `type` over the chosen addresses; `rest` are left over. */
export function valueStarts(addresses, type) {
  const words = wordsOf(type);
  const count = Math.floor(addresses.length / words);
  return { starts: Array.from({ length: count }, (_, index) => addresses[index * words]), rest: addresses.length % words };
}

/** The question while it is filled in: one value per address, as the registers hold them now. The
 * device and the area are kept with it; the word order is taken when the values are checked. */
export function startAsking(explorer, addresses, rows) {
  const type = isBits(explorer.area) ? "bool" : "u16";
  return {
    kind: "raw-write-many", step: "value", key: explorer.key, area: explorer.area, order: null,
    addresses, type, values: currentValues(addresses, rows), checked: null,
  };
}

/** Whether the explorer shows another device or area than a raw write was asked for, or, once
 * confirmed, another word order: the confirmation no longer says what would be sent. */
export function placeMoved(asking, explorer) {
  return asking.key !== explorer.key || asking.area !== explorer.area
    || (asking.step === "confirm" && asking.order !== explorer.order);
}

/** What each address holds as last read: the value a form for single addresses starts from. */
export function currentValues(addresses, rows) {
  return addresses.map((address) => {
    const value = rows.find((row) => row.address === address)?.value;
    return value === null || value === undefined ? "" : String(Number(value));
  });
}

/** Another type chosen: one value per address again starts from what they hold, a typed one empty. */
export function withType(asking, type, rows) {
  const values = type === "u16" ? currentValues(asking.addresses, rows) : valueStarts(asking.addresses, type).starts.map(() => "");
  return { ...asking, type, values, checked: null };
}

/** The request of `/api/write-many` for the question: the device, area and word order kept with it. */
export function manyRequest(asking) {
  return {
    key: asking.key, area: asking.area, address: asking.addresses[0], type: asking.type, order: asking.order,
    // a point's value takes a decimal comma at the server; raw values here take a point
    values: asking.values.map(typedDecimal), confirm_raw: true,
  };
}

/** A register or a coil as the explorer shows it. */
function shown(area, value) {
  if (value === null || value === undefined) return "–";
  return isBits(area) ? (Number(value) ? t("on") : t("off")) : String(value);
}

/** The confirmation's lines: each address with its old value as last read and the new one; a
 * typed value's words beside its first register. */
export function confirmLines(area, asking, rows) {
  const { starts } = valueStarts(asking.addresses, asking.type);
  return asking.addresses.map((address, index) => {
    const old = rows.find((row) => row.address === address)?.value;
    const value = starts.indexOf(address);
    return {
      place: `${areaShort(area)} ${address}`,
      before: shown(area, old),
      after: shown(area, asking.checked.registers[index]),
      text: asking.type === "u16" || asking.type === "bool" || value < 0 ? "" : asking.checked.texts[value],
    };
  });
}

function placeOf(area, address, words) {
  return words > 1 ? `${areaShort(area)} ${address}–${address + words - 1}` : `${areaShort(area)} ${address}`;
}

function hintOf(explorer, type) {
  if (isBits(explorer.area)) return t("write.onOff");
  if (type === "u16") return t("ex.manyHint");
  return t("ex.manyTypedHint", { type, order: explorer.order, words: wordsOf(type) });
}

function valueFormHtml(explorer, asking) {
  const { starts, rest } = valueStarts(asking.addresses, asking.type);
  const words = wordsOf(asking.type);
  const types = isBits(explorer.area) ? ""
    : `<label class="form-field">${t("pt.type")}<select id="write-many-type" data-write-many-type>${WRITE_TYPES.map((type) => `<option${type === asking.type ? " selected" : ""}>${type}</option>`).join("")}</select></label>`;
  const fields = starts.map((address, index) =>
    `<label class="form-field">${placeOf(explorer.area, address, words)}<input class="mono" data-write-many="${index}" value="${h(asking.values[index] ?? "")}" autocomplete="off"></label>`).join("");
  const restNote = rest || !starts.length ? `<span class="strip" data-strip="write-many-rest">${t("ex.manyRest", { type: asking.type, words })}</span>` : "";
  const next = `<button type="button" data-act="raw-write-many-check"${starts.length && !rest ? "" : " disabled"}>${t("write.next")}</button>`;
  return `<div class="ask write-many" role="group"><b>${t("ex.manyTitle", { n: asking.addresses.length })}</b>${types}
    <span class="hint">${hintOf(explorer, asking.type)}</span>${restNote}<div class="write-many-fields">${fields}</div>
    <div class="actions">${next}<button type="button" class="quiet" data-act="cancel-ask">${t("cancel")}</button></div></div>`;
}

function confirmHtml(explorer, asking) {
  const lines = confirmLines(asking.area, asking, explorer.result?.rows ?? []).map((line) =>
    `<li><span class="mono">${line.place}</span><span class="mono">${h(line.before)} → ${h(line.after)}</span>${line.text ? `<span class="mono">= ${h(line.text)}</span>` : ""}</li>`).join("");
  return askHtml(t("ex.manyConfirm", { n: asking.addresses.length }), t("ex.manyWhy"), [["raw-write-many", t("write.do")]], `<ul class="write-many-list">${lines}</ul>`);
}

/** The question of *Write …* below the details of the chosen registers, behind the session unlock. */
export function writeManyHtml(state) {
  const asking = state.asking;
  if (asking?.kind !== "raw-write-many" || placeMoved(asking, state.explorer)) return "";
  if (!state.unlocked) return unlockHtml();
  return asking.step === "confirm" ? confirmHtml(state.explorer, asking) : valueFormHtml(state.explorer, asking);
}
