// Copied from bacnetio (web/selection.js) unchanged.
// Choosing rows as in a file manager: click chooses one, Ctrl+click adds or removes one, Shift+click
// and Shift+arrow choose a range from the anchor. Pure: the lists of keys in, the new choice out.

/** What a click or arrow with these modifier keys means. */
export function modifiersOf(event) {
  return { toggle: event.ctrlKey || event.metaKey, range: event.shiftKey };
}

/** The keys from `from` to `to` (either order) in the rows as shown. */
export function rangeBetween(shown, from, to) {
  const first = shown.indexOf(from);
  const last = shown.indexOf(to);
  if (first < 0 || last < 0) return [to];
  return shown.slice(Math.min(first, last), Math.max(first, last) + 1);
}

/**
 * The choice after the row `key` was clicked (or moved to by arrow). `shown` are the keys of the
 * rows on screen in their order, `chosen` the keys chosen so far, `anchor` where a range starts.
 * Returns the new `chosen` and `anchor`.
 */
export function choose({ shown, chosen, anchor }, key, { toggle = false, range = false } = {}) {
  if (range && anchor !== null && shown.includes(anchor)) {
    const span = rangeBetween(shown, anchor, key);
    return { chosen: toggle ? [...new Set([...chosen, ...span])] : span, anchor };
  }
  if (toggle) {
    return { chosen: chosen.includes(key) ? chosen.filter((one) => one !== key) : [...chosen, key], anchor: key };
  }
  return { chosen: [key], anchor: key };
}

/** The row `step` rows further from `from`, kept inside the list; with none chosen yet, the first row (End: the last). */
export function moveFrom(shown, from, step) {
  if (!shown.length) return null;
  const index = shown.indexOf(from);
  if (index < 0) return shown[step === Infinity ? shown.length - 1 : 0];
  return shown[Math.max(0, Math.min(shown.length - 1, index + step))];
}
