// The frame around every page: the navigation pane (site, search, devices, areas, settings), the
// title bar of one line with the one next step, the status bar, and the search settings as a
// dialog. Markup as bacnetio's.

import { h } from "./html.js";
import { ICON, RECORD_ICON, WATCH_ICON } from "./icons.js";
import { noteText, t } from "./i18n.js";
import { hiddenNotesHtml } from "./notes.js";
import { aiChipHtml } from "./ai-access.js";
import { askHtml } from "./asking.js";
import { setProgressText } from "./change-many.js";
import { resizeHandle } from "./panels.js";
import { treeHtml } from "./tree.js";
import { siteProblems } from "./problems.js";
import { explanationsButtonHtml, foldGroupHtml, foldLabel, hintHtml } from "./search-folds.js";

const AREA_ICONS = {
  workspace: ICON('<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="5" rx="2"/><rect x="13" y="11" width="8" height="10" rx="2"/><rect x="3" y="14" width="8" height="7" rx="2"/>'),
  explorer: ICON('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/><path d="M8.5 11h5M11 8.5v5"/>'),
  profiles: ICON('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>'),
  watch: WATCH_ICON,
  recording: RECORD_ICON,
  changed: ICON('<path d="M14.5 4.5l5 5L9 20H4v-5z"/><path d="M12 7l5 5"/>'),
  problems: ICON('<path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.5M12 17.5v.5"/>'),
  analyser: ICON('<path d="M2 12h3.5l2.5-6 4 12 3-9 2 3h5"/>'),
};
const SETTINGS_ICON = ICON('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/>');
const HELP_ICON = ICON('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17.5v.5"/>');
const SLIDERS_ICON = ICON('<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>');
const CHEVRON = '<svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';

function badge(state, area) {
  if (area === "workspace") return `<span class="n">${state.site.devices.length || ""}</span>`;
  if (area === "profiles") return `<span class="n">${state.profiles.length || ""}</span>`;
  if (area === "watch") return `<span class="n">${state.watch.length || ""}</span>`;
  if (area === "recording") return `<span class="n">${state.recording.running ? "●" : ""}</span>`;
  if (area === "changed") return `<span class="n warn">${state.journal.standing || ""}</span>`;
  if (area === "problems") return `<span class="n warn">${siteProblems(state).length || ""}</span>`;
  if (area === "analyser") return `<span class="n">${state.analyser.heard?.running ? "●" : ""}</span>`;
  return "";
}

/** The site's own row: the device list, the root of the devices below it. */
const isSiteRow = (state, area) => area === "workspace" && !state.selected && !state.selectedLine;

function tab(state, area, key) {
  const current = state.area === area && (area !== "workspace" || isSiteRow(state, area)) ? ' aria-current="page"' : "";
  // from an open device or wire this is the way back to the whole site
  const act = area === "workspace" ? ' data-act="select-device" data-key=""' : "";
  return `<a href="#/${area}" data-area="${area}"${act}${current} title="${t(`tab.${area}`)} (${key})">${AREA_ICONS[area]}<span>${t(`tab.${area}`)}</span>${badge(state, area)}</a>`;
}

/** How the search stands, in a few words with a dot. */
export function searchState(state) {
  if (!state.scan.finished) return `<span class="state"><span class="dot busy"></span>${t("conn.searching")}</span>`;
  const n = state.site.devices.length;
  if (!n) return `<span class="state"><span class="dot"></span>${t("conn.ready")}</span>`;
  return `<span class="state"><span class="dot on"></span>${n === 1 ? t("side.oneDevice") : t("side.devices", { n })}</span>`;
}

/** The name of the area the user is in, as its tab says it. */
function areaName(state) {
  if (state.area === "settings") return t("tab.settings");
  if (state.area === "help") return t("help.title");
  return t(`tab.${state.area}`);
}

/**
 * On a phone the areas are one button with the current one's name; it opens the list of them.
 * Copied from bacnetio (web/shell.js), adapted: the menu is called "area-list" here, because
 * "areas" is the point list's filter by Modbus area.
 */
function areasButton(state) {
  const open = state.menu === "area-list";
  return `<button type="button" id="areas-button" class="quiet areas-button" data-act="area-list-menu" aria-expanded="${open}" aria-controls="areas"><span class="areas-word">${t("areas")}</span><span class="cut">${h(areaName(state))}</span>${CHEVRON}</button>`;
}

function siteMenu(state) {
  if (state.menu !== "sites") return "";
  const sites = state.sites.map((site) => {
    const act = site.open ? 'data-act="close-menu"' : `data-act="site-open" data-id="${h(site.id)}"`;
    return `<button type="button" id="site-choice-${h(site.id)}" class="quiet" role="option" aria-checked="${Boolean(site.open)}" ${act}><span class="cut">${h(site.name)}</span></button>`;
  }).join("");
  return `<div class="menu site-choices" role="listbox" aria-label="${t("side.site")}">${sites}
    <hr role="separator"><button type="button" id="site-choice-all" class="quiet all-sites" data-act="go" data-area="settings">${t("side.allSites")}</button>
    <button type="button" id="site-choice-leave" class="quiet" data-act="leave">${t("leave")}</button></div>`;
}

export function sideHtml(state) {
  // the devices stand between the first area and the others; on a phone the tree is hidden (layout.css)
  const [devices, ...areas] = state.areas.map((area, index) => tab(state, area, index + 1));
  const listOpen = state.menu === "area-list";
  const settingsCurrent = state.area === "settings" ? ' aria-current="page"' : "";
  return `<a class="brand" href="#/workspace"><img src="icon.svg" alt=""><span class="brand-name">modbusio</span></a>
    ${state.update?.newer ? `<a class="update-note" href="${h(state.update.url)}" target="_blank" rel="noopener">${t("update.new", { version: h(state.update.version) })}</a>` : ""}
    <div class="head-more open" id="head-more">
    <div class="side-card"><section class="side-part site-group" aria-label="${t("side.site")}"><span class="cap">${t("side.site")}</span>
      <div class="menu-host site-host"><button type="button" id="site-switch" class="quiet site-switch" data-act="site-menu" aria-haspopup="listbox" aria-expanded="${state.menu === "sites"}" title="${h(state.site.name)}"><span class="site-now">${h(state.site.name)}</span>${CHEVRON}</button>${siteMenu(state)}</div>
      <div class="side-meta"><span class="side-detail">${searchState(state)}</span>
        <button type="button" id="search-settings" class="quiet side-tool" data-act="search-dialog" aria-label="${t("side.search")}" title="${t("side.search")}">${SLIDERS_ICON}<span class="side-tool-label">${t("side.search")}</span></button></div>
    </section></div>
    <label class="site-search"><input id="site-search" type="search" placeholder="${t("found.search")}" aria-label="${t("found.search")}" aria-keyshortcuts="/" value="${h(state.siteSearch)}" autocomplete="off"><kbd aria-hidden="true">/</kbd></label>
    </div>
    ${areasButton(state)}
    <nav class="tabs${listOpen ? " open" : ""}" id="areas" aria-label="${t("areas")}">${devices}${treeHtml(state)}${areas.join("")}</nav>
    <div class="side-foot${listOpen ? " open" : ""}">
    <a class="quiet settings-link" href="#/settings" data-area="settings"${settingsCurrent} title="${t("tab.settings")} (${state.areas.length + 1})">${SETTINGS_ICON}<span class="side-label">${t("tab.settings")}</span></a>
    <a class="quiet settings-link help-link" href="#/help" data-area="help"${state.area === "help" ? ' aria-current="page"' : ""} title="${t("help.title")} (?)">${HELP_ICON}<span class="side-label">${t("help.title")}</span></a>
    </div>
    ${resizeHandle("side")}`;
}

/**
 * The title bar of one line: the title, the facts beside it in muted text (`lead`), and on the
 * right what acts on the page (`bar`: Read again and More … for a device) and the one next step.
 */
export function nextbarHtml(view) {
  const next = view.next ? `<button type="button" id="next" data-act="${view.next.act}"${view.next.data ?? ""}>${h(view.next.label)}</button>` : "";
  const acts = `${view.bar ?? ""}${next}`;
  // a device's name and facts stay on a phone, where the other titles are the tabs'
  return `<div class="pagehead${view.phoneHead ? " keep" : ""}"><h1>${h(view.title)}</h1><p class="lead">${view.lead ?? ""}</p></div>${acts ? `<span class="next-acts">${acts}</span>` : ""}`;
}

function activity(state) {
  const scan = state.scan;
  if (!scan.finished) {
    const phase = t(`phase.${scan.phase || "hosts"}`);
    // listening counts nothing: only the phase then
    return scan.total ? `${phase} · ${scan.done ?? 0}/${scan.total}` : phase;
  }
  if (state.busy) return state.busy;
  return t("status.ready");
}

export function statusHtml(state) {
  const busy = !state.scan.finished || Boolean(state.busy);
  const changed = state.journal.standing
    ? `<button type="button" class="chip warn" data-act="go" data-area="changed">${t("chip.changed", { n: state.journal.standing })}</button>` : "";
  const recording = state.recording.running ? `<button type="button" class="chip accent" data-act="go" data-area="recording">● ${t("chip.recording")}</button>` : "";
  const analyser = state.analyser.heard?.running ? `<button type="button" class="chip accent" data-act="go" data-area="analyser">● ${t("chip.analyser", { port: h(state.analyser.heard.port) })}</button>` : "";
  const capture = state.capture.running ? `<button type="button" class="chip accent" data-act="go" data-area="settings">● ${t("chip.capture", { n: state.capture.frames ?? 0 })}</button>` : "";
  const set = state.changeMany?.run?.running ? `<button type="button" class="chip accent" data-act="many-show">● ${h(setProgressText(state.changeMany.run))}</button>` : "";
  const unlocked = state.unlocked ? `<button type="button" class="chip warn" data-act="lock">${t("chip.unlocked")}</button>` : "";
  return `<span class="state"><span class="dot ${busy ? "busy" : "on"}"></span>${h(activity(state))}</span>
    ${!state.scan.finished ? `<button type="button" class="quiet" data-act="stop-search">${t("stop")}</button>` : ""}
    <span class="chips">${hiddenNotesHtml(state)}${aiChipHtml(state)}${set}${unlocked}${changed}${recording}${analyser}${capture}</span>`;
}

const field = (state, id, label, input, hint = "") => `<dt><label for="${id}">${label}</label></dt><dd>${input}</dd>${hint ? hintHtml(state, hint) : ""}`;

function adapterOptions(state) {
  const options = state.adapters.map((adapter) => {
    const selected = (state.search.interface || state.adapters.find((one) => one.default)?.ip) === adapter.ip ? " selected" : "";
    return `<option value="${h(adapter.ip)}"${selected}>${h(`${adapter.name} · ${adapter.ip}/${adapter.prefix_len}`)}</option>`;
  }).join("");
  return options || `<option value="">${t("search.noAdapter")}</option>`;
}

function portOptions(state) {
  const ports = state.serialPorts.map((port) => {
    const label = port.description ? `${port.name} · ${port.description}` : port.name;
    return `<option value="${h(port.name)}"${port.name === state.search.serialPort ? " selected" : ""}>${h(label)}</option>`;
  }).join("");
  return ports || `<option value="">${t("search.noPort")}</option>`;
}

function modeChoice(state) {
  const modes = [["tcp", t("search.tcp")], ["gateway", t("search.gateway")]];
  if (state.info?.serial) modes.push(["serial", t("search.serial")]);
  return `<dt><span id="mode-label">${t("search.mode")}</span></dt><dd><span class="seg" role="group" aria-labelledby="mode-label">${modes.map(([mode, label]) =>
    `<button type="button" id="mode-${mode}" data-act="search-mode" data-mode="${mode}" aria-pressed="${state.search.mode === mode}">${label}</button>`).join("")}</span></dd>`;
}

const input = (id, key, state, placeholder = "", mono = true) =>
  `<input id="${id}" data-search="${key}" class="${mono ? "mono" : ""}" placeholder="${h(placeholder)}" value="${h(state.search[key])}">`;

function tcpFields(state) {
  return `${field(state, "search-interface", t("search.adapter"), `<select id="search-interface" data-search="interface">${adapterOptions(state)}</select>`)}
    ${field(state, "search-subnet", t("search.subnet"), input("search-subnet", "subnet", state, "192.168.10.0/24"), t("search.subnetHint"))}
    ${field(state, "search-port", t("search.port"), input("search-port", "port", state, "502"))}`;
}

/** What is set in the groups of a search, by each field's own default; the titles of the groups name it. */
export function narrowParts(search) {
  const parts = [];
  if (search.mode === "tcp") {
    const addresses = search.addresses?.trim();
    return addresses ? [t("search.foldAddresses", { addresses })] : [];
  }
  if (search.from && search.from !== "1") parts.push(t("search.foldFirst", { unit: search.from }));
  if (search.to && search.to !== "247") parts.push(t("search.foldLast", { unit: search.to }));
  return parts;
}

/** What is set in the group *Adapter*: only a direction by RTS, with its delays. */
export function adapterParts(search) {
  return search.rts ? [t("search.foldRts", { before: search.rtsBefore, after: search.rtsAfter })] : [];
}

export function slowParts(search) {
  const parts = [];
  if (search.timeout) parts.push(t("search.foldWait", { ms: search.timeout }));
  if (search.mode === "serial" && search.retries && search.retries !== "0") parts.push(t("search.foldRetries", { retries: search.retries }));
  return parts;
}

/** The adapter of a serial line that does not switch between sending and receiving by itself. */
const adapterFields = (state) => `<dl class="facts">
    <dt>${t("search.direction")}</dt><dd><label class="check"><input type="checkbox" id="search-rts" data-search-check="rts"${state.search.rts ? " checked" : ""}> ${t("search.rtsOn")}</label></dd>
    ${hintHtml(state, t("search.rtsHint"))}
    ${field(state, "search-rts-before", t("search.rtsBefore"), input("search-rts-before", "rtsBefore", state, "2"))}
    ${field(state, "search-rts-after", t("search.rtsAfter"), input("search-rts-after", "rtsAfter", state, "2"), t("search.rtsAfterHint"))}</dl>`;

const narrowFields = (state) => `<dl class="facts">${field(state, "search-from", t("search.from"), input("search-from", "from", state, "1"))}
    ${field(state, "search-to", t("search.to"), input("search-to", "to", state, "247"))}</dl>`;

/** A TCP search narrowed to addresses, ranges and several subnets instead of one subnet. */
const addressFields = (state) => `<dl class="facts">${field(state, "search-addresses", t("search.addresses"), input("search-addresses", "addresses", state, "10.0.0.21, 10.0.0.20-40"), t("search.addressesHint"))}</dl>`;

function slowFields(state, timeoutHint) {
  const retries = state.search.mode === "serial" ? field(state, "search-retries", t("search.retries"), input("search-retries", "retries", state, "0")) : "";
  return `<dl class="facts">${field(state, "search-timeout", t("search.timeout"), input("search-timeout", "timeout", state, timeoutHint), t("search.timeoutHint"))}${retries}</dl>`;
}

/** Names what is set in the titles of the groups while it is typed, without drawing the dialog anew (that would take the field from the hand). */
export function refreshFoldTitles(search) {
  const titles = { narrow: [t("search.foldNarrow"), narrowParts(search)], slow: [t("search.foldSlow"), slowParts(search)], adapter: [t("search.foldAdapter"), adapterParts(search)] };
  for (const [name, [title, parts]] of Object.entries(titles)) {
    const label = document.querySelector(`#fold-${name} span:last-child`);
    if (label) label.textContent = foldLabel(title, parts);
  }
}

/** The two groups of fields most searches leave empty. */
function foldedRangeFields(state, timeoutHint) {
  return `${foldGroupHtml(state, "narrow", t("search.foldNarrow"), narrowParts(state.search), narrowFields(state))}
    ${foldGroupHtml(state, "slow", t("search.foldSlow"), slowParts(state.search), slowFields(state, timeoutHint))}`;
}

function gatewayFields(state) {
  return `${field(state, "search-gateway", t("search.gatewayAddress"), input("search-gateway", "gateway", state, "192.168.10.50:502"))}
    <dt>${t("search.framing")}</dt><dd><label class="check"><input type="checkbox" id="search-rtu" data-search-check="gatewayRtu"${state.search.gatewayRtu ? " checked" : ""}> ${t("search.rtuOverTcp")}</label></dd>
    ${hintHtml(state, t("search.rtuOverTcpHint"))}`;
}

/** Notes of a search that tell good news rather than a fault. */
const GOOD_NOTES = ["settings_found", "all_at_trunk"];

/** How far a search in the dialog is, by its phase. */
function progressText(scan) {
  const counts = { done: scan.done ?? 0, total: scan.total ?? 0 };
  if (scan.phase === "listening") return t("search.listeningFirst");
  if (scan.phase === "other_settings") return t("search.askingSettings", counts);
  if (scan.phase === "identify") return t("search.identifying", counts);
  return t("search.finding", counts);
}

/** Where each unit answered, after the search at other settings. */
function otherSettingsHtml(units) {
  if (!units?.length) return "";
  const rows = units.map((unit) => `<li><b>${t("an.unitTitle", { unit: unit.unit })}</b>: ${unit.answers_at.length ? h(unit.answers_at.join(", ")) : "–"}${unit.damaged_at.length ? ` <span class="chip err">${t("search.damagedAt", { settings: h(unit.damaged_at.join(", ")) })}</span>` : ""}</li>`).join("");
  return `<details open><summary>${t("search.whereAnswered")}</summary><ul class="plain">${rows}</ul></details>`;
}

/** A search that keeps the dialog open (speed and frame, devices at other settings): how far it
 * is with a stop, then what it found. */
export function findingHtml(state) {
  if (!state.findingSettings) return "";
  const scan = state.scan;
  if (!scan.finished) {
    return `<div class="strip info finding">${progressText(scan)}
      <button type="button" class="quiet" data-act="stop-search">${t("stop")}</button></div>`;
  }
  const notes = (scan.notes ?? []).map((note) => `<div class="strip ${GOOD_NOTES.includes(note.code) ? "info" : "warn"}">${h(noteText(note))}</div>`).join("");
  const next = scan.settings ? `<p class="hint">${t("search.foundNext", { settings: h(scan.settings) })}</p>` : "";
  const joined = scan.other_settings?.length ? `<p class="hint">${t("search.joinedAtTheirs")}</p>` : "";
  return `${notes}${otherSettingsHtml(scan.other_settings)}${joined}${next}`;
}

/** The question before the search at other settings: what it sends, how long, the master stopped. */
function otherSettingsAskHtml(state) {
  if (state.asking?.kind !== "other-settings") return "";
  const asking = state.asking;
  const speeds = `<label class="check"><input type="checkbox" id="search-all-speeds" data-search-check="allSpeeds"${state.search.allSpeeds ? " checked" : ""}> ${t("search.allSpeeds")}</label>`;
  return askHtml(
    t("search.otherSettingsTitle"),
    `${t("search.otherSettingsWhy", { from: h(state.search.from || "1"), to: h(state.search.to || "247"), settings: asking.settings, minutes: asking.minutes, trunk: h(`${state.search.baud} ${state.search.frame}`) })}${speeds}`,
    [["other-settings", t("search.otherSettingsNow")]],
  );
}

/** What listening heard: the note, the unit IDs that talked, each setting's count behind a fold. */
export function listenedHtml(state) {
  const listened = state.listened;
  if (!listened) return "";
  const trials = listened.listened.trials;
  const units = [...new Set(trials.flatMap((trial) => trial.units))].sort((a, b) => a - b);
  const talking = units.length ? `<p class="hint">${t("listen.units", { units: units.join(", ") })}</p>` : "";
  const counts = trials.map((trial) => `<li><span class="mono">${h(trial.settings)}</span>: ${t("listen.trial", { frames: trial.frames, stray: trial.stray_bytes })}</li>`).join("");
  return `<div class="strip ${listened.listened.active ? "warn" : "info"}">${h(noteText(listened.note))}</div>${talking}<details><summary>${t("listen.details")}</summary><ul class="plain">${counts}</ul></details>`;
}

function serialFields(state) {
  const bauds = ["1200", "2400", "4800", "9600", "19200", "38400", "57600", "115200"].map((baud) =>
    `<option${baud === state.search.baud ? " selected" : ""}>${baud}</option>`).join("");
  const frames = ["8E1", "8N1", "8N2", "8O1"].map((frame) => `<option${frame === state.search.frame ? " selected" : ""}>${frame}</option>`).join("");
  return `${field(state, "search-port-serial", t("search.serialPort"), `<select id="search-port-serial" data-search="serialPort">${portOptions(state)}</select>`)}
    ${field(state, "search-baud", t("search.baud"), `<select id="search-baud" data-search="baud">${bauds}</select>`)}
    ${field(state, "search-frame", t("search.frame"), `<select id="search-frame" data-search="frame">${frames}</select>`, t("search.frameHint"))}`;
}

/** The line's own tools as a group of their own, their results right under them. */
function lineToolsGroup(state) {
  const body = `<div class="tools"><button type="button" class="tonal" data-act="listen">${t("search.listen")}</button><button type="button" class="tonal" data-act="find-settings">${t("search.findSettings")}</button><button type="button" class="tonal" data-act="other-settings-ask">${t("search.otherSettings")}</button></div>
    ${listenedHtml(state)}${otherSettingsAskHtml(state)}${findingHtml(state)}`;
  const showsResult = Boolean(state.listened || state.asking?.kind === "other-settings" || state.findingSettings);
  return foldGroupHtml(state, "line", t("search.lineTools"), [], `<div class="line-tools">${body}</div>`, showsResult);
}

/** The search settings: where to look, and the search itself as the one main button. */
export function dialogHtml(state) {
  if (state.menu !== "search") return "";
  const mode = state.search.mode;
  const fields = mode === "serial" ? serialFields(state) : mode === "gateway" ? gatewayFields(state) : tcpFields(state);
  const groups = mode === "tcp"
    ? foldGroupHtml(state, "narrow", t("search.foldNarrow"), narrowParts(state.search), addressFields(state))
    : foldedRangeFields(state, mode === "serial" ? "300" : "500");
  const lead = state.explanations ? `<p class="sub">${t(`search.lead.${mode}`)}</p>` : "";
  // Safety: never behind "Show explanations"; a second master on a serial line collides.
  const warning = mode === "serial" ? `<p class="line-warning" role="note">${t("search.lineWarning")}</p>` : "";
  return `<div class="modal"><div class="modal-box search-settings" role="dialog" aria-modal="true" aria-labelledby="search-title">
    <div class="settings-head"><h2 id="search-title">${t("search.title")}</h2>${explanationsButtonHtml(state)}</div>
    <div class="settings-body" data-keep="search-settings">
      ${warning}${lead}
      <dl class="facts">${modeChoice(state)}${fields}</dl>
      ${groups}
      ${mode === "serial" ? foldGroupHtml(state, "adapter", t("search.foldAdapter"), adapterParts(state.search), adapterFields(state)) : ""}
      ${mode === "serial" ? lineToolsGroup(state) : ""}
    </div>
    <div class="acts"><button type="button" class="quiet" data-act="close-menu">${t("cancel")}</button><button type="button" data-act="search">${t("search.start")}</button></div>
  </div></div>`;
}
