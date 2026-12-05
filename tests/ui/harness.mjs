// What the browser tests and the screenshot script share: Playwright, the simulators on loopback
// addresses and on pseudo-terminals, and a modbusio with its own data folder. Copied from bacnetio
// and adapted.

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SIM_PORT, SIMULATORS } from "./helpers.mjs";

export const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const exe = process.platform === "win32" ? ".exe" : "";
const bin = path.join(root, `target/debug/modbusio${exe}`);
const require = createRequire(import.meta.url);
export const engine = process.env.MODBUSIO_TEST_BROWSER || "chromium";

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The browser type of Playwright (`npm i -D playwright`, or PLAYWRIGHT=<path/to/node_modules/playwright>). */
export function loadBrowserType() {
  let browserType;
  try {
    browserType = require(process.env.PLAYWRIGHT || "playwright")[engine];
  } catch {
    console.error("Playwright is missing: npm i -D playwright, or PLAYWRIGHT=<path/to/node_modules/playwright>");
    process.exit(2);
  }
  if (!browserType) {
    console.error(`Unknown browser "${engine}": chromium, firefox or webkit`);
    process.exit(2);
  }
  return browserType;
}

/** Stops with a hint when modbusio or a simulator is not built. */
export function requireBuilds() {
  for (const file of [bin, ...SIMULATORS.map(([example]) => path.join(root, `target/debug/examples/${example}${exe}`))]) {
    if (!fs.existsSync(file)) {
      console.error(`${file} is missing: run cargo build --all-targets first`);
      process.exit(2);
    }
  }
}

/**
 * A simulator on a pseudo-terminal (Linux only), with the terminal's name it prints. modbusio lists
 * the terminals as serial ports, through MODBUSIO_TEST_SERIAL.
 */
async function startOnTerminal(example, args) {
  if (process.platform !== "linux") return { started: null, terminal: null };
  const started = spawn(path.join(root, `target/debug/examples/${example}`), args, { stdio: ["ignore", "pipe", "inherit"] });
  const terminal = await new Promise((found) => {
    let printed = "";
    started.stdout.on("data", (chunk) => {
      printed += chunk;
      const name = printed.match(/^(\/dev\/\S+)$/m);
      if (name) found(name[1]);
    });
    started.once("exit", () => found(null));
  });
  return { started, terminal };
}

/**
 * All simulators: the meter and the gateways on loopback addresses, the line with its devices, the
 * trunk with its own master (for the bus analyser) and devices with settings of their own (for
 * finding devices at other settings). `terminals` is for MODBUSIO_TEST_SERIAL of modbusio.
 */
export async function startSimulators() {
  const tcp = SIMULATORS.map(([example, address, ...rest]) =>
    spawn(path.join(root, `target/debug/examples/${example}${exe}`), [address, String(SIM_PORT), ...rest], { stdio: "ignore" }));
  const line = await startOnTerminal("simulated_rtu", []);
  const trunk = await startOnTerminal("simulated_trunk", ["--cycle-ms", "1000"]);
  const settings = await startOnTerminal("simulated_rtu", ["--settings"]);
  if (line.terminal) process.env.MODBUSIO_TEST_SERIAL = line.terminal;
  if (trunk.terminal) process.env.MODBUSIO_TEST_TRUNK = trunk.terminal;
  if (settings.terminal) process.env.MODBUSIO_TEST_SETTINGS = settings.terminal;
  const terminals = [line.terminal, trunk.terminal, settings.terminal].filter(Boolean).join(",");
  return {
    terminals,
    stop() {
      for (const simulator of [...tcp, line.started, trunk.started, settings.started]) simulator?.kill();
    },
  };
}

/** Starts modbusio on `port` with the data folder `dir` and waits until its API answers. */
async function launch(port, dir, terminals) {
  const started = spawn(bin, ["--web-port", String(port), "--no-browser", "--data-dir", dir, "--test-loopback"], {
    stdio: "ignore",
    env: { ...process.env, MODBUSIO_TEST_SERIAL: terminals },
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      await fetch(`http://127.0.0.1:${port}/api/info`);
      break;
    } catch {
      await sleep(100);
    }
  }
  return started;
}

/** A modbusio with an empty data folder; `restart` keeps the folder, as after closing the program. */
export async function startServer(port, terminals) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "modbusio-ui-"));
  let running = await launch(port, dir, terminals);
  const base = `http://127.0.0.1:${port}`;
  const api = async (route, method = "GET", body) => {
    const response = await fetch(`${base}/api/${route}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(`${method} ${route}: ${data?.error || response.status}`);
    return data;
  };
  return {
    base,
    api,
    async restart() {
      running.kill();
      await new Promise((done) => running.once("exit", done));
      running = await launch(port, dir, terminals);
    },
    stop() {
      running.kill();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
