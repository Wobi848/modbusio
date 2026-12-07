#!/usr/bin/env node
// Review sheet of a draft language (docs/translation-review.md).
//
//   node tools/review-sheet.mjs fr [--out review-fr.csv]   write the sheet for web/lang/fr.js and web/help/fr.js
//   node tools/review-sheet.mjs --apply review-fr.csv      write the corrections of a returned sheet into those files
//
// The sheet is a CSV with a UTF-8 byte order mark and semicolons, which Excel opens directly. No
// dependencies: the language files are read by a small scanner of their object literal, which also
// gives the position of every string, so a correction replaces only that string and leaves the
// file's layout, comments and the other texts as they are.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_WEB_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), "..", "web");
const SOURCE_LANGUAGE = "en";
const GERMAN = "de";
const DELIMITER = ";";
const BYTE_ORDER_MARK = "﻿";
const TABLE_SECTIONS = ["texts", "noteLines", "notes", "errors", "codes"];

/** Where a key is shown, by the key's prefix (the part before the first dot). */
const PREFIXES = {
  tab: "Tabs of the areas (page navigation)",
  side: "Navigation pane: site, search settings, devices",
  leave: "Leaving a site with written values",
  conn: "Connection state of the search",
  status: "Status bar at the bottom",
  search: "Search settings: TCP, RTU, subnet, port, adapter",
  dev: "Device list and device actions (read, explore, add by hand)",
  gw: "Gateway: units behind a gateway",
  found: "Result of a search",
  ex: "Explorer: raw registers, read and decode",
  prof: "Profiles: editor, points, import",
  pt: "Point of a profile: fields and details",
  pts: "List of points",
  imp: "Import of a point list",
  write: "Writing dialogs: unlock, confirm, old value, result",
  unlock: "Session unlock for writing",
  sel: "Selection of several points",
  watch: "Watching values",
  many: "Watch list: changing several points at once",
  rec: "Recording",
  log: "Journal of written values (Changed by you)",
  col: "Column names of lists",
  column: "Column chooser",
  chip: "Filter chips",
  set: "Settings page",
  update: "Check for new versions",
  ai: "AI access",
  an: "Bus analyser (RTU line, captures, notes, charts)",
  cap: "Captures of the analyser",
  tr: "Own traffic of the analyser",
  listen: "Listening of the analyser",
  phase: "Phases of a long task (progress)",
  role: "Roles of a device on the line (master, slave)",
  prob: "Problems found while reading",
  panel: "Panels of the interface",
  help: "Help window",
  keys: "Keyboard shortcuts",
  ctx: "Context menu",
  note: "Notes",
  area: "Names of the Modbus areas (coils, registers)",
  compare: "Comparing devices",
  tree: "Tree of the site",
  xlsx: "Excel export",
  export: "Exports",
  print: "Printing",
  chart: "Charts",
  conv: "Conversion of values",
  view: "View switch of the list (all, faults, changed)",
  notes: "Counts of notes shown under a device",
  ws: "Connection to the server (live updates)",
};

/** Where a key is shown, by the section of the language file it is in. */
const SECTIONS = {
  texts: "",
  noteLines: "Server notes, lines of a note (the finding of the line analysis)",
  notes: "Server notes: what the program found out, shown under a device or line",
  errors: "Errors of the server, translated by pattern ($1, $2 are the parts)",
  codes: "Short names of read errors: timeouts and Modbus exceptions",
};

const HEADERS = ["Key", "Where shown", "Keep", "English", "German"];
const TAIL_HEADERS = ["Correction", "Comment"];
const NO_ENGLISH_TEXT = "(the server's English message; see German)";
const PLACEHOLDER = /\{[^{}\s]+\}|\$\d/g;
const REPLACEMENT_CHARACTER = "\uFFFD"; // what reading a file that is not UTF-8 leaves of its letters
const SAVE_AS_UTF8 = "save it as CSV UTF-8 (Excel: 'CSV UTF-8 (comma delimited)') and apply it again";

// ---- Reading a language file -------------------------------------------------------------

/**
 * Scans the object literal of a language file and returns its strings: `{ path, value, start, end }`
 * with the path as array of keys and the offsets of the string literal including its quotes.
 */
export function scanStrings(source, fileName = "file") {
  const found = [];
  let position = 0;
  const fail = (what) => {
    const line = source.slice(0, position).split("\n").length;
    throw new Error(`${fileName}:${line}: ${what}`);
  };
  const skipBlank = () => {
    for (;;) {
      const rest = source.slice(position);
      const blank = rest.match(/^(\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)/);
      if (!blank) return;
      position += blank[0].length;
    }
  };
  const readString = () => {
    const match = /^"(?:[^"\\\n]|\\.)*"/.exec(source.slice(position));
    if (!match) fail("a string in double quotes was expected");
    const start = position;
    position += match[0].length;
    return { value: JSON.parse(match[0]), start, end: position };
  };
  const readKey = () => {
    if (source[position] === '"') return readString().value;
    const name = /^[A-Za-z_$][\w$]*/.exec(source.slice(position))?.[0];
    if (name === undefined) fail("a key was expected");
    position += name.length;
    return name;
  };
  const readValue = (path) => {
    skipBlank();
    const next = source[position];
    if (next === '"') {
      found.push({ path, ...readString() });
      return;
    }
    if (next === "{") return readObject(path);
    if (next === "[") return readArray(path);
    const plain = /^(true|false|null|-?\d+(\.\d+)?)/.exec(source.slice(position));
    if (!plain) fail("a string, object, array, number or boolean was expected");
    position += plain[0].length;
  };
  const readObject = (path) => {
    position += 1;
    for (;;) {
      skipBlank();
      if (source[position] === "}") return void (position += 1);
      const key = readKey();
      skipBlank();
      if (source[position] !== ":") fail("':' was expected");
      position += 1;
      readValue([...path, key]);
      skipBlank();
      if (source[position] === ",") position += 1;
    }
  };
  const readArray = (path) => {
    position += 1;
    for (let index = 0; ; ) {
      skipBlank();
      if (source[position] === "]") return void (position += 1);
      readValue([...path, String(index++)]);
      skipBlank();
      if (source[position] === ",") position += 1;
    }
  };
  const start = source.indexOf("export default");
  if (start < 0) fail("no 'export default' found");
  position = start + "export default".length;
  skipBlank();
  readValue([]);
  return found;
}

/** The rows of a language: the sheet key, the text and the position in its file. */
function languageEntries(webDirectory, language) {
  const entries = new Map();
  const add = (file, strings, keyOf) => {
    const source = readFileSync(file, "utf8");
    for (const { path, value, start, end } of scanStrings(source, file)) {
      const key = keyOf(path);
      if (!key) continue;
      if (entries.has(key)) throw new Error(`${file}: the key ${key} occurs twice`);
      entries.set(key, { value, file, start, end });
    }
  };
  add(join(webDirectory, "lang", `${language}.js`), null, ([section, ...rest]) => {
    if (!TABLE_SECTIONS.includes(section)) return null;
    return section === "texts" ? rest.join(".") : `${section}:${rest.join(".")}`;
  });
  add(join(webDirectory, "help", `${language}.js`), null, (path) => `help:${path.join(".")}`);
  return entries;
}

/** The placeholders of a text, sorted, so two texts can be compared. */
export function placeholdersOf(text) {
  return (text.match(PLACEHOLDER) ?? []).sort();
}

/** Where a key is shown, in words. */
export function whereShown(key) {
  if (key.startsWith("help:")) return `Help guide "${key.split(/[:.]/)[1]}": ${key.split(".").slice(1).join(" ")}`;
  const [section, name] = key.includes(":") ? key.split(":") : ["texts", key];
  if (section !== "texts") return SECTIONS[section];
  const prefix = name.split(".")[0];
  if (!name.includes(".")) return "General buttons and words";
  return PREFIXES[prefix] ?? "";
}

/** The text whose placeholders a draft keeps: English, or German where only the server has English. */
function referenceText(english, german, key) {
  return (english.get(key) ?? german.get(key))?.value;
}

// ---- The sheet ---------------------------------------------------------------------------

function csvCell(text) {
  return /[;"\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** The CSV text of the review sheet of `language`. */
export function buildSheet(webDirectory, language) {
  const english = languageEntries(webDirectory, SOURCE_LANGUAGE);
  const german = languageEntries(webDirectory, GERMAN);
  const draft = languageEntries(webDirectory, language);
  const rows = [[...HEADERS, `Draft (${language})`, ...TAIL_HEADERS]];
  // English has no text for the server's errors and notes: the server's own English is the message.
  for (const key of new Set([...english.keys(), ...german.keys()])) {
    const own = draft.get(key);
    if (!own) throw new Error(`${language} lacks ${key}`);
    const source = english.get(key)?.value ?? NO_ENGLISH_TEXT;
    rows.push([key, whereShown(key), placeholdersOf(referenceText(english, german, key)).join(" "), source, german.get(key)?.value ?? "", own.value, "", ""]);
  }
  const lines = rows.map((row) => row.map(csvCell).join(DELIMITER));
  return BYTE_ORDER_MARK + lines.join("\r\n") + "\r\n";
}

/** Splits CSV text into rows of cells; the delimiter is the one the header line uses. */
export function parseCsv(text) {
  const body = text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text;
  const headerLine = body.split(/\r?\n/, 1)[0];
  const delimiter = [DELIMITER, ",", "\t"].reduce((best, candidate) => (headerLine.split(candidate).length > headerLine.split(best).length ? candidate : best));
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < body.length; index++) {
    const character = body[index];
    if (quoted) {
      if (character !== '"') cell += character;
      else if (body[index + 1] === '"') (cell += '"'), index++;
      else quoted = false;
    } else if (character === '"') quoted = true;
    else if (character === delimiter) (row.push(cell), (cell = ""));
    else if (character === "\n" || character === "\r") {
      if (character === "\r" && body[index + 1] === "\n") index++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += character;
  }
  if (cell !== "" || row.length) rows.push([...row, cell]);
  return rows.filter((cells) => cells.some((value) => value !== ""));
}

// ---- Back: corrections into the files ----------------------------------------------------

/** The corrections of a returned sheet: `{ language, corrections: [{ key, text }] }`. */
export function readCorrections(csv) {
  // UTF-16 (Excel's "Unicode text") read as UTF-8 is full of NUL characters.
  if (csv.includes("\0")) throw new Error(`the sheet is not saved as UTF-8: ${SAVE_AS_UTF8}`);
  const [header, ...rows] = parseCsv(csv);
  const draftColumn = header.findIndex((name) => /^Draft \(\w+\)$/.test(name));
  const correctionColumn = header.indexOf("Correction");
  if (draftColumn < 0 || correctionColumn < 0 || header[0] !== "Key") throw new Error("this is not a review sheet of this tool: the columns Key, Draft (xx) and Correction are missing");
  const language = header[draftColumn].slice(7, -1);
  const corrections = rows
    .filter((cells) => (cells[correctionColumn] ?? "").trim() !== "")
    .map((cells) => ({ key: cells[0], draft: cells[draftColumn], text: cells[correctionColumn].trim() }));
  return { language, corrections };
}

/**
 * Writes the corrections of the sheet into the language files and returns how many texts changed.
 * Nothing is written when any correction is refused: an unknown key, a key corrected twice,
 * letters lost to another encoding, or a placeholder dropped or added against the English text.
 */
export function applySheet(webDirectory, csv) {
  const { language, corrections } = readCorrections(csv);
  if (language === SOURCE_LANGUAGE || language === GERMAN) throw new Error(`the sheet is for ${language}, which is not a draft language`);
  const entries = languageEntries(webDirectory, language);
  const english = languageEntries(webDirectory, SOURCE_LANGUAGE);
  const german = languageEntries(webDirectory, GERMAN);
  const corrected = new Set();
  const refused = [];
  const changes = [];
  for (const { key, text } of corrections) {
    const entry = entries.get(key);
    if (!entry) {
      refused.push(`${key}: no such key in the ${language} files`);
      continue;
    }
    // Two changes of one string would be spliced with stale positions and break the file.
    if (corrected.has(key)) {
      refused.push(`${key}: corrected in more than one row`);
      continue;
    }
    corrected.add(key);
    const kept = placeholdersOf(referenceText(english, german, key) ?? entry.value).join(" ");
    const given = placeholdersOf(text).join(" ");
    if (text.includes(REPLACEMENT_CHARACTER)) refused.push(`${key}: the correction has unreadable letters; ${SAVE_AS_UTF8}`);
    else if (given !== kept) refused.push(`${key}: placeholders ${kept || "(none)"} must stay as they are, the correction has ${given || "(none)"}`);
    else if (text !== entry.value) changes.push({ ...entry, text });
  }
  if (refused.length) throw new Error(`nothing written; refused:\n${refused.join("\n")}`);
  for (const file of new Set(changes.map((change) => change.file))) {
    let source = readFileSync(file, "utf8");
    // From the end of the file, so the positions of the earlier strings stay true.
    for (const { start, end, text } of changes.filter((change) => change.file === file).sort((a, b) => b.start - a.start)) {
      source = source.slice(0, start) + JSON.stringify(text) + source.slice(end);
    }
    writeFileSync(file, source);
  }
  return changes.length;
}

// ---- Command line ------------------------------------------------------------------------

function main(argumentsList) {
  const take = (flag) => {
    const index = argumentsList.indexOf(flag);
    return index < 0 ? undefined : argumentsList.splice(index, 2)[1];
  };
  const applyFile = take("--apply");
  const out = take("--out");
  const webDirectory = take("--web") ?? DEFAULT_WEB_DIRECTORY;
  try {
    if (applyFile) {
      const count = applySheet(webDirectory, readFileSync(applyFile, "utf8"));
      console.log(`${count} texts changed. Run the tests (node --test tests/web/*.test.js) and read git diff.`);
      return;
    }
    const [language] = argumentsList;
    if (!language) throw new Error("usage: review-sheet.mjs <language> [--out file.csv]  |  review-sheet.mjs --apply file.csv");
    const file = out ?? `review-${language}.csv`;
    writeFileSync(file, buildSheet(webDirectory, language));
    console.log(`${file} written`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
