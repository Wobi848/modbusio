import { assert, chooseDevice, driveWithProfile, headsOverValues, noSidewaysScroll, open } from "./helpers.mjs";

export default {
  name: "watch list: a writable point changed in its row, behind the unlock, with the confirmation",
  async setup(api) {
    await driveWithProfile(api);
  },
  async run({ page, base, api }) {
    await open(page, base);
    await chooseDevice(page, "Drive");
    await page.click("#next");
    for (const point of ["Set frequency", "Output frequency"]) {
      await page.click(`.row.mpoints:has-text('${point}')`);
      await page.click("[data-act=toggle-watch]");
      await page.waitForSelector("[data-act=toggle-watch][aria-pressed=true]");
    }
    await page.keyboard.press("4");
    await page.waitForSelector(".row.mwatch:has-text('24.98 Hz')");
    // only the writable point offers Change …
    const set = ".row.mwatch:has-text('Set frequency')";
    await page.waitForSelector(`${set} [data-act=ask-watch-write]`);
    assert.equal(await page.locator(".row.mwatch:has-text('Output frequency') [data-act=ask-watch-write]").count(), 0);
    await headsOverValues(page, "mwatch");
    // the unlock first, and the server refuses until then
    await page.click(`${set} [data-act=ask-watch-write]`);
    assert.match(await page.textContent(".watch-ask .ask"), /Unlock writing for this session/);
    await assert.rejects(api("write", "POST", { key: "tcp:127.0.0.3:5020/2", point: "Set frequency", value: "30" }), /locked/);
    await page.click(".watch-ask [data-act=unlock]");
    await page.waitForSelector(".watch-ask #write-value");
    // what the point takes, a value it refuses, then the confirmation and the write
    assert.match(await page.textContent(".watch-ask .ask"), /from 0 to 50/);
    await page.fill("#write-value", "70");
    await page.click("[data-act=write-check]");
    await page.waitForSelector(".toast:has-text('70 is outside')");
    assert.equal(await page.locator("[data-act=write]").count(), 0, "no confirmation for a value refused");
    await page.fill("#write-value", "33");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".watch-ask .ask b:has-text('Write 33 to Set frequency?')");
    // the list goes on reading meanwhile; the question stays
    await page.waitForTimeout(2500);
    await page.click(".watch-ask [data-act=write]");
    // the simulator is shared with the other tests: the old value is whatever they left
    await page.waitForSelector(".toast:has-text('Written: 33 Hz (was ')");
    await page.waitForSelector(`${set}:has-text('33 Hz')`);
    assert.equal(await page.locator(".watch-ask").count(), 0, "the question closes after the write");
    await page.waitForSelector(".status .chip:has-text('1 changed by you')");
    // Cancel closes the question without writing
    await page.click(`${set} [data-act=ask-watch-write]`);
    await page.click(".watch-ask [data-act=cancel-ask]");
    assert.equal(await page.locator(".watch-ask").count(), 0);
    const journal = await api("journal");
    assert.equal(journal.entries.length, 1);
    // at phone width the row and its question fit
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click(`${set} [data-act=ask-watch-write]`);
    await page.waitForSelector(".watch-ask #write-value");
    await noSidewaysScroll(page);
    await page.click(".watch-ask [data-act=cancel-ask]");
  },
};
