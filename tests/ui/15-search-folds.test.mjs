import { assert, open, openFold } from "./helpers.mjs";

const expanded = (page, name) => page.getAttribute(`#fold-${name}`, "aria-expanded");

export default {
  name: "search settings: groups closed while empty, titles name what is set, explanations on request, buttons always in sight",
  async run({ page, base }) {
    await open(page, base);
    await page.click("#search-settings");
    await page.click("#mode-gateway");

    // nothing set: both groups closed, their fields hidden but in the page, no explanation
    assert.equal(await expanded(page, "narrow"), "false");
    assert.equal(await expanded(page, "slow"), "false");
    assert.equal(await page.isVisible("#search-to"), false);
    assert.equal(await page.locator(".search-settings .hint").count(), 0);
    assert.equal(await page.textContent("#fold-slow"), "▸Slow devices");

    // something set: the group opens and its title names it
    await openFold(page, "slow");
    await page.fill("#search-timeout", "1000");
    assert.equal(await expanded(page, "slow"), "true");
    assert.match(await page.textContent("#fold-slow"), /Slow devices · wait 1000 ms/);
    await openFold(page, "narrow");
    await page.fill("#search-to", "20");
    assert.match(await page.textContent("#fold-narrow"), /Narrow the search · last unit 20/);

    // closed by hand it stays closed, with the title still naming what is set
    await page.click("#fold-slow");
    assert.equal(await page.isVisible("#search-timeout"), false);
    assert.match(await page.textContent("#fold-slow"), /wait 1000 ms/);
    await page.fill("#search-gateway", "10.0.0.1:502");
    assert.equal(await expanded(page, "slow"), "false", "a redraw keeps what was chosen by hand");

    // explanations: off until switched on, kept in this browser
    assert.equal(await page.textContent("#explanations"), "Show explanations");
    await page.click("#explanations");
    assert.equal(await page.textContent("#explanations"), "Hide explanations");
    await page.waitForSelector(".search-settings .sub");
    await page.reload();
    await page.click("#search-settings");
    assert.equal(await page.textContent("#explanations"), "Hide explanations");
    await page.click("#mode-gateway");
    assert.ok(await page.locator(".search-settings .hint").count() > 0, "the hints are shown again");
    await page.click("#explanations");
    assert.equal(await page.locator(".search-settings .hint").count(), 0);

    // the dialog opened anew starts from what is set, not from what was clicked before
    await page.keyboard.press("Escape");
    await page.click("#search-settings");
    assert.equal(await expanded(page, "slow"), "true");

    // Cancel and Search stay in sight on a phone, however the groups are; measured in one step,
    // because the dialog is drawn anew when the window changes its size
    await page.setViewportSize({ width: 390, height: 600 });
    for (const name of ["narrow", "slow"]) {
      await openFold(page, name);
      const rects = await page.evaluate(() => [".modal [data-act=close-menu]", ".modal [data-act=search]", ".modal-box"].map((selector) => {
        const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
        return { selector, x, y, width, height };
      }));
      for (const box of rects) {
        assert.ok(box.y >= 0 && box.y + box.height <= 600 && box.x >= 0 && box.x + box.width <= 390, `${box.selector} is on screen: ${JSON.stringify(box)}`);
      }
    }
  },
};
