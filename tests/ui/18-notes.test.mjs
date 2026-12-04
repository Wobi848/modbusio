import { assert, noSidewaysScroll, open } from "./helpers.mjs";

// Notes above a list are one line: the technical text behind Details, Hide moves them into the
// status bar, and the empty pages lead to what to do next.
export default {
  name: "notes in one line: details, hide, status bar count; empty pages lead",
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

    // empty pages lead to the point list and to a device
    await page.setViewportSize({ width: 1366, height: 900 });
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
