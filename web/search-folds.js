// The folds of the search settings: groups for the fields most searches leave empty, and the
// explanations under the fields, hidden until *Show explanations*. What is open is kept in
// `state.searchFolds` while the dialog is open (actions.js resets it when the dialog opens); the
// explanations are kept in this browser.
// Copied from bacnetio (web/search-folds.js), adapted: the memory of the choice is in this file, and
// the body of a group is given as it is, so a group can hold buttons as well as fields.

import { h } from "./html.js";
import { t } from "./i18n.js";

const EXPLANATIONS_KEY = "modbusio.explanations";

/** Whether the search settings show their explanations: off until chosen. */
export function loadExplanations() {
  try {
    return localStorage.getItem(EXPLANATIONS_KEY) === "shown";
  } catch {
    return false;
  }
}

function saveExplanations(shown) {
  try {
    localStorage.setItem(EXPLANATIONS_KEY, shown ? "shown" : "hidden");
  } catch {
    // the choice then lasts only until the page is reloaded
  }
}

/** Open by hand if it was set so, else open when `isSet`, so nothing set is ever hidden. */
const foldOpen = (state, name, isSet) => state.searchFolds[name] ?? isSet;

const CARET = (open) => `<span class="caret" aria-hidden="true">${open ? "▾" : "▸"}</span>`;

/** The text of a group's button: its title, then what is set in it. */
export const foldLabel = (title, parts) => (parts.length ? `${title} · ${parts.join(", ")}` : title);

/**
 * A foldable group. `parts` name what is set in it and follow the title; `body` is its markup. A
 * closed group keeps its fields in the page, hidden, under the same ids. `forceOpen` keeps a group
 * open that shows a result.
 */
export function foldGroupHtml(state, name, title, parts, body, forceOpen = false) {
  const open = foldOpen(state, name, parts.length > 0 || forceOpen);
  return `<section class="fold-group">
    <button type="button" id="fold-${name}" class="quiet fold-head" data-act="search-fold" data-fold="${name}" aria-expanded="${open}" aria-controls="fold-${name}-body">${CARET(open)}<span>${h(foldLabel(title, parts))}</span></button>
    <div id="fold-${name}-body"${open ? "" : " hidden"}>${body}</div>
  </section>`;
}

/** A field's explanation, shown only while the explanations are on (*Show explanations*). */
export const hintHtml = (state, text) => (state.explanations ? `<dd class="hint">${text}</dd>` : "");

/** The button in the dialog head that shows or hides every explanation at once, remembered. */
export const explanationsButtonHtml = (state) =>
  `<button type="button" id="explanations" class="quiet" data-act="explanations" aria-pressed="${Boolean(state.explanations)}">${t(state.explanations ? "search.explainHide" : "search.explainShow")}</button>`;

/** Shows or hides the explanations, and keeps the choice for the next visit. */
export function toggleExplanations(state) {
  state.explanations = !state.explanations;
  saveExplanations(state.explanations);
}

/** Opens or closes the fold of a button by hand. */
export function toggleFold(state, button) {
  state.searchFolds[button.dataset.fold] = button.getAttribute("aria-expanded") !== "true";
}
