// What the Own traffic card does: asks the server for new exchanges while Settings is open, the
// device filter, Reset.

import { api } from "./api.js";
import { t } from "./i18n.js";
import { attempt, drawWhenReleased, render, state, toast } from "./store.js";
import { lastExchange, serverRestarted, takeTraffic, trafficChanged } from "./traffic.js";

/** Asks for what came after the last exchange held; draws only when something changed. */
export async function pollTraffic() {
  const held = state.traffic;
  let answer = await api.traffic(lastExchange(held));
  // Reset, or another answer, came meanwhile
  if (state.traffic !== held) return;
  if (serverRestarted(held, answer)) {
    // Its numbers begin again: forget the old list and ask for all that is there
    answer = await api.traffic();
    if (state.traffic !== held) return;
    state.traffic = takeTraffic({ ...held, exchanges: [] }, answer);
    drawWhenReleased(render);
    return;
  }
  if (!trafficChanged(held, answer)) return;
  state.traffic = takeTraffic(held, answer);
  drawWhenReleased(render);
}

export function trafficField(element) {
  state.traffic = { ...state.traffic, device: element.value };
  element.blur();
  return true;
}

export const trafficActions = {
  "traffic-reset": async () => {
    const answer = await attempt(api.trafficReset);
    if (!answer) return;
    state.traffic = takeTraffic({ ...state.traffic, exchanges: [] }, answer);
    toast(t("tr.resetDone"));
    render();
  },
};
