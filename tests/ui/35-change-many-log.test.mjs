import { assert, driveWithProfile, open, SIM_PORT } from "./helpers.mjs";

const drive = `tcp:127.0.0.3:${SIM_PORT}/2`;
const driveRtu = `rtu-tcp:127.0.0.4:${SIM_PORT}/2`;
// units the RTU gateway has not: silent, each costs a wait for the answer, so a set takes long
const silent = [9, 10, 11].map((unit) => `rtu-tcp:127.0.0.4:${SIM_PORT}/${unit}`);

/** Checks a set at the server and starts it, as the page does after the confirmation; a point
 * whose old value could not be read is sent with a guess, so that its device is tried. */
async function startSet(api, writes) {
  const checked = await api("write-points", "POST", { writes, check: true });
  return api("write-points", "POST", { writes: writes.map((write, index) => ({ ...write, before: checked.rows[index].before ?? [0] })) });
}

export default {
  name: "Changed by you: a set's lines under one head, put back as a set; leaving while a set runs",
  async setup(api) {
    await driveWithProfile(api);
    const site = await api("site");
    const profile = site.devices.find((device) => device.key === drive).profile;
    await api("devices/add", "POST", { key: driveRtu, name: "Drive RTU" });
    await api("devices/update", "POST", { key: driveRtu, profile });
    for (const key of silent) {
      await api("devices/add", "POST", { key, name: `Silent ${key.at(-2)}${key.at(-1)}` });
      await api("devices/update", "POST", { key, profile });
    }
  },
  async run({ page, base, api }) {
    await api("session", "POST", { unlocked: true });
    await startSet(api, [{ key: drive, point: "Set frequency", value: "41" }, { key: driveRtu, point: "Set frequency", value: "41" }]);
    await open(page, base, { area: "changed" });
    await page.waitForSelector(".log-set:has-text('Set of 2 points')");
    assert.equal(await page.locator(".row.mlog:not(.head)").count(), 2);
    await page.click(".log-set [data-act=ask-restore-set]");
    await page.waitForSelector(".ask b:has-text('Put back the 2 values of this set?')");
    await page.click(".ask [data-act=restore]");
    await page.waitForSelector(".toast:has-text('2')");
    // the set's lines are put back: no more Put back the set
    await page.waitForFunction(() => !document.querySelector(".log-set [data-act=ask-restore-set]"));
    assert.equal((await api("journal")).entries.length, 4);
    // a set running when the page opens shows with its chip; leaving asks to stop it first
    await startSet(api, [...silent, drive].map((key) => ({ key, point: "Set frequency", value: "42" })));
    await page.reload();
    await page.waitForSelector(".status .chip:has-text('Writing:')");
    await page.click("#site-switch");
    await page.click("#site-choice-leave");
    await page.waitForSelector("#leave-title:has-text('A change of 4 points is under way')");
    await page.click("[data-act=leave-stop]");
    // stopped while waiting on a silent unit: the drive is not sent, nothing stands, the site is left
    await page.waitForSelector(".toast:has-text('You left the site.')", { timeout: 20000 });
    const run = await api("write-points");
    assert.equal(run.running, false);
    assert.equal(run.rows.at(-1).state, "not_sent", "the rest of the set was not sent");
    assert.equal(await page.locator(".status .chip:has-text('Writing:')").count(), 0);
  },
};
