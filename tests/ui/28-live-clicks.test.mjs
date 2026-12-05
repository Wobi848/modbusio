import net from "node:net";
import { assert, chooseDevice, driveWithProfile, open, SIM_PORT } from "./helpers.mjs";

// Every view that is drawn anew without being asked (a timer, something new from the server) keeps
// a click whose mouse button stays down across such a redraw (drawWhenReleased, web/store.js). Each
// click starts right after a redraw and is held longer than the time to the next one, so a redraw
// that does not wait replaces the button under the pointer and the click is lost.

const METER = `tcp:127.0.0.2:${SIM_PORT}/1`;
const SERIAL_MAP = `rtu-tcp:127.0.0.4:${SIM_PORT}/5`;
const AWAY = [6, 7, 8, 9].map((unit) => `tcp:127.0.0.3:${SIM_PORT}/${unit}`);

/**
 * Clicks `selector` with the button held for `held` ms, pressed `later` ms after a redraw. `later`
 * is for redraws further apart than a press may hold them back (HOLD_MOST_MS, 5 s).
 */
async function clickAcrossRedraw(page, selector, { held, later = 0 }) {
  const before = await page.waitForSelector(selector);
  await page.waitForFunction((element) => !element.isConnected, before, { timeout: 15000 });
  if (later) await page.waitForTimeout(later);
  await page.click(selector, { delay: held, timeout: 5000 });
}

/** The navigation's *Devices*: the list of all devices, whatever was open. */
const showDeviceList = (page) => page.click("#side [data-act=select-device][data-key='']");

/** Once a second's tick, every second one: longer than the two seconds between the redraws. */
const TICK = { held: 2500 };
/** Once a tick, or a poll or round of less than a second. */
const POLL = { held: 1500 };
/** Redraws four to six seconds apart (a sample every five, asked for every two; the adapters every
 * five): down before the earliest, up after the latest, and still shorter than HOLD_MOST_MS. */
const SLOW = { held: 3500, later: 3000 };

/** Runs `work` while `again` is called every 300 ms, for views that draw only what is new. */
async function whileRepeating(again, work) {
  let going = true;
  const loop = (async () => {
    while (going) {
      await again();
      await new Promise((done) => setTimeout(done, 300));
    }
  })();
  try {
    await work();
  } finally {
    going = false;
    await loop;
  }
}

async function livePoints(page) {
  await chooseDevice(page, "Drive");
  await page.click("#next");
  await page.click("#more-menu");
  await page.click("[data-act=toggle-live]");
  // the menu stays open over the list
  await page.keyboard.press("Escape");
  await clickAcrossRedraw(page, ".row.mpoints:has-text('Set frequency')", TICK);
  await page.waitForSelector(".point-detail:has-text('Set frequency')", { timeout: 3000 });
  await clickAcrossRedraw(page, ".point-detail [data-act=toggle-watch]", TICK);
  await page.waitForSelector("[data-act=toggle-watch][aria-pressed=true]", { timeout: 3000 });
  await page.click("#more-menu");
  await clickAcrossRedraw(page, "[data-act=toggle-live]", TICK);
  await page.waitForSelector("[data-act=toggle-live][aria-pressed=false]", { state: "attached", timeout: 3000 });
}

/** The watch list is kept in the browser; set here, so this view does not hang on the one before. */
async function watchList(page, key) {
  await page.evaluate((watched) => {
    const memory = JSON.parse(localStorage.getItem("modbusio.memory") ?? "{}");
    localStorage.setItem("modbusio.memory", JSON.stringify({ ...memory, watch: [watched] }));
  }, { key, point: "Set frequency" });
  await page.reload();
  await page.keyboard.press("4");
  await clickAcrossRedraw(page, ".row.mwatch:has-text('Set frequency') [data-act=unwatch]", TICK);
  await page.waitForSelector(".row.mwatch:has-text('Set frequency')", { state: "detached", timeout: 3000 });
}

async function recording(page, api, key) {
  for (const point of ["Set frequency", "Output frequency"]) await api("recording/add", "POST", { key, point });
  await api("recording/start", "POST", { interval: 5 });
  await page.reload();
  await page.keyboard.press("5");
  await clickAcrossRedraw(page, ".row.mrecord:has-text('Set frequency') [data-act=record-remove]", SLOW);
  await page.waitForSelector(".row.mrecord:has-text('Set frequency')", { state: "detached", timeout: 3000 });
  await api("recording/stop", "POST", {});
}

async function ownTraffic(page, api, key) {
  await page.keyboard.press("9");
  await whileRepeating(() => api("devices/read", "POST", { key }),
    () => clickAcrossRedraw(page, "[data-act=traffic-reset]", POLL));
  await page.waitForSelector(".toast:has-text('cleared')", { timeout: 3000 });
}

async function capture(page, api) {
  await api("capture/start", "POST", {});
  await page.reload();
  await page.keyboard.press("9");
  await clickAcrossRedraw(page, ".card [data-act=capture-stop]", TICK);
  await page.waitForSelector("[data-act=capture-start]", { timeout: 3000 });
}

/** The device list is drawn again whenever AI access has something new: here at every poll. */
async function aiAccess(page) {
  let polls = 0;
  await page.route("**/api/ai-access", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const answer = await (await route.fetch()).json();
    polls += 1;
    await route.fulfill({ json: { ...answer, on: true, polls } });
  });
  await page.reload();
  await showDeviceList(page);
  await clickAcrossRedraw(page, ".row.mdevices:has-text('Drive')", POLL);
  await page.waitForSelector("h1:has-text('Drive')", { timeout: 3000 });
  await page.unrouteAll({ behavior: "wait" });
}

/** The search settings' list of adapters, changed at every reading. */
async function searchSettings(page) {
  let readings = 0;
  await page.route("**/api/adapters", async (route) => {
    const adapters = await (await route.fetch()).json();
    readings += 1;
    await route.fulfill({ json: adapters.map((adapter) => ({ ...adapter, description: `reading ${readings}` })) });
  });
  await page.click("#search-settings");
  await clickAcrossRedraw(page, ".modal .acts [data-act=close-menu]", SLOW);
  await page.waitForSelector(".modal", { state: "detached", timeout: 3000 });
  await page.unrouteAll({ behavior: "wait" });
}

async function readingAll(page, api) {
  for (const key of AWAY) {
    await api("devices/add", "POST", { key, name: `Away ${key.at(-1)}` });
  }
  const drive = (await api("site")).devices.find((device) => device.name === "Drive");
  for (const key of AWAY) await api("devices/update", "POST", { key, profile: drive.profile });
  // slow enough for a redraw after each device to be seen
  await page.route("**/api/devices/read", async (route) => {
    await new Promise((done) => setTimeout(done, 700));
    await route.fulfill({ json: { points: [{ name: "Set frequency", area: "holding_register", address: 1, reading: { error: "timeout" } }], notes: [] } });
  });
  await page.reload();
  await page.keyboard.press("7");
  await page.click("[data-act=read-all]");
  await clickAcrossRedraw(page, ".row.mproblems[role=option] >> nth=0", POLL);
  await page.waitForSelector("h1:has-text('Problems')", { state: "detached", timeout: 3000 });
  await page.unrouteAll({ behavior: "wait" });
}

async function readingAgain(page, api) {
  await api("devices/add", "POST", { key: METER, name: "Meter" });
  await page.reload();
  await page.keyboard.press("2");
  await page.selectOption("#explore-key", METER);
  await page.fill("#explore-start", "1000");
  await page.fill("#explore-count", "8");
  await page.click("[data-act=explore]");
  await page.waitForSelector(".row.registers[data-address='1000']");
  await page.selectOption("#explore-every", "0.5");
  await page.click("[data-act=read-again]");
  await clickAcrossRedraw(page, ".row.registers[data-address='1002']", POLL);
  await page.waitForSelector(".detail.open", { timeout: 3000 });
  await clickAcrossRedraw(page, "[data-act=stop-reading-again]", POLL);
  await page.waitForSelector("[data-act=read-again]", { timeout: 3000 });
}

async function map(page, api) {
  await api("devices/add", "POST", { key: SERIAL_MAP, name: "Room controller" });
  await api("map", "POST", { key: SERIAL_MAP });
  await page.reload();
  await clickAcrossRedraw(page, "[data-act=stop-map]", POLL);
  await page.waitForSelector(".toast:has-text('The map stops')", { timeout: 3000 });
}

/** A search behind a gateway of the test's own that answers nothing, so it takes minutes. Not the
 * simulated serial line: the other tests share it. */
async function search(page, api) {
  const connections = new Set();
  const silent = net.createServer((socket) => connections.add(socket.on("error", () => {})));
  await new Promise((listening) => silent.listen(0, "127.0.0.1", listening));
  try {
    await api("scan/units", "POST", { endpoint: `tcp:127.0.0.1:${silent.address().port}`, timeout_ms: 500 });
    await page.reload();
    await page.keyboard.press("1");
    await showDeviceList(page);
    await clickAcrossRedraw(page, ".row.mdevices:has-text('Drive')", POLL);
    await page.waitForSelector("h1:has-text('Drive')", { timeout: 3000 });
    await clickAcrossRedraw(page, ".status [data-act=stop-search]", POLL);
    await page.waitForSelector("[data-act=stop-search]", { state: "detached", timeout: 10000 });
  } finally {
    for (const socket of connections) socket.destroy();
    silent.close();
  }
}

export default {
  name: "live views: a click held across a redraw arrives",
  async setup(api) {
    await driveWithProfile(api);
  },
  async run({ page, base, api }) {
    await open(page, base);
    const key = (await api("site")).devices[0].key;
    const views = [
      ["live points", () => livePoints(page)],
      ["watch list", () => watchList(page, key)],
      ["recording", () => recording(page, api, key)],
      ["own traffic", () => ownTraffic(page, api, key)],
      ["capture", () => capture(page, api)],
      ["device list with AI access", () => aiAccess(page)],
      ["search settings", () => searchSettings(page)],
      ["reading all devices", () => readingAll(page, api)],
      ["reading registers again", () => readingAgain(page, api)],
      ["map progress", () => map(page, api)],
      ["search progress", () => search(page, api)],
    ];
    const lost = [];
    for (const [name, view] of views) {
      try {
        await view();
      } catch (error) {
        lost.push(`${name}: ${String(error.message).split("\n")[0]}`);
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await page.reload();
      }
    }
    assert.deepEqual(lost, [], "views that lost a click");
  },
};
