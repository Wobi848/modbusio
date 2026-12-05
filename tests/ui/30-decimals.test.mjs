import { assert, chooseDevice, open, SIM_PORT } from "./helpers.mjs";

export default {
  name: "decimals: a point's field in the profile editor refuses 7, rounds the value in the workspace, empty shows all again",
  async setup(api) {
    const key = `tcp:127.0.0.3:${SIM_PORT}/1`;
    await api("devices/add", "POST", { key, name: "Heat meter" });
    const profile = await api("profiles", "POST", {
      id: "", name: "HM-50", order: "CDAB",
      points: [{ name: "Flow", area: "holding_register", address: 6, type: "f32", factor: 1, unit: "m³/h" }],
    });
    await api("devices/update", "POST", { key, profile: profile.id });
  },
  async run({ page, base }) {
    await open(page, base, { area: "profiles" });
    await page.click(".row.mprofiles:not(.head)");
    await page.click("[data-act=edit-point]");
    await page.fill("#point-decimals", "7");
    await page.click("[data-act=save-profile]");
    await page.waitForSelector(".toast:has-text('whole number from 0 to 6')");
    await page.fill("#point-decimals", "3");
    await page.click("[data-act=save-profile]");
    await page.waitForSelector(".toast:has-text('saved')");
    await page.keyboard.press("1");
    await chooseDevice(page, "Heat meter");
    await page.click("#next");
    // the meter's flow is 0.85: three decimals add a zero
    await page.waitForSelector(".row.mpoints:has-text('0.850 m³/h')");
    await page.click(".row.mpoints:has-text('Flow')");
    assert.match(await page.textContent(".detail"), /Decimals\s*3/);
    await page.keyboard.press("3");
    await page.click("[data-act=edit-point]");
    assert.equal(await page.inputValue("#point-decimals"), "3");
    await page.fill("#point-decimals", "");
    await page.click("[data-act=save-profile]");
    await page.waitForSelector(".toast:has-text('saved')");
    await page.keyboard.press("1");
    // saving the profile forgets what was read with the old one
    await page.click("#next");
    await page.waitForSelector(".row.mpoints:has-text('0.85 m³/h')");
  },
};
