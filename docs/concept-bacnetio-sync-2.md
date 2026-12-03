# Concept: catching up with bacnetio, second round

Status: **approved** on 3 December 2026 with every recommendation of section 7 (the maintainer:
"schreib es nach deinen empfehlungen fertig"), branch `concept-bacnetio-sync-2`. Nothing built yet.
Follows [concept-bacnetio-sync.md](concept-bacnetio-sync.md) (the first round, built on 15 November
2026).

## 1. Why

The maintainer (3 December 2026): "in bacnetio haben wir viel überarbeitet was wir auch
implementieren würden". The two tools are built alike on purpose (`concept.md` section 11), and
the first round brought modbusio level with bacnetio as of 14 November. Since then bacnetio has
had 25 merges and seven concepts. Measured against bacnetio `df0a324` (2 December):

| bacnetio, since 15 November | What it does there | modbusio today |
| --- | --- | --- |
| `concept-design-2.md` (#84, #89) | three panes instead of four, a title bar of one line instead of a page head, a quiet list, a point's details in the order of the work, selection as in a file manager, context menu, desktop keys, the right column only when something is chosen, notes in one line, phone with an *Areas* button | four columns (sidebar, tree, list, details), a page head of two lines, switches and pale icons in the rows, drag-toggle, notes of several lines |
| `concept-search-stages.md` (#86, #88) | the search finds the devices and stops; the slow second phase (object lists) started by the user, in the background, for all or the chosen devices; narrowed to several networks | the search asks hosts and units 1, 255, 0; the units behind a gateway need a second search from the dialog, one gateway at a time |
| `concept-search-settings.md` (2 Dec) | the search settings in two foldable groups, explanations hidden behind *Show explanations*, the buttons always visible | every field with a hint of one to three lines; on a phone *Search* is far below |
| `concept-app-window.md` (#85, #88) | the `.exe` opens one window of its own (Edge or Chrome with `--app`), no console tab in the browser | a tab in the default browser |
| `concept-ai.md` (#94, #95) | *AI access*: an MCP server at `/mcp`, read-only tools for an AI program on the same computer, off by default, every call listed | none |
| `concept-plugin-package.md` (#95, #96) | plugins as a ZIP package | no plugins (`concept.md` section 13: not now) |
| #92, #93 | one logo everywhere; a short README for people, the details in `docs/manual.md` | own icon; a long README |
| sticky group rows, section heads (2 Dec) | group rows cover what scrolls under them; heads keep their look under the pointer | group rows let rows show through |
| #98 | Android releases signed with one fixed key | to check in the release workflow |

Some of this is BACnet's own (object lists, networks, priorities). Where Modbus differs, this
concept says what takes its place.

The maintainer's next field job (4 December, a Modbus TCP site, registers to find) is done with
v0.1.0 as it is: search, *Registers*, *Add to profile*. Nothing here is needed for it; what is
learnt there feeds part B (skill `field-data`).

## 2. Proposal

Five parts. Each says what the user sees; part A is the largest.

### A. Design, second round (from `concept-design-2.md`)

Principles taken over unchanged: desktop first (1366 × 768 and 1920 × 1080 judged first, 390
last), it feels like a desktop program (bacnetio's section 2.2: title bar, panes, file-manager
selection, right-click, desktop keys, arrow pointer on rows).

#### A.1 Three panes

```text
┌──────────────────┬ Heat meter · unit 12   24 points · read 09:14 · 10.0.0.21:502   [Read again] [More …] ┐
│ modbusio         ├ The device takes one connection; another program holds it.         [Details] [Hide] ┤
│ [Site Muster ▾]  │ [Search points  Ctrl+F] [All 24|Faults 1|Changed 0]  [Areas ▾]                    │
│ 5 devices        │ Name                 Address   Type      Value       State                        │
│ [Search the site]│ Energy  2                                                                         │
│ Devices          │   Heat energy        HR 0      u32 ABCD  1234.5 kWh                               │
│ ▾ 10.0.0.21:502  │   Volume             HR 4      u32 ABCD  88.21 m³                                 │
│     Heat meter 1 │ Temperatures  2                                                                   │
│     Heat meter 2 │   Flow               HR 10     f32 CDAB  63.2 °C     watched                      │
│ ▾ COM3 9600 8E1  │   Return             HR 12     f32 CDAB  —           exception 02                 │
│     Drive 3    ! │                                                                                   │
│ ──────────────── │                                                                                   │
│ Registers        │                                                                                   │
│ Profiles         │                                                                                   │
│ Problems       1 │                                                                                   │
│ Watch list       │                                                                                   │
│ Recording        │                                                                                   │
│ Changed by you   │                                                                                   │
│ Bus analyser     │                                                                                   │
│ [Settings][Help] ├───────────────────────────────────────────────────────────────────────────────────┤
└──────────────────┴ ● Ready · TCP 10.0.0.0/24 · 5 devices                                     1 note ┘
```

- **One navigation pane:** the site field (with *Leave the site* in its menu), the search over the
  site, then the devices grouped by their wire (TCP address, gateway, serial port), as the tree
  column does today; the wire's fault mark and a device's problem mark beside them. Then the
  areas, *Settings* and *Help* at the foot. The tree column goes; the list gains its width.
- **Title bar of one line** instead of the page head: the title, the facts in muted text, *Read
  again* and *More …*. The sentence of explanation moves into the empty state and the help.
- **A quiet list:** bold only for a point in fault or changed by you; group rows a line of muted
  text with their count, sticky, covering what scrolls under them.
- **Areas ▾** above the points filters by Modbus area (coils, discrete inputs, input registers,
  holding registers) with a count each; it takes the place of bacnetio's *Object types ▾*.

#### A.2 A point's details, in the order of the work

```text
┌ Flow temperature ─────────────────────────────┐
│ Temperatures · HR 10 (40011) · unit 12        │  both address conventions; copied with a click
│                                               │
│ 63.2 °C                                       │
│ [Change value]  [Watch]  [Record]             │  Change value only for a writable point
│                                               │
│ How it is read                                │
│ float32, CDAB, ×1 · raw 0xCCCD 0x427C         │  one line; the readings in the other orders folded
│ [Show in Registers]                           │  the explorer opened at this address
│                                               │
│ Details (group, description, states, limits)  │
│ Technical details ▾                           │  block it is read in, live every 2 s, learnt limits
└───────────────────────────────────────────────┘
```

Modbus has no priority array; *How it is read* takes its place, because the usual fault is the
type, the order or the scale (`concept.md` section 1).

#### A.3 Selection, context menu, keys

- Click, Ctrl+click, Shift+click, Shift+arrows, Ctrl+A, as in a file manager, in the points, the
  devices, the profile's points and **the registers of the explorer**.
- With several chosen, the details show *N chosen* and what applies to all of them: *Watch*,
  *Record*, *Copy rows*; in *Registers* also **Add selected to profile …** (a run of registers taken
  in one step, the type and order the explorer suggested for each).
- Right-click on rows, groups, devices and wires; Shift+F10 and the menu key. Every entry is also
  reachable elsewhere.
- Keys: Ctrl+F search of the pane, F5 *Read again*, Ctrl+C copies the chosen rows as tab-separated
  text, F2 *Change value …*, Enter, Esc. The digits and `/`, `?` stay.
- **This replaces drag-toggle** (`web/drag-toggle.js`), as it did in bacnetio, and the switches in
  the point list: the row says *watched* or *recorded* in its state column.
- *Change several at once* is not part of this concept: it writes (first round, open point).

#### A.4 Right column, notes, weight, phone

- The details column only while something is chosen. A device's own data (identification 43/14,
  learnt limits and gaps, profile, *Compare with*, *Import register list …*) opens with a click on
  the device in the navigation, *More → Device data* and the context menu.
- Notes above a list in one line with *Details* and *Hide*; hidden notes wait in the status bar
  (*1 note*). The technical text (`os error 98`, `connection reset`) only behind *Details*.
- Settings: version and counters in normal size, the actions as buttons. Section heads in sentence
  case.
- Empty pages lead: *Recording* and *Watch list* get *Open the point list*; *Registers* without a
  device gets *Choose a device*.
- Phone: one button *Areas* with the current area's name; the views as a select field.

### B. The search finds what is there, then stops (from `concept-search-stages.md`)

The Modbus search has no slow object lists, but it has its own slow part: the units behind a
gateway (1–247, each a timeout when silent) and the content of a device.

- **The search stays fast:** hosts, units 1, 255, 0, identification. It ends and says so. Hosts
  named as gateways show *units not searched* instead of looking empty.
- **Units behind gateways, a second step started from the device list:** *Search units behind
  gateways ▾ → of all gateways (3) / of the chosen ones (1)*. In the background, one gateway at a
  time per serial line behind it (a slow trunk gets slower with every extra request), progress in
  the status bar, *Stop* keeps what was found. Today's *Gateway* mode in the dialog stays for a
  gateway the search did not find.
- **Narrow the search:** *Only these addresses* takes addresses and ranges (`10.0.0.21`,
  `10.0.0.20-40`), and several subnets at once (`10.0.1.0/24, 10.0.2.0/24`), so a large site is
  searched in parts. The result adds to the site, as today.
- **Where does a device keep its data** (*Registers → Map the device*): the explorer reads today
  up to 2000 addresses of one area. *Map the device* asks all four areas over 0–65535 in coarse
  blocks, halving only where an answer comes, and draws a map of the ranges that exist (`HR 0–119`,
  `HR 1000–1063`, `IR 0–49`, coils none). Read requests only; on a serial line or through a gateway
  it says first how long it takes. This is the step before a register list is known and is what the
  field job of 4 December would have wanted. Decided: ranges only (section 7, 3).

### C. Shorter search settings (from `concept-search-settings.md`)

```text
Search settings                                [Show explanations]

Where        [Network (TCP) | Gateway | Serial line]
Adapter      [Ethernet 10.0.0.5          v]
Plant subnet [10.0.0.0/24                ]
Port         [502                        ]

> Narrow the search                       (closed while empty)
> Slow devices · wait 1000 ms             (open: something is set)
> Check the line                          (serial only: listen, find speed and frame, other settings)

                  [Cancel] [Search]       (always visible at the bottom)
```

As bacnetio: a group is closed while nothing in it is set, its title names what is set; the hints
are one line, shown with *Show explanations* (kept in this browser).

### D. A window of its own, a short README (from `concept-app-window.md`, #93)

- The Windows and Linux builds open one window (Edge, then Chrome or Chromium with `--app`), the
  default browser where neither is there. `--no-browser` stays. Code copied from bacnetio,
  marked as copied.
- `README.md` short and for people; the details into `docs/manual.md`. `tests/docs.rs` then
  checks the manual instead of the README where it names the usage.

### E. AI access over MCP (from `concept-ai.md`)

The same as bacnetio, with Modbus tools: search, devices, read a device's points, explore
registers, map a device (B), the bus analyser's units and registers, the notes. **Reading only;**
no tool writes, ever. Off by default, listed in *Settings → AI access*. An AI could then do what
the maintainer does on site: explore a device, suggest types and word orders, draft a profile for
the maintainer to check. Its own concept (`docs/concept-ai.md`), copied from bacnetio's, before
any code; after parts A and B (section 7, 4).

### Not taken

- Plugins and plugin packages: `concept.md` section 13 says not now.
- bacnetio's logo: modbusio keeps its own icon; the rule "one logo everywhere" is taken (window,
  favicon, Android, Windows icon the same).
- BACnet's own: SC, BBMD, priorities, object lists, networks.

## 3. Writing to plants

Nothing new writes. *Change value* and *Write …* in *Registers* move into the action row of the
details; each keeps the session unlock checked by the server, the confirmation in the page, the old
value read and logged first, the read-back and *Changed by you*. *Leave the site* moves to the site
field with the same question. *Map the device* and *Search units behind gateways* send read
requests only. AI access has no writing tool, and the server refuses a write from `/mcp`.

## 4. Functions and where they live

Rows of `concept.md` section 3.2 that change place; updated there when built, no second list.

| Function | Old place | New place | Test |
| --- | --- | --- | --- |
| Devices grouped by wire, fault marks, a wire chosen and removed | tree column | navigation pane | `ui/01-search` |
| Areas (Registers, Profiles, Problems, Watch, Recording, Changed, Bus analyser, Settings) and help | sidebar | navigation pane, after the devices; *Settings*, *Help* at its foot | `ui/10-keyboard`, `ui/11-help` |
| Page title, sentence, next step | page head | title bar; the sentence in empty states and help | `ui/07-settings` |
| Read again, Export, Print, Compare, Add device | toolbar of the list | title bar, *More …*, context menu | `ui/02-explore`, `ui/12-print` |
| A point's value, address, type, order, scale, raw registers, states | point details | details in the order of A.2 | `ui/03-write` |
| Write a point | point details, below the facts | action row of the details; F2; context menu | `ui/03-write` |
| Watch and record, also on many points | switches in the rows, dragging (`drag-toggle.js`) | details and context menu, on the chosen rows; the row says *watched* / *recorded* | `ui/14-switches-problems` (rewritten), `ui/06-live` |
| A register into the profile | *Registers*, *Add to profile …*, one at a time | also several chosen at once | `ui/02-explore` |
| Device identification, learnt limits, profile chosen, compare, import | device details | *Device data*: click on the device, *More*, context menu | `ui/02-explore`, `ui/04-import`, `ui/13-search-compare` |
| Diagnosis notes | strips of several lines | one line, *Details*, *Hide* into the status bar | `diagnosis.rs`, `ui/01-search` |
| Leave the site | *Changed by you* | site field in the navigation | `ui/03-write` |
| Search the units behind a gateway | *Search settings*, *Gateway* | there, and *Search units behind gateways* in the device list | `scan.rs`, `ui/01-search` |
| Search settings' fields and hints | one long form | groups, explanations on request | `ui/01-search`, `ui/05-serial` |
| Areas on a phone | tabs | *Areas* button | `ui/07-settings` |
| New: selection, context menu, Ctrl+C, Ctrl+F, F5, F2 | — | every list | a new `ui/15-selection` |
| New: *Map the device* | — | *Registers* | `explore.rs`, a simulator with ranges far apart, `ui/02-explore` |
| New: narrowed search by addresses and several subnets | — | *Search settings*, *Narrow the search* | `scan.rs`, `api.rs` |

No function goes away. drag-toggle is replaced: each of its functions (watch on many, record on
many, the state seen in the row) shows in the new place with a test, before `drag-toggle.js` is
removed.

## 5. Compatibility

- Sites, profiles, the write log and recordings do not change. The profile JSON is shared with
  iecio (`concept.md` section 14): untouched here.
- API: new routes (gateway units in the background, narrowed search fields, map) are added; no
  field is renamed or removed. `docs/api.md` with each.
- Browser keys: panel widths keep their keys; the tree column's width key is no longer read.
- `CHANGELOG.md` under *Unreleased*: the three panes and title bar, the details' order, selection
  and context menu instead of dragging over switches, *Device data*, *Leave the site* in the site
  field, the second search step for gateways, *Map the device*, the app window.

## 6. Order of building

Each step a branch and a pull request, tests and screenshots at 1366 and 1920 light and dark, then
390. Waves for parallel work (skill `claude-guardian:orchestrieren`) where the files do not meet:

| Step | What | Main files | Wave |
| --- | --- | --- | --- |
| 0 | Clickable mockup `docs/mockup/design-2.html`, from bacnetio's, with Modbus data | `docs/mockup/` | 1 |
| 1 | Details in the order of A.2 | `web/workspace.js`, `web/css/list.css`, texts | 1 |
| 2 | Shorter search settings (C) | `web/shell.js` (dialog), `web/css/pages.css`, texts | 1 |
| 3 | Notes in one line, weight and words, empty pages (A.4) | a new `web/notes.js`, `web/pages.js`, texts | 1 |
| 4 | Narrowed search, gateway units as a second step (B) | `src/scan.rs`, `src/server/scanning.rs`, `docs/api.md` | 1 |
| 5 | Three panes, title bar, quiet list (A.1) | `web/shell.js`, `web/workspace.js`, `web/css/layout.css` | 2 |
| 6 | Selection, context menu, keys; drag-toggle replaced (A.3) | `web/keys.js`, new `web/context-menu.js` and `web/selection.js`, `web/explorer.js` | 3 |
| 7 | Right column on request, *Device data* (A.4) | `web/workspace.js`, `web/panels.js` | 4 |
| 8 | Phone (A.4) | `web/shell.js`, CSS | 5 |
| 9 | *Map the device* (B) | `src/explore.rs`, `web/explorer.js`, a simulator | after 6 |
| 10 | App window, short README and manual (D) | `src/main.rs`, `README.md`, `docs/manual.md`, `tests/docs.rs` | any |
| 11 | AI access (E): concept first | `docs/concept-ai.md` | after approval |

Steps 1 to 4 touch different files; 5, 6, 7 share the shell and the list and go one after the
other.

## 7. Decisions (3 December 2026: each as recommended)

1. **Everything of part A, or the parts the maintainer missed first?** *Recommendation:* all of A,
   in the order above; it is built and approved in bacnetio already, and two tools that look
   alike are learnt once.
2. **Mockup first (step 0)?** *Recommendation:* yes, short: copy bacnetio's mockup and put Modbus
   data in it; judge A.1 to A.3 by clicking before step 5.
3. **Map the device (B):** wanted, and in which form: a map of ranges only, or the readings at
   once? *Recommendation:* ranges only, then *Open in Registers* for one range; reading all of
   65,536 addresses in four areas over a serial line takes too long to be the default.
4. **AI access (E):** now, after the design, or not at all? *Recommendation:* after part A and
   B, with its own concept; reading only. It helps most where modbusio is weakest without the
   vendor's list: guessing what a register means.
5. **The app window (D) also on Linux?** *Recommendation:* yes, as bacnetio: Chrome or Chromium
   where installed, else the default browser.
