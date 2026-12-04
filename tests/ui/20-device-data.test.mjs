import { assert, chooseDevice, driveWithProfile, noSidewaysScroll, open, SIM_PORT } from "./helpers.mjs";

// The right column only when something is chosen: the device list and the point list have none
// until a row (or the device's own data) is asked for; the width the user dragged returns with it.
// Every function of a device's data stays reachable: name, profile, Compare with, Read, Explore,
// Import register list, Ask who it is, Report server ID, Test connection, remove, the facts and the exports.
const DATA_ACTIONS = ["read-device", "explore-device", "import-for-device", "identify", "server-id", "test-connection", "ask-remove-device"];

export default {
  name: "device data: no right column until something is chosen, the device data open from the navigation, More and the context menu",
  async setup(api) {
    const key = await driveWithProfile(api);
    const profile = (await api("site")).devices.find((device) => device.key === key).profile;
    await api("devices/add", "POST", { key: `tcp:127.0.0.3:${SIM_PORT}/3`, name: "Drive B" });
    await api("devices/update", "POST", { key: `tcp:127.0.0.3:${SIM_PORT}/3`, profile });
  },
  async run({ page, base }) {
    await page.setViewportSize({ width: 1366, height: 900 });
    await open(page, base);
    const column = () => page.locator(".workspace > .detail").count();
    const listWidth = () => page.$eval(".listwrap", (list) => Math.round(list.getBoundingClientRect().width));
    const workspaceWidth = () => page.$eval(".workspace", (workspace) => Math.round(workspace.getBoundingClientRect().width));

    // the device list: no column, the list takes the whole width
    await page.waitForSelector(".row.mdevices");
    assert.equal(await column(), 0, "no column in the device list while nothing is chosen");
    // WebKit on CI lays the grid out a moment after the rows appear
    await page.waitForFunction(() => Math.abs(document.querySelector(".listwrap").getBoundingClientRect().width
      - document.querySelector(".workspace").getBoundingClientRect().width) <= 1, null, { timeout: 3000 }).catch(() => {});
    const [list, whole] = [await listWidth(), await workspaceWidth()];
    assert.ok(Math.abs(list - whole) <= 1, `the list takes the whole width (${list} of ${whole})`);
    assert.equal(await page.locator("#resize-detail:visible").count(), 0, "no border to drag without a column");
    // a device chosen with Ctrl shows its data beside the list; Close and Esc end it
    await page.click(".row.mdevices:has-text('Drive B')", { modifiers: ["Control"] });
    await page.waitForSelector(".workspace > .detail .dhead:has-text('Drive B')");
    await page.click(".detail .close-data");
    await page.waitForFunction(() => !document.querySelector(".workspace > .detail"));
    await page.click(".row.mdevices:has-text('Drive B')", { modifiers: ["Control"] });
    await page.waitForSelector(".workspace > .detail");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".workspace > .detail"));

    // a click on the device in the navigation opens it and its data beside the list
    await chooseDevice(page, "Drive");
    await page.waitForSelector(".workspace > .detail .dhead b:text-is('Drive')");
    for (const act of DATA_ACTIONS) assert.ok(await page.isVisible(`.detail [data-act=${act}]`), `${act} is in the device data`);
    assert.ok(await page.isVisible(".detail #device-name"), "the name");
    assert.ok(await page.isVisible(".detail #device-profile"), "the profile");
    assert.ok(await page.isVisible(".detail #compare-with"), "Compare with, for a device whose profile another one has");
    assert.equal(await page.locator(".detail a[href^='/api/points.csv']").count(), 1);
    assert.equal(await page.locator(".detail a[href^='/api/points.xlsx']").count(), 1);
    assert.match(await page.textContent(".detail .facts"), /Learnt/);
    await page.click(".detail [data-act=server-id]");
    await page.waitForSelector(".detail #server-id-answer");
    await page.click(".detail [data-act=ask-remove-device]");
    await page.waitForSelector(".detail .ask [data-act=remove-device]");
    await page.click(".detail .close-data");
    await page.waitForFunction(() => !document.querySelector(".workspace > .detail"));
    assert.ok(Math.abs((await listWidth()) - (await workspaceWidth())) <= 1, "the point list takes the whole width");
    await page.click("#next");
    await page.waitForSelector(".row.mpoints");

    // More → Device data opens it again, Esc closes it
    await page.click("#more-menu");
    await page.click("[data-act=open-device-detail]");
    await page.waitForSelector(".workspace > .detail .dhead b:text-is('Drive')");
    assert.equal(await page.locator(".detail [data-act=ask-remove-device]").count(), 1);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".workspace > .detail"));

    // the width the user dragged returns when the column opens
    await page.click("#more-menu");
    await page.click("[data-act=open-device-detail]");
    await page.waitForSelector(".workspace > .detail");
    const box = await page.locator("#resize-detail").boundingBox();
    const y = box.y + Math.min(box.height / 2, 200);
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 80, y, { steps: 5 });
    await page.mouse.up();
    const dragged = await page.$eval(".detail", (detail) => Math.round(detail.getBoundingClientRect().width));
    await page.click(".detail .close-data");
    await page.click(".row.mpoints:has-text('Output frequency')");
    await page.waitForSelector(".workspace > .detail.point-detail");
    assert.ok(Math.abs((await page.$eval(".detail", (detail) => Math.round(detail.getBoundingClientRect().width))) - dragged) <= 2, "a point opens the column at the dragged width");
    // a chosen point shows the point, not the device; Esc ends the choice and the column goes
    assert.equal(await page.locator(".detail [data-act=ask-remove-device]").count(), 0);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".workspace > .detail"));

    // the context menu of the points and of the device in the navigation
    await page.click(".row.mpoints:has-text('Run')", { button: "right" });
    await page.click(".context-menu button:has-text('Device data')");
    await page.waitForSelector(".workspace > .detail .dhead b:text-is('Drive')");
    assert.ok(Math.abs((await page.$eval(".detail", (detail) => Math.round(detail.getBoundingClientRect().width))) - dragged) <= 2, "the dragged width returned");
    await page.click(".detail .close-data");
    await page.click(".tree .node.level-3 .label:has-text('Drive B')", { button: "right" });
    await page.click(".context-menu button:has-text('Device data')");
    await page.waitForSelector(".workspace > .detail .dhead b:text-is('Drive B')");
    // another page and back: the device data stay closed
    await page.evaluate(() => { location.hash = "#/explorer"; });
    await page.waitForFunction(() => !document.querySelector(".workspace"));
    await page.evaluate(() => { location.hash = "#/workspace"; });
    await page.waitForSelector(".workspace");
    assert.equal(await column(), 0, "the device data are closed after another page");
    await page.click("#more-menu");
    await page.click("[data-act=open-device-detail]");
    await page.waitForSelector(".workspace > .detail .dhead b:text-is('Drive B')");

    // below 1200 px the data cover the list, and open only by More → Device data
    await page.click(".detail .close-data");
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.locator(".detail.open").count(), 0, "no column on a phone until the device data are asked for");
    await page.click("#more-menu");
    await page.click("[data-act=open-device-detail]");
    await page.waitForSelector(".detail.open .dhead b:text-is('Drive B')");
    await noSidewaysScroll(page);
    if (process.env.MODBUSIO_SHOTS) await page.screenshot({ path: process.env.MODBUSIO_SHOTS + "/device-data-phone.png" });
    await page.click(".detail.open .back");
    await page.waitForFunction(() => !document.querySelector(".detail.open"));

    // for the eye: the column open beside the point list and the empty list, per width and theme
    if (process.env.MODBUSIO_SHOTS) {
      for (const [width, theme] of [[1366, "light"], [1366, "dark"], [1920, "light"], [1920, "dark"]]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate((look) => localStorage.setItem("modbusio.theme", look), theme);
        await page.reload();
        await page.waitForSelector(".side-card", { state: "attached" });
        await chooseDevice(page, "Drive");
        await page.waitForSelector(".workspace > .detail");
        await page.screenshot({ path: `${process.env.MODBUSIO_SHOTS}/device-data-${width}-${theme}.png` });
        await page.click(".detail .close-data");
        await page.screenshot({ path: `${process.env.MODBUSIO_SHOTS}/no-column-${width}-${theme}.png` });
      }
    }
  },
};
