import { assert, chooseDevice, noSidewaysScroll, open, SIM_PORT } from "./helpers.mjs";

const DRIVE = `tcp:127.0.0.3:${SIM_PORT}/2`;
const held = (page, address) => page.textContent(`.row.registers[data-address='${address}'] .num`);

async function chooseRamps(page) {
  await page.click(".row.registers[data-address='2']");
  await page.click(".row.registers[data-address='3']", { modifiers: ["Shift"] });
  await page.waitForSelector(".detail .dhead b:has-text('2 chosen')");
}

export default {
  name: "write several: raw values and a typed one at once, each address logged and put back",
  async setup(api) {
    await api("devices/add", "POST", { key: DRIVE, name: "Drive" });
  },
  async run({ page, base, api }) {
    await open(page, base);
    await chooseDevice(page, "Drive");
    await page.keyboard.press("2");
    await page.fill("#explore-start", "0");
    await page.fill("#explore-count", "4");
    await page.click(".explore-form [data-act=explore]");
    await page.waitForSelector(".row.registers[data-address='3']");
    // addresses with a gap between them are not written at once
    await page.click(".row.registers[data-address='0']");
    await page.click(".row.registers[data-address='2']", { modifiers: ["Control"] });
    await page.click("[data-act=ask-raw-write-many]");
    await page.waitForSelector(".toast:has-text('next to one another')");
    // the two ramps, 300 each: F2 asks as the button does, the unlock first
    await chooseRamps(page);
    await page.keyboard.press("F2");
    await page.waitForSelector(".ask:has-text('Unlock writing')");
    await assert.rejects(api("write-many", "POST", { key: DRIVE, area: "holding_register", address: 2, values: ["7", "9"], confirm_raw: true }), /locked/);
    await page.click("[data-act=unlock]");
    await page.waitForSelector("[data-write-many]");
    assert.deepEqual(await page.$$eval("[data-write-many]", (fields) => fields.map((field) => field.value)), ["300", "300"]);
    await page.fill("[data-write-many='0']", "7");
    await page.fill("[data-write-many='1']", "9");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".ask b:has-text('Write to these 2 addresses?')");
    assert.deepEqual(await page.$$eval(".write-many-list li", (lines) => lines.map((line) => line.textContent)), ["HR 2300 → 7", "HR 3300 → 9"]);
    if (process.env.MODBUSIO_SHOTS) await page.screenshot({ path: process.env.MODBUSIO_SHOTS + "/write-many-confirm.png" });
    // clicked twice in a row, before any answer: sent once (the journal below holds it once)
    await page.$eval("[data-act=raw-write-many]", (button) => { button.click(); button.click(); });
    await page.waitForSelector(".toast:has-text('2 values written')");
    await page.waitForSelector(".status .chip:has-text('2 changed by you')");
    assert.equal(await held(page, 2), "7");
    assert.equal(await held(page, 3), "9");

    // one typed value over both registers, in the word order chosen
    await chooseRamps(page);
    await page.click("[data-act=ask-raw-write-many]");
    await page.selectOption("#write-many-type", "u32");
    assert.equal(await page.textContent(".write-many-fields label"), "HR 2–3");
    await page.fill("[data-write-many='0']", "655370");
    await page.click("[data-act=raw-write-many-check]");
    await page.waitForSelector(".write-many-list li:has-text('= 655370')");
    assert.match(await page.textContent(".write-many-list li >> nth=0"), /HR 27 → 10/);
    await page.setViewportSize({ width: 390, height: 844 });
    await noSidewaysScroll(page);
    if (process.env.MODBUSIO_SHOTS) await page.screenshot({ path: process.env.MODBUSIO_SHOTS + "/write-many-phone.png" });
    await page.setViewportSize({ width: 1366, height: 900 });
    // the explorer bar stays usable during the confirmation: another word order or area hides it
    // and nothing is sent; back where it was asked, the write goes out as confirmed
    const sent = [];
    page.on("request", (request) => { if (request.url().endsWith("/api/write-many")) sent.push(request.postDataJSON()); });
    await page.selectOption("#explore-order", "CDAB");
    await page.waitForSelector(".write-many-list", { state: "detached" });
    await page.selectOption("#explore-area", "coil");
    assert.equal(await page.locator("[data-act=raw-write-many]").count(), 0);
    await page.selectOption("#explore-area", "holding_register");
    await page.selectOption("#explore-order", "ABCD");
    await page.click("[data-act=raw-write-many]");
    await page.waitForSelector(".toast:has-text('One value written')");
    assert.deepEqual(sent.map((request) => [request.key, request.area, request.order, request.check]), [[DRIVE, "holding_register", "ABCD", undefined]]);
    const journal = await api("journal");
    assert.deepEqual(journal.entries.map((entry) => [entry.address, entry.before, entry.written]), [[2, [300], [7]], [3, [300], [9]], [2, [7, 9], [10, 10]]]);

    // HR 3 put back alone, then all that still stands
    await page.keyboard.press("6");
    await page.waitForSelector(".row.mlog:has-text('still written')");
    await page.click("[data-act=ask-restore][data-id='2']");
    await page.click(".ask [data-act=restore]");
    await page.waitForSelector(".toast:has-text('put back')");
    const alone = await api("explore", "POST", { key: DRIVE, area: "holding_register", start: 2, count: 2 });
    assert.deepEqual(alone.rows.map((row) => row.value), [10, 300]);
    await page.click("#next");
    await page.click(".ask [data-act=restore]");
    await page.waitForFunction(async () => (await (await fetch("/api/journal")).json()).standing === 0);
    const after = await api("explore", "POST", { key: DRIVE, area: "holding_register", start: 2, count: 2 });
    assert.deepEqual(after.rows.map((row) => row.value), [300, 300]);

    // a single register written raw keeps the word order it was confirmed with as well
    await page.keyboard.press("2");
    await page.click(".row.registers[data-address='2']");
    await page.click(".detail [data-act=ask-raw-write]");
    await page.fill("#write-value", "5");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".ask [data-act=raw-write]");
    const single = [];
    page.on("request", (request) => { if (request.url().endsWith("/api/write")) single.push(request.postDataJSON()); });
    await page.selectOption("#explore-order", "BADC");
    await page.waitForSelector(".ask [data-act=raw-write]", { state: "detached" });
    await page.selectOption("#explore-order", "ABCD");
    await page.$eval(".ask [data-act=raw-write]", (button) => { button.click(); button.click(); });
    await page.waitForSelector(".toast:has-text('Written')");
    assert.deepEqual(single.map((request) => [request.key, request.raw.area, request.raw.order, request.check]), [[DRIVE, "holding_register", "ABCD", undefined]]);
  },
};
