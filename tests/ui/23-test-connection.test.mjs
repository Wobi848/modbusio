import { assert, chooseDevice, driveWithProfile, noSidewaysScroll, open, SIM_PORT } from "./helpers.mjs";

// Test connection (F.6) in Add device and in a device's data: the connect time, then one read,
// each result in words; a port with nothing behind it is said to refuse.
export default {
  name: "test connection says what it found, in Add device and in the device data",
  async setup(api) {
    await driveWithProfile(api);
  },
  async run({ page, base }) {
    await page.setViewportSize({ width: 1366, height: 900 });
    await open(page, base);
    // Add device …: the key typed, not added yet
    await page.click(".tabs a[data-area=workspace]");
    const devicesBefore = await page.locator(".row.mdevices").count();
    await page.click("#more-menu");
    await page.click("[data-act=add-device-menu]");
    await page.fill("#add-key", `tcp:127.0.0.3:${SIM_PORT}/5`);
    await page.click(".add-device [data-act=test-connection]");
    await page.waitForSelector(".add-device #connection-test-answer");
    const answer = await page.textContent(".add-device #connection-test-answer");
    // the gateway's connection is open from the drive's reading: used as it is, not cut
    assert.match(answer, /Connected in \d+ ms\.|Connected already: the open connection is used, not cut\./);
    assert.match(answer, /Answered in \d+ ms\./);
    assert.match(answer, /Read: Holding registers, address 0\./);
    assert.equal(await page.inputValue("#add-key"), `tcp:127.0.0.3:${SIM_PORT}/5`, "the typed key stays");
    assert.equal(await page.locator(".row.mdevices").count(), devicesBefore, "testing adds nothing");
    await page.fill("#add-key", "tcp:127.0.0.1:1/1");
    await page.click(".add-device [data-act=test-connection]");
    await page.waitForSelector(".add-device #connection-test-answer li.bad");
    assert.match(await page.textContent(".add-device #connection-test-answer"), /Connection refused/);
    assert.equal(await page.locator(".add-device #connection-test-answer li").count(), 1, "no read after a refused connection");
    await page.click(".add-device [data-act=close-menu]");

    // phone width, dark: the answer fits
    await page.evaluate(() => localStorage.setItem("modbusio.theme", "dark"));
    await page.reload();
    await page.waitForSelector(".side-card", { state: "attached" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click("#more-menu");
    await page.click("[data-act=add-device-menu]");
    await page.fill("#add-key", "tcp:127.0.0.1:1/1");
    await page.click(".add-device [data-act=test-connection]");
    await page.waitForSelector(".add-device #connection-test-answer");
    await noSidewaysScroll(page);
    const overflow = await page.$eval(".add-device", (box) => box.scrollWidth - box.clientWidth);
    assert.ok(overflow <= 1, `the dialog is cut off by ${overflow} px`);
    await page.click(".add-device [data-act=close-menu]");
    await page.setViewportSize({ width: 1366, height: 900 });

    // the device data: its first known register
    await chooseDevice(page, "Drive");
    await page.click(".detail [data-act=test-connection]");
    await page.waitForSelector(".detail #connection-test-answer li.ok");
    const device = await page.textContent(".detail #connection-test-answer");
    assert.match(device, /Connected in \d+ ms\.|Connected already/);
    assert.match(device, /Answered in \d+ ms\./);
    assert.match(device, /address 1\./, "the first point of the profile");
    if (process.env.MODBUSIO_SHOTS) await page.screenshot({ path: process.env.MODBUSIO_SHOTS + "/test-connection.png" });
  },
};
