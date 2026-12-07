// What the buttons do: search, site and devices, reading, writing, the watch list, the recording,
// the log and the settings. Profiles, explorer and import are in profile-actions.js.

import { loadSearchChoices } from "./adapter-actions.js";
import { api } from "./api.js";
import { copyText } from "./clipboard.js";
import { showWhole } from "./chart.js";
import { setAccent, setBackground, setTheme } from "./look.js";
import { codeText, setLanguage, t } from "./i18n.js";
import { attempt, deviceName, drawWhenReleased, go, pickFile, remember, render, selectDevice, selectedDevice, state, stopReadingAgain, toast } from "./store.js";
import { profileActions } from "./profile-actions.js";
import { portOf } from "./workspace.js";
import { COLUMN_QUERY } from "./panels.js";
import { rtsDelays, rtsFields } from "./rts.js";
import { analyserActions, analyserField } from "./analyser-actions.js";
import { trafficActions, trafficField } from "./traffic-actions.js";
import { refreshSession } from "./session.js";
import { setUpdateCheck } from "./update.js";
import { nextSort } from "./sorting.js";
import { refreshFoldTitles } from "./shell.js";
import { toggleExplanations, toggleFold } from "./search-folds.js";
import { hideNotes, showNotesAgain } from "./notes.js";
import { leaveActions } from "./leave.js";
import { answerAiRequest, switchAiAccess, switchAiMayWrite } from "./ai-access-actions.js";
import { mapActions } from "./map-actions.js";
import { pointActions } from "./point-actions.js";
import { writeManyActions, writeManyField } from "./write-many-actions.js";
import { changeManyActions, onManyField } from "./change-many-actions.js";
import { chooseRow, clearChoice, selectionActions } from "./selection-actions.js";
import { chosenGateways } from "./gateway-units.js";
import { chosenIds } from "./choice.js";
import { isRecorded, isWatched, setRecorded, setWatched } from "./watch-record.js";
import { standingOfSet } from "./journal-sets.js";

export async function loadSite() {
  const [site, sites, profiles] = await Promise.all([api.site(), api.sites(), api.profiles()]);
  // another site's name replaces one typed for the site before
  if (site.id !== state.site?.id) state.siteNameDraft = null;
  state.site = site;
  state.sites = sites;
  state.profiles = profiles;
  if (state.selected && !site.devices.some((device) => device.key === state.selected)) state.selected = null;
  if (state.selectedLine && !site.devices.some((device) => portOf(device) === state.selectedLine)) state.selectedLine = null;
}

export async function loadJournal() {
  state.journal = await api.journal();
}

/** The adapter of the chosen port in the search settings is the site's: what the port has is shown. */
function takeRtsOfPort() {
  Object.assign(state.search, rtsFields(state.site, state.search.serialPort));
}

/** The search's request from the dialog's fields; an error text when a field is wrong. */
export function searchRequest(search) {
  const number = (text, fallback) => (String(text).trim() === "" ? fallback : Number(text));
  const timeout = number(search.timeout, undefined);
  if (timeout !== undefined && !(timeout >= 50 && timeout <= 10000)) return { error: t("search.badTimeout") };
  if (search.mode === "tcp") {
    const port = number(search.port, 502);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: t("search.badPort") };
    // the addresses are asked instead of the subnet
    const addresses = search.addresses?.trim() || undefined;
    const subnet = addresses ? undefined : search.subnet.trim() || undefined;
    return { kind: "tcp", body: { subnet, addresses, interface: search.interface || undefined, port, timeout_ms: timeout } };
  }
  const from = number(search.from, 1);
  const to = number(search.to, 247);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > 247 || from > to) return { error: t("search.badRange") };
  if (search.mode === "gateway") {
    const address = search.gateway.trim();
    if (!address) return { error: t("search.needGateway") };
    const withPort = address.includes(":") ? address : `${address}:502`;
    return { kind: "units", body: { endpoint: `${search.gatewayRtu ? "rtu-tcp" : "tcp"}:${withPort}`, from, to, timeout_ms: timeout } };
  }
  if (!search.serialPort) return { error: t("search.needPort") };
  const retries = number(search.retries, 0);
  if (!Number.isInteger(retries) || retries < 0 || retries > 5) return { error: t("search.badRetries") };
  const { rts, error } = rtsDelays(search);
  if (error) return { error };
  return { kind: "units", body: { endpoint: `serial:${search.serialPort}:${search.baud}:${search.frame}`, from, to, timeout_ms: timeout, retries, rts } };
}

/** The search for devices at other settings from the dialog's fields: the speed and frame there
 * are the trunk's. An error text when a field is wrong. */
export function otherSettingsRequest(search) {
  const request = searchRequest({ ...search, mode: "serial" });
  if (request.error) return request;
  const { from, to, timeout_ms: timeoutMs } = request.body;
  return { body: { port: search.serialPort, baud: Number(search.baud), frame: search.frame, from, to, timeout_ms: timeoutMs, all_speeds: Boolean(search.allSpeeds), rts: request.body.rts } };
}

/** The answer of a tool of the line shows where one tapped, also when the dialog scrolls (a phone). */
function showLineResult() {
  document.querySelector(".search-settings .line-tools > :last-child")?.scrollIntoView({ block: "nearest" });
}

/** Asks how long the search at other settings would take, and puts the question in the dialog. */
async function askOtherSettings() {
  const request = otherSettingsRequest(state.search);
  if (request.error) { toast(request.error, true); return; }
  const check = await attempt(() => api.otherSettings({ ...request.body, check: true }));
  if (!check) return;
  state.findingSettings = false;
  state.asking = { kind: "other-settings", minutes: Math.max(1, Math.round(check.estimate_seconds / 60)), settings: check.settings };
  render();
  showLineResult();
}

export async function pollScan() {
  state.scan = await api.scan();
  if (!state.scan.finished) {
    drawWhenReleased(render);
    setTimeout(() => attempt(pollScan), 400);
    return;
  }
  // the settings search tells what it found: take it over for the unit search
  if (state.scan.settings) {
    const [baud, frame] = state.scan.settings.split(" ");
    Object.assign(state.search, { baud, frame });
    remember();
  }
  await loadSite();
  drawWhenReleased(render);
}

/** Closes the open menu or dialog; the search settings' question goes with them, so that it is
 * not there again next time (*Cancel*, or *Search* while it was asked). */
export function closeMenu() {
  if (state.asking?.kind === "other-settings") state.asking = null;
  state.menu = null;
}

/** Starts a search in the background. The settings search keeps the dialog open: its result is
 * the next step there (`keepDialog`); the others close it and fill the device list. */
async function startSearch(start, keepDialog = false) {
  if (await attempt(start) === null) return;
  state.findingSettings = keepDialog;
  showNotesAgain(state);
  if (!keepDialog) closeMenu();
  state.scan = { ...state.scan, finished: false, phase: "", done: 0, total: 0 };
  render();
  await attempt(pollScan);
}

/** The second step of a search: the units behind these gateways, or behind all with none given.
 * The wait per answer is the search settings' when one is set there. */
function searchGateways(gateways) {
  const timeout = String(state.search.timeout).trim();
  const body = { gateways: gateways ?? undefined, timeout_ms: timeout ? Number(timeout) : undefined };
  return startSearch(() => api.scanGateways(body));
}

/** Reads the chosen device's points and keeps them for the table. `draw` shows the answer: live
 * reading, which nobody asked for just now, waits there for a held pointer. */
export async function readDevice(quiet = false, draw = render) {
  const device = selectedDevice();
  if (!device?.profile) return;
  if (!quiet) {
    state.busy = t("status.reading", { name: device.name || device.line });
    render();
  }
  const answer = await attempt(() => api.read(device.key));
  state.busy = null;
  // the live reading must not undo Hide or close Details: only the user's own reading brings notes back
  if (!quiet) showNotesAgain(state);
  // the time it was read: the same values read again still show they were read
  if (answer) state.readings[device.key] = { ...answer, readAt: new Date() };
  draw();
}

/** Reads every device that has a profile, one after the other, for the problems across the site. */
async function readAll() {
  const devices = state.site.devices.filter((device) => device.profile);
  state.readingAll = { done: 0, total: devices.length };
  render();
  for (const device of devices) {
    const answer = await attempt(() => api.read(device.key));
    if (answer) state.readings[device.key] = { ...answer, readAt: new Date() };
    state.readingAll.done += 1;
    drawWhenReleased(render);
  }
  state.readingAll = null;
  drawWhenReleased(render);
}

/** Reads the open device and the one it is compared with, one after the other. */
async function readCompared() {
  const keys = [state.selected, state.compare.other];
  state.compare.reading = true;
  render();
  for (const key of keys) {
    const answer = await attempt(() => api.read(key));
    if (answer) state.readings[key] = { ...answer, readAt: new Date() };
  }
  // closed or another device chosen meanwhile: nothing left to mark
  if (state.compare) state.compare.reading = false;
  render();
}

/** Compares the open device with another of its profile, reading both. */
function startCompare(otherKey) {
  state.compare = { other: otherKey, onlyDifferent: false, reading: false };
  state.selectedPoint = null;
  state.menu = null;
  return readCompared();
}

/** Chooses a device or a wire in the navigation pane; from another area that leads to the workspace. */
function chooseInWorkspace(choose) {
  choose();
  if (state.area === "workspace") render();
  else go("workspace");
}

/** The device a write question is about: the row's in the watch list, else the one chosen. */
const writeKey = (asking) => asking.key ?? selectedDevice()?.key;

/** The values of the watch list, each device read once. */
export async function loadWatchValues() {
  const answers = await api.values(state.watch);
  state.watchValues = Object.fromEntries(answers.map((answer) => [`${answer.key}|${answer.point}`, answer]));
}

async function writePoint() {
  const asking = state.asking;
  const key = asking ? writeKey(asking) : null;
  if (asking?.kind !== "write" || !key) return;
  // cleared before sending: a second click on the confirmation cannot send it again
  state.asking = null;
  render();
  const entry = await attempt(() => api.write({ key, point: asking.point, value: asking.value }));
  if (entry?.error) toast(t("write.refused", { reason: entry.error }), true);
  else if (entry) toast(t("write.done", { value: entry.text, before: entry.before_text ?? "–" }));
  await attempt(loadJournal);
  if (asking.key) {
    await attempt(loadWatchValues);
    render();
  } else await readDevice(true);
}

const pointOf = (name) => state.readings[state.selected]?.points.find((point) => point.name === name);

export const actions = {
  ...profileActions,
  ...mapActions,
  ...analyserActions,
  ...trafficActions,
  ...pointActions,
  ...writeManyActions,
  ...changeManyActions,
  ...selectionActions,
  ...leaveActions,
  go: (element) => go(element.dataset.area),
  sort: (element) => {
    state.sorts[element.dataset.list] = nextSort(state.sorts[element.dataset.list], element.dataset.key);
    render();
  },
  "close-menu": () => {
    closeMenu();
    state.findingSettings = false;
    render();
  },
  "site-menu": () => { state.menu = state.menu === "sites" ? null : "sites"; render(); },
  "site-open": async (element) => {
    if (await attempt(() => api.openSite(element.dataset.id)) === null) return;
    state.menu = null;
    state.selected = null;
    state.readings = {};
    await attempt(loadSite);
    render();
  },
  "search-dialog": async () => {
    state.menu = "search";
    state.searchFolds = {};
    takeRtsOfPort();
    render();
    await attempt(loadSearchChoices);
    takeRtsOfPort();
    render();
  },
  explanations: () => { toggleExplanations(state); render(); },
  "search-fold": (element) => { toggleFold(state, element); render(); },
  "search-mode": (element) => { state.search.mode = element.dataset.mode; state.findingSettings = false; remember(); render(); },
  search: () => {
    const request = searchRequest(state.search);
    if (request.error) { toast(request.error, true); return; }
    remember();
    return startSearch(() => (request.kind === "tcp" ? api.scanTcp(request.body) : api.scanUnits(request.body)));
  },
  "find-settings": () => {
    if (!state.search.serialPort) { toast(t("search.needPort"), true); return; }
    const { rts, error } = rtsDelays(state.search);
    if (error) { toast(error, true); return; }
    state.listened = null;
    return startSearch(() => api.findSettings({ port: state.search.serialPort, rts }), true);
  },
  listen: async () => {
    if (!state.search.serialPort) { toast(t("search.needPort"), true); return; }
    state.busy = t("status.listening");
    render();
    state.listened = await attempt(() => api.listen(state.search.serialPort, 1.5));
    state.busy = null;
    render();
    showLineResult();
  },
  "stop-search": () => attempt(api.stopScan),
  "gateway-units-menu": () => { state.menu = state.menu === "gateway-units" ? null : "gateway-units"; render(); },
  "gateway-units": (element) => searchGateways(element.dataset.which === "chosen" ? chosenGateways(state.site, chosenIds(state, "devices")) : null),
  "choose-row": (element) => chooseRow(element),
  "other-settings-ask": () => askOtherSettings(),
  "other-settings": () => {
    const request = otherSettingsRequest(state.search);
    if (request.error) { toast(request.error, true); return; }
    state.asking = null;
    state.listened = null;
    remember();
    return startSearch(() => api.otherSettings(request.body), true);
  },
  unlock: async () => {
    const session = await attempt(() => api.setSession(true));
    if (session) state.unlocked = session.unlocked;
    if (["write", "raw-write", "raw-write-many"].includes(state.asking?.kind)) state.asking.step = "value";
    if (state.asking?.kind === "ai-unlock") state.asking = null;
    render();
  },
  "ai-unlock-ask": () => { state.asking = { kind: "ai-unlock" }; render(); },
  lock: async () => {
    const session = await attempt(() => api.setSession(false));
    if (session) state.unlocked = session.unlocked;
    render();
  },
  "cancel-ask": () => { state.asking = null; render(); },
  "select-device": (element) => chooseInWorkspace(() => {
    selectDevice(element.dataset.key || null);
    // Copied from bacnetio (web/actions.js, tree-device), adapted: a click on the device in the
    // navigation shows its data beside the list; below 1200 px they would cover the list, so there
    // they open by More → Device data
    if (element.closest?.(".tree") && element.dataset.key && matchMedia(COLUMN_QUERY).matches) state.deviceDetailOpen = true;
  }),
  "add-device-menu": () => { state.menu = state.menu === "add-device" ? null : "add-device"; render(); },
  "add-device": async () => {
    const key = document.getElementById("add-key").value.trim();
    const name = document.getElementById("add-name").value.trim();
    const before = new Set(state.site.devices.map((device) => device.key));
    const answer = await attempt(() => api.addDevice(key, name));
    if (!answer) return;
    const { check, ...site } = answer;
    state.site = site;
    state.menu = null;
    state.addKey = "";
    state.addName = "";
    // the new device is chosen, so its next step (read, explore) is at hand
    const added = site.devices.find((device) => !before.has(device.key));
    if (added) selectDevice(added.key);
    const named = added ? deviceName(added) : key;
    if (check?.answered === false) toast(t("dev.addedSilent", { name: named, reason: codeText(check.error) }), true);
    else toast(t("dev.added", { name: named }));
    render();
  },
  // what the search over the site found: the device, and the point in it
  "found-open": (element) => {
    go("workspace");
    selectDevice(element.dataset.key);
    state.selectedPoint = element.dataset.point ?? null;
    render();
  },
  "compare-view": (element) => { state.compare.onlyDifferent = element.dataset.view === "different"; render(); },
  "compare-read": () => readCompared(),
  "compare-close": () => { state.compare = null; render(); },
  "print-open": () => { state.printing = true; state.menu = null; render(); },
  "compare-start": (element) => startCompare(element.dataset.key),
  "print-now": () => window.print(),
  "print-close": () => { state.printing = false; render(); },
  "help-guide": (element) => {
    state.helpGuide = element.dataset.guide;
    render();
    document.getElementById("help-guide")?.scrollIntoView({ block: "nearest" });
  },
  // a guide only opens the place of its first step, it never acts
  "help-go": (element) => {
    if (element.dataset.target !== "search") { go(element.dataset.target); return; }
    go("workspace");
    return actions["search-dialog"]();
  },
  "chart-whole": (element) => { showWhole(element.dataset.chart); render(); },
  theme: (element) => { setTheme(element.dataset.theme); render(); },
  accent: (element) => { setAccent(element.dataset.accent); render(); },
  background: (element) => { setBackground(element.dataset.scheme, element.dataset.background); render(); },
  "read-device": () => readDevice(),
  "note-details": (element) => {
    const key = element.dataset.note;
    state.noteDetails = state.noteDetails.includes(key) ? state.noteDetails.filter((open) => open !== key) : [...state.noteDetails, key];
    render();
    // the redraw replaced the button: a keyboard user stays on it
    [...document.querySelectorAll("[data-act=note-details]")].find((button) => button.dataset.note === key)?.focus();
  },
  "hide-notes": () => {
    hideNotes(state);
    render();
    document.querySelector(".notes-chip")?.focus();
  },
  "show-notes": () => {
    state.notesHidden = null;
    render();
    document.querySelector(".strip.note [data-act=hide-notes]")?.focus();
  },
  identify: async () => {
    const device = selectedDevice();
    if (!device) return;
    const answer = await attempt(() => api.identify(device.key));
    if (answer) toast(answer.objects.map((object) => object.text).join(" · "));
    await attempt(loadSite);
    render();
  },
  "server-id": async () => {
    const device = selectedDevice();
    if (!device) return;
    const answer = await attempt(() => api.serverId(device.key));
    if (!answer) return;
    state.serverId = { key: device.key, answer };
    if (!answer.error) await attempt(loadSite);
    render();
    document.getElementById("server-id-answer")?.scrollIntoView({ block: "nearest" });
  },
  "test-connection": async (element) => {
    // an empty key typed goes to the server too, which says what is missing
    const key = element.dataset.typed ? document.getElementById("add-key")?.value.trim() ?? "" : element.dataset.key;
    state.connectionTest = { key, running: true };
    render();
    const answer = await attempt(() => api.testConnection(key));
    state.connectionTest = answer ? { key, answer } : null;
    render();
    document.getElementById("connection-test-answer")?.scrollIntoView({ block: "nearest" });
  },
  "ask-remove-device": () => { state.asking = { kind: "remove-device" }; render(); },
  "select-line": (element) => chooseInWorkspace(() => {
    selectDevice(null);
    state.selectedLine = element.dataset.line;
    remember();
  }),
  "toggle-line": (element) => {
    state.collapsed[element.dataset.line] = !state.collapsed[element.dataset.line];
    render();
  },
  "line-adapter-menu": () => {
    const line = state.selectedLine;
    state.lineRts = { port: line, ...rtsFields(state.site, line) };
    state.menu = "line-adapter";
    render();
  },
  "save-line-rts": async () => {
    const { port, ...fields } = state.lineRts;
    const { rts, error } = rtsDelays(fields);
    if (error) { toast(error, true); return; }
    const site = await attempt(() => api.setRts(port, rts));
    if (!site) return;
    state.site = site;
    state.menu = null;
    toast(rts ? t("search.rtsSavedOn", { line: port, before: rts.before_ms, after: rts.after_ms }) : t("search.rtsSavedOff", { line: port }));
    render();
  },
  "ask-remove-line": () => { state.asking = { kind: "remove-line" }; state.menu = null; render(); },
  "remove-line": async () => {
    const line = state.selectedLine;
    // every setting the devices on this wire were found at is a line of its own on the server
    const settings = [...new Set(state.site.devices.filter((device) => portOf(device) === line).map((device) => device.line))];
    let site = null;
    for (const each of settings) site = (await attempt(() => api.removeLine(each))) ?? site;
    if (!site) return;
    state.site = site;
    state.selectedLine = null;
    state.asking = null;
    toast(t("dev.lineRemoved", { line }));
    render();
  },
  "remove-device": async () => {
    const site = await attempt(() => api.removeDevice(state.selected));
    if (!site) return;
    state.site = site;
    state.selected = null;
    state.asking = null;
    remember();
    render();
  },
  // a watched point opens in the workspace, its device chosen and read: there it is written and recorded
  "open-watched": async (element) => {
    const { key, point } = element.dataset;
    if (!state.site.devices.some((device) => device.key === key)) return;
    chooseInWorkspace(() => { selectDevice(key); state.selectedPoint = point; });
    if (!state.readings[key]) await readDevice();
  },
  "select-point": (element) => { state.selectedPoint = element.dataset.point; state.deviceDetailOpen = false; state.asking = null; render(); },
  "close-device-data": () => {
    state.deviceDetailOpen = false;
    state.asking = null;
    // in the device list the data show as the choice of that device: closing them ends the choice
    if (!selectedDevice()) clearChoice();
    render();
  },
  "close-point": () => { state.selectedPoint = null; state.deviceDetailOpen = false; state.asking = null; render(); },
  "open-device-detail": () => { state.deviceDetailOpen = true; state.selectedPoint = null; state.menu = null; render(); },
  "toggle-live": () => { state.live = !state.live; render(); },
  "toggle-fold": (element) => { state.pointFolds[element.dataset.fold] = !state.pointFolds[element.dataset.fold]; render(); },
  "ai-switch": (element) => switchAiAccess(element.dataset.on === "true"),
  "ai-answer": (element) => answerAiRequest(element.dataset.id, element.dataset.allow === "true"),
  "copy-text": (element) => copyText(element.dataset.copy, t("pt.copied", { text: element.dataset.copy })),
  "toggle-watch": () => { setWatched(state.selected, state.selectedPoint, !isWatched(state.selected, state.selectedPoint)); render(); },
  "toggle-record": async () => {
    await setRecorded(state.selected, state.selectedPoint, !isRecorded(state.selected, state.selectedPoint));
    render();
  },
  "read-all": () => readAll(),
  "ask-write": async () => {
    await refreshSession();
    const point = pointOf(state.selectedPoint);
    state.asking = { kind: "write", point: state.selectedPoint, step: "value", value: point?.reading?.value ?? "" };
    render();
    document.getElementById("write-value")?.focus();
  },
  // a point of the watch list changed in its row: the question of the details, bound to the row's device
  "ask-watch-write": async (element) => {
    await refreshSession();
    const { key, point } = element.dataset;
    const answer = state.watchValues[`${key}|${point}`];
    if (!answer?.writable) return;
    state.asking = { kind: "write", key, point, step: "value", value: answer.reading?.value ?? "" };
    render();
    document.getElementById("write-value")?.focus();
  },
  "write-check": async () => {
    const asking = state.asking;
    if (String(asking.value).trim() === "") { toast(t("write.empty"), true); return; }
    const checked = await attempt(() => api.write({ key: writeKey(asking), point: asking.point, value: asking.value, check: true }));
    // closed or replaced while the server checked: nothing left to confirm
    if (!checked || state.asking !== asking) return;
    asking.step = "confirm";
    render();
  },
  write: () => writePoint(),
  unwatch: (element) => {
    state.watch = state.watch.filter((item) => !(item.key === element.dataset.key && item.point === element.dataset.point));
    remember();
    render();
  },
  "record-start": async () => {
    const interval = Number(document.getElementById("record-interval")?.value ?? state.recording.interval);
    const recording = await attempt(() => api.recordStart(interval));
    if (recording) state.recording = recording;
    render();
  },
  "record-stop": async () => { state.recording = (await attempt(api.recordStop)) ?? state.recording; render(); },
  "record-clear": async () => {
    const recording = await attempt(api.recordClear);
    if (recording) { state.recording = recording; toast(t("rec.cleared")); }
    render();
  },
  "record-remove": async (element) => {
    const recording = await attempt(() => api.recordRemove(element.dataset.key, element.dataset.point));
    if (recording) state.recording = recording;
    render();
  },
  "ask-restore": async (element) => {
    await refreshSession();
    state.asking = { kind: "restore", id: Number(element.dataset.id) };
    render();
  },
  "ask-restore-set": async (element) => {
    await refreshSession();
    state.asking = { kind: "restore", group: Number(element.dataset.group) };
    render();
  },
  "ask-restore-all": async () => {
    await refreshSession();
    state.asking = { kind: "restore", all: true };
    if (state.area !== "changed") go("changed");
    else render();
  },
  restore: async () => {
    if (state.asking?.kind !== "restore") return;
    const { all, group, id } = state.asking;
    const request = all ? { all: true } : group ? { ids: standingOfSet(state.journal.entries, group).map((entry) => entry.id) } : { ids: [id] };
    // cleared before sending: a second click on the confirmation cannot put back again
    state.asking = null;
    render();
    const answer = await attempt(() => api.restore(request));
    const failed = (answer?.results ?? []).filter((result) => result.error || result.entry?.error);
    if (answer && failed.length) toast(t("log.restoreFailed", { n: failed.length }), true);
    else if (answer) toast(t("log.restored", { n: answer.results.length }));
    await attempt(loadJournal);
    render();
  },
  "rename-site": async () => {
    const site = await attempt(() => api.renameSite(state.siteNameDraft ?? state.site.name));
    if (site) { state.site = site; state.siteNameDraft = null; toast(t("set.renamed", { name: site.name })); }
    state.sites = (await attempt(api.sites)) ?? state.sites;
    render();
  },
  "new-site": async () => {
    const name = (state.newSiteName ?? "").trim();
    if (!name) { toast(t("set.needName"), true); return; }
    if (await attempt(() => api.newSite(name)) === null) return;
    state.newSiteName = "";
    state.selected = null;
    state.readings = {};
    await attempt(loadSite);
    render();
  },
  "import-site": () => pickFile(".json", async (file) => {
    const text = await file.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      toast(t("set.notSiteFile"), true);
      return;
    }
    if (await attempt(() => api.importSite(parsed)) === null) return;
    state.selected = null;
    state.readings = {};
    await attempt(loadSite);
    render();
  }),
  "ask-delete-site": (element) => { state.asking = { kind: "delete-site", id: element.dataset.id }; render(); },
  "delete-site": async () => {
    const sites = await attempt(() => api.deleteSite(state.asking.id));
    state.asking = null;
    if (sites) await attempt(loadSite);
    render();
  },
  "capture-start": async () => { state.capture = (await attempt(api.captureStart)) ?? state.capture; render(); },
  "capture-stop": async () => { state.capture = (await attempt(api.captureStop)) ?? state.capture; render(); },
};

/** Fields that change the state as they are typed or chosen. */
export function onField(element) {
  const { dataset } = element;
  if (dataset.search === "serialPort") {
    state.search.serialPort = element.value;
    takeRtsOfPort();
    remember();
    return true;
  }
  if (dataset.search) { state.search[dataset.search] = element.value; remember(); refreshFoldTitles(state.search); return false; }
  if (dataset.lineRts) { state.lineRts[dataset.lineRts] = element.type === "checkbox" ? element.checked : element.value; return false; }
  if (dataset.searchCheck) {
    state.search[dataset.searchCheck] = element.checked;
    remember();
    refreshFoldTitles(state.search);
    // the question names the time, which depends on the speeds asked
    if (state.asking?.kind === "other-settings") attempt(askOtherSettings);
    return false;
  }
  if (dataset.analyser) return analyserField(element);
  if (dataset.traffic) return trafficField(element);
  if (element.id === "point-filter") { state.pointFilter = element.value; return true; }
  if (element.id === "site-search") {
    state.siteSearch = element.value;
    // the results are a page of their own while something is searched for
    // leaving Registers this way ends its reading again as go() does
    if (state.siteSearch.trim()) { stopReadingAgain(); state.area = "search"; }
    else if (state.area === "search") state.area = "workspace";
    return true;
  }
  if (element.id === "write-value" && state.asking) { state.asking.value = element.value; return false; }
  const writingMany = writeManyField(element);
  if (writingMany !== null) return writingMany;
  const changingMany = onManyField(element);
  if (changingMany !== null) return changingMany;
  if (element.id === "add-key") { state.addKey = element.value; return false; }
  if (element.id === "add-name") { state.addName = element.value; return false; }
  // kept as typed, so a redraw (the page starting, a live value) does not lose them
  if (element.id === "site-name") { state.siteNameDraft = element.value; return false; }
  if (element.id === "new-site") { state.newSiteName = element.value; return false; }
  return profileActions.onField(element);
}

/** Fields that act when their choice is made. */
export async function onChange(element) {
  const { dataset } = element;
  if (element.id === "compare-with") {
    if (!element.value) return;
    return startCompare(element.value);
  }
  if (dataset.deviceName !== undefined) {
    const site = await attempt(() => api.updateDevice({ key: dataset.deviceName, name: element.value }));
    if (site) state.site = site;
    render();
    return;
  }
  if (dataset.deviceProfile !== undefined) {
    const site = await attempt(() => api.updateDevice({ key: dataset.deviceProfile, profile: element.value }));
    if (site) state.site = site;
    delete state.readings[dataset.deviceProfile];
    render();
    return;
  }
  if (element.id === "view-select") { state.pointView = element.value; render(); return; }
  if (element.id === "language") { setLanguage(element.value); render(); return; }
  if (element.id === "update-check") { setUpdateCheck(element.checked); return; }
  if (element.id === "ai-may-write") { switchAiMayWrite(element.checked); return; }
  await profileActions.onChange(element);
}
