// The interface's language: one file per language in lang/ with the same keys, English as the
// fallback. The system's language is taken unless one was chosen. Built like bacnetio's.

import de from "./lang/de.js";
import en from "./lang/en.js";
import es from "./lang/es.js";
import fr from "./lang/fr.js";
import it from "./lang/it.js";

export const LANGUAGE_FILES = { en, de, fr, it, es };
/** Languages in the menu. French, Italian and Spanish wait for a review by someone from the trade;
 * reviewers open them with ?lang=fr, ?lang=it or ?lang=es. */
export const LANGUAGES = [["en", "English"], ["de", "Deutsch"]];
const STORAGE_KEY = "modbusio.language";

/** Server errors by pattern; each language names the key's text with $1, $2 for the parts. */
const ERROR_PATTERNS = [
  [/^a search is running; stop it first$/, "searchRunning"],
  [/^give a subnet or addresses, not both$/, "subnetOrAddresses"],
  [/^give at least one address, range or subnet$/, "noAddresses"],
  [/^the bus analyser listens on (.+); stop it first$/, "analyserListens"],
  [/^not a pcapng or pcap file$/, "notCapture"],
  [/^(.+) holds no RTU frames \((\d+) packets of other kinds\)$/, "noRtuFrames"],
  [/^the file is cut off$/, "captureCut"],
  [/^writing is locked: unlock it for this session first$/, "locked"],
  [/^the AI may write only while AI access is on$/, "aiNeedsAccess"],
  [/^the AI may not write: .*$/, "aiMayNot"],
  [/^this request no longer waits: .*$/, "aiGone"],
  [/^this device has no profile yet: .*$/, "noProfile"],
  [/^a change of several points is under way$/, "setRuns"],
  [/^not sent: it already holds the new value$/, "alreadyHolds"],
  [/^not sent: the value changed since the confirmation$/, "changedSince"],
  [/^not sent: stopped$/, "stopped"],
  [/^not sent: writing is locked: .*$/, "notSentLocked"],
  [/^not tried: the device did not answer$/, "notTried"],
  [/^(.+) is not a number$/, "notNumber"],
  [/^(.+) is not on or off \(1 or 0\)$/, "notOnOff"],
  [/^(.+) is outside (.*) … (.*)$/, "outside"],
  [/^(.+) does not fit (.+) with factor (.+)$/, "noFit"],
  [/^(.+) is beyond (.+): so large a whole number is not written exactly$/, "notExact"],
  [/^(.+) is not marked writable in the profile$/, "notWritable"],
  [/^(.+) is not a subnet like 192\.168\.10\.0\/24$/, "notSubnet"],
  [/^(.+) is too large to ask address by address .*$/, "subnetTooLarge"],
  [/^(.+) is not an address like 10\.0\.0\.21 or a range like 10\.0\.0\.20-40$/, "notAddressOrRange"],
  [/^(.+): the first address is above the last$/, "rangeBackwards"],
  [/^at most (\d+) addresses in one search: .*$/, "mostAddresses"],
  [/^no permission to open (\S+): .*$/, "permission"],
  [/^cannot open the connection: (\S+) is used by another program.*$/, "portUsed"],
  [/^cannot open the connection: (.*)$/, "cannotOpen"],
  [/^devices use this profile: (.*); give them another first$/, "profileUsed"],
  [/^two points have the same name; each needs its own$/, "sameName"],
  [/^a profile needs a name$/, "profileName"],
  [/^a point needs a name$/, "pointName"],
  [/^no column holds the address$/, "noAddressColumn"],
  [/^no row looks like column names .*$/, "noHeader"],
  [/^(.+) is on the site already$/, "onSite"],
  [/^add points to record first$/, "recordFirst"],
  [/^a recording holds at most (\d+) points$/, "recordMost"],
  [/^no capture yet: start one and stop it$/, "noCapture"],
  [/^no own traffic yet$/, "noTraffic"],
  [/^the device does not answer Read Device Identification \(43\/14\)$/, "noIdentity"],
  [/^only pages served by this modbusio may use it$/, "foreignPage"],
  [/^(.+) has no unit ID after a \/$/, "noUnit"],
  [/^(.+) is not an IP address with an optional port$/, "notAddress"],
  [/^at most (\d+) holding registers in one write .*$/, "mostWriteRegisters"],
  [/^at most (\d+) coils in one write .*$/, "mostWriteCoils"],
  [/^unit 0 is the broadcast: .*$/, "broadcast"],
];

function stored() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/** A language opened for review with ?lang=, kept like a choice from the menu. */
function previewed() {
  const code = new URLSearchParams(globalThis.location?.search ?? "").get("lang");
  if (!LANGUAGE_FILES[code]) return null;
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    // the review then lasts only until the page is reloaded without ?lang=
  }
  return code;
}

/** The first of the system's languages that is in the menu. */
function systemLanguage() {
  const tags = globalThis.navigator?.languages ?? [globalThis.navigator?.language];
  const offered = LANGUAGES.map(([code]) => code);
  return tags.map((tag) => tag?.slice(0, 2).toLowerCase()).find((code) => offered.includes(code));
}

const resolve = (choice) => (LANGUAGE_FILES[choice] ? choice : systemLanguage() ?? "en");

let choice = previewed() ?? stored() ?? "auto";
let language = resolve(choice);
if (globalThis.document) document.documentElement.lang = language;

const file = () => LANGUAGE_FILES[language];

export const currentLanguage = () => language;
/** Locale for dates and numbers: "de-CH", "en-GB". */
export const currentLocale = () => file().locale;
/** "auto" or a language code, as chosen in Settings. */
export const languageChoice = () => (LANGUAGE_FILES[choice] ? choice : "auto");

export function setLanguage(code) {
  choice = code;
  language = resolve(code);
  document.documentElement.lang = language;
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    // the choice then lasts only until the page is reloaded
  }
}

/** The text for `key` with {placeholders} filled in. */
export function t(key, values = {}) {
  const text = file().texts[key] ?? en.texts[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? "");
}

/** A text with a count: its `…One` text for 1, the text with {n} for any other number. */
export function counted(key, n, values = {}) {
  return n === 1 ? t(`${key}One`, values) : t(key, { ...values, n });
}

/** A note's text with its values; a reason is a server error, in the page's language where it is a known one. */
function fillNote(text, note) {
  return text.replace(/\{(\w+)\}/g, (_, name) => (name === "reason" ? errorText(note[name] ?? "") : name === "cause" ? codeText(note[name]) : note[name] ?? ""));
}

/** A note from the server ({code, ...values, text}) in the current language, whole. */
export function noteText(note) {
  const own = file().notes[note.code];
  return own ? fillNote(own, note) : note.text;
}

/** The one line of a note: what happened and what to do; null when the whole text already is that. */
// Copied from bacnetio (web/i18n.js), adapted: Modbus notes keep their reason in `reason`.
export function noteLine(note) {
  const own = file().noteLines[note.code];
  return own ? fillNote(own, note) : null;
}

/** An error message from the server in the current language; unknown ones stay English. */
export function errorText(message) {
  for (const [pattern, key] of ERROR_PATTERNS) {
    const own = file().errors[key];
    if (own && pattern.test(message)) return message.replace(pattern, own);
  }
  return message;
}

/** A reading's error code (`timeout`, `exception_02` …) in words. */
export function codeText(code) {
  if (!code) return "";
  return file().codes[code] ?? en.codes[code] ?? code.replaceAll("_", " ");
}

/** A value to write as typed, with a decimal comma (21,5) as the server takes it (21.5); any other
 * text (a state's word, hex, a point already) as it is. A comma between digits is never a thousands
 * separator in these fields. */
export function typedDecimal(text) {
  return String(text).trim().replace(/^(-?\d+),(\d+)$/, "$1.$2");
}

/** A number as people of this language write it: decimal comma in German. */
export function localNumber(text) {
  return file().decimalComma ? String(text).replace(/^(-?\d+)\.(\d+)/, "$1,$2") : String(text);
}
