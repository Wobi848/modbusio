import { assert, chooseDevice, driveWithProfile, noSidewaysScroll, open, SIM_PORT } from "./helpers.mjs";

// Three panes, a title bar of one line and a quiet list: every function of the removed tree column
// and the old page head in its new place (concept-bacnetio-sync-2.md, A.1).
const DRIVE = `tcp:127.0.0.3:${SIM_PORT}/2`;
const METER = `tcp:127.0.0.2:${SIM_PORT}/1`;

export default {
  name: "panes: navigation pane, title bar of one line, quiet point list, Leave the site",
  async setup(api) {
    await driveWithProfile(api);
    await api("devices/add", "POST", { key: METER, name: "Meter" });
  },
  async run({ page, base, api }) {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    for (const [width, height] of [[1366, 768], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      await open(page, base);
      await page.waitForSelector(".tree .node.level-3");
      // one navigation pane holds all of it, in the order of the concept
      const tops = await page.evaluate((selectors) => selectors.map((selector) => document.querySelector(selector).getBoundingClientRect().top),
        [".brand", ".site-switch", "#site-search", ".tabs a[data-area=workspace]", ".tree", ".tabs a[data-area=explorer]", ".tabs a[data-area=analyser]", ".settings-link:not(.help-link)"]);
      assert.deepEqual(tops, [...tops].sort((first, second) => first - second), `the pane's parts in the order of the concept: ${tops}`);
      assert.equal(await page.locator(".side .site-switch").count(), 1);
      assert.equal(await page.locator(".side #site-search").count(), 1);
      assert.deepEqual(await page.$$eval(".tabs > a", (tabs) => tabs.map((tab) => tab.dataset.area)), ["workspace", "explorer", "profiles", "watch", "recording", "changed", "problems", "analyser"]);
      assert.equal(await page.locator(".tabs > .tree").count(), 1, "the devices stand between the first area and the others");
      assert.equal(await page.locator(".side > .side-foot > .settings-link").count(), 2, "Settings and Help at the foot");
      assert.equal(await page.locator(".workspace > .tree, .workspace .tree").count(), 0, "no tree column");
      assert.equal(await page.locator(".workspace > *").count() <= 2, true, "the list and the details only");
      assert.equal(await page.locator(".nextbar .pagehead h1").count(), 1);
      // the title bar is one line of about 44 px: title and facts side by side
      const bar = await page.evaluate(() => {
        const box = (selector) => document.querySelector(selector).getBoundingClientRect();
        return { bar: box(".nextbar").height, h1: box(".pagehead h1"), lead: box(".pagehead .lead") };
      });
      assert.ok(bar.bar >= 40 && bar.bar <= 52, `the title bar is ${bar.bar} px`);
      assert.ok(Math.abs(bar.h1.top - bar.lead.top) < 12, "title and facts on one line");

      // the devices by wire, a wire folds shut and open again
      assert.deepEqual(await page.$$eval(".tree .node.port .label", (nodes) => nodes.map((node) => node.textContent)), [`127.0.0.3:${SIM_PORT}`, `127.0.0.2:${SIM_PORT}`]);
      await page.click(`.tree .node.port[data-line="127.0.0.3:${SIM_PORT}"] .twisty`);
      assert.equal(await page.locator(".tree .node.level-3:has-text('Drive')").count(), 0, "the folded wire hides its devices");
      assert.equal(await page.locator(".row.mdevices:not(.head)").count(), 2, "the list is not changed by folding");
      await page.click(`.tree .node.port[data-line="127.0.0.3:${SIM_PORT}"] .twisty`);
      await page.waitForSelector(".tree .node.level-3:has-text('Drive')");
      // a wire chosen shows its devices; its removal is in More …, after a question
      await page.click(`.tree .node.port[data-line="127.0.0.3:${SIM_PORT}"] .label`);
      assert.equal(await page.textContent(".pagehead h1"), `127.0.0.3:${SIM_PORT}`);
      assert.equal(await page.locator(".row.mdevices:not(.head)").count(), 1);
      assert.equal(await page.textContent(".pagehead .lead"), "1 device on this line.");
      // a device, then the way back to the whole site
      await chooseDevice(page, "Drive");
      assert.equal(await page.textContent(".pagehead h1"), "Drive");
      assert.match(await page.evaluate(() => document.title), /^Drive · .+ · modbusio$/, "the window title names the device and the site");
      await page.click(".tabs a[data-area=workspace]");
      assert.equal(await page.locator(".row.mdevices:not(.head)").count(), 2);
      assert.equal(await page.getAttribute(".tabs a[data-area=workspace]", "aria-current"), "page");
      assert.match(await page.evaluate(() => document.title), /^[^·]+ · modbusio$/);
    }

    // from another area a device in the pane leads to its points
    await page.keyboard.press("2");
    await page.waitForSelector("#explore-start");
    await page.click(".tree .node.level-3:has-text('Drive')");
    await page.waitForSelector(".pagehead h1:has-text('Drive')");
    assert.equal(await page.evaluate(() => location.hash), "#/workspace");
    assert.equal(await page.locator("#next").textContent(), "Read points");
    await page.click("#next");
    await page.waitForSelector(".row.mpoints:has-text('Set frequency')");

    // title bar: Read again beside More …; More … holds what the toolbar held
    assert.equal(await page.locator(".nextbar [data-act=read-device]").textContent(), "Read again");
    assert.equal(await page.locator(".nextbar #more-menu").textContent(), "More …");
    assert.equal(await page.locator(".toolbar [data-act=read-device], .toolbar [data-act=print-open], .toolbar #live").count(), 0, "nothing of it left above the list");
    assert.match(await page.textContent(".pagehead .lead"), /profile FU-7, 3 points · read \d\d:\d\d:\d\d/);
    await page.click(".nextbar #more-menu");
    assert.deepEqual(await page.locator(".menu.exports > :is(a, button)").evaluateAll((items) => items.map((item) => item.dataset.act ?? item.getAttribute("href").split("?")[0])),
      ["toggle-live", "open-device-detail", "choose-several", "/api/points.csv", "/api/points.xlsx", "print-open"]);
    // live values, from the menu: it shows that it is on, and the page reads again by itself
    await page.click("[data-act=toggle-live]");
    await page.waitForSelector("[data-act=toggle-live][aria-pressed=true]");
    await page.click("[data-act=toggle-live]");
    await page.waitForSelector("[data-act=toggle-live][aria-pressed=false]");
    await page.click("[data-act=open-device-detail]");
    await page.waitForSelector(".detail.open .dhead:has-text('Drive')");
    // Read again: the facts name the time
    const before = await page.textContent(".pagehead .lead");
    await page.waitForTimeout(1100);
    await page.click(".nextbar [data-act=read-device]");
    await page.waitForFunction((old) => document.querySelector(".pagehead .lead").textContent !== old, before);
    await page.keyboard.press("Escape");

    // the quiet list: only the search, the views and Areas above it; bold only for a fault or a change
    assert.deepEqual(await page.$$eval(".listwrap .toolbar > :not(.phone-back)", (items) => items.map((item) => item.id || item.className.split(" ")[0])), ["point-filter", "seg", "view-select", "end"]);
    assert.deepEqual(await page.locator(".toolbar .seg button").allTextContents(), ["All 3", "Faults 0", "Changed by you 0"]);
    const weight = (selector) => page.$eval(selector, (element) => Number(getComputedStyle(element).fontWeight));
    assert.equal(await weight(".row.mpoints:has-text('Run') .name"), 400);
    assert.equal(await weight(".row.group:has-text('Control')"), 500);
    assert.equal(await page.textContent(".row.group:has-text('Control') .count"), "2");
    const group = await page.$eval(".row.group", (row) => getComputedStyle(row).position);
    assert.equal(group, "sticky");
    // Areas ▾ with the areas the device has, and a count each
    await page.click("#areas-menu");
    assert.deepEqual(await page.locator(".menu.types label").allTextContents(), ["HRHolding registers2", "coilCoils1"]);
    await page.check("#area-coil");
    await page.waitForFunction(() => document.querySelectorAll(".row.mpoints:not(.head)").length === 1);
    assert.match(await page.textContent("#areas-menu"), /Areas · coil ▾/);
    assert.match(await page.textContent(".pagehead .lead"), /1 of 3/);
    await page.uncheck("#area-coil");
    await page.waitForFunction(() => document.querySelectorAll(".row.mpoints:not(.head)").length === 3);
    await page.click("#areas-menu");
    // Faults and Changed by you: a value written shows as changed, in bold, with its chip
    assert.equal(await page.locator(".row.mpoints.changed").count(), 0);
    await page.click(".row.mpoints:has-text('Set frequency')");
    await page.click("[data-act=ask-write]");
    await page.click("[data-act=unlock]");
    await page.fill("#write-value", "30");
    await page.click("[data-act=write-check]");
    await page.click("[data-act=write]");
    await page.waitForSelector(".row.mpoints.changed:has-text('Set frequency')");
    assert.equal(await weight(".row.mpoints.changed .name"), 650);
    assert.equal(await weight(".row.mpoints:has-text('Run') .name"), 400);
    assert.equal(await page.textContent(".toolbar .seg button:nth-child(3)"), "Changed by you 1");
    await page.click(".toolbar .seg button:nth-child(3)");
    await page.waitForFunction(() => document.querySelectorAll(".row.mpoints:not(.head)").length === 1);
    assert.equal(await page.getAttribute(".toolbar .seg button:nth-child(3)", "aria-pressed"), "true");
    await page.click(".toolbar .seg button:nth-child(1)");

    // the areas with their counts in the pane
    assert.equal(await page.textContent(".tabs a[data-area=changed] .n"), "1");
    await page.click("[data-act=toggle-watch]");
    assert.equal(await page.textContent(".tabs a[data-area=watch] .n"), "1");

    // Leave the site: in the site field, with the question about the value not put back
    await page.click("#site-switch");
    assert.deepEqual(await page.locator(".site-choices > button").allTextContents().then((texts) => texts.slice(-2)), ["All sites …", "Leave the site"]);
    await page.click("#site-choice-leave");
    await page.waitForSelector("#leave-title:has-text('You wrote one value and did not put it back')");
    assert.equal(await page.locator(".modal [data-act]").count(), 3, "Stay, Leave anyway, Show what I changed");
    // the Android back key closes the question first
    assert.equal(JSON.parse(await page.evaluate(() => window.modbusioBack())).stepped, true);
    await page.waitForSelector("#leave-title", { state: "detached" });
    await page.click("#site-switch");
    await page.click("#site-choice-leave");
    await page.waitForSelector("#leave-title");
    await page.click("[data-act=leave-stay]");
    assert.equal(await page.locator(".modal").count(), 0);
    assert.equal(await page.textContent(".pagehead h1"), "Drive", "staying changes nothing");
    await page.click("#site-switch");
    await page.click("#site-choice-leave");
    await page.click("[data-act=leave-show]");
    await page.waitForSelector(".row.mlog");
    assert.equal(await page.evaluate(() => location.hash), "#/changed");
    // put back, then leaving asks nothing
    await page.click("[data-act=ask-restore-all]");
    await page.click(".ask [data-act=restore]");
    await page.waitForFunction(() => !document.querySelector(".tabs a[data-area=changed] .n")?.textContent);
    await page.click("#site-switch");
    await page.click("#site-choice-leave");
    await page.waitForSelector("#toast:has-text('You left the site')");
    assert.equal(await page.locator(".modal").count(), 0);
    assert.equal(await page.getAttribute(".tabs a[data-area=workspace]", "aria-current"), "page", "back at the site as a whole");

    // Settings and Help at the foot of the pane
    await page.click(".side .settings-link[data-area=settings]");
    await page.waitForSelector(".pagehead h1:has-text('Settings')");
    await page.click(".side .help-link");
    await page.waitForSelector(".pagehead h1:has-text('Help')");

    // the explanation is in the empty state, not in the title bar
    await page.keyboard.press("4");
    assert.equal(await page.textContent(".pagehead .lead"), "1 point");
    await page.click("[data-act=unwatch]");
    assert.equal(await page.textContent(".pagehead .lead"), "");
    assert.match(await page.textContent(".empty"), /Points of several devices with their values now/);

    // a phone: the title bar of a device keeps name and facts, nothing runs sideways
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click("#areas-button");
    await page.click(".tabs a[data-area=workspace]");
    await page.evaluate(async (key) => (await import("/actions.js")).actions["select-device"]({ dataset: { key } }), DRIVE);
    await page.waitForSelector(".row.mpoints:not(.head)");
    await noSidewaysScroll(page);
    assert.deepEqual(errors, []);
    if (process.env.MODBUSIO_SHOTS) await shots(page, base);
  },
};

/** Screenshots of the device's points with More … open, then the device list, at the widths of the concept, light and dark. */
async function shots(page, base) {
  for (const theme of ["light", "dark"]) {
    for (const [width, height] of [[1366, 768], [1920, 1080], [390, 844]]) {
      await page.evaluate((look) => localStorage.setItem("modbusio.theme", look), theme);
      await page.setViewportSize({ width, height });
      await page.goto(`${base}/#/workspace`);
      await page.reload();
      await page.waitForSelector(".side-card", { state: "attached" });
      await page.evaluate(async (key) => (await import("/actions.js")).actions["select-device"]({ dataset: { key } }), DRIVE);
      await page.click("#next");
      await page.waitForSelector(".row.mpoints:not(.head)");
      await page.screenshot({ path: `${process.env.MODBUSIO_SHOTS}/panes-${width}-${theme}.png` });
      await page.click("#more-menu");
      await page.screenshot({ path: `${process.env.MODBUSIO_SHOTS}/panes-more-${width}-${theme}.png` });
      await page.keyboard.press("Escape");
      await page.evaluate(async () => (await import("/actions.js")).actions["select-device"]({ dataset: { key: "" } }));
      await page.screenshot({ path: `${process.env.MODBUSIO_SHOTS}/panes-devices-${width}-${theme}.png` });
    }
  }
}
