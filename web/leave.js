// Leaving the site, from the site field of the navigation pane (after bacnetio's leave): back to
// the site as a whole. Values written and not put back stay in the plant, so leaving asks first.

import { h } from "./html.js";
import { t } from "./i18n.js";
import { go, render, selectDevice, state, toast } from "./store.js";

function leaveSite() {
  state.leaving = false;
  selectDevice(null);
  go("workspace");
  toast(t("leave.done"));
}

export const leaveActions = {
  leave: () => {
    state.menu = null;
    if (state.journal.standing) {
      state.leaving = true;
      render();
      return;
    }
    leaveSite();
  },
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

/** The question: how many values are written and not put back, with the choices. */
export function leaveHtml(current) {
  if (!current.leaving) return "";
  const n = current.journal.standing;
  return `<div class="modal"><div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="leave-title"><h2 id="leave-title">${h(n === 1 ? t("leave.titleOne") : t("leave.title", { n }))}</h2>
    <p>${t("leave.text")}</p>
    <div class="acts"><button type="button" class="quiet" data-act="leave-stay">${t("leave.stay")}</button><button type="button" class="quiet" data-act="leave-anyway">${t("leave.anyway")}</button><button type="button" data-act="leave-show">${t("leave.show")}</button></div></div></div>`;
}
