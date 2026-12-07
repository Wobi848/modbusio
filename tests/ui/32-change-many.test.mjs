import { assert, driveWithProfile, noSidewaysScroll, open, SIM_PORT } from "./helpers.mjs";

const drive = `tcp:127.0.0.3:${SIM_PORT}/2`;
const driveRtu = `rtu-tcp:127.0.0.4:${SIM_PORT}/2`;
const watched = [
  { key: drive, point: "Set frequency" },
  { key: driveRtu, point: "Set frequency" },
  { key: drive, point: "Output frequency" },
];

export default {
  name: "watch list: several points chosen, changed at once behind the unlock, and put back as a set",
  async setup(api) {
    await driveWithProfile(api);
    const site = await api("site");
    const profile = site.devices.find((device) => device.key === drive).profile;
    await api("devices/add", "POST", { key: driveRtu, name: "Drive RTU" });
    await api("devices/update", "POST", { key: driveRtu, profile });
  },
  async run({ page, base, api }) {
    await open(page, base, { area: "watch" });
    await page.evaluate((watch) => localStorage.setItem("modbusio.memory", JSON.stringify({ area: "watch", watch })), watched);
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll(".row.mwatch:not(.head) .value .num").length === 3
      && [...document.querySelectorAll(".row.mwatch:not(.head) .value")].every((cell) => /Hz/.test(cell.textContent)));
    // choosing several without Ctrl: the tick boxes; the strip counts and offers the actions
    await page.click("[data-act=choose-several]");
    for (const row of await page.locator(".row.mwatch:not(.head)").all()) await row.click();
    await page.waitForSelector(".chosen-strip:has-text('3 chosen')");
    await page.click(".chosen-strip [data-act=change-chosen]");
    // the point its profile does not mark writable stays in the list, left out with why
    await page.waitForSelector(".change-many h2:has-text('Change 2 points')");
    assert.match(await page.textContent(".change-many .row.missing"), /Output frequency[\s\S]*not writable in its profile/);
    // locked: the unlock first, and the server refuses the set until then
    await page.waitForSelector(".change-many [data-act=unlock]");
    await assert.rejects(api("write-points", "POST", { writes: [{ key: drive, point: "Set frequency", value: "35" }], check: true }), /locked/);
    await page.click(".change-many [data-act=unlock]");
    // the same unit and type: one value for all
    await page.waitForSelector("#many-all");
    await page.fill("#many-all", "35");
    await page.click("[data-act=many-check]");
    await page.waitForSelector(".change-many .ask b:has-text('Write 2 points?')");
    const confirm = await page.textContent(".change-many");
    assert.match(confirm, /35 Hz/);
    assert.match(confirm, /serial line/, "a device behind the RTU gateway is on a serial line");
    // the list goes on reading meanwhile; the confirmation stays
    await page.waitForTimeout(2500);
    await page.click("[data-act=many-write]");
    await page.waitForSelector(".change-many h2:has-text('Written 2 · refused 0 · not sent 0')", { timeout: 20000 });
    assert.equal(await page.locator(".change-many .chip:has-text('written, was')").count(), 2);
    const written = (await api("journal")).entries;
    assert.equal(written.length, 2);
    assert.ok(written[0].group && written[0].group === written[1].group, "both writes are one set in the log");
    // put back as a set, after its own confirmation
    await page.click("[data-act=many-put-back]");
    await page.waitForSelector(".change-many .ask b:has-text('Put back 2 points to their old values?')");
    await page.click("[data-act=many-put-back-go]");
    await page.waitForSelector(".toast:has-text('2 points put back.')", { timeout: 20000 });
    assert.equal(await page.locator(".change-many").count(), 0, "the list is back");
    assert.equal((await api("journal")).entries.length, 4);
    // F2 opens the change for the rows chosen; Cancel closes it without writing
    await page.waitForSelector(".chosen-strip:has-text('3 chosen')");
    await page.focus("#list-watch");
    await page.keyboard.press("F2");
    await page.waitForSelector(".change-many h2:has-text('Change 2 points')");
    // at phone width the form fits
    await page.setViewportSize({ width: 390, height: 844 });
    await noSidewaysScroll(page);
    await page.click(".change-many [data-act=many-close]");
    assert.equal((await api("journal")).entries.length, 4);
    // Remove chosen takes the rows off the list
    await page.click(".chosen-strip [data-act=unwatch-chosen]");
    await page.waitForSelector(".toast:has-text('3 points no longer watched.')");
    assert.equal(await page.locator(".row.mwatch:not(.head)").count(), 0);
  },
};
