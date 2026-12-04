import { assert, open, openFold } from "./helpers.mjs";

const expanded = (page, name) => page.getAttribute(`#fold-${name}`, "aria-expanded");

export default {
  name: "serial settings: direction by RTS folded under Adapter, off by default; set for a port in the device list, no device key changes",
  async setup(api) {
    await api("devices/add", "POST", { key: "serial:COM3:9600:8E1/5", name: "Meter A" });
    await api("devices/add", "POST", { key: "serial:COM3:19200:8N1/6", name: "Meter B" });
  },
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

    // an existing port: More … of the chosen line, Apply says it did something, the tree shows it
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.reload();
    await page.waitForSelector(".node.port");
    const keys = () => page.$$eval(".row.mdevices:not(.head)", (rows) => rows.map((row) => row.dataset.key).sort());
    const before = await keys();
    assert.deepEqual(before, ["serial:COM3:19200:8N1/6", "serial:COM3:9600:8E1/5"]);
    assert.equal(await page.locator(".node.port .chip", { hasText: "RTS" }).count(), 0, "off: no mark on the line");
    await page.click(".node.port");
    await page.click("#more-menu");
    await page.click("[data-act=line-adapter-menu]");
    assert.equal(await page.isChecked("#line-rts"), false);
    await page.check("#line-rts");
    await page.fill("#line-rts-before", "4");
    await page.fill("#line-rts-after", "6");
    await page.click("[data-act=save-line-rts]");
    await page.waitForSelector("text=COM3: direction by RTS on, 4/6 ms");
    assert.equal(await page.locator(".node.port .chip", { hasText: "RTS" }).count(), 1, "the line is marked");
    assert.deepEqual(await keys(), before, "turning RTS on changes no device key");
    assert.equal(await page.locator("#line-rts").count(), 0, "the panel closes when applied");

    // it stays after a reload, and shows what was set when opened again
    await page.reload();
    await page.waitForSelector(".node.port .chip");
    await page.click(".node.port");
    await page.click("#more-menu");
    await page.click("[data-act=line-adapter-menu]");
    assert.equal(await page.inputValue("#line-rts-after"), "6");
    await page.fill("#line-rts-after", "5000");
    await page.click("[data-act=save-line-rts]");
    await page.waitForSelector("text=Delays are whole milliseconds from 0 to 1000.");
    await page.fill("#line-rts-after", "6");
    await page.uncheck("#line-rts");
    await page.click("[data-act=save-line-rts]");
    await page.waitForSelector("text=COM3: direction by RTS off.");
    assert.equal(await page.locator(".node.port .chip", { hasText: "RTS" }).count(), 0);
    assert.deepEqual(await keys(), before);

    // the panel fits a phone
    await page.setViewportSize({ width: 390, height: 800 });
    await page.click("#more-menu");
    await page.click("[data-act=line-adapter-menu]");
    for (const selector of ["#line-rts-before", "#line-rts-after", "[data-act=save-line-rts]"]) {
      const { x, width } = await page.locator(selector).boundingBox();
      assert.ok(x >= 0 && x + width <= 390, `${selector} is on screen`);
    }
  },
};
