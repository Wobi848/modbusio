// The details while several rows are chosen: how many, and what applies to all of them (concept
// docs/concept-bacnetio-sync-2.md, A.3). A button names its task and shows whether it is on.

import { chosenIds } from "./choice.js";
import { h, toggleButton } from "./html.js";
import { t } from "./i18n.js";
import { isBits, suggestedType } from "./point-details.js";
import { shownPoints } from "./point-views.js";
import { isRecorded, isWatched } from "./watch-record.js";
import { chosenGateways } from "./gateway-units.js";
import { writeManyHtml } from "./write-many.js";

const copyButton = `<button type="button" class="quiet" data-act="copy-rows">${t("ctx.copyRows")}</button>`;

/** The chosen points the list shows: what *Watch*, *Record*, *Copy rows* and *Change chosen …* act
 * on, so what the details count. */
export function chosenShownPoints(state) {
  const names = new Set(chosenIds(state, "points"));
  return shownPoints(state, state.selected, state.readings[state.selected]?.points ?? []).filter((point) => names.has(point.name));
}

function pointsActions(state) {
  const points = chosenShownPoints(state);
  const all = (isOn) => points.length > 0 && points.every((point) => isOn(state.selected, point.name));
  const writable = points.some((point) => point.writable);
  const change = `<button type="button" class="tonal" data-act="change-chosen"${writable ? "" : ` disabled title="${h(t("many.noneWritable"))}"`}>${t("many.changeChosen")}</button>`;
  return `${change}${toggleButton("watch-chosen", all(isWatched), t("pt.watch"))}${toggleButton("record-chosen", all(isRecorded), t("pt.record"))}${copyButton}`;
}

/** The form of *Add selected to profile …*: the registers become points, nothing is written to the device. */
function addingHtml(state, count) {
  const { explorer } = state;
  const lead = t("sel.addLead", { type: suggestedType(explorer.area), order: isBits(explorer.area) ? "–" : explorer.order });
  return `<div class="ask add-point" role="group"><b>${t("sel.addTitle", { n: count })}</b><span class="hint">${lead}</span>
    <label class="form-field">${t("pt.group")}<input id="add-many-group" data-adding-many="group" value="${h(explorer.addingMany.group)}"></label>
    <div class="actions"><button type="button" data-act="save-selected">${t("sel.addGo", { n: count })}</button><button type="button" class="quiet" data-act="cancel-selected">${t("cancel")}</button></div></div>`;
}

/** *Write …* of the chosen holding registers or coils, as the details of one offer it. */
function writeButton(state) {
  const { area } = state.explorer;
  if (area !== "holding_register" && area !== "coil") return "";
  const asking = state.asking?.kind === "raw-write-many";
  return `<button type="button" class="quiet" data-act="ask-raw-write-many"${asking ? " disabled" : ""}>${t("ex.write")}</button>`;
}

function registersActions(state, count) {
  const adding = state.explorer.addingMany;
  const button = `<button type="button" class="tonal" data-act="add-selected"${adding ? " disabled" : ""}>${t("sel.addToProfile")}</button>`;
  return { actions: `${button}${writeButton(state)}${copyButton}`, extra: adding ? addingHtml(state, count) : writeManyHtml(state) };
}

/** The units behind the chosen gateways, while gateways or their devices are among the chosen rows. */
function gatewaysButton(state) {
  const n = chosenGateways(state.site, chosenIds(state, "devices")).length;
  return n ? `<button type="button" class="tonal" data-act="gateway-units" data-which="chosen"${state.scan.finished ? "" : " disabled"}>${t("gw.searchChosen", { n })}</button>` : "";
}

/** *Change a point on these devices …*, while a chosen device has a profile. */
function onDevicesButton(state) {
  const keys = new Set(chosenIds(state, "devices"));
  const profiled = state.site.devices.some((device) => keys.has(device.key) && device.profile);
  return profiled ? `<button type="button" class="tonal" data-act="change-on-devices">${t("many.onDevices")}</button>` : "";
}

/** The details of a list with several rows chosen. */
export function chosenHtml(state, list) {
  const count = list === "points" ? chosenShownPoints(state).length : chosenIds(state, list).length;
  const { actions, extra = "" } = list === "points" ? { actions: pointsActions(state) }
    : list === "registers" ? registersActions(state, count)
      : { actions: `${onDevicesButton(state)}${gatewaysButton(state)}${copyButton}` };
  return `<aside class="detail ${state.selecting ? "sheet" : "open"} many" data-keep="chosen-detail"><button type="button" class="quiet back" data-act="clear-choice">← ${t("back")}</button>
    <div class="dhead"><b>${t("sel.chosen", { n: count })}</b><span class="sub">${t("sel.lead")}</span></div>
    <div class="actions">${actions}<button type="button" class="quiet" data-act="clear-choice">${t("sel.clear")}</button></div>${extra}
  </aside>`;
}
