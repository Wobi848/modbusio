import { assert, driveWithProfile, noSidewaysScroll, open, SIM_PORT } from "./helpers.mjs";

const drive = `tcp:127.0.0.3:${SIM_PORT}/2`;
const driveRtu = `rtu-tcp:127.0.0.4:${SIM_PORT}/2`;
const meter = `tcp:127.0.0.2:${SIM_PORT}/1`;
const row = (key) => `.row.mdevices[data-id="${key}"]`;

export default {
  name: "device list: one point changed on several devices of one profile, the others named as left out",
  async setup(api) {
    await driveWithProfile(api);
    const site = await api("site");
    const profile = site.devices.find((device) => device.key === drive).profile;
    await api("devices/add", "POST", { key: driveRtu, name: "Drive RTU" });
    await api("devices/update", "POST", { key: driveRtu, profile });
    await api("devices/add", "POST", { key: meter, name: "Meter" });
  },
  async run({ page, base, api }) {
    await open(page, base);
    await page.click(row(drive), { modifiers: ["Control"] });
    await page.click(row(driveRtu), { modifiers: ["Control"] });
    await page.click(row(meter), { modifiers: ["Control"] });
    await page.click(row(meter), { button: "right" });
    await page.waitForSelector(".context-menu button:has-text('Change a point on these devices …')");
    await page.keyboard.press("Escape");
    await page.click(".detail.many [data-act=change-on-devices]");
    // the profile's first writable point, on both drives; the meter without profile left out
    await page.waitForSelector(".change-many h2:has-text('Change 2 points')");
    const form = await page.textContent(".change-many");
    assert.match(form, /profile FU-7/);
    assert.match(form, /Meter[\s\S]*no profile: left out/);
    assert.equal(await page.inputValue("#many-point"), "Set frequency");
    assert.equal(await page.locator(".row.mdevices:not(.head)").count(), 0, "the list gives way to the form");
    // another point of the profile: its rows anew
    await page.selectOption("#many-point", "Run");
    await page.waitForSelector(".change-many .row.mmany:has-text('Run') >> nth=1");
    await page.selectOption("#many-point", "Set frequency");
    await page.waitForSelector(".change-many .row.mmany:has-text('Set frequency') >> nth=1");
    await page.click(".change-many [data-act=unlock]");
    await page.waitForSelector("#many-all");
    await page.fill("#many-all", "37");
    await page.click("[data-act=many-check]");
    await page.waitForSelector(".change-many .ask b:has-text('Write 2 points?')");
    await page.click("[data-act=many-write]");
    await page.waitForSelector(".change-many h2:has-text('Written 2 · refused 0 · not sent 0')", { timeout: 20000 });
    const entries = (await api("journal")).entries;
    assert.deepEqual(entries.map((entry) => entry.device).sort(), [drive, driveRtu].sort());
    assert.equal(entries[0].group, entries[1].group);
    await page.setViewportSize({ width: 390, height: 844 });
    await noSidewaysScroll(page);
    await page.click("[data-act=many-close]");
    await page.waitForSelector(row(drive));
  },
};
