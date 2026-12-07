// The workspace: the table of what is chosen in the navigation pane (the device list, or a
// device's points from its profile) and the details beside it.

import { chosenIds, isChosen, listAttributes, pickBox, pickingClass } from "./choice.js";
import { chosenHtml } from "./chosen-detail.js";
import { changeManyHtml } from "./change-many.js";
import { h, toggleButton } from "./html.js";
import { detailBorder } from "./panels.js";
import { MORE_SEPARATOR, moreHtml } from "./more-menu.js";
import { pointsHtml } from "./points.js";
import { sortHead, sortRows } from "./sorting.js";
import { codeText, counted, currentLocale, localNumber, t } from "./i18n.js";
import { noteStripsHtml } from "./notes.js";
import { excelHref } from "./excel.js";
import { askHtml, writeHtml } from "./asking.js";
import { addressText, areaShort, rawText, readingsInOrders } from "./point-details.js";
import { testLines } from "./connection-test.js";
import { bytesText, refusalKey, runIndicatorKey } from "./server-id.js";
import { shownPoints } from "./point-views.js";
import { gatewayRowHtml, gatewayUnitsMenuHtml, listedGateways } from "./gateway-units.js";
import { deviceName, deviceNameOnLine, readingText, registerView, selectedDevice } from "./store.js";

export { areaShort };

/** The devices grouped by their line, in the order of the site. */
/** The wire a device hangs on: the serial port or the TCP address, whatever the settings. */
export function portOf(device) {
  const serial = /^serial:(.+):\d+:\w+\/\d+$/.exec(device.key);
  if (serial) return serial[1];
  const tcp = /^(rtu-tcp|tcp):(.+)\/\d+$/.exec(device.key);
  if (tcp) return tcp[1] === "rtu-tcp" ? `${tcp[2]} (RTU)` : tcp[2];
  return device.line;
}

/** A device's serial settings (`9600 8E1`), or "" off a serial port. */
export const settingsOf = (device) => (device.key.startsWith("serial:") ? device.line.slice(portOf(device).length).trim() : "");

/** The devices grouped by their wire, in the order of the site; `settings` is the setting most of
 * them use, so a device set otherwise stands out. */
export function lines(devices) {
  const groups = new Map();
  for (const device of devices) {
    const port = portOf(device);
    if (!groups.has(port)) groups.set(port, []);
    groups.get(port).push(device);
  }
  return [...groups.entries()].map(([line, members]) => {
    const counts = new Map();
    for (const device of members) counts.set(settingsOf(device), (counts.get(settingsOf(device)) ?? 0) + 1);
    const settings = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    // one wire carries one setting: devices set differently cannot all be reached by one master
    return { line, settings, devices: members, mixed: counts.size > 1, others: members.filter((device) => settingsOf(device) !== settings).length };
  });
}

const DEVICE_COLUMNS = {
  name: (device) => deviceNameOnLine(device),
  line: (device) => device.line,
  unit: (device) => device.unit,
  profile: (device) => device.profile_name,
  vendor: (device) => [device.vendor, device.product].filter(Boolean).join(" "),
};

/** A strip for each wire in `devices` whose devices are not all set alike, naming each one's setting. */
export function mixedStrips(devices) {
  return lines(devices).filter((group) => group.mixed).map((group) => {
    const list = group.devices.map((device) => `${deviceNameOnLine(device)} ${settingsOf(device)}`).join(" · ");
    return `<div class="strip err">${t("dev.mixedSettings", { line: h(group.line), list: h(list) })}</div>`;
  }).join("");
}

function deviceRow(state, device, wires) {
  const active = isChosen(state, "devices", device.key) ? " active" : "";
  const settings = settingsOf(device);
  const off = settings && settings !== wires.get(portOf(device));
  // the wire, then its setting; a setting off the wire's usual one stands out
  const line = settings ? `${h(portOf(device))} <span class="${off ? "set-otherwise" : ""}"${off ? ` title="${t("tree.otherSettings")}"` : ""}>${h(settings)}</span>` : h(device.line);
  const maker = [device.vendor, device.product].filter(Boolean).join(" ");
  return `<div class="row mdevices${active}" data-act="select-device" data-key="${h(device.key)}" data-id="${h(device.key)}" role="option" aria-selected="${Boolean(active)}">
    <span class="name">${pickBox(state, "devices", device.key, deviceNameOnLine(device))}${h(deviceNameOnLine(device))}</span><span class="mono cut">${line}<span class="narrow-only">/${device.unit}</span></span><span class="mono num">${device.unit}</span>
    <span class="cut">${device.profile_name ? h(device.profile_name) : `<span class="chip">${t("dev.noProfile")}</span>`}</span><span class="cut">${h(maker)}</span></div>`;
}

/** The devices on screen: those of the chosen wire, else all. */
function listedDevices(state) {
  const line = state.selectedLine;
  return line ? state.site.devices.filter((device) => portOf(device) === line) : state.site.devices;
}

/** A serial port of the site: its devices are on a line of `serial:` keys. */
const isSerialPort = (state, line) => state.site.devices.some((device) => portOf(device) === line && device.key.startsWith("serial:"));

/** The adapter of the chosen serial line: direction by RTS, for the whole port. */
function lineAdapterHtml(state) {
  const { port, rts, rtsBefore, rtsAfter } = state.lineRts;
  return `<div class="ask line-adapter"><b>${t("search.rtsTitle", { line: h(port) })}</b><span>${t("search.rtsHint")} ${t("search.rtsLineHint")}</span>
    <label class="check"><input type="checkbox" id="line-rts" data-line-rts="rts"${rts ? " checked" : ""}> ${t("search.rtsOn")}</label>
    <label class="form-field">${t("search.rtsBefore")}<input id="line-rts-before" class="mono" data-line-rts="rtsBefore" value="${h(rtsBefore)}"></label>
    <label class="form-field">${t("search.rtsAfter")}<input id="line-rts-after" class="mono" data-line-rts="rtsAfter" value="${h(rtsAfter)}"></label>
    <div class="actions"><button type="button" data-act="save-line-rts">${t("search.rtsApply")}</button><button type="button" class="quiet" data-act="close-menu">${t("cancel")}</button></div></div>`;
}

function devicesHtml(state) {
  if (state.changeMany?.place === "devices") return `<section class="listwrap">${detailBorder()}${changeManyHtml(state)}</section>`;
  const line = state.selectedLine;
  const devices = listedDevices(state);
  const shown = `${mixedStrips(devices)}${noteStripsHtml(state, state.scan.notes)}`;
  const strips = shown ? `<div class="strips">${shown}</div>` : "";
  const above = `${state.menu === "add-device" ? addDeviceHtml(state) : ""}${state.menu === "line-adapter" && state.lineRts ? lineAdapterHtml(state) : ""}
    ${line && state.asking?.kind === "remove-line" ? `<div class="strips">${askHtml(t("dev.removeLineAsk", { line: h(line), n: devices.length }), t("dev.removeLineWhy"), [["remove-line", t("dev.removeLine")]])}</div>` : ""}`;
  const gateways = listedGateways(state.site, line);
  if (!devices.length && !gateways.length) {
    return `<section class="listwrap">${detailBorder()}${above}${strips}<div class="empty"><h2>${t("dev.emptyTitle")}</h2><p>${t("dev.emptyLead")}</p>
      <div class="actions"><button type="button" class="tonal" data-act="add-device-menu">${t("dev.addByHand")}</button></div></div></section>`;
  }
  const sort = state.sorts.devices;
  // each wire's usual setting, from all its devices, also when one line is shown
  const wires = new Map(lines(state.site.devices).map((group) => [group.line, group.settings]));
  const head = `<div class="row mdevices head" role="row">${sortHead(t("col.device"), "devices", "name", sort)}${sortHead(t("col.line"), "devices", "line", sort)}${sortHead(t("col.unit"), "devices", "unit", sort, "num")}${sortHead(t("col.profile"), "devices", "profile", sort)}${sortHead(t("col.vendor"), "devices", "vendor", sort)}</div>`;
  return `<section class="listwrap">${detailBorder()}${above}${strips}<div class="rows${pickingClass(state)}" data-keep="devices" ${listAttributes("devices")} role="listbox">${head}${sortRows(devices, sort, DEVICE_COLUMNS).map((device) => deviceRow(state, device, wires)).join("")}${gateways.map((gateway) => gatewayRowHtml(state, gateway)).join("")}</div></section>`;
}

/** *Choose several* in a More … menu: the tick boxes for choosing without Ctrl and Shift. */
export const chooseSeveralButton = (state) => `<button type="button" class="quiet" data-act="choose-several" aria-pressed="${state.selecting}">${t(state.selecting ? "sel.severalStop" : "sel.several")}</button>`;

/** What the site's device list offers beside its next step: add a device, the exports, remove the chosen wire. */
function devicesMore(state) {
  const exports = `<a id="export-devices-csv" class="quiet" href="/api/devices.csv" download>${t("export.devicesCsv")}</a>
    <a id="export-site-xlsx" class="quiet" href="${excelHref(state, "/api/site.xlsx")}" download>${t("export.siteXlsx")}</a>
    <a id="export-site-json" class="quiet" href="/api/site.json" download>${t("export.siteFile")}</a>`;
  const several = chooseSeveralButton(state);
  const adapter = state.selectedLine && isSerialPort(state, state.selectedLine) ? `<button type="button" class="quiet" data-act="line-adapter-menu">${t("search.rtsMenu")}</button>` : "";
  const removing = state.selectedLine ? `${MORE_SEPARATOR}<button type="button" class="quiet" data-act="ask-remove-line">${t("dev.removeLine")}</button>` : "";
  return moreHtml(state, `<button type="button" class="quiet" data-act="add-device-menu">${t("dev.addByHand")}</button>${adapter}${several}${MORE_SEPARATOR}${exports}${removing}`);
}

/** What an open device offers beside Read again: live values, its data, exports, compare, print. */
function deviceMore(state, device) {
  const reading = state.readings[device.key];
  const live = reading ? `<button type="button" class="${state.live ? "tonal" : "quiet"}" data-act="toggle-live" aria-pressed="${state.live}">${t("pts.live")}: ${t(state.live ? "on" : "off")}</button>` : "";
  const data = `<button type="button" class="quiet" data-act="open-device-detail">${t("dev.details")}</button>${chooseSeveralButton(state)}`;
  const key = encodeURIComponent(device.key);
  const exports = device.profile ? `${MORE_SEPARATOR}<a class="quiet" href="/api/points.csv?key=${key}" download>${t("export.pointsCsv")}</a>
    <a class="quiet" href="${excelHref(state, `/api/points.xlsx?key=${key}`, [deviceName(device)])}" download>${t("export.pointsXlsx")}</a>` : "";
  const compare = comparable(state, device).map((other) =>
    `<button type="button" class="quiet" data-act="compare-start" data-key="${h(other.key)}">${t("compare.with")} ${h(deviceNameOnLine(other))}</button>`).join("");
  const print = reading ? `<button type="button" class="quiet" data-act="print-open" title="${t("print.openHint")}">${t("print.open")}</button>` : "";
  return moreHtml(state, `${live}${data}${exports}${compare || print ? MORE_SEPARATOR : ""}${compare}${print}`);
}

/** Read again beside More …, for the open device. */
function deviceBar(state, device) {
  const again = state.readings[device.key] ? `<button type="button" class="tonal" data-act="read-device">${t("pts.readAgain")}</button>` : "";
  return `<span class="bar-acts">${again}${deviceMore(state, device)}</span>`;
}

function addDeviceHtml(state) {
  return `<div class="ask add-device"><b>${t("dev.addByHand")}</b><span>${t("dev.addHint")}</span>
    <label class="form-field">${t("dev.key")}<input id="add-key" class="mono" placeholder="tcp:192.168.10.20:502/1" value="${h(state.addKey ?? "")}"></label>
    <label class="form-field">${t("dev.name")}<input id="add-name" value="${h(state.addName ?? "")}"></label>
    <div class="actions"><button type="button" data-act="add-device">${t("dev.add")}</button>${testButton(state, state.addKey ?? "", true)}<button type="button" class="quiet" data-act="close-menu">${t("cancel")}</button></div>
    ${connectionTestHtml(state, state.addKey ?? "")}</div>`;
}

/** Test connection: a button that says it is working while it runs. */
function testButton(state, key, typed = false) {
  const running = state.connectionTest?.running && state.connectionTest.key === key.trim();
  // in Add device the key is the one typed; in the device data the device's own
  const source = typed ? ` data-typed="1"` : ` data-key="${h(key)}"`;
  return `<button type="button" class="quiet" data-act="test-connection"${source}${running ? " disabled" : ""}>${t(running ? "conn.testing" : "conn.test")}</button>`;
}

/** The last test of this device's key: the connect and the read, each in words. */
function connectionTestHtml(state, key) {
  const test = state.connectionTest;
  if (!test?.answer || test.key !== key.trim()) return "";
  const { area, address } = test.answer;
  const lines = testLines(test.answer).map(({ ok, key: line, params }) => {
    const reason = params?.code ? { ...params, reason: codeText(params.code) } : params;
    return `<li class="${ok ? "ok" : "bad"}">${h(t(line, reason))}</li>`;
  }).join("");
  const target = `<p class="hint">${h(t("conn.target", { area: t(`area.${area}`), address }))}</p>`;
  return `<section id="connection-test-answer" class="connection-test"><ul>${lines}</ul>${test.answer.read ? target : ""}</section>`;
}

function profileSelect(state, device) {
  const options = state.profiles.map((profile) =>
    `<option value="${h(profile.id)}"${profile.id === device.profile ? " selected" : ""}>${h(profile.name)} (${profile.points})</option>`).join("");
  return `<select id="device-profile" data-device-profile="${h(device.key)}"><option value="">${t("dev.noProfile")}</option>${options}</select>`;
}

function deviceDetailHtml(state) {
  if (state.changeMany?.place === "devices" && !selectedDevice()) return "";
  if (chosenIds(state, "devices").length > 1) return chosenHtml(state, "devices");
  // a device chosen with Ctrl or a tick box, in the list, shows its data as the one open does
  const device = selectedDevice() ?? state.site.devices.find((one) => one.key === chosenIds(state, "devices")[0]);
  // no column until something is chosen
  if (!device) return "";
  const open = state.deviceDetailOpen ? " open" : "";
  const facts = [
    [t("dev.line"), `<span class="mono">${h(device.line)}</span>`],
    [t("col.unit"), `<span class="mono">${device.unit}</span>`],
    [t("dev.vendor"), h(device.vendor ?? "–")],
    [t("dev.product"), h(device.product ?? "–")],
    [t("dev.revision"), h(device.revision ?? "–")],
    ...(device.server_id ? [[t("dev.serverIdFact"), `<span class="mono">${h(device.server_id)}</span>`]] : []),
    [t("dev.limits"), h(limitsText(device.limits))],
  ].map(([label, value]) => `<dt>${label}</dt><dd>${value}</dd>`).join("");
  const others = comparable(state, device);
  const comparing = others.length
    ? `<label class="form-field">${t("compare.with")}<select id="compare-with"><option value="">${t("compare.choose")}</option>${others.map((other) => `<option value="${h(other.key)}">${h(deviceNameOnLine(other))} · ${h(other.key)}</option>`).join("")}</select></label>`
    : "";
  const removing = state.asking?.kind === "remove-device"
    ? askHtml(t("dev.removeAsk"), t("dev.removeWhy"), [["remove-device", t("dev.remove")]]) : "";
  return `<aside class="detail${open}" data-keep="device-detail">
    <button type="button" class="quiet back" data-act="close-point">← ${t("back")}</button>
    <button type="button" class="quiet close-data" data-act="close-device-data">${t("dev.dataClose")}</button>
    <div class="dhead"><b>${h(deviceName(device))}</b><span class="sub mono">${h(device.key)}</span></div>
    <label class="form-field">${t("dev.name")}<input id="device-name" data-device-name="${h(device.key)}" value="${h(device.name)}" placeholder="${h(device.product ?? "")}"></label>
    <label class="form-field">${t("col.profile")}${profileSelect(state, device)}</label>
    ${comparing}
    <div class="actions">
      ${device.profile ? `<button type="button" class="tonal" data-act="read-device">${t("dev.read")}</button>` : ""}
      <button type="button" class="quiet" data-act="explore-device">${t("dev.explore")}</button>
      <button type="button" class="quiet" data-act="import-for-device">${t("dev.importList")}</button>
      <button type="button" class="quiet" data-act="identify">${t("dev.identify")}</button>
      <button type="button" class="quiet" data-act="server-id">${t("dev.serverId")}</button>
      ${testButton(state, device.key)}
      <button type="button" class="quiet" data-act="ask-remove-device">${t("dev.remove")}</button>
    </div>
    ${removing}
    ${connectionTestHtml(state, device.key)}
    ${serverIdHtml(state, device)}
    <dl class="facts">${facts}</dl>
    ${device.profile ? `<div class="actions"><a class="button quiet" href="/api/points.csv?key=${encodeURIComponent(device.key)}" download>${t("export.pointsCsv")}</a><a class="button quiet" href="${excelHref(state, `/api/points.xlsx?key=${encodeURIComponent(device.key)}`, [deviceName(device)])}" download>${t("export.pointsXlsx")}</a></div>` : ""}
  </aside>`;
}

/** The last Report Server ID answer of this device: its parts, or why there is none. */
function serverIdHtml(state, device) {
  if (state.serverId?.key !== device.key) return "";
  const { answer } = state.serverId;
  if (answer.error) {
    const key = refusalKey(answer.error.code);
    const why = key ? t(key) : t("dev.serverIdRefused", { reason: codeText(answer.error.code) });
    return `<div id="server-id-answer" class="strip warn">${h(why)}</div>`;
  }
  const rows = [
    [t("dev.serverIdFact"), `<span class="mono">${h(bytesText(answer.server_id))}</span>`],
    [t("dev.runIndicator"), h(t(runIndicatorKey(answer.run_indicator)))],
    [t("dev.additional"), `<span class="mono">${h(bytesText(answer.additional))}</span>`],
  ].map(([label, value]) => `<dt>${label}</dt><dd>${value}</dd>`).join("");
  return `<section id="server-id-answer" class="server-id"><b>${t("dev.serverIdTitle")}</b><dl class="facts">${rows}</dl>
    <p class="hint">${t("dev.serverIdSplit")}</p></section>`;
}

/** The other devices a device can be compared with (compare.js): those with its profile. */
export function comparable(state, device) {
  if (!device?.profile) return [];
  return state.site.devices.filter((other) => other.key !== device.key && other.profile === device.profile);
}

/** What modbusio learnt about a device, in words. */
function limitsText(limits) {
  if (!limits) return "–";
  const parts = [t("dev.mostRegisters", { n: limits.most_registers })];
  if (limits.no_holes) parts.push(t("dev.noHoles"));
  if (limits.single_register_write) parts.push(t("dev.singleWrites"));
  return parts.join(" · ");
}

/** A fold of the details: a button that names it and shows whether it is open. */
function foldButton(state, name, label) {
  const open = Boolean(state.pointFolds[name]);
  return `<button type="button" class="quiet disclosure" data-act="toggle-fold" data-fold="${name}" aria-expanded="${open}">${label}<span aria-hidden="true">${open ? "▴" : "▾"}</span></button>`;
}

function otherOrdersHtml(state, point) {
  const readings = readingsInOrders(point);
  if (!readings.length) return "";
  const rows = readings.map((item) => `<dt class="mono${item.inUse ? " in-use" : ""}">${item.order}</dt><dd class="mono">${h(localNumber(item.value))}</dd>`).join("");
  return `${foldButton(state, "orders", t("pt.otherOrders"))}${state.pointFolds.orders ? `<dl class="facts pairs">${rows}</dl>` : ""}`;
}

function howItIsReadHtml(state, point) {
  const scale = `× ${localNumber(point.factor)}${point.offset ? ` + ${localNumber(point.offset)}` : ""}${point.scale_register !== undefined ? ` · 10^${areaShort(point.area)} ${point.scale_register}` : ""}`;
  const order = point.count > 1 && point.type !== "bool" ? point.effective_order : "";
  const line = [point.type, order, scale].filter(Boolean).join(" · ");
  return `<h3>${t("pt.howRead")}</h3>
    <p class="mono how-read">${h(line)}<br>${t("pt.raw")} ${h(rawText(point.reading) || "–")}</p>
    ${otherOrdersHtml(state, point)}
    <div class="actions"><button type="button" class="quiet" data-act="show-in-registers" data-area="${point.area}" data-address="${point.address}">${t("pt.showInRegisters")}</button></div>`;
}

function pointFactsHtml(point) {
  const states = point.states?.length ? point.states.map(([number, word]) => `${number} = ${h(word)}`).join(", ") : "";
  const limits = point.min !== undefined || point.max !== undefined
    ? t("write.range", { min: point.min !== undefined ? localNumber(point.min) : "…", max: point.max !== undefined ? localNumber(point.max) : "…" }) : "";
  const facts = [
    [t("pt.group"), point.group ? h(point.group) : ""],
    [t("pt.description"), point.description ? h(point.description) : ""],
    [t("pt.states"), states],
    [t("pt.decimals"), String(point.decimals ?? "")],
    [t("pt.limits"), h(limits)],
    [t("pt.sourceAddress"), h(point.source_address ?? "")],
  ].filter(([, value]) => value).map(([label, value]) => `<dt>${label}</dt><dd>${value}</dd>`).join("");
  return facts ? `<h3>${t("pt.details")}</h3><dl class="facts">${facts}</dl>` : "";
}

function technicalHtml(state, device, point) {
  const last = point.address + point.count - 1;
  const facts = [
    [t("pt.readAs"), `<span class="mono">${t(point.count === 1 ? "pt.registersOne" : "pt.registers", { n: point.count, from: `${areaShort(point.area)} ${point.address}`, to: `${areaShort(point.area)} ${last}` })}</span>`],
    [t("pts.live"), state.live ? t("on") : t("off")],
    [t("dev.limits"), h(limitsText(device.limits))],
  ].map(([label, value]) => `<dt>${label}</dt><dd>${value}</dd>`).join("");
  return `${foldButton(state, "technical", t("pt.technical"))}${state.pointFolds.technical ? `<dl class="facts">${facts}</dl>` : ""}`;
}

function pointDetailHtml(state, device) {
  // the change of several points has the list's place; details beside or over it would only repeat it
  if (state.changeMany?.place === device.key) return "";
  if (chosenIds(state, "points").length > 1) return chosenHtml(state, "points");
  const point = state.readings[device.key]?.points.find((item) => item.name === state.selectedPoint);
  // no point chosen: no column, unless the device's own data were asked for (Device data)
  if (!point) return state.deviceDetailOpen ? deviceDetailHtml(state) : "";
  const reading = point.reading;
  const watched = state.watch.some((item) => item.key === device.key && item.point === point.name);
  const recorded = state.recording.series.some((series) => series.device === device.key && series.point === point.name);
  const address = addressText(point.area, point.address, point.count);
  const place = `${point.group ? `${h(point.group)} · ` : ""}<button type="button" class="copy mono" data-act="copy-text" data-copy="${h(address)}" title="${t("pt.copy")}">${h(address)}</button> · ${t("unit")} ${device.unit}`;
  const change = point.writable ? `<button type="button" data-act="ask-write">${t("write.button")}</button>` : "";
  return `<aside class="detail${state.selecting ? "" : " open"} point-detail" data-keep="point-detail">
    <button type="button" class="quiet back" data-act="close-point">← ${t("back")}</button>
    <div class="dhead"><b>${h(point.name)}</b><span class="sub">${place}</span></div>
    <div class="big-value${reading?.error ? " err" : ""}">${h(localNumber(readingText(reading)))}</div>
    <div class="actions">${change}${toggleButton("toggle-watch", watched, t("pt.watch"))}${toggleButton("toggle-record", recorded, t("pt.record"))}</div>
    ${point.writable ? writeHtml(state, point) : `<p class="hint">${t("pt.readOnly")}</p>`}
    ${howItIsReadHtml(state, point)}
    ${pointFactsHtml(point)}
    ${technicalHtml(state, device, point)}
  </aside>`;
}

/** The one next step of the workspace. */
export function nextStep(state) {
  if (!state.scan.finished) return null;
  const device = selectedDevice();
  if (!device) return { act: "search-dialog", label: state.site.devices.length ? t("search.again") : t("search.open") };
  if (!device.profile) return { act: "explore-device", label: t("dev.explore") };
  if (!state.readings[device.key]) return { act: "read-device", label: t("dev.read") };
  return null;
}

/** The facts of an open device in the title bar, in muted text: where, which profile, when read. */
function deviceFacts(state, device) {
  const reading = state.readings[device.key];
  const profile = device.profile_name ? counted("ws.leadProfile", device.points, { profile: h(device.profile_name) }) : t("dev.noProfile");
  const read = reading?.readAt ? t("pts.readAt", { time: reading.readAt.toLocaleTimeString(currentLocale(), { hour12: false }) }) : "";
  const shown = reading ? shownPoints(state, device.key, reading.points).length : 0;
  const some = reading && shown !== reading.points.length ? t("pts.count", { n: shown, all: reading.points.length }) : "";
  return [device.name ? `${h(device.line)} · ${t("unit")} ${device.unit}` : "", profile, some, read].filter(Boolean).join(" · ");
}

/** The facts of the site's device list in the title bar: how many devices, or on the chosen wire. */
function listFacts(state) {
  const count = listedDevices(state).length;
  if (state.selectedLine) return count === 1 ? t("ws.lineOne") : t("ws.lineMany", { n: count });
  if (!count) return "";
  return count === 1 ? t("side.oneDevice") : t("side.devices", { n: count });
}

export function viewWorkspace(state) {
  const device = selectedDevice();
  const table = device ? pointsHtml(state, device) : devicesHtml(state);
  const detail = device ? pointDetailHtml(state, device) : deviceDetailHtml(state);
  return {
    title: device ? deviceName(device) : state.selectedLine || state.site.name || t("tab.workspace"),
    lead: device ? deviceFacts(state, device) : listFacts(state),
    next: nextStep(state),
    bar: device ? deviceBar(state, device) : `<span class="bar-acts">${gatewayUnitsMenuHtml(state, chosenIds(state, "devices"))}${devicesMore(state)}</span>`,
    phoneHead: Boolean(device),
    html: `<div class="workspace">${table}${detail}</div>`,
  };
}

registerView("workspace", viewWorkspace);
