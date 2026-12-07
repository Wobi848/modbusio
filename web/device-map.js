// Map the device (docs/concept-bacnetio-sync-2.md, B, step 9; section 7, decision 3: ranges only):
// the ranges of all four areas the server found, each opened in Registers with one click. The map
// runs in the server (/api/map); map-actions.js starts it, asks for its report and stops it.

import { askHtml } from "./asking.js";
import { h } from "./html.js";
import { codeText, localNumber, t } from "./i18n.js";
import { areaShort } from "./point-details.js";

/** Most addresses one exploration reads (`explore::MOST_ADDRESSES`). */
export const MOST_EXPLORED = 2000;

/** A range as people write it: `HR 1000–1063`, one address as `HR 7`. */
export const rangeText = (range) => `${areaShort(range.area)} ${range.start}${range.end > range.start ? `–${range.end}` : ""}`;

/** What *Open in Registers* puts into the explorer's form: the range from its start, at most what one exploration reads. */
export const exploreRange = (range) => ({ area: range.area, start: String(range.start), count: String(Math.min(range.end - range.start + 1, MOST_EXPLORED)) });

/**
 * Each of `areas` with its ranges and what is known: `ranges`, `none` (asked to its end, nothing
 * there), `refused` (the device does not offer its read function) or `open` (not asked to its end:
 * stopped before). `partly` marks ranges of an area not asked to its end.
 */
/** The last address of an area. */
const LAST_ADDRESS = 65535;

/** Every address of the area answers: the device does not check addresses. */
export const answersEverywhere = (ranges) => ranges.length === 1 && ranges[0].start === 0 && ranges[0].end === LAST_ADDRESS;

export function areaRows(report, areas) {
  return areas.map((area) => {
    const ranges = report.ranges.filter((range) => range.area === area);
    const refused = report.refused.find((item) => item.area === area);
    const mapped = report.mapped.includes(area);
    const known = refused ? "refused" : mapped ? "none" : "open";
    return { area, ranges, state: ranges.length ? "ranges" : known, code: refused?.code ?? null, partly: Boolean(ranges.length) && !mapped };
  });
}

/** Of 100, how far the map came. */
export const percentDone = (report) => (report.total ? Math.floor((report.done * 100) / report.total) : 0);

/** The question before a map on a slow line: how long, what it sends. */
function askMapHtml(state) {
  const asking = state.asking;
  if (asking?.kind !== "map") return "";
  return `<div class="map-ask">${askHtml(t("ex.mapAskTitle"), t("ex.mapAskWhy", { minutes: asking.minutes, requests: localNumber(asking.requests), ms: asking.answerMs }), [["map-start", t("ex.mapStart")]])}</div>`;
}

/** Requests without answer, each a whole wait: why a map takes longer than said. */
const timeoutsText = (report) => (report.timeouts ? ` ${t("ex.mapTimeouts", { count: localNumber(report.timeouts) })}` : "");

/** The page lost the server's report for a while (`lost`, set by map-actions.js); it keeps asking. */
const lostText = (report) => (report.lost ? ` ${t("ex.mapLost", { reason: h(report.lost) })}` : "");

function statusHtml(report) {
  const count = report.ranges.length;
  if (!report.finished) {
    const area = report.area ? t(`area.${report.area}`) : "";
    return `<div class="strip ${report.lost ? "err" : "info"}" data-strip="map">${t("ex.mapRunning", { percent: percentDone(report), area, count })}${timeoutsText(report)}${lostText(report)} <button type="button" data-act="stop-map">${t("ex.mapStop")}</button></div>`;
  }
  const close = `<button type="button" class="quiet" data-act="close-map">${t("ex.mapClose")}</button>`;
  if (report.stopped) return `<div class="strip err" data-strip="map">${t("ex.mapFailed", { reason: h(codeText(report.stopped.code)), count })}${timeoutsText(report)} ${close}</div>`;
  if (report.stopped_by_user) return `<div class="strip" data-strip="map">${t("ex.mapStopped", { count })}${timeoutsText(report)} ${close}</div>`;
  return `<div class="strip info" data-strip="map">${t("ex.mapDone", { count, requests: localNumber(report.requests) })}${timeoutsText(report)} ${close}</div>`;
}

function rangeHtml(range) {
  return `<li><span class="mono">${h(rangeText(range))}</span><button type="button" class="tonal" data-act="open-range" data-area="${range.area}" data-start="${range.start}" data-end="${range.end}">${t("ex.mapOpen")}</button></li>`;
}

function areaHtml(row) {
  const known = {
    none: t("ex.mapNone"),
    refused: t("ex.mapRefused", { reason: h(codeText(row.code)) }),
    open: t("ex.mapOpenArea"),
  };
  const body = row.state === "ranges"
    ? `<ul class="map-ranges">${row.ranges.map(rangeHtml).join("")}</ul>${row.partly ? `<span class="hint">${t("ex.mapPartly")}</span>` : ""}${answersEverywhere(row.ranges) ? `<span class="hint">${t("ex.mapEverywhere")}</span>` : ""}`
    : `<span class="hint">${known[row.state]}</span>`;
  return `<div class="map-area" data-area="${row.area}"><b>${t(`area.${row.area}`)}</b>${body}</div>`;
}

/** The question, the map's progress and its ranges by area, above the explorer's table. */
export function mapHtml(state, areas, deviceText) {
  const report = state.explorer.map;
  const asking = askMapHtml(state);
  if (!report) return asking;
  return `${asking}<section class="device-map" aria-label="${h(t("ex.mapTitle", { device: deviceText }))}">
    <h3>${h(t("ex.mapTitle", { device: deviceText }))}</h3>${statusHtml(report)}
    <div class="map-areas">${areaRows(report, areas).map(areaHtml).join("")}</div></section>`;
}
