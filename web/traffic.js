// Own traffic (docs/concept-bacnetio-sync-2.md, F.2), a card in Settings beside the capture: each
// request modbusio sent and its answer as bytes, side by side, with counters. The frame view is
// the bus analyser's (`bytesHtml`).

import { h } from "./html.js";
import { codeText, localNumber, t } from "./i18n.js";
import { bytesHtml } from "./analyser.js";
import { clockTime } from "./analyser-registers.js";

/** Rows drawn at most: the newest; the server keeps more (its `kept`). */
const SHOWN = 100;

export const NO_TRAFFIC = { counters: null, exchanges: [], kept: 2000, device: "", started: null };

/** The held traffic with what the server answered after it: counters as they are, new exchanges
 * added, the oldest dropped beyond what the server keeps. */
export function takeTraffic(held, answer) {
  const exchanges = [...held.exchanges, ...answer.exchanges].slice(-answer.kept);
  return { ...held, counters: answer.counters, kept: answer.kept, started: answer.started_ms, exchanges };
}

/** Whether the server started again since the held exchanges: its numbers begin anew, so what is
 * held no longer belongs to it. */
export const serverRestarted = (held, answer) => held.started !== null && held.started !== answer.started_ms;

/** Whether the answer changes what the page shows. */
export function trafficChanged(held, answer) {
  return answer.exchanges.length > 0 || JSON.stringify(held.counters) !== JSON.stringify(answer.counters);
}

/** The number of the last exchange held, for asking only what came after it. */
export const lastExchange = (traffic) => traffic.exchanges.at(-1)?.number;

/** The exchanges of the chosen device, newest first. */
export function shownExchanges(traffic) {
  const own = traffic.device === "" ? traffic.exchanges : traffic.exchanges.filter((exchange) => exchange.device === traffic.device);
  return own.slice().reverse();
}

/** How an exchange ended, in words. */
export function outcomeText(outcome) {
  switch (outcome.kind) {
    case "answered": return t("an.answered");
    case "exception": {
      const code = outcome.code.toString(16).padStart(2, "0");
      return t("an.exception", { code: code.toUpperCase(), text: codeText(`exception_${code}`) });
    }
    case "timeout": return codeText("timeout");
    case "damaged": return codeText("damaged");
    case "cancelled": return t("tr.cancelled");
    default: return codeText(outcome.code);
  }
}

const functionCode = (exchange) => exchange.function.toString(16).toUpperCase().padStart(2, "0");

function exchangeRow(exchange) {
  const bad = exchange.outcome.kind !== "answered";
  const after = exchange.answer_us === null ? "" : `<span class="mono">${t("tr.after", { ms: localNumber((exchange.answer_us / 1000).toFixed(1)) })}</span>`;
  const answer = exchange.answer ? bytesHtml(exchange.answer, !exchange.rtu) : `<p class="hint">${t("tr.noAnswerBytes")}</p>`;
  return `<div class="traffic-exchange"><div class="traffic-meta"><span class="mono">${clockTime(exchange.at_ms)}</span>
    <span class="cut mono" title="${h(exchange.device)}">${h(exchange.device)}</span><span>${t("an.function", { code: functionCode(exchange) })}</span>${after}
    <span class="chip${bad ? " err" : ""}">${h(outcomeText(exchange.outcome))}</span></div>
    <div class="traffic-frames"><div><h4>${t("an.request")}</h4>${bytesHtml(exchange.request, !exchange.rtu)}</div><div><h4>${t("an.answer")}</h4>${answer}</div></div></div>`;
}

const COUNTERS = [["requests", "tr.requests"], ["answers", "tr.answers"], ["exceptions", "tr.exceptions"], ["timeouts", "tr.timeouts"], ["damaged", "tr.damaged"]];

function countersHtml(counters) {
  return `<div class="counters">${COUNTERS.map(([name, key]) => {
    const value = counters?.[name] ?? 0;
    const warn = name !== "requests" && name !== "answers" && value > 0 ? " warn" : "";
    return `<span class="counter${warn}"><b class="mono">${localNumber(String(value))}</b>${t(key)}</span>`;
  }).join("")}</div>`;
}

/** The device filter: the site's devices, and others the exchanges were with. */
function deviceOptions(traffic, siteDevices, nameOf) {
  const named = new Map(siteDevices.map((device) => [device.key, nameOf(device)]));
  for (const exchange of traffic.exchanges) if (!named.has(exchange.device)) named.set(exchange.device, exchange.device);
  const options = [["", t("tr.allDevices")], ...named];
  return options.map(([key, name]) => `<option value="${h(key)}"${key === traffic.device ? " selected" : ""}>${h(name)}</option>`).join("");
}

/** The card for *Settings*. */
export function trafficCard(traffic, siteDevices, nameOf) {
  const shown = shownExchanges(traffic);
  const device = traffic.device === "" ? "" : `?device=${encodeURIComponent(traffic.device)}`;
  const save = shown.length
    ? `<a class="button quiet" href="/api/traffic.pcapng${device}" download>${t("tr.save")}</a>`
    : `<button type="button" class="quiet" disabled>${t("tr.save")}</button>`;
  const rows = shown.length
    ? shown.slice(0, SHOWN).map(exchangeRow).join("")
    : `<p class="hint">${t("tr.none")}</p>`;
  const more = shown.length > SHOWN ? `<p class="hint">${t("tr.shown", { shown: SHOWN, n: shown.length })}</p>` : "";
  return `<section class="card traffic"><h2>${t("tr.title")}</h2><p>${t("tr.lead", { n: localNumber(String(traffic.kept)) })}</p>
    ${countersHtml(traffic.counters)}
    <div class="actions"><label class="form-field">${t("tr.device")}<select id="traffic-device" data-traffic="device">${deviceOptions(traffic, siteDevices, nameOf)}</select></label>
      <button type="button" class="tonal" data-act="traffic-reset">${t("tr.reset")}</button>${save}</div>
    <div class="rows traffic-list" data-keep="own-traffic">${rows}</div>${more}</section>`;
}
