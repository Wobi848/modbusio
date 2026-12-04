// What a Report Server ID answer (0x11, /api/devices/server-id) shows in a device's details: the
// keys of its words and its bytes as hex with their text. No page, no state.

/** The words of the run indicator: FF ON, 00 OFF (spec 6.13); null when no byte could be told
 * apart from the server ID. */
export function runIndicatorKey(runIndicator) {
  if (runIndicator === "on") return "dev.runOn";
  if (runIndicator === "off") return "dev.runOff";
  return "dev.runUnknown";
}

/** The key of a refusal of its own words, or null where the code's words say it. */
export function refusalKey(code) {
  return code === "exception_01" ? "dev.serverIdNotOffered" : null;
}

/** Bytes as hex, with their printable text after them where there is any: `46 55 2D 37 · FU-7`. */
export function bytesText(bytes) {
  if (!bytes?.hex) return "–";
  return bytes.text ? `${bytes.hex} · ${bytes.text}` : bytes.hex;
}
