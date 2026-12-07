// AI access (docs/concept-ai.md): its card in the settings, its chips in the status bar, and the
// window in which the user allows or refuses a write the AI asks for.
//
// Copied from bacnetio (web/ai-access.js), adapted: the second switch "AI may write", the result of
// each call, devices named by their key, modbusio's copy button, and the request window, which
// bacnetio does not have since its AI only reads.

import { unlockHtml } from "./asking.js";
import { h } from "./html.js";
import { currentLocale, localNumber, t } from "./i18n.js";
import { deviceName } from "./store.js";
import { areaShort } from "./workspace.js";

/** The command that adds modbusio to Claude Code, and the one any AI program starts. */
const CLAUDE_CODE_COMMAND = "claude mcp add modbusio -- modbusio mcp";
const OTHER_COMMAND = "modbusio mcp";
/** How many of the AI's latest calls the card lists. */
const CALLS_SHOWN = 20;

/** The address of the MCP endpoint of this modbusio, as an AI program on this computer reaches it. */
export const mcpUrl = (port) => `http://127.0.0.1:${port}/mcp`;

/** The device of `key` by its name on the site, else the key. */
export function deviceOf(devices, key) {
  if (!key) return "";
  const device = devices.find((candidate) => candidate.key === key);
  return device ? deviceName(device) : key;
}

/** The address of the device of `key` as the device list shows it (line and unit), else the key. */
export function deviceAddress(devices, key) {
  const device = devices.find((candidate) => candidate.key === key);
  return device ? `${device.line} · ${t("unit")} ${device.unit}` : key;
}

/** Seconds a request still waits at `now` (milliseconds), never below 0. */
export const secondsLeft = (request, now) => Math.max(0, Math.ceil((request.expires_ms - now) / 1000));

/** One place of a request in words: the point and the area with its address. */
export function placeText(place) {
  const where = `${areaShort(place.area)} ${place.address}`;
  return place.point ? `${place.point} · ${where}` : where;
}

function copyRow(label, text) {
  return `<div class="copy-row"><span class="hint">${label}</span>
    <div class="copy-line"><code class="mono">${h(text)}</code><button type="button" class="quiet" data-act="copy-text" data-copy="${h(text)}">${t("ai.copy")}</button></div></div>`;
}

function callsHtml(state) {
  const calls = state.ai?.calls ?? [];
  if (!calls.length) return `<p class="hint ai-none">${t("ai.none")}</p>`;
  const rows = [...calls].reverse().slice(0, CALLS_SHOWN).map((call) => {
    const time = new Date(call.time * 1000).toLocaleTimeString(currentLocale());
    const result = call.result ? ` · ${t(`ai.result.${call.result}`)}` : "";
    return `<dt>${h(time)}</dt><dd><span class="mono">${h(call.tool)}</span> ${h(deviceOf(state.site.devices, call.device))}${result}</dd>`;
  }).join("");
  return `<dl class="facts ai-calls">${rows}</dl>`;
}

/** The way to unlock writing from the card, with the question every write asks first. */
function unlockAskHtml(state) {
  if (state.asking?.kind === "ai-unlock") return unlockHtml();
  return `<p class="hint">${t("ai.mayWriteLocked")}</p><div class="acts"><button type="button" class="tonal" data-act="ai-unlock-ask">${t("unlock.allow")}</button></div>`;
}

/** The second switch: only with AI access on; while writing is locked, the way to unlock it. */
function mayWriteHtml(state) {
  if (!state.ai?.on) return "";
  const unlock = state.unlocked ? "" : unlockAskHtml(state);
  return `<label class="check"><input type="checkbox" id="ai-may-write"${state.ai.may_write ? " checked" : ""}${state.unlocked || state.ai.may_write ? "" : " disabled"}> ${t("ai.mayWrite")}</label>
    <p class="hint">${t("ai.mayWriteHint")}</p>${unlock}`;
}

export function aiCardHtml(state) {
  // not on Android: no AI program on a phone talks to a local MCP server; hidden while unsure
  if (state.info?.ai_access !== true) return "";
  const on = Boolean(state.ai?.on);
  const toggle = on
    ? `<button type="button" class="tonal" data-act="ai-switch" data-on="false">${t("ai.switchOff")}</button>`
    : `<button type="button" class="tonal" data-act="ai-switch" data-on="true">${t("ai.allow")}</button>`;
  const port = location.port || "80";
  return `<section class="card ai-access"><h2>${t("ai.title")}</h2>
    <p class="hint">${t("ai.lead")}</p>
    <p class="hint">${t("ai.provider")}</p>
    <p>${t(on ? (state.ai.may_write ? "ai.isOnWriting" : "ai.isOn") : "ai.isOff")}</p>
    <div class="acts">${toggle}</div>
    ${mayWriteHtml(state)}
    <h3>${t("ai.connect")}</h3>
    ${copyRow(t("ai.claudeCode"), CLAUDE_CODE_COMMAND)}${copyRow(t("ai.others"), OTHER_COMMAND)}${copyRow(t("ai.address"), mcpUrl(port))}
    <h3>${t("ai.did")}</h3>
    ${callsHtml(state)}</section>`;
}

/** In the status bar while AI access is on: what the AI does, and that it asks to write. */
export function aiChipHtml(state) {
  if (!state.ai?.on) return "";
  const asking = state.ai.requests?.length ? `<button type="button" class="chip warn" data-act="go" data-area="settings">${t("ai.chipAsks")}</button>` : "";
  const reading = state.ai.reading;
  const text = !reading ? t("ai.chipOn")
    : reading.device ? t("ai.chipReading", { device: deviceOf(state.site.devices, reading.device) })
      : t("ai.chipReadingAny");
  return `${asking}<button type="button" class="chip accent" data-act="go" data-area="settings">${h(text)}</button>`;
}

/** The device of `key` by its name and, where the name is not the address already, its address. */
function deviceCell(devices, key) {
  const name = deviceOf(devices, key);
  const address = deviceAddress(devices, key);
  return address === name ? h(name) : `${h(name)}<br><span class="hint mono ai-address">${h(address)}</span>`;
}

function placeRows(state, request) {
  return request.places.map((place) => `<tr><td>${deviceCell(state.site.devices, place.device)}</td><td class="mono">${h(placeText(place))}</td>
    <td class="num">${h(localNumber(place.before_text))}</td><td class="num"><b>${h(localNumber(place.text))}</b></td></tr>`).join("");
}

/** The window of the first write the AI asks for: where, the value now, the new one, the reason. */
export function aiRequestHtml(state, now = Date.now()) {
  const request = state.ai?.requests?.[0];
  if (!request) return "";
  const read = new Date(request.read_ms).toLocaleTimeString(currentLocale());
  const more = state.ai.requests.length - 1;
  return `<div class="modal"><div class="modal-box ai-request" role="dialog" aria-modal="true" aria-labelledby="ai-request-title">
    <h2 id="ai-request-title">${t("ai.askTitle")}</h2>
    <div class="ai-places"><table><thead><tr><th>${t("ai.askDevice")}</th><th>${t("ai.askPlace")}</th><th class="num">${t("ai.askNow")}</th><th class="num">${t("ai.askNew")}</th></tr></thead>
    <tbody>${placeRows(state, request)}</tbody></table></div>
    <p class="hint">${t("ai.askRead", { time: h(read) })}</p>
    <p><b>${t("ai.askReason")}</b> “${h(request.reason)}”</p>
    <p class="hint">${t("ai.askReasonNote")}</p>
    ${more > 0 ? `<p class="hint">${t("ai.askMore", { n: more })}</p>` : ""}
    <div class="acts"><span class="hint" data-ai-expires>${t("ai.askExpires", { s: secondsLeft(request, now) })}</span>
      <button type="button" class="quiet" data-act="ai-answer" data-id="${h(request.id)}" data-allow="false">${t("ai.askRefuse")}</button>
      <button type="button" data-act="ai-answer" data-id="${h(request.id)}" data-allow="true">${t("ai.askAllow")}</button></div></div></div>`;
}

/** The tools that change the site or the profiles: the page loads them anew after one. */
const SITE_TOOLS = ["save_profile", "use_profile"];

/** The AI's latest call, if it ended since `before` (as GET /api/ai-access gives both): what the page
 * has to load anew. The list keeps the latest 20 calls, so its length says nothing once full. */
export function sinceLastPoll(before, after) {
  const latest = after.calls.at(-1);
  const same = JSON.stringify(latest) === JSON.stringify(before?.calls.at(-1));
  if (!latest || same) return { written: false, site: false };
  return { written: latest.result === "written", site: latest.result === "answered" && SITE_TOOLS.includes(latest.tool) };
}
