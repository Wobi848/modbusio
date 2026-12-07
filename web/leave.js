// Leaving the site, from the site field of the navigation pane (after bacnetio's leave): back to
// the site as a whole. Values written and not put back stay in the plant, so leaving asks first;
// a change of several points still running is stopped first or left running on purpose.

import { api } from "./api.js";
import { h } from "./html.js";
import { t } from "./i18n.js";
import { attempt, go, render, selectDevice, state, toast } from "./store.js";

function leaveSite() {
  state.leaving = false;
  selectDevice(null);
  go("workspace");
  toast(t("leave.done"));
}

/** Leaving: first a set still running, then the values written and not put back. */
function leave() {
  state.menu = null;
  if (state.changeMany?.run?.running) {
    state.leaving = "set";
    render();
    return;
  }
  if (state.journal.standing) {
    state.leaving = true;
    render();
    return;
  }
  leaveSite();
}

/** *Stop and leave*: the set ends after the point being written; what it wrote counts as written. */
async function stopAndLeave() {
  state.leaving = false;
  const run = await attempt(api.writePointsStop);
  if (run && state.changeMany) state.changeMany.run = run;
  // the set's last write may still be under way: its line is in the log once it has ended
  while (state.changeMany?.run?.running) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    const next = await attempt(api.writePointsRun);
    if (!next) break;
    state.changeMany.run = next;
  }
  state.journal = (await attempt(api.journal)) ?? state.journal;
  leave();
}

export const leaveActions = {
  leave: () => leave(),
  "leave-stop": () => stopAndLeave(),
  "leave-stay": () => {
    state.leaving = false;
    render();
  },
  // the way to put them back is the page of what you changed
  "leave-show": () => {
    state.leaving = false;
    go("changed");
  },
  "leave-anyway": () => leaveSite(),
};

/** How many of the values still written an AI program asked for (docs/concept-ai.md), in words. */
export function byAiText(entries) {
  const n = entries.filter((entry) => entry.standing && entry.by === "ai").length;
  if (!n) return "";
  return n === 1 ? t("leave.byAiOne") : t("leave.byAi", { n });
}

/** The question while a change of several points runs: stop it, or stay. */
function setRunningHtml(n) {
  return `<div class="modal"><div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="leave-title"><h2 id="leave-title">${h(t("leave.setTitle", { n }))}</h2>
    <p>${t("leave.setText")}</p>
    <div class="acts"><button type="button" class="quiet" data-act="leave-stay">${t("leave.stay")}</button><button type="button" data-act="leave-stop">${t("leave.stopLeave")}</button></div></div></div>`;
}

/** The question: how many values are written and not put back, with the choices. */
export function leaveHtml(current) {
  if (!current.leaving) return "";
  if (current.leaving === "set") return setRunningHtml(current.changeMany?.run?.rows.length ?? 0);
  const n = current.journal.standing;
  const byAi = byAiText(current.journal.entries ?? []);
  return `<div class="modal"><div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="leave-title"><h2 id="leave-title">${h(n === 1 ? t("leave.titleOne") : t("leave.title", { n }))}</h2>
    <p>${t("leave.text")}</p>${byAi ? `<p>${byAi}</p>` : ""}
    <div class="acts"><button type="button" class="quiet" data-act="leave-stay">${t("leave.stay")}</button><button type="button" class="quiet" data-act="leave-anyway">${t("leave.anyway")}</button><button type="button" data-act="leave-show">${t("leave.show")}</button></div></div></div>`;
}
