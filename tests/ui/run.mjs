// Browser tests of the interface: the simulated meter and gateway on loopback addresses, the
// simulated RS-485 line on a pseudo-terminal (Linux), per test a fresh modbusio with its own data
// folder. Copied from bacnetio and adapted.
//
//   cargo build --all-targets && node tests/ui/run.mjs     all tests
//   node tests/ui/run.mjs layout                           only tests with "layout" in their name
//
// Needs Playwright (`npm i -D playwright && npx playwright install chromium`) or the path to an
// existing package in PLAYWRIGHT. Other browser: MODBUSIO_TEST_BROWSER=firefox or webkit.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { engine, here, loadBrowserType, requireBuilds, startServer, startSimulators } from "./harness.mjs";

const browserType = loadBrowserType();
requireBuilds();

const filter = process.argv[2] || "";
const tests = [];
for (const file of fs.readdirSync(here).filter((name) => name.endsWith(".test.mjs")).sort()) {
  const module = await import(path.join(here, file));
  tests.push({ file, ...module.default });
}

const simulators = await startSimulators();

const browser = await browserType.launch();
let failed = 0;
let port = Number(process.env.MODBUSIO_TEST_PORT) || 18500;
for (const test of tests.filter((candidate) => candidate.name.includes(filter) || candidate.file.includes(filter))) {
  const server = await startServer(port++, simulators.terminals);
  const context = await browser.newContext({ viewport: { width: 1500, height: 900 }, acceptDownloads: true, locale: "en-US" });
  // the look for a new version would go to GitHub: tests stay offline, with nothing newer
  await context.route("**/api/update", (route) => route.fulfill({ json: { current: "0.1.0", latest: null, newer: false } }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => {
    // WebKit reports requests aborted by a reload as errors, even when they are caught
    if (engine === "webkit" && /due to access control checks|Load failed/.test(`${error.message}`)) return;
    errors.push(error.stack || error.message);
  });
  // confirmations stand at the button; a browser window (alert/confirm/prompt) is an error
  page.on("dialog", (dialog) => {
    errors.push(`browser dialog: ${dialog.message()}`);
    dialog.dismiss();
  });
  const started = Date.now();
  try {
    if (test.setup) await test.setup(server.api);
    await test.run({ page, api: server.api, base: server.base, context, restart: server.restart });
    if (errors.length) throw new Error(`errors in the browser: ${errors.join(" | ")}`);
    console.log(`✓ ${test.name} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  } catch (error) {
    failed++;
    console.log(`✗ ${test.name}\n    ${String(error.stack || error).split("\n").slice(0, 30).join("\n    ")}`);
    await page.screenshot({ path: path.join(os.tmpdir(), `modbusio-ui-${test.file}.png`) }).catch(() => {});
  } finally {
    await context.close();
    server.stop();
  }
}
await browser.close();
simulators.stop();
console.log(failed ? `${failed} failed` : "all tests passed");
process.exit(failed ? 1 : 0);
