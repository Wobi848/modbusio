// The units behind gateways, the second step of a search (docs/concept-bacnetio-sync-2.md B): the
// gateways in the device list until their units are searched, and the menu that starts the step
// over all gateways or the chosen ones. Its progress and Stop are the search's, in the status bar.
// The menu copied from bacnetio (web/list-scan.js, listRunMenuHtml), adapted: gateways instead of
// devices, and the choice of the chosen ones stays in the menu, off with a hint, while none is chosen.

import { isChosen, pickBox } from "./choice.js";
import { h } from "./html.js";
import { t } from "./i18n.js";

const ROW_PREFIX = "gateway:";

/** The id of a gateway's row in the device list. */
export const gatewayRowId = (address) => `${ROW_PREFIX}${address}`;

/** The gateway address a row of the device list stands for: a gateway's row, or a device behind a TCP gateway (`tcp:10.0.0.9:502/3`). */
function addressOfRow(id) {
  if (id.startsWith(ROW_PREFIX)) return id.slice(ROW_PREFIX.length);
  return /^tcp:(.+)\/\d+$/.exec(id)?.[1] ?? null;
}

/** The site's gateways the chosen rows are or hang on, each once, in the site's order. */
export function chosenGateways(site, chosenIds) {
  const addresses = new Set(chosenIds.map(addressOfRow));
  return (site.gateways ?? []).map((gateway) => gateway.address).filter((address) => addresses.has(address));
}

/** The gateways that need a row of their own: their units not searched yet, or none of them answered. */
export function listedGateways(site, line = null) {
  const onWire = (address) => site.devices.some((device) => device.key.startsWith(`tcp:${address}/`));
  return (site.gateways ?? []).filter((gateway) => (!line || gateway.address === line) && (!gateway.units_searched || !onWire(gateway.address)));
}

/** A gateway in the device list: the line, and what is known of the units behind it. */
export function gatewayRowHtml(state, gateway) {
  const id = gatewayRowId(gateway.address);
  const active = isChosen(state, "devices", id) ? " active" : "";
  const name = t("gw.name");
  const status = gateway.units_searched ? t("gw.noneAnswered") : t("gw.notSearched");
  return `<div class="row mdevices gateway-row${active}" data-act="choose-row" data-id="${h(id)}" role="option" aria-selected="${Boolean(active)}">
    <span class="name">${pickBox(state, "devices", id, name)}${h(name)}<span class="narrow-only">&nbsp;<span class="chip warn">${h(status)}</span></span></span><span class="mono cut">${h(gateway.address)}</span><span class="mono num">–</span>
    <span class="cut"><span class="chip warn">${h(status)}</span></span><span class="cut"></span></div>`;
}

/** *Search units behind gateways ▾* with its two choices, while the site has gateways. */
export function gatewayUnitsMenuHtml(state, chosenIds) {
  const all = state.site.gateways?.length ?? 0;
  if (!all) return "";
  const open = state.menu === "gateway-units";
  const chosen = chosenGateways(state.site, chosenIds).length;
  const menu = open ? `<div class="menu end" role="menu">
      <button type="button" role="menuitem" class="quiet" data-act="gateway-units" data-which="all">${t("gw.all", { n: all })}</button>
      <button type="button" role="menuitem" class="quiet" data-act="gateway-units" data-which="chosen"${chosen ? "" : ` disabled title="${h(t("gw.chosenHint"))}"`}>${t("gw.chosen", { n: chosen })}</button>
    </div>` : "";
  return `<span class="menu-host gateway-units"><button type="button" id="gateway-units-menu" class="tonal" data-act="gateway-units-menu" aria-haspopup="menu" aria-expanded="${open}"${state.scan.finished ? "" : " disabled"}>${t("gw.search")} ▾</button>${menu}</span>`;
}
