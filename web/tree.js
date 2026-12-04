// The devices in the navigation pane, grouped by the wire they hang on (TCP address, gateway,
// serial port): a wire folds shut, shows the mark of devices set unevenly, and a device the marks
// of its problems. The site's own row is the "Devices" area above (shell.js).

import { h } from "./html.js";
import { t } from "./i18n.js";
import { siteProblems } from "./problems.js";
import { deviceNameOnLine } from "./store.js";
import { lines, settingsOf } from "./workspace.js";

/** The number of problems of each device, by key (see siteProblems). */
function problemCounts(state) {
  const counts = new Map();
  for (const { device } of siteProblems(state)) counts.set(device.key, (counts.get(device.key) ?? 0) + 1);
  return counts;
}

function deviceNode(state, group, device, last, problems) {
  const active = device.key === state.selected;
  const failed = problems.get(device.key) ? `<span class="chip err" title="${t("tree.problems", { n: problems.get(device.key) })}">${problems.get(device.key)}</span>` : "";
  // on a wire set unevenly every device says its setting; the ones off the usual stand out
  const other = !group.mixed ? ""
    : settingsOf(device) !== group.settings ? `<span class="chip warn" title="${t("tree.otherSettings")}">${h(settingsOf(device))}</span>`
      : `<span class="hint mono">${h(settingsOf(device))}</span>`;
  return `<div class="node level-3 branch${last ? " last" : ""}${active ? " active" : ""}" role="treeitem" aria-selected="${active}" data-act="select-device" data-key="${h(device.key)}"><span class="label">${h(deviceNameOnLine(device))}</span><span class="end">${other}${failed}<span class="count mono">${device.unit}</span></span></div>`;
}

function wireNode(state, group, problems) {
  const open = !state.collapsed[group.line];
  const devices = open ? group.devices.map((device, index) => deviceNode(state, group, device, index === group.devices.length - 1, problems)).join("") : "";
  const chosen = !state.selected && state.selectedLine === group.line;
  const mixed = group.mixed ? `<span class="chip err" title="${t("tree.mixed")}">⚠ ${group.others}</span>` : "";
  const direction = state.site.rts?.[group.line];
  const rts = direction ? `<span class="chip" title="${t("search.rtsOn")}: ${direction.before_ms}/${direction.after_ms} ms">RTS</span>` : "";
  const toggle = `<button type="button" class="quiet twisty" data-act="toggle-line" data-line="${h(group.line)}" aria-expanded="${open}" aria-label="${open ? t("tree.close") : t("tree.open")}">${open ? "▾" : "▸"}</button>`;
  return `<div class="node level-2 port${chosen ? " active" : ""}" role="treeitem" aria-expanded="${open}" aria-selected="${chosen}" data-act="select-line" data-line="${h(group.line)}">${toggle}<span class="label mono">${h(group.line)}</span><span class="end">${rts}${mixed || (group.settings ? `<span class="hint mono">${h(group.settings)}</span>` : "")}<span class="count">${group.devices.length}</span></span></div><div class="branches" role="group">${devices}</div>`;
}

export function treeHtml(state) {
  const problems = problemCounts(state);
  const wires = lines(state.site.devices).map((group) => wireNode(state, group, problems)).join("");
  return `<div class="tree" role="tree" aria-label="${t("tree.label")}" data-keep="tree">${wires}</div>`;
}
