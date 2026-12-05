import { assert, chooseDevice, driveWithProfile, open, openFold } from "./helpers.mjs";

// The Android back key (window.modbusioBack) closes what Escape closes, then goes back a page;
// *Cancel* in the search settings forgets the question asked in them.

const back = async (page) => JSON.parse(await page.evaluate(() => window.modbusioBack()));
const count = (page, selector) => page.locator(selector).count();

/** A context menu over More …, then More …, then the device's page, then the end of the way. */
async function layersThenPages(page) {
  await chooseDevice(page, "Drive");
  await page.click("#next");
  await page.waitForSelector(".row.mpoints");
  await page.click("#more-menu");
  await page.click(".row.mpoints:has-text('Run')", { button: "right" });
  await page.waitForSelector(".context-menu");
  assert.equal((await back(page)).stepped, true);
  assert.deepEqual([await count(page, ".context-menu"), await count(page, "#more-menu[aria-expanded=true]")], [0, 1], "the context menu first");
  assert.equal((await back(page)).stepped, true);
  assert.equal(await count(page, "#more-menu[aria-expanded=true]"), 0);
  // the row the right click chose, then its details, are one layer; the page comes after
  assert.equal((await back(page)).stepped, true);
  assert.equal(await count(page, ".row.mpoints[aria-selected=true]"), 0);
  assert.equal(await page.textContent(".pagehead h1"), "Drive");
  assert.equal((await back(page)).stepped, true);
  await page.waitForSelector(".row.mdevices");
  assert.deepEqual(await back(page), { stepped: false, held: 0 }, "nothing left: the app asks to be left");
}

/** The question before the search at other settings: the back key, then *Cancel*, which forgets it. */
async function searchQuestion(page) {
  // the serial port is a pseudo-terminal, which only Linux has; asking sends nothing to it
  const port = process.env.MODBUSIO_TEST_SERIAL;
  if (!port) return;
  const question = ".search-settings .ask";
  const ask = async () => {
    await page.click("#search-settings");
    await page.click("#mode-serial");
    await page.selectOption("#search-port-serial", port);
    await openFold(page, "line");
    await page.click("[data-act=other-settings-ask]");
    await page.waitForSelector(question);
  };
  await ask();
  assert.equal((await back(page)).stepped, true);
  assert.deepEqual([await count(page, question), await count(page, ".search-settings")], [0, 1], "the question before its dialog");
  assert.equal((await back(page)).stepped, true);
  assert.equal(await count(page, ".search-settings"), 0);

  await ask();
  await page.click(".search-settings .acts [data-act=close-menu]");
  await page.waitForSelector(".search-settings", { state: "detached" });
  await page.click("#search-settings");
  await page.waitForSelector(".search-settings");
  assert.equal(await count(page, question), 0, "Cancel forgot the question");
  if (process.env.MODBUSIO_SHOTS) await shots(page);
  await page.click(".search-settings .acts [data-act=close-menu]");
}

/** The search settings opened again after *Cancel*, at the widths of the concept, light and dark. */
async function shots(page) {
  await openFold(page, "line");
  for (const theme of ["light", "dark"]) {
    for (const [width, height] of [[1366, 900], [1920, 1080], [390, 844]]) {
      await page.evaluate((name) => { document.documentElement.dataset.theme = name; }, theme);
      await page.setViewportSize({ width, height });
      // the resize draws the dialog anew: scroll in the page, which finds the element then
      await page.evaluate(() => document.querySelector(".search-settings .line-tools").scrollIntoView({ block: "nearest" }));
      await page.screenshot({ path: `${process.env.MODBUSIO_SHOTS}/back-key-search-${width}-${theme}.png` });
    }
  }
  await page.setViewportSize({ width: 1366, height: 900 });
}

export default {
  name: "back key: one layer per press as Escape, then a page back; Cancel forgets the search question",
  async setup(api) {
    await driveWithProfile(api);
  },
  async run({ page, base }) {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await open(page, base);
    await searchQuestion(page);
    await layersThenPages(page);
    assert.deepEqual(errors, []);
  },
};
