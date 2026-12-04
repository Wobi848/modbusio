import { assert, noSidewaysScroll, open, SIM_PORT } from "./helpers.mjs";

const METER = `tcp:127.0.0.2:${SIM_PORT}/1`;
const SERIAL = `rtu-tcp:127.0.0.4:${SIM_PORT}/5`;
const AWAY = `tcp:127.0.0.3:${SIM_PORT}/9`;

const areaText = (page, area) => page.textContent(`.map-area[data-area=${area}]`);

export default {
  name: "map the device: the ranges of all four areas, a range opened in Registers, asked first on a serial line, stopped",
  async setup(api) {
    await api("devices/add", "POST", { key: METER, name: "Meter" });
    await api("devices/add", "POST", { key: SERIAL, name: "Room controller" });
    await api("devices/add", "POST", { key: AWAY, name: "Nobody" });
  },
  async run({ page, base }) {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, base, { area: "explorer" });
    await page.selectOption("#explore-key", METER);
    // a direct TCP device is mapped at once
    await page.click("[data-act=map-device]");
    await page.waitForSelector("[data-strip=map]:has-text('Map done')", { timeout: 30000 });
    assert.match(await page.textContent(".device-map h3"), /Map of Meter/);
    assert.match(await areaText(page, "holding_register"), /HR 100–101.*HR 1000–1063/s);
    assert.match(await areaText(page, "input_register"), /IR 0–15.*IR 20–21.*IR 5000–5049/s);
    assert.match(await areaText(page, "coil"), /coil 0–7/);
    assert.match(await areaText(page, "discrete_input"), /DI 0–3.*DI 100–103/s);
    assert.match(await page.textContent("[data-strip=map]"), /Ranges found: 8/);
    await noSidewaysScroll(page);
    // Open in Registers explores that range
    await page.click(".map-ranges li:has-text('HR 1000–1063') [data-act=open-range]");
    await page.waitForSelector(".row.registers[data-address='1063']");
    assert.equal(await page.inputValue("#explore-area"), "holding_register");
    assert.equal(await page.inputValue("#explore-start"), "1000");
    assert.equal(await page.inputValue("#explore-count"), "64");
    assert.match(await page.textContent(".strips"), /64 addresses with data, 0 without/);
    await page.click("[data-act=close-map]");
    assert.equal(await page.$(".device-map"), null, "Close map takes the map away");

    // a unit the gateway does not reach ends the map at once, said in red
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.selectOption("#explore-key", AWAY);
    await page.click("[data-act=map-device]");
    await page.waitForSelector("[data-strip=map].err:has-text('The map ended early')", { timeout: 15000 });
    await page.click("[data-act=close-map]");

    // on a serial line it asks first, with the estimate; Cancel starts nothing
    let started = 0;
    page.on("request", (request) => { if (request.url().endsWith("/api/map") && request.method() === "POST" && !request.postDataJSON().check) started += 1; });
    await page.selectOption("#explore-key", SERIAL);
    await page.click("[data-act=map-device]");
    await page.waitForSelector(".map-ask .ask:has-text('Map the device over this line?')");
    assert.match(await page.textContent(".map-ask"), /at least \d+ min: \d+ read requests or more at \d+ ms each/);
    await page.click(".map-ask [data-act=cancel-ask]");
    assert.equal(await page.$(".map-ask"), null);
    assert.equal(started, 0, "nothing sent after Cancel");
    await page.click("[data-act=map-device]");
    await page.click(".map-ask [data-act=map-start]");
    await page.waitForSelector("[data-strip=map]:has-text('Mapping')");
    assert.ok(await page.isDisabled("[data-act=map-device]"), "one map at a time");
    // loaded again, the page shows the map still running
    await open(page, base, { area: "explorer" });
    await page.waitForSelector("[data-strip=map]:has-text('Mapping')");
    assert.match(await page.textContent(".device-map h3"), /Map of Room controller/);
    // a report that does not come is said, and asked again
    let failed = 0;
    await page.route("**/api/map", (route) => {
      if (route.request().method() !== "GET" || failed >= 1) return route.continue();
      failed += 1;
      return route.abort();
    });
    await page.waitForSelector("[data-strip=map].err:has-text('No report from modbusio')");
    await page.waitForSelector("[data-strip=map].info:has-text('Mapping')", { timeout: 10000 });
    await page.unroute("**/api/map");
    await page.click("[data-act=stop-map]");
    await page.waitForSelector(".toast:has-text('The map stops after the request under way')");
    await page.waitForSelector("[data-strip=map]:has-text('Map stopped')", { timeout: 15000 });
    assert.equal(started, 1);
    assert.ok(await page.isEnabled("[data-act=map-device]"));
    assert.deepEqual(errors, [], "no errors in the page");
  },
};
