// Which points are on the watch list or in the recording, and putting them on or off. Moved here from
// actions.js so the actions of a chosen set of rows (selection-actions.js) use them without a cycle.

import { api } from "./api.js";
import { attempt, remember, state } from "./store.js";

export const isWatched = (key, point) => state.watch.some((one) => one.key === key && one.point === point);
export const isRecorded = (key, point) => state.recording.series.some((series) => series.device === key && series.point === point);

/** Puts a point on the watch list or takes it off. */
export function setWatched(key, point, on) {
  const index = state.watch.findIndex((one) => one.key === key && one.point === point);
  if (on && index < 0) state.watch.push({ key, point });
  if (!on && index >= 0) state.watch.splice(index, 1);
  remember();
}

/** Adds a point to the recording or removes it; the server answers with the whole recording. */
export async function setRecorded(key, point, on) {
  const recording = await attempt(() => (on ? api.recordAdd(key, point) : api.recordRemove(key, point)));
  if (recording) state.recording = recording;
  return Boolean(recording);
}
