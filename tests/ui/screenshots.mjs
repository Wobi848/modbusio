// The pictures of README.md in docs/screenshots/: a device's points with the chosen point's details,
// and the device list with a device's data, at 1440 px, light and dark, taken against the
// simulators only. A maintainer reruns it before each release:
//
//   cargo build --all-targets && node tests/ui/screenshots.mjs        (see tests/ui/README.md)
//
// Needs Playwright as run.mjs does. Run it in a network of its own on Linux, so no simulator started
// for a demo answers too: unshare -Urn bash -c 'ip link set lo up; node tests/ui/screenshots.mjs'.

import path from "node:path";
import { execFileSync } from "node:child_process";
import { here, loadBrowserType, requireBuilds, startServer, startSimulators } from "./harness.mjs";
import { open, SIM_PORT } from "./helpers.mjs";

const OUTPUT = path.resolve(here, "../../docs/screenshots");
const WIDTH = 1440;
const HEIGHT = 820;
const PORT = Number(process.env.MODBUSIO_TEST_PORT) || 18900;

const METER = `tcp:127.0.0.2:${SIM_PORT}/1`;
const HEAT = `tcp:127.0.0.3:${SIM_PORT}/1`;
const DRIVE = `tcp:127.0.0.3:${SIM_PORT}/2`;
const ROOM = `tcp:127.0.0.3:${SIM_PORT}/5`;

const input = (name, group, address, type, unit, extra = {}) => ({ name, group, area: "input_register", address, type, factor: 1, unit, ...extra });
const holding = (name, group, address, type, unit, extra = {}) => ({ name, group, area: "holding_register", address, type, factor: 1, unit, ...extra });

const PROFILES = {
  [METER]: ["EM-340", "ABCD", [
    input("Voltage L1", "Voltage", 0, "f32", "V", { decimals: 1 }),
    input("Voltage L2", "Voltage", 2, "f32", "V", { decimals: 1 }),
    input("Voltage L3", "Voltage", 4, "f32", "V", { decimals: 1 }),
    input("Current L1", "Current", 6, "f32", "A", { decimals: 2 }),
    input("Current L2", "Current", 8, "f32", "A", { decimals: 2 }),
    input("Current L3", "Current", 10, "f32", "A", { decimals: 2 }),
    input("Active power", "Power and energy", 12, "f32", "kW", { decimals: 2 }),
    input("Frequency", "Power and energy", 14, "f32", "Hz", { decimals: 2 }),
    input("Active energy", "Power and energy", 20, "u32", "kWh", { factor: 0.001 }),
  ]],
  [HEAT]: ["HM-50", "CDAB", [
    holding("Energy", "Heat", 0, "f32", "kWh", { decimals: 1 }),
    holding("Flow temperature", "Temperatures", 2, "f32", "°C", { decimals: 1 }),
    holding("Return temperature", "Temperatures", 4, "f32", "°C", { decimals: 1 }),
    holding("Flow rate", "Flow", 6, "f32", "m³/h", { decimals: 2 }),
    holding("Volume", "Flow", 8, "s16", "m³", { scale_register: 9 }),
    holding("Serial number", "Identification", 20, "text12", ""),
  ]],
  [DRIVE]: ["FU-7", "ABCD", [
    holding("Set frequency", "Control", 1, "u16", "Hz", { factor: 0.01, writable: true, min: 0, max: 50 }),
    holding("Output frequency", "State", 100, "u16", "Hz", { factor: 0.01 }),
    holding("Motor current", "State", 101, "u16", "A", { factor: 0.1 }),
    holding("DC bus voltage", "State", 102, "u16", "V", { factor: 0.1 }),
    holding("Fault code", "State", 103, "u16", ""),
  ]],
  [ROOM]: ["RC-10", "ABCD", [
    input("Room temperature", "Climate", 0, "s16", "°C", { factor: 0.1 }),
    input("Outdoor temperature", "Climate", 1, "s16", "°C", { factor: 0.1 }),
    input("Humidity", "Climate", 2, "u16", "%"),
    holding("Mode", "Control", 0, "u16", "", { writable: true, states: [[0, "off"], [1, "heating"], [2, "cooling"]] }),
    holding("Set point", "Control", 1, "s16", "°C", { factor: 0.1, writable: true, min: 10, max: 30 }),
  ]],
};

const NAMES = {
  [METER]: "Main meter, switchboard",
  [HEAT]: "Heat meter, boiler room",
  [DRIVE]: "Supply fan drive",
  [ROOM]: "Room controller, office 2.14",
};

/** A site of the four simulated devices, each with a profile and a name of its own; the meter says who it is. */
async function furnish(api) {
  for (const [key, [name, order, points]] of Object.entries(PROFILES)) {
    const profile = await api("profiles", "POST", { id: "", name, order, points });
    await api("devices/add", "POST", { key, name: NAMES[key] });
    await api("devices/update", "POST", { key, profile: profile.id });
  }
  await api("devices/identify", "POST", { key: METER });
}

/** Saves the page as a small PNG: the palette reduced where that costs the eye nothing. */
async function shoot(page, name, theme) {
  const file = path.join(OUTPUT, `${name}-${theme}.png`);
  await page.screenshot({ path: file });
  try {
    execFileSync("convert", [file, "-colors", "128", "-define", "png:compression-level=9", file]);
  } catch {
    console.warn(`ImageMagick's convert is missing: ${file} stays at full size`);
  }
  console.log(file);
}

const browserType = loadBrowserType();
requireBuilds();
const simulators = await startSimulators();
const server = await startServer(PORT, simulators.terminals);
const browser = await browserType.launch();
try {
  await furnish(server.api);
  for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, locale: "en-US", colorScheme: theme });
    // no look for a new version on GitHub
    await context.route("**/api/update", (route) => route.fulfill({ json: { current: "0.1.0", latest: null, newer: false } }));
    const page = await context.newPage();
    await open(page, server.base, { theme });
    // the device list, with the meter's data beside it, which was asked who it is
    await page.waitForSelector(".row.mdevices");
    await page.click(".row.mdevices:has-text('Main meter')", { modifiers: ["Control"] });
    await shoot(page, "devices", theme);
    // the heat meter's points, with a point chosen
    await page.keyboard.press("Escape");
    await page.click(`.tree .node:has-text("Heat meter")`);
    await page.click("#next");
    await page.waitForSelector(".row.mpoints:has-text('Energy')");
    await page.waitForFunction(() => !document.querySelector(".row.mpoints .value")?.textContent.match(/^\s*(–|…)?\s*$/));
    await page.click(".row.mpoints:has-text('Energy')");
    await page.waitForSelector(".detail.point-detail .big-value");
    await shoot(page, "points", theme);
    await context.close();
  }
} finally {
  await browser.close();
  server.stop();
  simulators.stop();
}
