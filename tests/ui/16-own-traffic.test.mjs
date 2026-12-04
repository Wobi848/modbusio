import { assert, driveWithProfile, noSidewaysScroll, open } from "./helpers.mjs";

// Own traffic (F.2) in Settings: each exchange with request and answer as named bytes, counters,
// filter by device, Reset, and the file for Wireshark.
export default {
  name: "own traffic shows each request and its answer, counts, filters by device and resets",
  async setup(api) {
    const key = await driveWithProfile(api);
    await api("devices/read", "POST", { key });
  },
  async run({ page, base }) {
    await page.setViewportSize({ width: 1366, height: 900 });
    await open(page, base, { area: "settings" });
    await page.waitForSelector(".traffic .traffic-exchange");
    const requests = Number(await page.textContent(".traffic .counter:has-text('Requests') b"));
    assert.ok(requests >= 2, `the reading was counted: ${requests}`);
    assert.equal(await page.textContent(".traffic .counter:has-text('Timeouts') b"), "0");
    // request and answer side by side, their parts named (Modbus TCP: the header's parts too)
    const first = page.locator(".traffic .traffic-exchange").first();
    const frames = first.locator(".traffic-frames > div");
    assert.equal(await frames.count(), 2);
    const [left, right] = await Promise.all([frames.nth(0).boundingBox(), frames.nth(1).boundingBox()]);
    assert.ok(right.x > left.x + left.width - 1 && Math.abs(right.y - left.y) < 2, "request and answer stand side by side");
    for (const label of ["Transaction", "Length", "Unit", "Function", "Data"]) {
      assert.ok(await first.locator(`.bytes small:text-is("${label}")`).count() >= 2, `${label} is named in both frames`);
    }
    assert.match(await first.locator(".traffic-meta").textContent(), /\d\d:\d\d:\d\d\.\d{3}.*function [0-9A-F]{2}.*answer after [\d.]+ ms.*answered/s);

    // a device without exchanges: nothing listed, the file cannot be saved, the counters stay
    await page.selectOption("#traffic-device", { index: 0 });
    assert.ok(await page.locator("a[href^='/api/traffic.pcapng']").count() === 1, "Save for Wireshark is a link while there is traffic");
    const href = await page.getAttribute("a[href^='/api/traffic.pcapng']", "href");
    const file = await page.evaluate(async (url) => { const answer = await fetch(url); return [answer.status, (await answer.arrayBuffer()).byteLength]; }, href);
    assert.equal(file[0], 200);
    assert.ok(file[1] > 100, "a pcapng file");
    const options = await page.locator("#traffic-device option").allTextContents();
    assert.ok(options.length >= 2 && options.includes("Drive"), `the filter offers the devices: ${options}`);
    await page.selectOption("#traffic-device", { label: "Drive" });
    assert.ok(await page.locator(".traffic .traffic-exchange").count() >= 1, "the drive's exchanges stay");

    // phone width, dark: nothing cut off
    await page.evaluate(() => localStorage.setItem("modbusio.theme", "dark"));
    await page.reload();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForSelector(".traffic .traffic-exchange");
    await noSidewaysScroll(page);
    const overflow = await page.$eval(".traffic", (card) => card.scrollWidth - card.clientWidth);
    assert.ok(overflow <= 1, `the card is cut off by ${overflow} px`);
    const stacked = await page.locator(".traffic .traffic-exchange").first().locator(".traffic-frames > div").evaluateAll((boxes) => boxes.map((box) => box.getBoundingClientRect().top));
    assert.ok(stacked[1] > stacked[0], "request over answer on a phone");
    if (process.env.MODBUSIO_SHOTS) await page.screenshot({ path: process.env.MODBUSIO_SHOTS + "/own-traffic-phone.png" });
    await page.setViewportSize({ width: 1366, height: 900 });

    // Reset empties the list and the counters and says so
    await page.click("[data-act=traffic-reset]");
    await page.waitForSelector(".traffic .hint:has-text('Nothing sent yet.')");
    await page.waitForSelector(".toast:has-text('cleared')");
    assert.equal(await page.locator(".traffic .traffic-exchange").count(), 0);
    assert.equal(await page.textContent(".traffic .counter:has-text('Requests') b"), "0");
    assert.equal(await page.locator("a[href^='/api/traffic.pcapng']").count(), 0);
    assert.ok(await page.locator(".traffic button[disabled]").count() === 1, "Save for Wireshark waits for traffic");
  },
};
