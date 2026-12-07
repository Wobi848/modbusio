// The writes of one change of several points stand together in *Changed by you*
// (docs/concept-change-many.md, step 6): each set's lines under one head, to put back as one.

/**
 * The log's lines in the order given, a set's lines (the same `group`, one after the other) as one
 * part `{group, entries}`; a line of no set as a part of its own with `group` null.
 */
export function setsOf(entries) {
  const parts = [];
  for (const entry of entries) {
    const last = parts.at(-1);
    if (entry.group && last?.group === entry.group) last.entries.push(entry);
    else parts.push({ group: entry.group ?? null, entries: [entry] });
  }
  return parts;
}

/** The lines of a set that still stand, to put back as one. */
export const standingOfSet = (entries, group) => entries.filter((entry) => entry.group === group && entry.standing);
