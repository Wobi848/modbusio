// The page's state and its drawing. Every action changes `state` and calls render(); the views
// are functions of the state. Scroll positions and the focused field survive a redraw.

import { drawPointer } from "./chart.js";
import { placeContextMenu } from "./context-menu.js";
import { drawCursor } from "./cursor.js";
import { codeText, t } from "./i18n.js";
import { placeMenus } from "./menus.js";
import { loadExplanations } from "./search-folds.js";

export const AREAS = ["workspace", "explorer", "profiles", "watch", "recording", "changed", "problems", "analyser"];
/** Pages reached from the navigation pane's foot, outside the numbered areas. */
export const OTHER_AREAS = ["settings", "help"];
/** The rates *Read every* in *Registers* offers, in seconds (explore-again.js). */
export const RATES = ["0.5", "1", "2", "5", "10"];
const MEMORY_KEY = "modbusio.memory";

export const state = {
  area: "workspace",
  info: null,
  /** What the last look for a new version found (update.js). */
  update: null,
  site: { id: "", name: "", devices: [] },
  sites: [],
  profiles: [],
  adapters: [],
  serialPorts: [],
  /** AI access: `{ on, may_write, reading, calls, requests }` as GET /api/ai-access gives it (ai-access.js). */
  ai: null,
  /** The search's report from the server; `running` while it goes on. */
  scan: { finished: true, devices: [], hosts: [], notes: [] },
  /** The notes hidden in the status bar, with the page they were on (notes.js); not kept over a reload. */
  notesHidden: null,
  /** Which notes show their technical text, by `noteKey`. */
  noteDetails: [],
  search: {
    mode: "tcp", interface: "", subnet: "", addresses: "", port: "502",
    gateway: "", gatewayRtu: false,
    serialPort: "", baud: "9600", frame: "8E1",
    rts: false, rtsBefore: "2", rtsAfter: "2",
    from: "1", to: "247", timeout: "", retries: "0",
  },
  /** Which folds of the search settings were opened or closed by hand, by name (search-folds.js); reset when the dialog opens. */
  searchFolds: {},
  /** Whether the search settings show their explanations; kept in this browser. */
  explanations: loadExplanations(),
  listened: null,
  /** The device chosen in the workspace, by key; its points as read. */
  selected: null,
  /** A line chosen in the tree instead of a device: the list shows its devices. */
  selectedLine: null,
  /** The adapter of the line being set in the device list: its port and the fields (rts.js). */
  lineRts: null,
  /** Wires folded shut in the tree, by their name. */
  collapsed: {},
  readings: {},
  pointFilter: "",
  /** The view of the point list: all, faults or changed by you (point-views.js). */
  pointView: "all",
  /** The Modbus areas ticked in the list's Areas menu; none means all. */
  pointAreas: [],
  /** The question before leaving the site while written values are not put back (leave.js). */
  leaving: false,
  /** The last Report Server ID answer: `{key, answer}` (server-id.js). */
  serverId: null,
  /** Test connection: `{key, running}` while it runs, then `{key, answer}` (connection-test.js). */
  connectionTest: null,
  selectedPoint: null,
  /** The rows chosen in each list, by the list's name: `{ chosen, anchor, cursor }` (selection-actions.js). */
  choice: {},
  /** The tick boxes on the rows are on, for choosing without Ctrl and Shift (More → Choose several). */
  selecting: false,
  /** The open context menu: `{ x, y, items }` (context-actions.js). */
  contextMenu: null,
  live: false,
  /** Which folds of a point's details are open. */
  pointFolds: { orders: false, technical: false },
  explorer: { key: "", area: "holding_register", start: "0", count: "100", order: "ABCD", every: "1", result: null, busy: false, row: null, adding: null, addingMany: null, again: null, changes: null, moved: {}, map: null },
  profileId: null,
  profileDraft: null,
  pointIndex: null,
  importing: null,
  watch: [],
  watchValues: {},
  /** A change of several points: its form, check, run or result (change-many.js). */
  changeMany: null,
  recording: { series: [], interval: 10, running: false },
  journal: { entries: [], standing: 0 },
  unlocked: false,
  capture: { running: false, frames: null, kept: null },
  /** Own traffic in Settings (traffic.js). */
  traffic: { counters: null, exchanges: [], kept: 2000, device: "", started: null },
  /** The bus analyser: the start's choices, what the server heard (`heard`), the page's view. */
  analyser: {
    port: "", speed: "listen", frame: "8E1", heard: null, busy: false, paused: false,
    view: "units", chosen: null, unitFilter: "", problemsOnly: false, writesOnly: false,
    registersUnit: "", register: null, unitData: null, history: null,
  },
  /** How each list is sorted: `{ key, descending }` by the list's name (sorting.js). */
  sorts: {},
  /** A question in the details: `{ kind, ... }` for writing, restoring, removing. */
  asking: null,
  menu: null,
  /** While every device is read for the problems page: { done, total }. */
  readingAll: null,
  /** What is typed into the search over the whole site (site-search.js). */
  siteSearch: "",
  /** The device the open one is compared with (compare.js): { other, onlyDifferent, reading }. */
  compare: null,
  /** The open device's points shown as a page to print (print.js). */
  printing: false,
  /** The guide open in the help (help.js). */
  helpGuide: "find",
  busy: null,
  notes: [],
  error: null,
};

/** What survives a reload: the area, the chosen device, the search settings, the watch list. */
export function remember() {
  try {
    localStorage.setItem(MEMORY_KEY, JSON.stringify({
      area: state.area, selected: state.selected, search: state.search, watch: state.watch,
      explorer: { key: state.explorer.key, area: state.explorer.area, start: state.explorer.start, count: state.explorer.count, order: state.explorer.order, every: state.explorer.every },
      analyser: { port: state.analyser.port, speed: state.analyser.speed, frame: state.analyser.frame },
    }));
  } catch {
    // without storage the page starts fresh after a reload
  }
}

export function recall() {
  try {
    const memory = JSON.parse(localStorage.getItem(MEMORY_KEY) ?? "{}");
    if (AREAS.includes(memory.area) || OTHER_AREAS.includes(memory.area)) state.area = memory.area;
    state.selected = memory.selected ?? null;
    Object.assign(state.search, memory.search ?? {});
    state.watch = Array.isArray(memory.watch) ? memory.watch : [];
    const rate = state.explorer.every;
    Object.assign(state.explorer, memory.explorer ?? {});
    if (!RATES.includes(state.explorer.every)) state.explorer.every = rate;
    Object.assign(state.analyser, memory.analyser ?? {});
  } catch {
    // a broken memory is ignored
  }
}

const views = {};
/** Each page registers its view: `(state) => { title, lead, next, html }`. */
export function registerView(area, view) {
  views[area] = view;
}

/** Lays a view over an area's own: `wrap(view)` gives the view that decides which one draws. */
export function wrapView(area, wrap) {
  views[area] = wrap(views[area]);
}

let frame = { side: () => "", nextbar: () => "", status: () => "", dialog: () => "" };
export function registerFrame(parts) {
  frame = parts;
}

/** On a phone the areas are a row that scrolls sideways: keep the current one in sight, also after
 * the row is drawn anew. */
function showCurrentArea(side) {
  const row = side.querySelector(".tabs");
  const current = row?.querySelector("[aria-current=page]");
  if (!current || row.scrollWidth <= row.clientWidth) return;
  const left = current.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft;
  row.scrollLeft = left - (row.clientWidth - current.offsetWidth) / 2;
}

function keepScroll(root) {
  const kept = {};
  for (const element of root.querySelectorAll("[data-keep]")) kept[element.dataset.keep] = element.scrollTop;
  return kept;
}

function restoreScroll(root, kept) {
  for (const element of root.querySelectorAll("[data-keep]")) {
    if (kept[element.dataset.keep] !== undefined) element.scrollTop = kept[element.dataset.keep];
  }
}

/** The window's title names the open device or page, the site and the program. */
export function windowTitle(current, view) {
  return [view.title, current.site.name, "modbusio"].filter((part, index, all) => part && all.indexOf(part) === index).join(" · ");
}

export function render() {
  const view = (views[state.area] ?? views.workspace)(state);
  const focused = document.activeElement?.id;
  const selection = focused && "selectionStart" in document.activeElement
    ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
  const work = document.getElementById("work");
  const kept = keepScroll(document.body);
  const side = document.getElementById("side");
  side.innerHTML = frame.side(state);
  showCurrentArea(side);
  document.getElementById("nextbar").innerHTML = frame.nextbar(view);
  work.innerHTML = view.html;
  document.getElementById("status").innerHTML = frame.status(state);
  document.getElementById("dialog").innerHTML = frame.dialog(state);
  document.title = windowTitle(state, view);
  document.body.classList.toggle("printing", Boolean(view.printing));
  restoreScroll(document.body, kept);
  if (focused) {
    const again = document.getElementById(focused);
    if (again && again !== document.activeElement) {
      again.focus({ preventScroll: true });
      if (selection && "setSelectionRange" in again) {
        try {
          again.setSelectionRange(...selection);
        } catch {
          // fields like number inputs have no selection
        }
      }
    }
  }
  placeMenus();
  placeContextMenu();
  drawCursor();
  drawPointer();
}

/** While the mouse button or a finger is down: since when, and what to draw once it is let go. */
let pointer = { down: false, since: 0, waiting: new Set() };

/** The longest a press holds the drawing back: a release the page never hears of (a menu of the
 * system, a dialog taking the focus) must not freeze a live view. */
export const HOLD_MOST_MS = 5000;

/** Draws what waited, each once (the same `render` handed in by several views draws once). */
function drawWaiting() {
  const waiting = [...pointer.waiting];
  pointer = { down: false, since: 0, waiting: new Set() };
  for (const draw of waiting) draw();
}

/** Follows the pointer for drawWhenReleased(); once, when the page starts. */
export function installPointerHold() {
  // after the click, which follows the release at once
  const release = () => setTimeout(drawWaiting);
  document.addEventListener("pointerdown", (event) => {
    // what waits from a press whose release went unheard is kept, never dropped
    if (event.button === 0) pointer = { down: true, since: Date.now(), waiting: pointer.waiting };
  }, true);
  for (const type of ["pointerup", "pointercancel", "dragend"]) {
    document.addEventListener(type, () => { pointer.down = false; release(); }, true);
  }
  window.addEventListener("blur", () => { pointer.down = false; release(); });
}

/** For a redraw nobody asked for (something new arrived): not while the pointer is down, as
 * replacing the button under it would lose the click; never held longer than HOLD_MOST_MS. Every
 * draw handed in waits, none replaces another: a view that draws nothing at that moment must not
 * hide what another one (an AI's request to write) has to show. */
export function drawWhenReleased(draw, now = Date.now()) {
  if (pointer.down && now - pointer.since < HOLD_MOST_MS) {
    pointer.waiting.add(draw);
    return;
  }
  pointer.waiting.add(draw);
  drawWaiting();
}

let toastTimer = null;
/** A short message at the bottom; errors stay a little longer. */
export function toast(text, error = false) {
  const element = document.getElementById("toast");
  element.textContent = text;
  element.hidden = false;
  element.classList.toggle("error", error);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.hidden = true; }, error ? 7000 : 3500);
}

/** Opens the file chooser for one file. */
export function pickFile(accept, use) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  input.addEventListener("change", () => {
    if (input.files?.[0]) use(input.files[0]);
  });
  input.click();
}

/** Runs an action, showing its error as a toast; returns its result or null. */
export async function attempt(action) {
  try {
    return await action();
  } catch (error) {
    toast(error.message, true);
    return null;
  }
}

/** Ends the explorer's reading again (explore-again.js): its next round finds itself replaced. */
export function stopReadingAgain() {
  clearTimeout(state.explorer.again?.timer);
  state.explorer.again = null;
}

/** Chooses a device of the site, or none; the next render shows it. */
export function selectDevice(key) {
  state.selected = key;
  state.choice = {};
  state.printing = false;
  state.compare = null;
  state.selectedLine = null;
  state.selectedPoint = null;
  state.deviceDetailOpen = false;
  state.pointFilter = "";
  state.pointView = "all";
  state.pointAreas = [];
  state.asking = null;
  state.live = false;
  remember();
}

export function go(area) {
  if (area !== "explorer") stopReadingAgain();
  // the explorer starts with the device chosen in the workspace, unless it shows another one's result
  if (area === "explorer" && state.selected && !state.explorer.result && !state.explorer.busy) state.explorer.key = state.selected;
  state.area = area;
  // the device data are asked for on the spot; coming back to the list finds them closed
  if (area !== "workspace") state.deviceDetailOpen = false;
  state.choice = {};
  state.contextMenu = null;
  state.siteSearch = "";
  state.compare = null;
  state.printing = false;
  state.menu = null;
  state.asking = null;
  if (location.hash !== `#/${area}`) history.replaceState(null, "", `#/${area}`);
  remember();
  render();
}

export const areaOfHash = (hash) => {
  const area = hash.replace(/^#\//, "");
  return AREAS.includes(area) || OTHER_AREAS.includes(area) ? area : "workspace";
};

/** The chosen device of the site, or null. */
export const selectedDevice = () => state.site.devices.find((device) => device.key === state.selected) ?? null;

/** A device's name for people: its own, else the product, else its line and unit. */
export function deviceName(device) {
  if (!device) return "";
  return device.name || device.product ? deviceNameOnLine(device) : `${device.line} · ${t("unit")} ${device.unit}`;
}

/** A device's name where its line is shown beside it already (the tree, the device list). */
export function deviceNameOnLine(device) {
  return device.name || device.product || `${t("col.unit")} ${device.unit}`;
}

/** A reading's value for people, or its error in words. */
export function readingText(reading) {
  if (!reading) return "";
  return reading.error ? codeText(reading.error) : reading.text;
}
