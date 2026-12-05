// The review sheet of a draft language and the way back: a round trip on a temporary copy of the
// language files, the placeholder check, and the layout of the CSV.

import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const { applySheet, buildSheet, parseCsv, placeholdersOf, scanStrings } = await import("../../tools/review-sheet.mjs");

const repositoryWeb = fileURLToPath(new URL("../../web", import.meta.url));

/** A copy of the language and help files that a test may change. */
function temporaryWeb() {
  const directory = mkdtempSync(join(tmpdir(), "review-sheet-"));
  for (const folder of ["lang", "help"]) cpSync(join(repositoryWeb, folder), join(directory, folder), { recursive: true });
  return directory;
}

/** The sheet with `correction` entered for `key`. */
function sheetWith(directory, language, corrections) {
  const rows = parseCsv(buildSheet(directory, language));
  const column = rows[0].indexOf("Correction");
  for (const row of rows.slice(1)) if (row[0] in corrections) row[column] = corrections[row[0]];
  const cell = (text) => `"${text.replaceAll('"', '""')}"`;
  return rows.map((row) => row.map(cell).join(";")).join("\r\n");
}

test("the sheet has a byte order mark, semicolons and a row for every English key", async () => {
  const csv = buildSheet(repositoryWeb, "fr");
  assert.ok(csv.startsWith("﻿Key;Where shown;Keep;English;German;Draft (fr);Correction;Comment"));
  const english = (await import("../../web/lang/en.js")).default;
  const keys = parseCsv(csv).slice(1).map((row) => row[0]);
  for (const key of Object.keys(english.texts)) assert.ok(keys.includes(key), key);
  assert.ok(keys.includes("errors:locked") && keys.includes("codes:timeout"));
  assert.ok(keys.includes("help:find.title") && keys.includes("help:find.steps.0"));
  assert.equal(keys.length, new Set(keys).size);
});

test("every row says where it is shown and marks its placeholders", () => {
  const rows = parseCsv(buildSheet(repositoryWeb, "it")).slice(1);
  for (const row of rows) assert.ok(row[1], `${row[0]} has no place`);
  const withPlaceholder = rows.find((row) => row[0] === "write.title");
  assert.equal(withPlaceholder[2], "{point}");
  assert.match(withPlaceholder[1], /Writing dialogs/);
  assert.equal(rows.find((row) => row[0] === "help:find.steps.1")[2].includes("{btn:side.search}"), true);
});

test("texts with quotes, semicolons and line breaks survive the CSV", () => {
  const rows = parseCsv('﻿Key;Text\r\na;"x; ""y""\nz"\r\nb;plain\r\n');
  assert.deepEqual(rows, [["Key", "Text"], ["a", 'x; "y"\nz'], ["b", "plain"]]);
  assert.deepEqual(parseCsv("Key,Text\na,b"), [["Key", "Text"], ["a", "b"]]);
});

test("a returned sheet changes only the corrected texts, keeping the layout of the file", () => {
  const directory = temporaryWeb();
  try {
    const before = readFileSync(join(directory, "lang", "fr.js"), "utf8");
    const helpBefore = readFileSync(join(directory, "help", "fr.js"), "utf8");
    const csv = sheetWith(directory, "fr", {
      cancel: 'Abandonner "vraiment"',
      "write.title": "Valeur pour {point}",
      "codes:timeout": "sans réponse",
      "help:find.steps.0": "Reliez l’ordinateur à l’installation.",
    });
    assert.equal(applySheet(directory, csv), 4);
    const after = readFileSync(join(directory, "lang", "fr.js"), "utf8");
    assert.ok(after.includes('cancel: "Abandonner \\"vraiment\\""'));
    assert.ok(after.includes('"write.title": "Valeur pour {point}"'));
    assert.ok(after.includes('timeout: "sans réponse"'));
    assert.ok(readFileSync(join(directory, "help", "fr.js"), "utf8").includes('"Reliez l’ordinateur à l’installation."'));
    assert.notEqual(readFileSync(join(directory, "help", "fr.js"), "utf8"), helpBefore);
    // the files are still valid and keep their keys
    const keys = (text) => scanStrings(text).map((entry) => entry.path.join("."));
    assert.deepEqual(keys(after), keys(before));
    assert.equal(new Set(scanStrings(after).map((entry) => entry.path.join("."))).size, keys(after).length);
    // a second round with the corrected files changes nothing more
    assert.equal(applySheet(directory, sheetWith(directory, "fr", { cancel: 'Abandonner "vraiment"' })), 0);
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("a correction that drops or adds a placeholder is refused with its key, and nothing is written", () => {
  const directory = temporaryWeb();
  try {
    const before = readFileSync(join(directory, "lang", "es.js"), "utf8");
    const csv = sheetWith(directory, "es", {
      cancel: "Anular",
      "write.title": "Nuevo valor",
      "write.range": "de {min} a {max} {extra}",
      "help:find.steps.1": "Abra el volumen.",
      "no.such.key": "x",
    });
    assert.throws(
      () => applySheet(directory, csv),
      (error) => /write\.title/.test(error.message) && /write\.range/.test(error.message) && /help:find\.steps\.1/.test(error.message) && !/cancel/.test(error.message),
    );
    assert.equal(readFileSync(join(directory, "lang", "es.js"), "utf8"), before);
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("a key corrected in two rows is refused with its name, and nothing is written", () => {
  const directory = temporaryWeb();
  try {
    const before = readFileSync(join(directory, "lang", "fr.js"), "utf8");
    const csv = sheetWith(directory, "fr", { cancel: "Abandonner" });
    const row = csv.split("\r\n").find((line) => line.startsWith('"cancel";'));
    assert.throws(() => applySheet(directory, `${csv}\r\n${row}`), /cancel: corrected in more than one row/);
    assert.equal(readFileSync(join(directory, "lang", "fr.js"), "utf8"), before);
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("a sheet saved in another encoding than UTF-8 is refused with the way to save it", () => {
  const directory = temporaryWeb();
  try {
    const before = readFileSync(join(directory, "lang", "fr.js"), "utf8");
    const csv = sheetWith(directory, "fr", { cancel: "Arrêter" });
    // Excel's plain "CSV" writes cp1252 (latin1 for these letters), "Unicode text" writes UTF-16.
    const asRead = (text, encoding) => Buffer.from(text, encoding).toString("utf8");
    const cp1252 = asRead(csv.replace(/[^\x00-\xff]/g, "?"), "latin1");
    assert.throws(() => applySheet(directory, cp1252), (error) => /cancel/.test(error.message) && /CSV UTF-8/.test(error.message));
    const utf16 = asRead(`\ufeff${csv.replaceAll(";", "\t")}`, "utf16le");
    assert.throws(() => applySheet(directory, utf16), /CSV UTF-8/);
    assert.equal(readFileSync(join(directory, "lang", "fr.js"), "utf8"), before);
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("placeholders of a correction are held against English, so it can repair a draft", () => {
  const directory = temporaryWeb();
  try {
    const file = join(directory, "lang", "fr.js");
    const source = readFileSync(file, "utf8");
    const title = scanStrings(source).find((entry) => entry.path.join(".") === "texts.write.title");
    writeFileSync(file, `${source.slice(0, title.start)}"Valeur"${source.slice(title.end)}`);
    assert.throws(() => applySheet(directory, sheetWith(directory, "fr", { "write.title": "Valeur neuve" })), /write\.title/);
    assert.equal(applySheet(directory, sheetWith(directory, "fr", { "write.title": "Valeur pour {point}" })), 1);
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("a sheet of English or German, or no sheet at all, is refused", () => {
  const directory = temporaryWeb();
  try {
    assert.throws(() => applySheet(directory, "a;b\r\n1;2\r\n"), /not a review sheet/);
    const german = buildSheet(directory, "de");
    assert.throws(() => applySheet(directory, german), /not a draft language/);
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("placeholders are compared by what they are, not where they stand", () => {
  assert.deepEqual(placeholdersOf("{b} a {a} $1 {btn:x.y}"), ["$1", "{a}", "{b}", "{btn:x.y}"].sort());
  assert.deepEqual(placeholdersOf("plain {not closed"), []);
});
