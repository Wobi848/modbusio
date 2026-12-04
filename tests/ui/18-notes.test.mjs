import { assert, chooseDevice, driveWithProfile, noSidewaysScroll, open } from "./helpers.mjs";

// Notes above a list are one line: the technical text behind Details, Hide moves them into the
// status bar, and the empty pages lead to what to do next.
export default {
  name: "notes in one line: details, hide, status bar count; empty pages lead",
  async setup(api) {
    await driveWithProfile(api);
  },
  async run({ page, base, api }) {
    await page.setViewportSize({ width: 1366, height: 900 });
    // a failed line carries the operating system's words; the gateway note is one sentence already
    const scan = await api("scan");
    const notes = [
      { code: "line_failed", line: "/dev/ttyUSB0", reason: "os error 98: address in use", text: "Asking on /dev/ttyUSB0 stopped: os error 98: address in use." },
      { code: "gateway", address: "10.0.0.7:502", text: "10.0.0.7:502 is a gateway: search the units behind it." },
    ];
    await page.route("**/api/scan", (route) => route.fulfill({ json: { ...scan, notes } }));
    await open(page, base);
    await page.waitForSelector(".strip.note");

    const line = page.locator(".strip.note", { hasText: "Asking on /dev/ttyUSB0 stopped." });
    assert.doesNotMatch(await line.textContent(), /os error/, "the technical text is not in the line");
    assert.equal(await page.locator(".strip.note").count(), 2);
    assert.equal(await page.locator(".strip.note [data-act=note-details]").count(), 1, "only a note with a line of its own has Details");
    if (process.env.MODBUSIO_SHOTS) await page.screenshot({ path: process.env.MODBUSIO_SHOTS + "/notes-lines.png" });

    await line.locator("[data-act=note-details]").click();
    assert.match(await page.textContent(".note-technical"), /os error 98: address in use/);
    assert.equal(await page.getAttribute("[data-act=note-details]", "aria-expanded"), "true");
    await page.click("[data-act=note-details]");
    assert.equal(await page.locator(".note-technical").count(), 0, "Details closes again");

    // Hide: the notes go into the status bar with their count, and open again from there
    await page.locator(".strip.note").first().locator("[data-act=hide-notes]").click();
    assert.equal(await page.locator(".strip.note").count(), 0);
    assert.equal(await page.textContent(".notes-chip"), "2 notes");
    await page.click(".notes-chip");
    assert.equal(await page.locator(".strip.note").count(), 2);
    assert.equal(await page.locator(".notes-chip").count(), 0);

    // not kept over a reload
    await page.locator(".strip.note").first().locator("[data-act=hide-notes]").click();
    await page.reload();
    await page.waitForSelector(".strip.note");
    assert.equal(await page.locator(".notes-chip").count(), 0, "hidden notes are shown again after a reload");
    await noSidewaysScroll(page);

    // phone width: the line wraps, the buttons stay in view
    await page.setViewportSize({ width: 390, height: 800 });
    await noSidewaysScroll(page);
    await page.unroute("**/api/scan");

    // a device's page: "could not be read" is a note like the others, and Live does not undo Hide
    await page.route("**/api/devices/read", async (route) => {
      const answer = await (await route.fetch()).json();
      await route.fulfill({ json: { ...answer, failed: 1, notes: [{ code: "slow_answers", unit: 2, max_ms: 900, text: "Unit 2 answers slowly (up to 900 ms)." }] } });
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.reload();
    await chooseDevice(page, "Drive");
    await page.click("#next");
    await page.waitForSelector(".strip.note:has-text('1 point could not be read')");
    assert.equal(await page.locator(".strip.note").count(), 2);
    assert.equal(await page.locator(".strip.note [data-act=hide-notes]").count(), 2, "each note has Hide");
    await page.locator(".strip.note").first().locator("[data-act=hide-notes]").click();
    assert.equal(await page.textContent(".notes-chip"), "2 notes");
    await page.click("#more-menu");
    await page.click("[data-act=toggle-live]");
    await page.waitForSelector("[data-act=toggle-live][aria-pressed=true]");
    await page.waitForTimeout(5000);
    assert.equal(await page.locator(".strip.note").count(), 0, "a live reading leaves hidden notes hidden");
    assert.equal(await page.textContent(".notes-chip"), "2 notes");
    await page.click(".notes-chip");
    await page.locator(".strip.note [data-act=note-details]").click();
    await page.waitForTimeout(5000);
    assert.equal(await page.locator(".note-technical").count(), 1, "a live reading leaves Details open");
    await page.click("#more-menu");
    await page.click("[data-act=toggle-live]");
    await page.waitForSelector("[data-act=toggle-live][aria-pressed=false]");
    // hidden here, they are not hidden unseen on the device list
    await page.locator(".strip.note").first().locator("[data-act=hide-notes]").click();
    await page.click(".tabs [data-act=select-device][data-key='']");
    assert.equal(await page.locator(".notes-chip").count(), 0, "hiding is for the page it was done on");
    await page.unroute("**/api/devices/read");

    // an exploration that stopped: in words, the server's text behind Details
    await page.route("**/api/explore", async (route) => {
      const answer = await (await route.fetch()).json();
      await route.fulfill({ json: { ...answer, stopped: { code: "open", text: "connection refused (os error 111)" } } });
    });
    await page.goto(`${base}/#/explorer`);
    await page.waitForSelector("[data-act=explore]");
    await page.click("[data-act=explore]");
    const stopped = page.locator(".strip.note", { hasText: "Exploring stopped" });
    await stopped.waitFor();
    assert.doesNotMatch(await stopped.textContent(), /os error/);
    await stopped.locator("[data-act=note-details]").click();
    assert.match(await page.textContent(".note-technical"), /os error 111/);
    await stopped.locator("[data-act=hide-notes]").click();
    assert.match(await page.textContent(".notes-chip"), /^\d+ notes?$/, "the stopped note counts with the others");
    await page.unroute("**/api/explore");

    // empty pages lead to the point list and to a device
    await page.setViewportSize({ width: 1366, height: 900 });
    // a site without devices: Registers has nothing to explore yet
    const site = await api("site");
    await page.route("**/api/site", (route) => route.fulfill({ json: { ...site, devices: [] } }));
    await page.goto(`${base}/#/workspace`);
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    await page.reload();
    for (const [area, label] of [["recording", "Open the point list"], ["watch", "Open the point list"], ["explorer", "Choose a device"]]) {
      await page.goto(`${base}/#/${area}`);
      const button = page.locator(`.empty .actions button:has-text('${label}')`);
      await button.waitFor();
      await button.click();
      await page.waitForSelector(".tree");
      assert.equal(await page.locator(".tab, nav.tabs a[aria-current=page]").first().getAttribute("data-area"), "workspace", `${area}: the button leads to the devices`);
    }
  },
};
