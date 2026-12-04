// Direction by RTS for the adapter of a serial port: kept per port on the site (not in the device
// keys), set in the search settings (group Adapter) and for an existing line (More … in the device
// list). docs/concept-bacnetio-sync-2.md, F.5.

import { t } from "./i18n.js";

/** The longest delay the server takes. */
const MOST_MS = 1000;

/** The fields (`rts`, `rtsBefore`, `rtsAfter`) of a port as the site has it: off, with 2 ms each, when it has none. */
export function rtsFields(site, port) {
  const direction = site?.rts?.[port];
  return direction
    ? { rts: true, rtsBefore: String(direction.before_ms), rtsAfter: String(direction.after_ms) }
    : { rts: false, rtsBefore: "2", rtsAfter: "2" };
}

/** What a request says of the adapter from the fields: `{ rts: null }` when it is off, the delays
 * when on, an error text when a delay is no number of milliseconds up to 1000. */
export function rtsDelays(fields) {
  if (!fields.rts) return { rts: null };
  const [before, after] = [fields.rtsBefore, fields.rtsAfter].map((text) => (String(text).trim() === "" ? 0 : Number(text)));
  const fine = (delay) => Number.isInteger(delay) && delay >= 0 && delay <= MOST_MS;
  if (!fine(before) || !fine(after)) return { error: t("search.badRts") };
  return { rts: { before_ms: before, after_ms: after } };
}
