// Switching AI access, keeping what the AI does fresh while it is on, and answering the writes it
// asks for. Copied from bacnetio (web/ai-access-actions.js), adapted: the poll runs in the page's
// tick (app.js) instead of a loop of its own, the second switch, and the answers.

import { api } from "./api.js";
import { secondsLeft, sinceLastPoll } from "./ai-access.js";
import { t } from "./i18n.js";
import { drawWhenReleased, render, state, toast } from "./store.js";

/** Counts the switches, so an answer asked for before one does not undo it. */
let switches = 0;

export async function loadAiAccess() {
  try {
    state.ai = await api.aiAccess();
  } catch (error) {
    toast(error.message, true);
  }
}

const NOTHING = { written: false, site: false };

/** Once a tick while AI access is on: drawn anew only when something moved, and not under a held
 * pointer; the countdown of a request changes in place. Says whether the AI wrote or changed the
 * site or a profile since, so that the caller loads *Changed by you* or the site anew. */
export async function pollAiAccess() {
  if (!state.ai?.on) return NOTHING;
  const asked = switches;
  const ai = await api.aiAccess();
  if (asked !== switches) return NOTHING;
  const changed = JSON.stringify(ai) !== JSON.stringify(state.ai);
  const since = sinceLastPoll(state.ai, ai);
  state.ai = ai;
  if (changed) drawWhenReleased(render);
  const countdown = document.querySelector("[data-ai-expires]");
  if (countdown && ai.requests[0]) countdown.textContent = t("ai.askExpires", { s: secondsLeft(ai.requests[0], Date.now()) });
  return since;
}

async function changeAiAccess(change) {
  switches += 1;
  try {
    state.ai = await api.setAiAccess(change);
  } catch (error) {
    toast(error.message, true);
  }
  render();
}

export const switchAiAccess = (on) => changeAiAccess({ on });
export const switchAiMayWrite = (mayWrite) => changeAiAccess({ may_write: mayWrite });

/** The user's Allow or Refuse; the request leaves the page at once, the AI hears the answer. */
export async function answerAiRequest(id, allow) {
  // taken off before sending: a second click cannot answer twice
  if (!state.ai?.requests.some((request) => request.id === id)) return;
  state.ai.requests = state.ai.requests.filter((request) => request.id !== id);
  render();
  try {
    await api.answerAiRequest(id, allow);
    toast(t(allow ? "ai.allowed" : "ai.refused"));
  } catch (error) {
    toast(error.message, true);
  }
}
