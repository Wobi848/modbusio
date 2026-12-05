// What the buttons of *Write …* with several registers or coils chosen do (write-many.js): ask
// behind the session unlock, check the values at the server, write after the confirmation.

import { api } from "./api.js";
import { chosenIds } from "./choice.js";
import { counted, t, typedDecimal } from "./i18n.js";
import { runExplore, writeMovedAway } from "./profile-actions.js";
import { refreshSession } from "./session.js";
import { attempt, render, state, toast } from "./store.js";
import { MOST_WRITTEN, manyProblem, manyRequest, startAsking, withType } from "./write-many.js";

const rows = () => state.explorer.result?.rows ?? [];

async function askWriteMany() {
  const area = state.explorer.area;
  const addresses = chosenIds(state, "registers").map(Number).sort((a, b) => a - b);
  const problem = manyProblem(area, addresses);
  if (problem) { toast(t(problem, { most: MOST_WRITTEN[area] }), true); return; }
  await refreshSession();
  state.asking = startAsking(state.explorer, addresses, rows());
  render();
  document.querySelector("[data-write-many]")?.focus();
}

async function checkWriteMany() {
  const asking = state.asking;
  if (writeMovedAway()) return;
  if (asking.values.some((value) => String(value).trim() === "")) { toast(t("write.empty"), true); return; }
  asking.values = asking.values.map(typedDecimal);
  asking.order = state.explorer.order;
  const checked = await attempt(() => api.writeMany({ ...manyRequest(asking), check: true }));
  if (!checked || state.asking !== asking) return;
  asking.checked = checked;
  asking.step = "confirm";
  render();
}

async function writeMany() {
  if (state.asking?.kind !== "raw-write-many" || writeMovedAway()) return;
  const request = manyRequest(state.asking);
  // cleared before sending: a second click on the confirmation cannot send it again
  state.asking = null;
  render();
  const done = await attempt(() => api.writeMany(request));
  const refused = done?.entries.find((entry) => entry.error);
  if (refused) toast(t("write.refused", { reason: refused.error }), true);
  else if (done) toast(counted("ex.manyDone", done.entries.length));
  state.journal = (await attempt(api.journal)) ?? state.journal;
  await runExplore();
}

export const writeManyActions = {
  "ask-raw-write-many": () => askWriteMany(),
  "raw-write-many-check": () => checkWriteMany(),
  "raw-write-many": () => writeMany(),
};

/** The fields of the question as they are typed; true where the form has to be drawn again. */
export function writeManyField(element) {
  const asking = state.asking;
  if (asking?.kind !== "raw-write-many") return null;
  if (element.dataset.writeManyType !== undefined) {
    state.asking = withType(asking, element.value, rows());
    return true;
  }
  if (element.dataset.writeMany === undefined) return null;
  asking.values[Number(element.dataset.writeMany)] = element.value;
  return false;
}
