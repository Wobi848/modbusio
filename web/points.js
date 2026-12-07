// A device's points in the list: the search, the views and the Areas menu above, the groups as
// muted lines and quiet rows below. The device's own acts (Read again, More …) are in the title
// bar (workspace.js); bacnetio's list (web/points.js) is the model.

import { h } from "./html.js";
import { isChosen, listAttributes, pickBox, pickingClass } from "./choice.js";
import { detailBorder } from "./panels.js";
import { changeManyHtml } from "./change-many.js";
import { sortHead, sortRows } from "./sorting.js";
import { codeText, counted, localNumber, t } from "./i18n.js";
import { noteStripsHtml, readingNotes } from "./notes.js";
import { areaShort } from "./point-details.js";
import { VIEWS, areaCounts, changedNames, groupPoints, shownPoints, viewCounts } from "./point-views.js";

const POINT_COLUMNS = {
  name: (point) => point.name,
  // by area, then by address as a number
  address: (point) => `${areaShort(point.area)} ${String(point.address).padStart(5, "0")}`,
  value: (point) => point.reading?.value ?? point.reading?.text,
};

function pointRow(state, point, changed) {
  const active = isChosen(state, "points", point.name) ? " active" : "";
  const reading = point.reading;
  const failed = reading?.error ? " err" : "";
  const value = reading?.error ? `<span class="chip err" title="${h(codeText(reading.error))}">${h(codeText(reading.error))}</span>` : `<span class="num">${h(localNumber(reading?.text ?? ""))}</span>`;
  const watched = state.watch.some((item) => item.key === state.selected && item.point === point.name);
  const recorded = state.recording.series.some((series) => series.device === state.selected && series.point === point.name);
  const changedByYou = changed.has(point.name);
  return `<div class="row mpoints${active}${failed}${changedByYou ? " changed" : ""}" data-act="select-point" data-point="${h(point.name)}" data-id="${h(point.name)}" role="option" aria-selected="${Boolean(active)}">
    <span class="name">${pickBox(state, "points", point.name, point.name)}${h(point.name)}</span><span class="mono cut">${areaShort(point.area)} ${point.address}</span>
    <span class="value">${value}</span><span class="chips">${point.writable ? `<span class="chip">${t("pts.writable")}</span>` : ""}${changedByYou ? `<span class="chip warn">${t("pts.changed")}</span>` : ""}${watched ? `<span class="chip accent state">${t("pts.watched")}</span>` : ""}${recorded ? `<span class="chip accent state">${t("pts.recorded")}</span>` : ""}</span></div>`;
}

function viewButton(state, view, count) {
  const kind = view === "faults" ? "err" : view === "changed" ? "warn" : "";
  return `<button type="button" data-act="point-view" data-view="${view}" aria-pressed="${state.pointView === view}">${t(`view.${view}`)} <span class="n ${count ? kind : ""}">${count}</span></button>`;
}

/** The same views as a select field, for a phone where the buttons would fill rows. */
function viewSelect(state, counts) {
  const options = VIEWS.map((view) => `<option value="${view}"${state.pointView === view ? " selected" : ""}>${t(`view.${view}`)} (${counts[view]})</option>`).join("");
  return `<select id="view-select" class="view-select" aria-label="${t("view.label")}">${options}</select>`;
}

/** Only the areas the device has, each with its count, to tick several at once. */
function areasMenu(state, points) {
  const open = state.menu === "areas";
  const chosen = state.pointAreas.length ? ` · ${state.pointAreas.map(areaShort).join(", ")}` : "";
  const items = areaCounts(points).map(([area, count]) =>
    `<label class="check"><input type="checkbox" id="area-${area}" data-act="point-area" data-area="${area}"${state.pointAreas.includes(area) ? " checked" : ""}><span class="mono sub">${areaShort(area)}</span><span>${t(`area.${area}`)}</span><span class="n">${count}</span></label>`).join("");
  const menu = open ? `<div class="menu types" role="group" aria-label="${t("areas")}">${items}</div>` : "";
  return `<span class="menu-host"><button type="button" id="areas-menu" class="quiet${chosen ? " chosen" : ""}" data-act="areas-menu" aria-expanded="${open}">${t("areas")}${h(chosen)} ▾</button>${menu}</span>`;
}

/** Above the list only its search, the views and the Areas menu. */
function toolbarHtml(state, device, reading) {
  const counts = viewCounts(state, device.key, reading.points);
  const views = VIEWS.map((view) => viewButton(state, view, counts[view])).join("");
  return `<div class="toolbar"><button type="button" class="quiet phone-back" data-act="select-device" data-key="">← ${t("tab.workspace")}</button>
    <input id="point-filter" type="search" placeholder="${t("pts.filter")}" aria-keyshortcuts="f" value="${h(state.pointFilter)}" autocomplete="off">
    <span class="seg point-views" role="group" aria-label="${t("view.label")}">${views}</span>
    ${viewSelect(state, counts)}
    <div class="end">${areasMenu(state, reading.points)}</div></div>`;
}

function emptyHtml(title, lead, buttons) {
  return `<section class="listwrap">${detailBorder()}<div class="empty"><h2>${title}</h2><p>${lead}</p><div class="actions">${buttons}</div></div></section>`;
}

export function pointsHtml(state, device) {
  const reading = state.readings[device.key];
  if (state.changeMany?.place === device.key) return `<section class="listwrap">${detailBorder()}${changeManyHtml(state)}</section>`;
  if (!device.profile) {
    return emptyHtml(t("pts.noProfileTitle"), t("pts.noProfileLead"),
      `<button type="button" data-act="explore-device">${t("dev.explore")}</button><button type="button" class="tonal" data-act="import-for-device">${t("dev.importList")}</button>`);
  }
  if (!reading) {
    return emptyHtml(t("pts.notReadTitle"), counted("pts.notReadLead", device.points), `<button type="button" data-act="read-device">${t("dev.read")}</button>`);
  }
  const points = shownPoints(state, device.key, reading.points);
  const changed = changedNames(state, device.key);
  const shown = noteStripsHtml(state, readingNotes(reading));
  const strips = shown ? `<div class="strips">${shown}</div>` : "";
  const sort = state.sorts.points;
  const head = `<div class="row mpoints head" role="row">${sortHead(t("col.name"), "points", "name", sort)}${sortHead(t("col.address"), "points", "address", sort)}${sortHead(t("col.value"), "points", "value", sort, "num")}<span></span></div>`;
  // sorted within each group: the groups are the plant's parts and stay as they are
  const rows = groupPoints(points).map(([group, members]) =>
    `${group ? `<div class="row group" data-group="${h(group)}" role="presentation"><span class="name">${h(group)}</span><span class="count">${members.length}</span></div>` : ""}${sortRows(members, sort, POINT_COLUMNS).map((point) => pointRow(state, point, changed)).join("")}`).join("");
  return `<section class="listwrap">${detailBorder()}${toolbarHtml(state, device, reading)}${strips}<div class="rows${pickingClass(state)}" data-keep="points" ${listAttributes("points")} role="listbox">${head}${rows || `<div class="empty"><p>${t("pts.none")}</p></div>`}</div></section>`;
}
