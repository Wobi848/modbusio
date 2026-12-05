import { assert, driveWithProfile, noSidewaysScroll, open, openFold } from "./helpers.mjs";

// Three small layout points: the navigation's search field keeps the margins of the site box above
// it; a right column goes on as the overlay when the window gets narrow; Esc closes one layer at a
// time, and the arrows stay in the layer on top.

const WIDTHS = [390, 1366, 1920];

const shoot = async (page, name) => {
  if (process.env.MODBUSIO_SHOTS) await page.screenshot({ path: `${process.env.MODBUSIO_SHOTS}/${name}.png` });
};
const resize = (page, width) => page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
const theme = async (page, look) => {
  await page.evaluate((chosen) => localStorage.setItem("modbusio.theme", chosen), look);
  await page.reload();
  await page.waitForSelector(".side-card", { state: "attached" });
};

/** The search field starts and ends where the site box does, away from the window's edge. */
async function searchFieldEdges(page, base) {
  for (const look of ["light", "dark"]) {
    await theme(page, look);
    for (const width of WIDTHS) {
      await resize(page, width);
      for (const area of ["settings", "workspace", "help"]) {
        await page.goto(`${base}/#/${area}`);
        await page.waitForSelector("#site-search");
        // drawn, not only in the page: Firefox may measure the field before the new view's layout
        await page.waitForFunction(() => document.getElementById("site-search")?.getBoundingClientRect().width > 0);
        for (const scrolled of [false, true]) {
          await page.$$eval("#work, #work *", (parts, down) => parts.forEach((part) => { part.scrollTop = down ? part.scrollHeight : 0; }), scrolled);
          const [card, field] = await page.$$eval(".side-card, #site-search", (boxes) => boxes.map((box) => box.getBoundingClientRect().toJSON()));
          const where = `${area} at ${width}, ${look}${scrolled ? ", scrolled" : ""}`;
          assert.ok(field.left >= 8, `${where}: the search field starts at ${field.left} px`);
          assert.ok(Math.abs(field.left - card.left) <= 1 && Math.abs(field.right - card.right) <= 1, `${where}: search ${field.left}–${field.right}, site box ${card.left}–${card.right}`);
          if (scrolled && area === "settings") await shoot(page, `search-edge-${width}-${look}`);
        }
      }
    }
  }
}

/** A device chosen in the list: column from 1200 px, overlay below, with the same data. */
async function columnFollowsWidth(page, base) {
  const data = ".workspace > .detail:visible .dhead b:text-is('Drive')";
  const position = () => page.$eval(".workspace > .detail", (box) => getComputedStyle(box).position);
  const chooseWithCtrl = () => page.click(".row.mdevices:has-text('Drive')", { modifiers: ["Control"] });
  for (const look of ["light", "dark"]) {
    await resize(page, 1366);
    await page.goto(`${base}/#/workspace`);
    await theme(page, look);
    await chooseWithCtrl();
    await page.waitForSelector(data);
    for (const width of [390, 1920, 1366]) {
      await resize(page, width);
      await page.waitForSelector(data);
      assert.equal(await position(), width < 1200 ? "fixed" : "static", `the column at ${width}`);
      await noSidewaysScroll(page);
      await shoot(page, `column-${width}-${look}`);
    }

    // the overlay's Back closes it; the choice stays, so its column returns with the width
    await resize(page, 390);
    await page.click(".detail.open .back");
    await page.waitForFunction(() => !document.querySelector(".detail.open"));
    await resize(page, 1366);
    await page.waitForSelector(data);

    // one Esc ends the overlay; the next choice on the narrow window does not cover the list
    await resize(page, 390);
    await page.waitForSelector(data);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".workspace > .detail"));
    await chooseWithCtrl();
    await page.waitForSelector(".row.mdevices[aria-selected=true]");
    assert.equal(await page.locator(".detail.open").count(), 0);
    await page.keyboard.press("Escape");
  }
}

/** A context menu over the open list of areas, and over More …: each Esc takes one of them. */
async function contextMenuIsTopmost(page, base) {
  const layers = () => page.evaluate(() => [".context-menu", "#areas.open", "#more-menu[aria-expanded=true]"].filter((layer) => document.querySelector(layer)));
  for (const look of ["light", "dark"]) {
    for (const width of WIDTHS) {
      // back to the device list, by the navigation of a wide window
      await resize(page, 1366);
      await page.goto(`${base}/#/workspace`);
      await theme(page, look);
      await page.click("#areas a[data-area=workspace]");
      await resize(page, width);
      const onPhone = width < 1000;
      if (onPhone) await page.click("#areas-button");
      else {
        await page.click(".row.mdevices:has-text('Drive')");
        await page.click("#next");
        await page.waitForSelector(".row.mpoints");
        await page.click("#more-menu");
      }
      const under = onPhone ? "#areas.open" : "#more-menu[aria-expanded=true]";
      await page.click(onPhone ? ".row.mdevices:has-text('Drive')" : ".row.mpoints:has-text('Run')", { button: "right" });
      await page.waitForSelector(".context-menu");
      assert.deepEqual(await layers(), [".context-menu", under]);
      await page.keyboard.press("ArrowDown");
      assert.ok(await page.evaluate(() => Boolean(document.activeElement.closest(".context-menu"))), "the arrows stay in the context menu");
      await shoot(page, `esc-${width}-${look}`);
      await page.keyboard.press("Escape");
      assert.deepEqual(await layers(), [under], `${width}: the first Esc closes the context menu only`);
      await page.keyboard.press("Escape");
      assert.deepEqual(await layers(), [], `${width}: the second Esc closes what lay below`);
    }
  }
}

/** The question before the search at other settings lies over the search dialog. */
async function questionBeforeDialog(page) {
  // the serial port is a pseudo-terminal, which only Linux has; asking sends nothing to it
  if (!process.env.MODBUSIO_TEST_SERIAL) return;
  for (const look of ["light", "dark"]) {
    await theme(page, look);
    for (const width of WIDTHS) {
      await resize(page, width);
      await page.click("#search-settings");
      await page.click("#mode-serial");
      await page.selectOption("#search-port-serial", process.env.MODBUSIO_TEST_SERIAL);
      await openFold(page, "line");
      await page.click("[data-act=other-settings-ask]");
      await page.waitForSelector(".search-settings .ask");
      await page.locator(".search-settings .ask").scrollIntoViewIfNeeded();
      await shoot(page, `esc-question-${width}-${look}`);
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector(".search-settings .ask"));
      assert.equal(await page.locator(".search-settings").count(), 1, "the first Esc closes the question only");
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector(".search-settings"));
    }
  }
}

export default {
  name: "layout: search field margins, the right column follows the width, one Esc per layer",
  async setup(api) {
    await driveWithProfile(api);
  },
  async run({ page, base }) {
    await open(page, base);
    await searchFieldEdges(page, base);
    await columnFollowsWidth(page, base);
    await contextMenuIsTopmost(page, base);
    await questionBeforeDialog(page);
  },
};
