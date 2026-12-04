import { assert, driveWithProfile, noSidewaysScroll, open } from "./helpers.mjs";

// Phone (390 px): one button Areas with the current area's name opens the list of the areas,
// Settings and Help with their words in the same list; the point list's views are a select field;
// the details cover the screen with Change value near the top; More … stays in the title bar.
// Every language: the longer words of German, French, Italian and Spanish are not cut off.
const LANGUAGES = ["en", "de", "fr", "it", "es"];

/** The words of the list that do not fit their place, by what they say. */
const cutOff = (page) => page.$$eval("#areas a, .side-foot a, #areas-button, #areas-button .cut", (items) => items
  .filter((item) => item.getClientRects().length && (item.scrollWidth > item.clientWidth + 1 || item.getBoundingClientRect().right > innerWidth + 1))
  .map((item) => item.textContent.trim()));

export default {
  name: "phone: Areas button with the list, views as a select field, details with Change value on top, in every language",
  async setup(api) {
    await driveWithProfile(api);
  },
  async run({ page, base }) {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, base);
    await page.waitForSelector(".row.mdevices:not(.head)");

    for (const language of LANGUAGES) {
      await page.evaluate((lang) => localStorage.setItem("modbusio.language", lang), language);
      await page.goto(`${base}/?${language}#/workspace`);
      await page.waitForSelector("#areas-button");
      // closed: only the button, no list, no tabs to swipe
      assert.equal(await page.locator("#areas a:visible, .side-foot a:visible").count(), 0, `${language}: the list is closed`);
      assert.equal(await page.getAttribute("#areas-button", "aria-expanded"), "false");
      const devices = (await page.textContent("#areas a[data-area=workspace] span")).trim();
      assert.match(await page.textContent("#areas-button .cut"), new RegExp(`^${devices}$`), `${language}: the button names the current area`);
      assert.deepEqual(await cutOff(page), [], `${language}: the button is cut off`);

      // open: every area, then Settings and Help with their words
      await page.click("#areas-button");
      assert.equal(await page.getAttribute("#areas-button", "aria-expanded"), "true");
      assert.equal(await page.locator("#areas > a:visible").count(), 8, `${language}: every area is listed`);
      const foot = await page.$$eval(".side-foot a:visible .side-label", (labels) => labels.map((label) => label.textContent.trim()));
      assert.equal(foot.length, 2, `${language}: Settings and Help with their words`);
      assert.ok(foot.every((word) => word.length > 1));
      assert.deepEqual(await cutOff(page), [], `${language}: the open list is cut off`);
      await noSidewaysScroll(page);

      // Watch list from the list: the page changes, the list closes, the button names the area
      await page.click("#areas a[data-area=watch]");
      await page.waitForFunction(() => location.hash === "#/watch");
      assert.equal(await page.locator("#areas a:visible").count(), 0, `${language}: the list closes after a choice`);
      await page.waitForSelector(`#areas-button .cut:text-is("${(await page.textContent("#areas a[data-area=watch] span")).trim()}")`);
      await page.click("#areas-button");
      await page.click(".side-foot a[data-area=settings]");
      await page.waitForFunction(() => location.hash === "#/settings");
      await page.waitForSelector(`#areas-button .cut:text-is("${foot[0]}")`);
      await page.click("#areas-button");
      await page.click(".side-foot a[data-area=help]");
      await page.waitForFunction(() => location.hash === "#/help");
      await page.waitForSelector(`#areas-button .cut:text-is("${foot[1]}")`);
      await page.click("#areas-button");
      await page.click("#areas-button");
      assert.equal(await page.locator("#areas a:visible").count(), 0, `${language}: the button closes the list again`);
    }

    // the point list: views as a select field, More … in the title bar, the details in order
    await page.evaluate(() => localStorage.setItem("modbusio.language", "en"));
    await page.goto(`${base}/?points#/workspace`);
    await page.waitForSelector(".row.mdevices:not(.head)");
    await page.click(".row.mdevices:has-text('Drive')");
    await page.click("#next");
    await page.waitForSelector(".row.mpoints:has-text('Set frequency')");
    assert.equal(await page.locator(".toolbar .seg.point-views:visible").count(), 0, "the view buttons give way to the select field");
    assert.ok(await page.isVisible("#view-select"));
    assert.deepEqual(await page.$$eval("#view-select option", (options) => options.map((option) => option.textContent.replace(/\s*\(\d+\)/, ""))), ["All", "Faults", "Changed by you"]);
    assert.equal(await page.locator(".row.mpoints:not(.head)").count(), 3);
    await page.selectOption("#view-select", "faults");
    await page.waitForFunction(() => !document.querySelector(".row.mpoints:not(.head)"));
    assert.equal(await page.inputValue("#view-select"), "faults", "the chosen view stays in the field");
    await page.selectOption("#view-select", "all");
    await page.waitForFunction(() => document.querySelectorAll(".row.mpoints:not(.head)").length === 3);
    assert.ok(await page.isVisible("#nextbar .more-button, #nextbar [data-act=more-menu]"), "More … stays in the title bar");
    assert.ok(await page.isVisible(".toolbar [data-act=areas-menu]"), "the Modbus areas filter stays above the list");
    await noSidewaysScroll(page);

    // the details cover the screen; Change value is within the first screenful
    await page.click(".row.mpoints:has-text('Set frequency')");
    await page.waitForSelector(".detail.open .big-value");
    const detail = await page.$eval(".detail.open", (box) => box.getBoundingClientRect().toJSON());
    assert.ok(detail.width >= 389 && detail.height >= 843, "the details take the whole screen");
    const change = await page.$eval(".detail [data-act=ask-write]", (button) => button.getBoundingClientRect().toJSON());
    assert.ok(change.bottom < 330, `Change value at ${change.bottom} px is near the top`);
    assert.ok(change.right <= 390 && change.left >= 0);
  },
};
