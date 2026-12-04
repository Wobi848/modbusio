import { assert, devicesListed, noSidewaysScroll, open, openFold, SIM_PORT } from "./helpers.mjs";

const GATEWAY = `127.0.0.3:${SIM_PORT}`;

/** Searches only some addresses, from *Narrow the search*. */
async function searchAddresses(page, addresses) {
  await page.click("#search-settings");
  await page.click("#mode-tcp");
  await page.fill("#search-subnet", "");
  await openFold(page, "narrow");
  await page.fill("#search-addresses", addresses);
  await page.fill("#search-port", String(SIM_PORT));
  // the group's title names what narrows the search while it is typed
  assert.match(await page.textContent("#fold-narrow"), /Narrow the search · only /);
  await page.click(".modal [data-act=search]");
}

export default {
  name: "search: narrowed to addresses, then the units behind a gateway as a second step with stop",
  async run({ page, base, api }) {
    await open(page, base);
    // only the meter's address and a range with the gateway: the RTU gateway on .4 is left out
    await searchAddresses(page, "127.0.0.2, 127.0.0.3-3");
    await devicesListed(page, 2);
    const site = await api("site");
    assert.deepEqual(site.gateways, [{ address: GATEWAY, units_searched: false }]);
    assert.ok(!site.devices.some((device) => device.key.includes("127.0.0.4")), "only the addresses given");
    const row = page.locator(".row.gateway-row");
    assert.equal((await row.innerText()).replace(/\s+/g, " ").trim(), `Gateway ${GATEWAY} – units not searched`);

    // the menu offers all gateways, and the chosen ones only once some are chosen
    await page.click("#gateway-units-menu");
    assert.equal(await page.textContent("[data-act=gateway-units][data-which=all]"), "Of all gateways (1)");
    assert.ok(await page.isDisabled("[data-act=gateway-units][data-which=chosen]"));
    await page.keyboard.press("Escape");
    await row.click();
    assert.equal(await row.getAttribute("aria-selected"), "true", "a plain click chooses a gateway's row");
    await page.click("#gateway-units-menu");
    assert.equal(await page.textContent("[data-act=gateway-units][data-which=chosen]"), "Of the chosen ones (1)");
    if (process.env.MODBUSIO_SHOTS) await page.screenshot({ path: `${process.env.MODBUSIO_SHOTS}/gateway-menu.png` });
    await page.click("[data-act=gateway-units][data-which=chosen]");

    // in the background: the status bar counts the units and offers Stop, which keeps what was found
    await page.waitForSelector("#status:has-text('Units behind gateways')");
    await page.waitForSelector("#status [data-act=stop-search]");
    if (process.env.MODBUSIO_SHOTS) await page.screenshot({ path: `${process.env.MODBUSIO_SHOTS}/gateway-running.png` });
    for (let tries = 0; (await api("scan")).devices.length < 3; tries++) {
      assert.ok(tries < 200, "units 1, 2 and 5 are found");
      await new Promise((done) => setTimeout(done, 100));
    }
    await page.click("#status [data-act=stop-search]");
    await page.waitForFunction(() => !document.querySelector("[data-act=stop-search]"), null, { timeout: 20000 });
    const after = await api("site");
    const keys = after.devices.map((device) => device.key);
    assert.ok(keys.includes(`tcp:${GATEWAY}/2`) && keys.includes(`tcp:${GATEWAY}/5`), keys.join(", "));
    assert.equal(after.gateways[0].units_searched, false, "stopped part way: its units are not all searched");
    assert.match(await row.innerText(), /units not searched/);
    if (process.env.MODBUSIO_SHOTS) await shots(page, base);
  },
};

/** The device list with the gateway's row and its menu open, at the widths of the concept, light and dark. */
async function shots(page, base) {
  for (const theme of ["light", "dark"]) {
    for (const [width, height] of [[1366, 768], [1920, 1080], [390, 844]]) {
      await page.evaluate((look) => localStorage.setItem("modbusio.theme", look), theme);
      await page.setViewportSize({ width, height });
      await page.goto(`${base}/#/workspace`);
      await page.reload();
      await page.waitForSelector(".row.gateway-row");
      await page.screenshot({ path: `${process.env.MODBUSIO_SHOTS}/gateway-list-${width}-${theme}.png` });
      await noSidewaysScroll(page);
      // on a phone the state stands beside the name, as the column is folded away
      assert.match(await page.locator(".row.gateway-row").innerText(), /units not searched/);
      await page.click("#gateway-units-menu");
      await page.screenshot({ path: `${process.env.MODBUSIO_SHOTS}/gateway-${width}-${theme}.png` });
      await page.keyboard.press("Escape");
      await page.click("#search-settings");
      await page.click("#mode-tcp");
      await openFold(page, "narrow");
      await page.screenshot({ path: `${process.env.MODBUSIO_SHOTS}/narrow-${width}-${theme}.png` });
      await page.keyboard.press("Escape");
    }
  }
}
