import { assert, chooseDevice, driveWithProfile, noSidewaysScroll, open, SIM_PORT } from "./helpers.mjs";

// Choosing rows as in a file manager, the context menu and the desktop keys (docs/concept-bacnetio-sync-2.md,
// A.3): in the devices, the points, the registers and the profile's points; nothing writes to a device.
export default {
  name: "selection: click, Ctrl, Shift, Ctrl+A, tick boxes, context menu, F2, F5, Ctrl+C, Esc",
  async setup(api) {
    await api("devices/add", "POST", { key: `tcp:127.0.0.2:${SIM_PORT}/1`, name: "Meter" });
    await driveWithProfile(api);
  },
  async run({ page, base, api }) {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page, base);
    // what Ctrl+C and Copy rows put on the clipboard, where the browser may not let a test read it
    await page.evaluate(() => {
      window.copied = [];
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => { window.copied.push(text); } } });
    });
    const copied = () => page.evaluate(() => window.copied.at(-1));
    const chosenCount = (rows) => page.locator(`.row.${rows}.active`).count();

    // the devices: Ctrl+click adds, the details count them, Esc clears; a plain click opens one
    await page.waitForSelector(".row.mdevices:has-text('Drive')");
    await page.click(".row.mdevices:has-text('Meter')", { modifiers: ["Control"] });
    await page.click(".row.mdevices:has-text('Drive')", { modifiers: ["Control"] });
    await page.waitForSelector(".detail .dhead b:has-text('2 chosen')");
    assert.equal(await chosenCount("mdevices"), 2);
    await page.keyboard.press("Control+c");
    assert.match(await copied(), /^Meter\t127\.0\.0\.2:5020/);
    assert.equal((await copied()).split("\n").length, 2, "one line a device");
    await page.keyboard.press("Escape");
    assert.equal(await chosenCount("mdevices"), 0);
    await page.keyboard.press("Control+a");
    assert.equal(await chosenCount("mdevices"), 2);
    await page.click(".row.mdevices:has-text('Drive')");
    await page.click("#next");
    await page.waitForSelector(".row.mpoints:has-text('Set frequency')");

    // the points: arrow pointer on rows, the hand on links only
    assert.equal(await page.$eval(".row.mpoints", (row) => getComputedStyle(row).cursor), "default");
    assert.equal(await page.$eval(".tabs a", (link) => getComputedStyle(link).cursor), "pointer");
    await page.click(".row.mpoints:has-text('Set frequency')");
    await page.waitForSelector(".detail .dhead:has-text('Set frequency')");
    await page.click(".row.mpoints:has-text('Output frequency')", { modifiers: ["Shift"] });
    await page.waitForSelector(".detail .dhead b:has-text('3 chosen')");
    await page.click(".row.mpoints:has-text('Run')", { modifiers: ["Control"] });
    await page.waitForSelector(".detail .dhead b:has-text('2 chosen')");
    await page.keyboard.press("Control+a");
    await page.waitForSelector(".detail .dhead b:has-text('3 chosen')");
    // a search that hides chosen points: the details count, and act on, only the points shown
    await page.fill("#point-filter", "frequency");
    await page.waitForSelector(".detail .dhead b:has-text('2 chosen')");
    await page.fill("#point-filter", "");
    await page.waitForSelector(".detail .dhead b:has-text('3 chosen')");
    await page.focus("#list-points");
    // filled in the accent while the list has the focus, grey when not
    const fill = () => page.$eval(".row.mpoints.active", (row) => getComputedStyle(row).backgroundColor);
    const accent = await page.evaluate(() => {
      const probe = Object.assign(document.createElement("i"), { style: "background: var(--accent)" });
      document.body.append(probe);
      const color = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return color;
    });
    assert.equal(await fill(), accent);
    await page.focus("#point-filter");
    assert.notEqual(await fill(), accent, "grey when the list has no focus");
    await page.click(".row.mpoints:has-text('Run')");
    await page.keyboard.press("Escape");
    assert.equal(await chosenCount("mpoints"), 0, "Esc clears the choice");

    // Shift+arrows stretch a range, a plain arrow chooses one row
    await page.click(".row.mpoints:has-text('Set frequency')");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowDown");
    await page.waitForSelector(".detail .dhead b:has-text('3 chosen')");
    await page.keyboard.press("ArrowUp");
    assert.equal(await chosenCount("mpoints"), 1);

    // Copy rows: tab-separated, in the order shown
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+c");
    const rows = (await copied()).split("\n").map((line) => line.split("\t"));
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.map((cells) => cells[1]), ["Set frequency", "Run", "Output frequency"]);
    await page.click("[data-act=copy-rows]");
    assert.equal(await page.waitForSelector(".toast:has-text('3 rows copied')").then(() => true), true);

    // F2 opens the question for a writable point, behind the unlock, and writes nothing; a read-only one has none
    await page.click(".row.mpoints:has-text('Output frequency')");
    await page.keyboard.press("F2");
    assert.equal(await page.locator("#write-value, [data-act=unlock]").count(), 0, "F2 on a read-only point asks nothing");
    await page.click(".row.mpoints:has-text('Set frequency')");
    await page.keyboard.press("F2");
    await page.waitForSelector("[data-act=unlock]");
    assert.equal((await api("journal")).entries.length, 0, "nothing was written");
    await page.keyboard.press("Escape");

    // F5 reads again, Ctrl+F goes to the search of the list
    const lead = () => page.textContent(".pagehead .lead");
    const before = await lead();
    await page.waitForTimeout(1100);
    await page.keyboard.press("F5");
    await page.waitForFunction((text) => document.querySelector(".pagehead .lead").textContent !== text, before);
    await page.keyboard.press("Control+f");
    assert.equal(await page.evaluate(() => document.activeElement.id), "point-filter");
    await page.evaluate(() => document.activeElement.blur());

    // the context menu: right-click on a row, a group and with the menu key
    await page.click(".row.mpoints:has-text('Run')");
    await page.click(".row.mpoints:has-text('Output frequency')", { button: "right" });
    await page.waitForSelector(".context-menu");
    const labels = () => page.$$eval(".context-menu button", (buttons) => buttons.map((button) => button.querySelector("span:nth-child(2)").textContent));
    assert.deepEqual(await labels(), ["Change value …", "Watch", "Record", "Read again", "Copy rows", "Show in Registers", "Device data"]);
    if (process.env.MODBUSIO_SHOTS) await page.screenshot({ path: process.env.MODBUSIO_SHOTS + "/selection-menu.png" });
    assert.equal(await page.isDisabled(".context-menu button:has-text('Change value')"), true, "a read-only point cannot be changed");
    assert.equal(await chosenCount("mpoints"), 1, "the right-click chose the row under it");
    await page.click(".context-menu button:has-text('Watch')");
    await page.waitForSelector(".row.mpoints:has-text('Output frequency') .chip.state:has-text('watched')");
    assert.equal(await page.locator(".context-menu").count(), 0);
    await page.click(".row.group:has-text('Control')", { button: "right" });
    await page.waitForSelector(".context-menu");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".context-menu").count(), 0);
    assert.equal(await chosenCount("mpoints"), 2, "the group's points are chosen");
    await page.keyboard.press("Shift+F10");
    await page.waitForSelector(".context-menu");
    assert.equal(await page.evaluate(() => document.activeElement.closest(".context-menu") !== null), true, "the menu takes the focus for the arrows");
    await page.keyboard.press("Escape");
    await page.keyboard.press("ContextMenu");
    await page.waitForSelector(".context-menu");
    await page.keyboard.press("Escape");

    // wires and devices of the navigation pane
    await page.click(".tree .node.level-3 .label:has-text('Drive')", { button: "right" });
    await page.waitForSelector(".context-menu");
    assert.deepEqual(await labels(), ["Open", "Read again", "Copy rows", "Device data"]);
    await page.keyboard.press("Escape");
    await page.click(".tree .node.port", { button: "right" });
    await page.waitForSelector(".context-menu");
    assert.deepEqual(await labels(), ["Open", "Remove the line from the site"]);
    await page.keyboard.press("Escape");

    // Show in Registers from the menu
    await page.click(".row.mpoints:has-text('Output frequency')", { button: "right" });
    await page.click(".context-menu button:has-text('Show in Registers')");
    await page.waitForSelector(".row.registers[data-address='100'].active");

    // the registers: several chosen go into the profile, as the explorer suggests, without a write
    await page.fill("#explore-start", "0");
    await page.fill("#explore-count", "120");
    await page.click(".explore-form [data-act=explore]");
    await page.waitForSelector(".row.registers[data-address='1']");
    await page.click(".row.registers[data-address='1']");
    await page.click(".row.registers[data-address='100']", { modifiers: ["Control"] });
    await page.waitForSelector(".detail .dhead b:has-text('2 chosen')");
    assert.equal(await page.locator("[data-act=watch-chosen]").count(), 0);
    await page.click("[data-act=add-selected]");
    assert.match(await page.textContent(".add-point .hint"), /as u16, word order ABCD/);
    await page.click("[data-act=save-selected]");
    await page.waitForSelector(".toast:has-text('2 points added to FU-7')");
    assert.equal((await api("journal")).entries.length, 0, "nothing was written");
    const profile = (await api("profiles")).find((item) => item.name === "FU-7");
    assert.equal(profile.points, 5);
    await page.keyboard.press("Control+a");
    await page.waitForSelector(".detail .dhead b:has-text('chosen')");
    await page.keyboard.press("Control+c");
    assert.match(await copied(), /^HR 0\t0\t0\t0000\t\nHR 1\t2500/);
    await page.click(".row.registers[data-address='1']", { button: "right" });
    await page.waitForSelector(".context-menu");
    assert.deepEqual(await labels(), ["Add selected to profile …", "Change value …", "Read again", "Copy rows"].map((label) => label));
    await page.keyboard.press("Escape");

    // the profile's points
    await page.keyboard.press("3");
    await page.click(".row.mprofiles:not(.head)");
    await page.waitForSelector(".row.mprofile-points:not(.head)");
    await page.click(".row.mprofile-points:not(.head) >> nth=0");
    await page.click(".row.mprofile-points:not(.head) >> nth=3", { modifiers: ["Shift"] });
    await page.waitForSelector(".detail .dhead b:has-text('4 chosen')");

    // without Ctrl and Shift (a phone): More → Choose several turns on tick boxes
    await page.setViewportSize({ width: 390, height: 844 });
    await page.keyboard.press("1");
    // the profile has new points, so the device is read anew
    await page.click("#next");
    await page.waitForSelector(".row.mpoints:not(.head)");
    // the point still chosen has its details over the list on a phone: back to the list
    await page.click(".detail.open [data-act=close-point]");
    await page.click("#more-menu");
    await page.click("[data-act=choose-several]");
    assert.equal(await page.locator(".row.mpoints input.pick").count(), 5);
    await page.click(".row.mpoints:not(.head) >> nth=0");
    await page.click(".row.mpoints:not(.head) >> nth=2");
    assert.equal(await page.locator(".row.mpoints input.pick:checked").count(), 2, "a tap ticks the row");
    await page.waitForSelector(".detail.sheet .dhead b:has-text('2 chosen')");
    assert.ok(await page.isVisible(".detail.sheet [data-act=watch-chosen]"), "what applies to all is within reach while ticking");
    if (process.env.MODBUSIO_SHOTS) await page.screenshot({ path: process.env.MODBUSIO_SHOTS + "/selection-phone.png" });
    await page.click(".detail.sheet [data-act=clear-choice]:not(.back)");
    await noSidewaysScroll(page);
    await page.click("#more-menu");
    await page.click("[data-act=choose-several]");
    assert.equal(await page.locator("input.pick").count(), 0);

    // a context menu stays inside the window, also on a phone
    await page.click(".row.mpoints:not(.head) >> nth=1", { button: "right" });
    const box = await page.$eval(".context-menu", (menu) => { const r = menu.getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom, wide: innerWidth, high: innerHeight }; });
    assert.ok(box.left >= 0 && box.right <= box.wide && box.bottom <= box.high, `the menu inside the window: ${JSON.stringify(box)}`);
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
  },
};
