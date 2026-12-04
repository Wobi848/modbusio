// What the buttons of *Map the device* do (device-map.js): ask first on a slow line, start the map
// in the server, follow its report until it ends, stop it, open a range in Registers.

import { api } from "./api.js";
import { exploreRange } from "./device-map.js";
import { runExplore } from "./profile-actions.js";
import { t } from "./i18n.js";
import { attempt, render, state, toast } from "./store.js";

/** How often the page asks for the report while a map runs. */
const POLL_MS = 400;

/** Times one request; on a slow line the page asks with the estimate, else the map starts at once. */
async function askMap() {
  const key = state.explorer.key;
  const check = await attempt(() => api.map({ key, check: true }));
  if (!check) return;
  if (!check.slow) {
    await startMap(key);
    return;
  }
  state.asking = { kind: "map", key, minutes: Math.max(1, Math.round(check.estimate_seconds / 60)), requests: check.requests, answerMs: check.answer_ms };
  render();
}

async function startMap(key) {
  state.asking = null;
  try {
    await api.map({ key });
  } catch (error) {
    // a map already running (started before the page was loaded again) is shown; any other refusal is said
    const running = error.status === 409 ? await attempt(() => api.mapReport()) : null;
    if (!running || running.finished) {
      toast(error.message, true);
      render();
      return;
    }
  }
  state.explorer.map = { key, finished: false, ranges: [], refused: [], mapped: [], area: null, done: 0, total: 0, requests: 0 };
  render();
  await pollMap();
}

async function pollMap() {
  const report = await attempt(() => api.mapReport());
  if (!report) return;
  state.explorer.map = report;
  render();
  if (!report.finished) setTimeout(pollMap, POLL_MS);
}

export const mapActions = {
  "map-device": () => askMap(),
  "map-start": () => startMap(state.asking?.key ?? state.explorer.key),
  "stop-map": async () => {
    await attempt(() => api.mapStop());
    toast(t("ex.mapStopping"));
  },
  "close-map": () => { state.explorer.map = null; render(); },
  "open-range": async (element) => {
    const range = { area: element.dataset.area, start: Number(element.dataset.start), end: Number(element.dataset.end) };
    Object.assign(state.explorer, exploreRange(range), { key: state.explorer.map.key });
    await runExplore();
  },
};
