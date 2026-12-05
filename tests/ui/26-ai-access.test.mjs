import { assert, driveWithProfile, noSidewaysScroll, open } from "./helpers.mjs";

// AI access (docs/concept-ai.md) in Settings: off by default, the switch and how to connect, the
// second switch "AI may write" only while writing is unlocked, a write the AI asks for shown as a
// request with Refuse and Allow, the change marked "by AI", what the AI did, kept over a restart.

/** One tool call over /mcp, as an AI program on this computer sends it. */
function callTool(base, name, args) {
  const called = askTool(base, name, args);
  // a call still waiting when a step fails ends with the server: the step's error is the one to see
  called.catch(() => {});
  return called;
}

async function askTool(base, name, args) {
  const response = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const { result } = await response.json();
  return { text: result.content[0].text, isError: result.isError };
}

export default {
  name: "AI access: switched on in Settings, a write the AI asks for refused or allowed in the page",
  async setup(api) {
    await driveWithProfile(api);
  },
  async run({ page, base, api, context, restart }) {
    await page.setViewportSize({ width: 1366, height: 900 });
    await open(page, base, { area: "settings" });
    const card = page.locator(".card.ai-access");
    await card.waitFor();
    assert.match(await card.textContent(), /AI access is off/);
    assert.equal(await page.locator(".status .chip:has-text('AI access on')").count(), 0);
    assert.match((await callTool(base, "devices", {})).text, /AI access is off/);
    // how to connect: the commands and this modbusio's own address
    assert.deepEqual(await card.locator(".copy-line code").allTextContents(),
      ["claude mcp add modbusio -- modbusio mcp", "modbusio mcp", `${base}/mcp`]);

    await card.locator("[data-act=ai-switch]").click();
    await page.waitForSelector(".ai-access:has-text('AI access is on. The AI reads')");
    await page.waitForSelector(".status .chip:has-text('AI access on')");
    assert.equal(await card.locator("[data-act=ai-switch]").textContent(), "Switch AI access off");
    // the second switch waits for the unlock
    assert.ok(await page.isDisabled("#ai-may-write"), "AI may write is disabled while writing is locked");
    // unlocking from the card asks the same question as every write
    await card.locator("[data-act=ai-unlock-ask]").click();
    await page.waitForSelector(".ai-access .ask:has-text('Unlock writing for this session?')");
    await card.locator(".ask [data-act=cancel-ask]").click();
    await page.waitForSelector(".ai-access [data-act=ai-unlock-ask]");
    await card.locator("[data-act=ai-unlock-ask]").click();
    await card.locator(".ask [data-act=unlock]").click();
    await page.waitForSelector(".status .chip:has-text('Writing unlocked')");
    await page.check("#ai-may-write");
    await page.waitForSelector(".ai-access:has-text('the AI may ask to write')");

    // a request refused: nothing written
    const write = { device: "tcp:127.0.0.3:5020/2", point: "Set frequency", value: "30", reason: "Test the ramp" };
    let asked = callTool(base, "write_point", write);
    await page.waitForSelector(".ai-request");
    await page.waitForSelector(".status .chip:has-text('AI asks to write')");
    assert.deepEqual(await page.$$eval(".ai-places tbody td", (cells) => cells.map((cell) => cell.textContent.trim())),
      ["Drive127.0.0.3:5020 · unit 2", "Set frequency · HR 1", "25 Hz", "30 Hz"]);
    assert.match(await page.textContent(".ai-request"), /“Test the ramp”.*not checked by modbusio/s);
    assert.match(await page.textContent("[data-ai-expires]"), /Expires in \d+ s/);
    // the device's address beside its name, so two devices of one name cannot be mixed up
    assert.match(await page.textContent(".ai-places .ai-address"), /^127\.0\.0\.3:5020 · unit 2$/);
    if (process.env.MODBUSIO_SHOTS) {
      for (const theme of ["light", "dark"]) {
        await page.evaluate((name) => { document.documentElement.dataset.theme = name; }, theme);
        for (const [width, height] of [[1366, 900], [390, 844]]) {
          await page.setViewportSize({ width, height });
          await noSidewaysScroll(page);
          await page.screenshot({ path: `${process.env.MODBUSIO_SHOTS}/ai-request-${width}-${theme}.png` });
        }
      }
      await page.setViewportSize({ width: 1366, height: 900 });
    }
    // neither Esc nor the Android back key answers the request or closes what lies beneath it
    await page.keyboard.press("Escape");
    assert.equal(JSON.parse(await page.evaluate(() => window.modbusioBack())).stepped, true);
    await page.waitForTimeout(300);
    assert.equal(await page.locator(".ai-request").count(), 1);
    assert.equal(await page.locator(".toast:has-text('Refused')").count(), 0);
    await page.click("[data-act=ai-answer][data-allow=false]");
    await page.waitForSelector(".toast:has-text('Refused: nothing written')");
    assert.equal(await page.locator(".ai-request").count(), 0);
    let answer = await asked;
    assert.ok(answer.isError && /refused/.test(answer.text), answer.text);
    assert.equal((await api("journal")).entries.length, 0);

    // a request allowed: written, marked by AI, in the status bar and the leaving check
    asked = callTool(base, "write_point", write);
    await page.waitForSelector(".ai-request");
    await page.click("[data-act=ai-answer][data-allow=true]");
    await page.waitForSelector(".toast:has-text('Allowed')");
    answer = await asked;
    assert.ok(!answer.isError, answer.text);
    await page.waitForSelector(".status .chip:has-text('1 changed by you')");
    await page.waitForSelector(".ai-calls dd:has-text('write_point') >> text=written");
    assert.ok(await page.locator(".ai-calls dd:has-text('refused')").count() >= 1, "the refused call is listed");
    if (process.env.MODBUSIO_SHOTS) await card.screenshot({ path: process.env.MODBUSIO_SHOTS + "/ai-card.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    await noSidewaysScroll(page);
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.click(".status .chip:has-text('changed by you')");
    await page.waitForSelector(".row.mlog .chip:has-text('by AI')");
    assert.match(await page.getAttribute(".row.mlog .chip:has-text('by AI')", "title"), /Test the ramp/);

    // locking writing ends the permission
    await page.click(".status .chip:has-text('Writing unlocked')");
    await open(page, base, { area: "settings" });
    await page.waitForSelector(".ai-access:has-text('AI access is on. The AI reads')");
    assert.ok(!(await page.isChecked("#ai-may-write")), "AI may write ended with the session");
    assert.match((await callTool(base, "write_point", write)).text, /not switched on "AI may write"/);

    // kept over a restart, the second switch not; a page of its own, since this one would ask
    // before leaving while the AI's write stands
    await restart();
    const again = await context.newPage();
    await again.addInitScript(() => localStorage.setItem("modbusio.theme", "dark"));
    await open(again, base, { area: "settings" });
    await again.waitForSelector(".ai-access:has-text('AI access is on')");
    assert.ok(!(await again.isChecked("#ai-may-write")));
    await again.setViewportSize({ width: 390, height: 844 });
    await noSidewaysScroll(again);
    if (process.env.MODBUSIO_SHOTS) await again.locator(".card.ai-access").screenshot({ path: process.env.MODBUSIO_SHOTS + "/ai-card-phone-dark.png" });
    await again.setViewportSize({ width: 1366, height: 900 });
    await again.click(".ai-access [data-act=ai-switch]");
    await again.waitForSelector(".ai-access:has-text('AI access is off')");
    assert.equal(await again.locator("#ai-may-write").count(), 0);
  },
};
