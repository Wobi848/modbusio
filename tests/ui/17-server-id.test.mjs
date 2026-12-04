import { assert, chooseDevice, driveWithProfile, noSidewaysScroll, open, SIM_PORT } from "./helpers.mjs";

// Report Server ID (0x11) beside "Ask who it is" in a device's details: the parts of the answer,
// kept on the device, and a device that does not offer it said in words.
export default {
  name: "report server ID shows its parts, and a device without it says so",
  async setup(api) {
    await driveWithProfile(api);
    await api("devices/add", "POST", { key: `tcp:127.0.0.3:${SIM_PORT}/5`, name: "Room" });
  },
  async run({ page, base }) {
    await page.setViewportSize({ width: 1366, height: 900 });
    await open(page, base);
    await chooseDevice(page, "Drive");
    await page.click("[data-act=server-id]");
    await page.waitForSelector("#server-id-answer.server-id");
    const answer = await page.textContent("#server-id-answer");
    assert.match(answer, /Server ID\s*07/);
    assert.match(answer, /OFF \(00\)/);
    assert.match(answer, /46 55 2D 37 20 33 2E 30 34 · FU-7 3\.04/);
    // kept on the device: its facts name it
    await page.waitForSelector(".facts:not(#server-id-answer .facts) dd:has-text('07 · FU-7 3.04')");
    if (process.env.MODBUSIO_SHOTS) await page.screenshot({ path: process.env.MODBUSIO_SHOTS + "/server-id.png" });

    await chooseDevice(page, "Room");
    assert.equal(await page.locator("#server-id-answer").count(), 0, "the drive's answer is not shown for another device");
    await page.click("[data-act=server-id]");
    await page.waitForSelector("#server-id-answer.strip");
    assert.equal(await page.textContent("#server-id-answer"), "The device does not offer Report Server ID (exception 01).");

    // at phone width, dark, the answer fits in the details
    await page.evaluate(() => localStorage.setItem("modbusio.theme", "dark"));
    await page.reload();
    await page.waitForSelector(".side-card", { state: "attached" });
    await chooseDevice(page, "Drive");
    await page.click(".empty [data-act=read-device]");
    await page.click(".detail .close-data");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click("#more-menu");
    await page.click("[data-act=open-device-detail]");
    await page.click(".detail.open [data-act=server-id]");
    await page.waitForSelector(".detail.open #server-id-answer.server-id");
    await noSidewaysScroll(page);
    const overflow = await page.$eval(".detail.open #server-id-answer", (section) => section.scrollWidth - section.clientWidth);
    assert.ok(overflow <= 1, `the answer is cut off by ${overflow} px`);
    if (process.env.MODBUSIO_SHOTS) await page.screenshot({ path: process.env.MODBUSIO_SHOTS + "/server-id-phone-dark.png" });
  },
};
