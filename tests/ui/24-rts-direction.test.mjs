import { assert, open, openFold } from "./helpers.mjs";

const expanded = (page, name) => page.getAttribute(`#fold-${name}`, "aria-expanded");

export default {
  name: "serial settings: direction by RTS folded under Adapter, off by default, its title names the delays",
  async run({ page, base }) {
    await open(page, base);
    await page.click("#search-settings");
    await page.click("#mode-serial");

    // off: the group is closed and says only its name; the control is in the page, unchecked
    assert.equal(await expanded(page, "adapter"), "false");
    assert.equal(await page.textContent("#fold-adapter"), "▸Adapter");
    assert.equal(await page.isVisible("#search-rts"), false);

    // turned on: the title shows it at once, the delays can be typed
    await openFold(page, "adapter");
    assert.equal(await page.isChecked("#search-rts"), false);
    await page.check("#search-rts");
    assert.match(await page.textContent("#fold-adapter"), /Adapter · RTS 2\/2 ms/);
    await page.fill("#search-rts-before", "3");
    await page.fill("#search-rts-after", "10");
    assert.match(await page.textContent("#fold-adapter"), /Adapter · RTS 3\/10 ms/);

    // kept over a reload, and the group opens by itself as it holds something set
    await page.reload();
    await page.click("#search-settings");
    await page.click("#mode-serial");
    assert.equal(await expanded(page, "adapter"), "true");
    assert.equal(await page.inputValue("#search-rts-after"), "10");

    // turned off again: the title is the name only
    await page.uncheck("#search-rts");
    assert.equal(await page.textContent("#fold-adapter"), "▾Adapter");

    // a delay that is no number is refused in words, not sent
    await page.check("#search-rts");
    await page.fill("#search-rts-before", "5000");
    await page.click("[data-act=search]");
    await page.waitForSelector("text=Delays are whole milliseconds from 0 to 1000.");

    // Cancel and Search stay in sight on a phone with the group open
    await page.setViewportSize({ width: 390, height: 600 });
    const rects = await page.evaluate(() => [".modal [data-act=close-menu]", ".modal [data-act=search]", ".modal-box"].map((selector) => {
      const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
      return { selector, x, y, width, height };
    }));
    for (const box of rects) {
      assert.ok(box.y >= 0 && box.y + box.height <= 600 && box.x >= 0 && box.x + box.width <= 390, `${box.selector} is on screen: ${JSON.stringify(box)}`);
    }
  },
};
