// What the point list shows of a device: the words of its search, the view (all, faults, changed
// by you) and the Modbus areas ticked in "Areas ▾". Functions of the state, no page.

import { areaShort } from "./point-details.js";

export const VIEWS = ["all", "faults", "changed"];
/** The four tables of Modbus, in the order the lists elsewhere name them. */
export const MODBUS_AREAS = ["holding_register", "input_register", "coil", "discrete_input"];

/** Points grouped by their group, those without one last. */
export function groupPoints(points) {
  const groups = new Map();
  for (const point of points) {
    const key = point.group || "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(point);
  }
  return [...groups.entries()].sort(([a], [b]) => (a === "") - (b === "") || a.localeCompare(b));
}

/** Points whose name, group, address or unit holds every word of the filter. */
export function filterPoints(points, filter) {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return points;
  return points.filter((point) => {
    const text = `${point.name} ${point.group} ${areaShort(point.area)} ${point.address} ${point.unit} ${point.description}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** The names of a device's points whose written value is not put back yet. */
export function changedNames(state, deviceKey) {
  const entries = state.journal.entries ?? [];
  return new Set(entries.filter((entry) => entry.standing && entry.device === deviceKey && entry.point).map((entry) => entry.point));
}

const IN_VIEW = {
  all: () => true,
  faults: (point) => Boolean(point.reading?.error),
  changed: (point, changed) => changed.has(point.name),
};

/** How many of the points each view holds. */
export function viewCounts(state, deviceKey, points) {
  const changed = changedNames(state, deviceKey);
  return Object.fromEntries(VIEWS.map((view) => [view, points.filter((point) => IN_VIEW[view](point, changed)).length]));
}

/** The Modbus areas the points are in, with how many each: only those the device has. */
export function areaCounts(points) {
  return MODBUS_AREAS.map((area) => [area, points.filter((point) => point.area === area).length]).filter(([, count]) => count);
}

/** The points the list shows: those of the search, of the chosen view, in the ticked areas. */
export function shownPoints(state, deviceKey, points) {
  const changed = changedNames(state, deviceKey);
  const inArea = (point) => !state.pointAreas.length || state.pointAreas.includes(point.area);
  return filterPoints(points, state.pointFilter).filter((point) => IN_VIEW[state.pointView](point, changed) && inArea(point));
}
