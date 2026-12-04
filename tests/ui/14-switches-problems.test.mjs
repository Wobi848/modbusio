import { assert, chooseDevice, driveWithProfile, noSidewaysScroll, open, SIM_PORT } from "./helpers.mjs";

// Watch and record on many chosen points, which replaced the switches and dragging over them; the
// problems across the devices read.
export default {
  name: "watch and record on many chosen points; problems across the site",
  async setup(api) {
    const key = await driveWithProfile(api);
    const profile = (await api("site")).devices.find((device) => device.key === key).profile;
    // a unit nothing answers at: every point fails for the same reason
    await api("devices/add", "POST", { key: `tcp:127.0.0.3:${SIM_PORT}/3`, name: "Drive two" });
    await api("devices/update", "POST", { key: `tcp:127.0.0.3:${SIM_PORT}/3`, profile });
  },
  async run({ page, base, api }) {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page, base);
    await chooseDevice(page, "Drive");
    await page.click("#next");
    await page.waitForSelector(".row.mpoints:has-text('Set frequency')");

    // watch and record on many points at once (what dragging over the switches did): the rows are
    // chosen, the details act on all of them, and each row says "watched" or "recorded"
    const chips = (text) => page.locator(`.row.mpoints .chip.state:has-text('${text}')`).count();
    await page.click(".row.mpoints:has-text('Set frequency')");
    await page.click(".row.mpoints:has-text('Output frequency')", { modifiers: ["Shift"] });
    await page.waitForSelector(".detail .dhead:has-text('chosen')");
    await page.click("[data-act=watch-chosen]");
    await page.waitForFunction(() => document.querySelectorAll(".row.mpoints .chip.state").length === 3);
    assert.equal(await chips("watched"), 3);
    assert.equal(await page.getAttribute("[data-act=watch-chosen]", "aria-pressed"), "true");
    await page.click("[data-act=watch-chosen]");
    await page.waitForFunction(() => document.querySelectorAll(".row.mpoints .chip.state").length === 0);
    await page.click("[data-act=record-chosen]");
    await page.waitForFunction(() => document.querySelectorAll(".row.mpoints .chip.state").length === 3);
    assert.equal(await chips("recorded"), 3);
    assert.equal((await api("recording")).series.length, 3);
    if (process.env.MODBUSIO_SHOTS) await page.screenshot({ path: process.env.MODBUSIO_SHOTS + "/switches.png" });
    await page.click("[data-act=record-chosen]");
    await page.waitForFunction(() => document.querySelectorAll(".row.mpoints .chip.state").length === 0);
    assert.equal((await api("recording")).series.length, 0);
    // one point alone, from its own details
    await page.click(".row.mpoints:has-text('Run')");
    await page.click(".detail [data-act=toggle-watch]");
    await page.waitForSelector(".row.mpoints:has-text('Run') .chip.state:has-text('watched')");
    assert.equal(await chips("watched"), 1);
    await page.click(".detail [data-act=toggle-watch]");
    assert.equal(await chips("watched"), 0);

    // the problems: one device is not read yet; reading every device finds the silent one
    await page.click(".pagehead");
    await page.keyboard.press("7");
    assert.equal(await page.textContent(".pagehead h1"), "Problems");
    assert.match(await page.textContent(".toolbar .hint"), /1 device is not read yet/);
    await page.click("[data-act=read-all]");
    await page.waitForSelector(".row.mproblems:has-text('does not answer')");
    await page.waitForSelector("[data-act=read-all]:not([disabled])");
    assert.match(await page.textContent(".toolbar .hint"), /Every device with a profile is read/);
    assert.equal(await page.locator(".row.mproblems:not(.head)").count(), 1, "a silent device is one row, not one per point");
    assert.equal(await page.textContent(".tabs a[data-area=problems] .n"), "1");
    // the silent device carries the mark of its problem in the navigation pane
    assert.equal(await page.textContent(".tree .node.level-3:has-text('Drive two') .chip.err"), "1");
    if (process.env.MODBUSIO_SHOTS) await page.screenshot({ path: process.env.MODBUSIO_SHOTS + "/problems.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    await noSidewaysScroll(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    // a row opens its device
    await page.click(".row.mproblems:has-text('Drive two')");
    await page.waitForFunction(() => document.querySelector(".tree .node.level-3.active")?.textContent.includes("Drive two"));
    assert.deepEqual(errors, []);
  },
};
