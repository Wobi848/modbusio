import { assert, chooseDevice, driveWithProfile, noSidewaysScroll, open } from "./helpers.mjs";

export default {
  name: "a device's points: several chosen, changed at once from the details, F2 and the context menu",
  async setup(api) {
    await driveWithProfile(api);
  },
  async run({ page, base, api }) {
    await open(page, base);
    await chooseDevice(page, "Drive");
    await page.click("#next");
    await page.waitForSelector(".row.mpoints:has-text('Set frequency')");
    await page.click(".row.mpoints:has-text('Set frequency')");
    await page.click(".row.mpoints:has-text('Run')", { modifiers: ["Control"] });
    // the details of several offer the change; the context menu names it so
    await page.waitForSelector(".detail.many [data-act=change-chosen]");
    await page.click(".row.mpoints:has-text('Run')", { button: "right" });
    await page.waitForSelector(".context-menu button:has-text('Change chosen …')");
    await page.keyboard.press("Escape");
    await page.click(".detail.many [data-act=change-chosen]");
    // a frequency and a coil: one value each, the form in the place of the list
    await page.waitForSelector(".change-many h2:has-text('Change 2 points')");
    assert.equal(await page.locator("#many-all").count(), 0, "no value for all across units and types");
    assert.equal(await page.locator(".row.mpoints:not(.head)").count(), 0, "the list gives way to the form");
    await page.click(".change-many [data-act=unlock]");
    await page.waitForSelector("#many-value-0");
    await page.fill("#many-value-0", "36");
    await page.fill("#many-value-1", "1");
    await page.click("[data-act=many-check]");
    await page.waitForSelector(".change-many .ask b:has-text('Write 2 points?')");
    await page.click("[data-act=many-write]");
    await page.waitForSelector(".change-many h2:has-text('Written 2 · refused 0 · not sent 0')", { timeout: 20000 });
    await page.click("[data-act=many-close]");
    // the list is read anew and shows what was written
    await page.waitForSelector(".row.mpoints:has-text('Set frequency'):has-text('36 Hz')");
    const entries = (await api("journal")).entries;
    assert.equal(entries.length, 2);
    assert.equal(entries[0].group, entries[1].group);
    // F2 opens it again for the rows chosen; Cancel writes nothing
    await page.focus("#list-points");
    await page.keyboard.press("F2");
    await page.waitForSelector(".change-many h2:has-text('Change 2 points')");
    await page.setViewportSize({ width: 390, height: 844 });
    await noSidewaysScroll(page);
    await page.click(".change-many [data-act=many-close]");
    assert.equal((await api("journal")).entries.length, 2);
  },
};
