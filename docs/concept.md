# Concept: modbusio (Modbus browser)

Updated: 2026-11-08 · Status: **approved on 2026-11-08; M0–M2 built** (state in section 12,
answers in section 14)

Nothing here is fixed. Every choice is a proposal with its reason. modbusio is bacnetio's sibling
for Modbus: same stack, same interface, same rules for writing to plants. Where bacnetio has solved
something, modbusio takes the pattern over (section 11); this concept describes what is different
because Modbus is different.

## 1. Why

Modbus is everywhere in building services: heat and electricity meters, drives, heat pumps, small
controllers, gateways. The free tools are thin (QModMaster, mbpoll, Simply Modbus), the good one
(Modbus Poll) costs money and still leaves the hard part to the technician. The causes of a failed
job are almost always the same, and no tool names them:

| Cause | What you see |
| --- | --- |
| wrong serial settings (baud, parity, stop bits) | no answer, or garbage, CRC errors |
| wrong unit ID, or a gateway that needs one | timeout, or exception 0x0B "gateway target failed to respond" |
| address offset: the list says `40001`, the device wants `0` | values shifted by one register, or exception 02 |
| word and byte order of 32-bit values | absurd numbers (`-1.2e-38`, `4.29e9`) |
| scaling missing (×0.1, ×0.01, a scale register) | `2315` instead of `23.15 °C` |
| reading a block that spans a gap in the register map | exception 02 for the whole block, although every point exists |
| more registers per request than the device takes | exception 03 or silence |
| polling faster than an RTU device answers, or a second master on the trunk | sporadic timeouts, CRC errors |
| A/B swapped, no termination, no bias | nothing, or errors under load |
| TCP device allows one connection, another tool holds it | connection refused or reset |

And Modbus describes nothing about itself: no device list, no names, no units. Without the
vendor's register list a device is 65,536 numbers.

## 2. Goal

**A Modbus browser that anyone can use without explanation: it finds devices, makes their registers
readable as named values with units, and when something fails it says why in plain words.**

Users: the same as bacnetio's (service technicians, integrators, laptop or phone on site). Typical
jobs: is the meter on the trunk and what does it say; does the register list match the device;
commission a drive or heat pump; document the points.

## 3. Interface

The interface is bacnetio's (mbusio branch `ui-sidebar` as its origin): a navigation pane with the
site, the search, the devices by wire and the areas, a title bar of one line, the list and the
details side by side, status bar, light and dark, the system's language, keys `1`–`8` for the areas
(`1`–`7` on Android), `9` for the settings, `/`, `f`, `?`. Principles: bacnetio
`docs/concept.md` section 3.1, taken over unchanged.

### 3.1 Layout

```text
┌──────────────────┬ Heat meter · unit 12   24 points · read 09:14 · 10.0.0.21:502   [Read again] [More …] ┐
│ modbusio         ├ The device takes one connection; another program holds it.         [Details] [Hide] ┤
│ [Site Muster ▾]  │ [Search points  f] [All 24|Faults 1|Changed 0]  [Areas ▾]                    │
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
│ Watch list       │                                                                                   │
│ Recording        │                                                                                   │
│ Changed by you   │                                                                                   │
│ Problems       1 │                                                                                   │
│ Bus analyser     │                                                                                   │
│ [Settings][Help] ├───────────────────────────────────────────────────────────────────────────────────┤
└──────────────────┴ ● Ready · TCP 10.0.0.0/24 · 5 devices                                     1 note ┘
```

- **Navigation pane:** the site field, the search over the site, the devices by wire (one TCP
  network, one serial port, one gateway; TCP address or serial port + unit ID), the areas with their
  counts, *Settings* and *Help*. Below 1000 px one button *Areas* with the current area's name opens
  the areas, *Settings* and *Help*.
- **Devices:** with the site chosen, the device list; with a device chosen, its points from its
  profile (section 6); with a point chosen, its details.
- **Registers:** the explorer for a device without a profile (section 5.3).
- **Recording, Watch list:** as in bacnetio.
- **Changed by you:** every write, with the value before it and *Restore* (section 7).
- **Bus analyser:** a trunk's own traffic, heard without sending (`docs/concept-analyser.md`).
- **Settings:** language, theme, capture for Wireshark, version check, help.

### 3.2 Functions and where they live

The list for "never lose a function" (AGENTS.md): a change that moves or replaces one updates its
row. Rust tests in `tests/` and next to the code, interface logic in `tests/web/`, browser tests in
`tests/ui/`.

| Function | Place | Test |
| --- | --- | --- |
| Search a subnet for port 502, then units 1, 255, 0; one device for every unit; gateways named and shown with *units not searched*; the search ends and says so (`docs/concept-bacnetio-sync-2.md` B) | *Search settings*, *Network (TCP)*; device list | `scan.rs` (subnet), `audit_search.rs` (stopped early), `api.rs` (a narrowed search names a gateway), `tests/web/gateway-units.test.js`, `ui/01-search`, `ui/22-gateway-units` |
| Only these addresses: single addresses, ranges and several subnets instead of the subnet | *Search settings*, *Narrow the search*, *Only these addresses* (TCP); `modbusio scan --addresses` | `interfaces.rs` (addresses, ranges, subnets), `api.rs`, `cli.rs` (addresses), `tests/web/gateway-units.test.js`, `ui/22-gateway-units` |
| Search the units behind a gateway, Modbus TCP or RTU over TCP; a gateway counts as searched only when all its units 1–247 were asked | *Search settings*, *Gateway*; *Search units behind gateways* in the device list (all, the chosen ones, context menu), in the background with progress and *Stop* keeping what was found | `api.rs` (search adds to site; units as a second step), `scan.rs` (a second step, a stop keeps; part of the units), `ui/01-search`, `ui/22-gateway-units` |
| Listen to a serial line without sending; modbusio sends nothing there meanwhile | *Search settings*, *Serial line*, *Listen first* | `scan.rs` (listening), `listen.rs`, `audit_search.rs` (a search refused meanwhile), `ui/05-serial` |
| Find speed and frame of a serial line; progress and result in the open dialog | *Search settings*, *Find speed and frame* | `scan.rs` (settings), `ui/05-serial` |
| *Direction by RTS* for adapters that do not switch direction by themselves: off by default, the delays before and after sending, a setting of the serial port on the site (device keys stay); RTS lowered also when a send is cut short; never raised while listening; the delays take nothing from the answer timeout | *Search settings*, *Serial line*, *Adapter*; the line's *More …* | `serial.rs`, `link.rs` (a dropped send lowers RTS; the delay before sending), `audit_link.rs`, `api.rs` (RTS keeps every key, profile and journal entry), `ui/24-rts-direction` |
| Find devices at other serial settings: asked first with the time, listening first, every unit at every setting, named in words, joined at their setting (`docs/concept-other-settings.md`) | *Search settings*, *Serial line*, *Find devices at other settings*; `scan --other-settings` | `other_settings.rs` (verdict), `scan.rs` (simulated line with own settings), `api.rs` (refused while another master talks), `ui/09-other-settings` |
| Search the units of a serial line, with retries and an estimate; a noise byte before an answer skipped | *Search settings*, *Serial line* | `scan.rs`, `link.rs` (pseudo-terminal), `audit_link.rs` (noise byte), `ui/05-serial` |
| Search settings in groups (*Narrow the search*, *Slow devices*, *Check the line*), open when something is set and named in their title; explanations on request, kept in this browser; the warning about another master on a serial line always shown; *Cancel* and *Search* always visible (`docs/concept-bacnetio-sync-2.md` part C) | *Search settings* | `tests/web/search-folds.test.js`, `ui/15-search-folds`, `ui/05-serial`, `ui/09-other-settings` |
| Stop a running search | status bar | `api.rs` (one search at a time) |
| Diagnosis in words: notes of a search, of reading, of the explorer, one line each, the technical text behind *Details*; *Hide* into the status bar (*N notes*), per page and device, kept while Live reads, a new note shows itself (`docs/concept-bacnetio-sync-2.md` A.4) | above the lists; status bar | `diagnosis.rs`, `tests/web/ui.test.js` (German notes), `tests/web/notes.test.js`, `ui/18-notes` |
| Empty *Recording*, *Watch list* and *Registers* lead to the next step with a button | those areas | `ui/18-notes` |
| Read Device Identification (43/14) | search; device details, *Ask who it is* | `link.rs` (identification), `scan.rs` |
| Report Server ID (0x11) where 43/14 is refused, also on TCP; server ID, run indicator and additional data as hex and text, kept on the device; read only (`docs/concept-bacnetio-sync-2.md` F.3) | search; device details, *Report server ID* | `modbusio-protocol` (`pdu.rs`), `link.rs`, `tests/scan.rs`, `api.rs` (server id), `scan.rs` (an empty answer), `tests/web/server-id.test.js`, `ui/17-server-id` |
| Add a device by hand by its line and unit; chosen, and asked once whether it answers (TCP only) | title bar, *More …*, *Add device …* | `api.rs` (asked whether it answers), `ui/19-panes`, `ui/01-search` |
| *Test connection*: on TCP the connect time (an open connection used, not cut), then one read of the first known register, each result in words; no ICMP ping (`docs/concept-bacnetio-sync-2.md` F.6) | *Add device …*; *Device data* | `api.rs` (test connection), `tests/web/connection-test.test.js`, `ui/23-test-connection` |
| Device names, profile chosen, removed from the site | device details | `api.rs`, `ui/03-write` |
| A device's data (name, profile, Compare with, Read points, Explore registers, Import register list, Ask who it is, Report server ID, Remove from site, facts, exports) in the right column, opened by a click on the device in the navigation, *More → Device data* or the context menu; the column shows only while something is chosen and keeps the width dragged; an open column follows the window's width (column from 1200 px, over the list below) (`docs/concept-bacnetio-sync-2.md` A.4) | right column; on a phone over the list | `tests/web/device-data.test.js`, `ui/20-device-data`, `ui/27-layout-leftovers` |
| A line chosen in the tree: its devices in the list, the whole line removed from the site after a question | navigation pane, wire heading; title bar, *More …*, *Remove the line from the site* | `api.rs` (a whole line leaves), `ui/19-panes`, `ui/01-search` |
| What a device refused learnt and kept (registers per request, no holes, 06) | device details, *Learnt* | `read.rs` (gaps, limits, silence), `api.rs` |
| Read a device's points by its profile, grouped, filtered, live | *Devices* | `api.rs` (read), `ui/02-explore`, `tests/web/ui.test.js` |
| Reading past a device that answers busy (06, asked once more), lost and late answers, a slow device, a Modbus TCP connection the device closed opened anew before sending; the simulator `simulated_field` | *Devices*, *Registers* | `field_cases.rs`, `link.rs` (a write never sent twice) |
| A point's value, address (both conventions, copied with a click), type, order, scaling, raw registers, the readings in the other word orders, states, limits, decimals; in the order of the work (`docs/concept-bacnetio-sync-2.md` A.2) | point details: head, value, action row, *How it is read*, *Details*, *Technical details* | `profile.rs`, `tests/web/point-details.test.js`, `ui/03-write`, `ui/30-decimals` |
| Decimals of a point (0 to 6, empty for none): the shown value rounded half away from zero to exactly that many, the number itself kept; a write names the full value | *Profiles*, a point's *Decimals*; import column and profile CSV/Excel | `profile.rs`, `values.rs` (rounding), `profile_import.rs`, `export.rs`, `api.rs` (decimals), `tests/web/point-decimals.test.js`, `ui/30-decimals` |
| A point shown in the explorer at its address | point details, *Show in Registers* | `tests/web/point-details.test.js`, `ui/03-write` |
| Register explorer: addresses found by halving, readings in every order, plausible order | *Registers* | `explore.rs`, `api.rs` (explorer), `ui/02-explore` |
| *Map the device*: the ranges of all four areas over 0–65535, each with *Open in Registers*; read requests only; asked first on a slow line with an estimate; *Stop* keeps what was found, also when the device is removed afterwards; the saved block limit lowered only where smaller requests confirmed it (`docs/concept-bacnetio-sync-2.md` B) | *Registers* | `tests/map.rs`, `api.rs` (map), `server::mapping` and `map` tests, `tests/web/device-map.test.js`, `ui/23-map` |
| Registers read again at 0.5 to 10 s, only the addresses found, in the blocks the device takes; a changed value marked and counted; on a serial line a pause after each round at least as long as it took; stops on leaving (also by the site search), a change of device or area, a new exploration or *Stop* (`docs/concept-bacnetio-sync-2.md` F.1) | *Registers*, *Read every*, *Read again* | `explore.rs` (runs), `audit_search.rs` (a limit of 0), `api.rs` (explore again), `tests/web/explore-again.test.js`, `ui/02-explore` |
| A register into the device's profile, a new profile where it has none | *Registers*, *Add to profile …* | `ui/02-explore`, `tests/web/ui.test.js` |
| Profiles: list, edit points, save, delete, CSV and Excel; closing with changes not saved asks first | *Profiles* | `api.rs`, `export.rs` (export imports back), `ui/02-explore` (closing), `tests/web/ui.test.js` |
| Import a vendor's list (CSV, Excel), convention and columns recognised, preview from the device | *Profiles*, device details, *Import register list …* | `profile_import.rs`, `api.rs` (import), `ui/04-import` |
| Write a point behind the unlock (checked by the server), value, confirmation sent once; a write acknowledged (05) read back, *maybe written* until the device holds it | point details, action row, *Change value …* | `api.rs` (writing), `tests/web/write-point.test.js`, `field_cases.rs` (acknowledged), `write.rs` (maybe written), `ui/03-write` |
| Write a raw register after its own confirmation | *Registers*, *Write …* | `api.rs` (raw write) |
| Write several raw registers or coils at once (16, 15), each address logged, a write left pending read back at the start | *Registers*, several chosen, *Write …* | `write.rs`, `api.rs` (write-many, dropped request, left pending), `web/write-many`, `ui/25-write-many` |
| AI access: MCP endpoint (`initialize`, `tools/list`, `tools/call`), off by default, Host/Origin guard | `/mcp` | `mcp.rs`, `api.rs` (foreign pages refused) |
| AI access: reading tools against the simulators | `/mcp` | `mcp.rs` |
| AI access: a profile saved by the AI (`origin` `ai`, never over the user's), given to a device, the page loading the site anew | `/mcp` | `mcp.rs`, `tests/web/ai-access.test.js` |
| Explorer: coils and discrete inputs without word readings; for the AI, zeros as ranges | *Registers*, `/mcp` | `explore.rs`, `mcp_tools.rs`, `mcp.rs` |
| Map: an area answering at every address says a range means nothing there | *Registers*, map | `tests/web/device-map.test.js` |
| AI access: stdio bridge to the running modbusio | `modbusio mcp` | `mcp_bridge.rs` |
| Switches *AI access* (kept) and *AI may write* (needs the unlock, asked with the usual question, ends with the lock); not on Android, nor while the server has not said it has AI access | *Settings → AI access* | `mcp.rs`, `web/ai-access`, `ui/26-ai-access` |
| The list *What the AI did* (latest 20 calls, with result) | *Settings → AI access* | `mcp.rs`, `ui/26-ai-access` |
| An AI write refused without the permission, without the unlock, without *Allow*, after a lock while the old value is read again | `/mcp` | `mcp.rs` |
| An AI write request with the device by name and address, old value, new value and reason; *Allow*, *Refuse*, expiry after 60 s, AI access off | page | `mcp.rs`, `web/ai-access`, `ui/26-ai-access` |
| An AI write the device refuses is a failure to the AI and in *What the AI did* | `/mcp` | `mcp.rs` |
| A restore by the AI: one device per request; refused when nothing stands | `/mcp` | `mcp.rs` |
| A change by the AI marked *by AI*, restorable, in the leaving check and the journal export | *Changed by you* | `mcp.rs`, `ui/26-ai-access` |
| Help guide *AI access* | *Help* | `web/help`, `ui/11-help` |
| Old value read and logged first, read back; log on disk | *Changed by you* | `write.rs`, `storage.rs`, `ui/03-write` |
| Put back one or all old values, also after a restart, the confirmation naming value and place; all stops at the first that fails; locking stops those not sent yet; leaving asks first | *Changed by you* | `write.rs`, `api.rs`, `audit_write.rs`, `ui/03-write` |
| A write without confirmation read back: taken or not | *Changed by you* | `tests/write.rs` |
| Log as CSV and Excel | *Changed by you* | `export.rs` |
| Watch list across devices; *Open* (or a click on the row) shows the point in the workspace, read, to change it there | *Watch list* | `ui/06-live` |
| A writable watched point changed in its row: unlock, value, confirmation, write as in its details (`concept-change-many.md` 3a) | *Watch list*, *Change …* | `api.rs` (values with `writable`), `ui/31-watch-change` |
| Watched points chosen as in a file manager; *Remove chosen*, *Copy rows* | *Watch list*, its strip, context menu | `ui/32-change-many` |
| Several points changed at once: checked whole and old values read at the server, confirmation with old and new value, written one after the other at the server with each old value logged and read back, *Stop*, put back as a set; other writes wait meanwhile (`concept-change-many.md`) | *Watch list* and a device's points, *Change chosen …* (details of *N chosen*, context menu, F2); several devices of one profile, *Change a point on these devices …*; the status bar while it runs | `write_points.rs`, `tests/web/change-many.test.js`, `ui/32-change-many`, `ui/33-change-many-points`, `ui/34-change-many-devices` |
| Each write of a set names it in the log (column *Set*) | *Changed by you* CSV and Excel | `write_points.rs`, `mcp.rs` |
| A set's lines together under one head, *Put back the set* | *Changed by you* | `tests/web/change-many.test.js`, `ui/35-change-many-log` |
| Leaving while a set runs: *Stop and leave* or *Stay* | site field, *Leave the site* | `ui/35-change-many-log` |
| The AI's writes refused while a set runs, before the user is asked | AI access | `mcp.rs` |
| Recording with charts, CSV and Excel, backed up | *Recording* | `record.rs`, `export.rs` (one row per time), `api.rs` (stopped and started again), `api.rs` (only the new samples for a page that holds the rest), `ui/06-live`, `tests/web/ui.test.js` (charts, new samples taken up) |
| Charts: the values of every line at the time under the pointer, a span drawn with the pointer looked at closer and *Show everything* back, lowest, highest and mean of each line, fewer samples drawn where there are more than can show (`docs/concept-bacnetio-sync.md`) | *Recording*, the bus analyser's charts | `tests/web/ui.test.js`, `ui/06-live` |
| Capture for Wireshark (TCP as IPv4, RTU as user link type 147) | *Settings* | `pcap.rs` |
| Own traffic: each request and its answer as named bytes, time, answer time, the outcome in words (also a request cancelled after it was sent) (also the bytes of an answer at a wrong speed); counters with *Reset*; filter by device; *Save for Wireshark* from the last 2000 kept in memory; an open page starts over after a restart of modbusio (`docs/concept-bacnetio-sync-2.md` F.2) | *Settings*, *Own traffic* | `traffic.rs` (cancelled), `api.rs` (own traffic; wrong speed), `tests/web/traffic.test.js`, `ui/16-own-traffic` |
| Areas on a phone: one button *Areas* with the current area's name, its list with every area and *Settings* and *Help* in words; the point list's views (*All*, *Faults*, *Changed*) as a select field (`docs/concept-bacnetio-sync-2.md` A.4) | title of the navigation, below 1000 px | `ui/21-phone`, `ui/19-panes` |
| Sites: several, named, opened, deleted, as a file | site field, *Settings* | `site.rs`, `api.rs` (a site file checked whole), `ui/19-panes`, `ui/07-settings` |
| Exports: device list, a device's points, the whole site | title bar, *More …* | `export.rs`, `workbook.rs`, `tests/web/panes.test.js`, `ui/19-panes` |
| Language and theme, following the system; accent colour and the background of the light and of the dark theme, kept in this browser | *Settings* | `tests/web/ui.test.js`, `ui/07-settings` |
| Leave the site: asks first when values were written and not put back, with the way to show them | site field, menu | `tests/web/panes.test.js`, `ui/19-panes` |
| A title bar of one line (title, facts in muted text, *Read again*, *More …*) and a window title naming site and open device; the sentence of explanation in the empty state and the help | every area | `tests/web/panes.test.js`, `ui/19-panes` |
| A quiet point list: bold only for a fault or a value you changed, group rows of muted text with their count, sticky; *All*, *Faults*, *Changed by you* and *Areas ▾* (coils, discrete inputs, input registers, holding registers) with counts | open device | `tests/web/panes.test.js`, `ui/19-panes` |
| A wire folds shut and shows its uneven settings; a device shows its problems | navigation pane | `tests/web/panes.test.js`, `ui/19-panes`, `ui/14-switches-problems` |
| Phone width: details over the list, the way back, no sideways scrolling | every page | `ui/07-settings` |
| The start opens the interface in a window of its own (Edge, Chrome or Chromium with `--app`), the default browser where none is found; `--tab` a tab, `--no-browser` nothing; a second start opens the running one (`docs/concept-bacnetio-sync-2.md` D) | the start | `src/server/window.rs`, `src/main.rs` (window, tab or nothing) |
| The README short, the details in `docs/manual.md`, which names every simulator | `README.md`, `docs/manual.md` | `tests/docs.rs` |
| Navigation pane and details resized by dragging their border or with the arrow keys, kept in this browser, double-click back to automatic (`docs/concept-bacnetio-sync.md`) | wide windows | `ui/07-settings` |
| Lists sorted by a click on a column head (up, down, back), columns as wide as their border is dragged, kept per list: devices, points (within their groups), profiles and their points, watch list, the analyser's units, exchanges and registers | the lists' heads | `ui/07-settings` |
| A click held across a redraw nobody asked for still arrives, in every live view (points read live, watch list, recording, own traffic, capture, the bus analyser, AI access, reading all devices, reading registers again, map and search progress); the redraw waits at most 5 s, none is dropped | everywhere | `tests/web/pointer-hold.test.js`, `tests/web/live-clicks.test.js`, `ui/08-analyser`, `ui/28-live-clicks` |
| Keys `1`–`8` for the areas, `9` for the settings (on Android without the analyser one less), `?` for the help, `/` for the search over the site, `f` for the search of the points, Enter, Escape (one layer per press, never under the AI's request; the Android back key closes the same layers, see below) | everywhere | `ui/06-live` (keys 4, 5), `ui/08-analyser` (keys 7, 8), `ui/27-layout-leftovers`, `ui/26-ai-access` (Escape) |
| Android back key: closes what lies on top as Escape does (one function), then goes back a page, then asks whether to leave; nothing under the AI's request | Android | `tests/web/back-key.test.js`, `ui/29-back-key`, `ui/19-panes`, `ui/26-ai-access` |
| The search settings forget the question asked in them when closed (*Cancel*, or a search started) | search settings | `tests/web/back-key.test.js`, `ui/29-back-key` |
| Watch and record on one point or many: the chosen points (only those shown) in the details, *Watch* and *Record* showing their state; the row says *watched* or *recorded* (was: switches in the row, dragging over them; `docs/concept-bacnetio-sync-2.md` A.3) | a point's details; several chosen; context menu | `tests/web/selection.test.js`, `ui/14-switches-problems`, `ui/15-selection` |
| Rows chosen as in a file manager: click, Ctrl+click, Shift+click, Shift+arrows, Ctrl+A, Esc; tick boxes with *More → Choose several*; filled in the accent while the list has the focus | points, devices, profile points, registers | `tests/web/selection.test.js`, `ui/15-selection` |
| Context menu on rows, groups, devices and wires (also Shift+F10 and the menu key); every entry reachable elsewhere | every list, the navigation | `ui/15-selection` |
| Keys of a desktop program: Ctrl+F the list's search, F5 read again, Ctrl+C the chosen rows as tab-separated text, F2 *Change value …* (behind the unlock and the confirmation as ever) | every list | `ui/15-selection` |
| Several registers into a profile at once, each with the type and order the explorer suggests; nothing written to the device | *Registers*, several chosen, *Add selected to profile …* | `tests/web/selection.test.js`, `ui/15-selection` |
| Problems across the site: devices that do not answer, points that could not be read, values written and not put back; *Read every device* | *Problems* | `ui/14-switches-problems` |
| The bus analyser's notes folded away or as tall as their border is dragged (arrow keys too, double-click back to automatic), kept in this browser; in a low window they give way to the table | *Bus analyser* | `ui/08-analyser` |
| Search over the whole site: devices by name, line, unit and maker, points of the devices read by name, group, address and description; what is found opens | navigation pane, key `/` | `ui/13-search-compare` |
| Two devices of one profile side by side, their points matched by name, what differs marked and shown alone, both read again | a device's details, *Compare with* | `ui/13-search-compare` |
| Help: guides for the usual tasks in the interface's language, naming buttons by the interface's own words, each with a button to the place of its first step (it only opens it); the keys | navigation pane, key `?` | `tests/web/help.test.js`, `ui/11-help` |
| A device's points as a page to print or save as PDF, with the list's groups and search; Ctrl+P opens it | open device, *Print …* | `ui/12-print` |
| Excel files with column heads, sheet names and a title line in the reader's language (a profile's keeps the English heads its import reads) | every Excel link | `export.rs`, `api.rs`, `tests/web/ui.test.js`, `ui/12-print` |
| Arrows, Page Up/Down, Home and End through the list on screen: they choose where the choice stays (points, registers, profile points, the analyser's lists) and mark where it leads away (devices, profiles), Enter opens the marked row; up and down through an open menu; Tab stays inside a dialog | every list | `ui/10-keyboard` |
| Menus of the title bar and the list placed against the window, never cut off, following the window | title bar, list | `ui/10-keyboard` |
| Network adapters and serial ports read again while the search settings are open; a choice that is gone handed back | search settings | `ui/10-keyboard` |
| Only pages of this modbusio may use the API | server | `api.rs` (`foreign_pages_are_refused`) |
| Bus analyser: listen to a trunk without sending, settings found by listening, the port refused to modbusio's own requests meanwhile (`docs/concept-analyser.md`) | *Bus analyser*, *Start listening* | `analyser/port.rs`, `link.rs` (held line), `api.rs` (analyser), `ui/08-analyser` |
| Frames found in chunked bytes, requests and answers paired: no answer, exceptions, damaged answers, broadcasts, answer times | *Bus analyser*, *Exchanges* | `analyser/frames.rs`, `analyser/exchanges.rs`, `tests/analyser.rs` |
| Per unit: requests, answers, problems, answer times, poll cycle; a unit added to the site | *Bus analyser*, *Units* | `analyser/units.rs`, `tests/analyser.rs`, `ui/08-analyser` |
| Exchanges filtered by unit, problems, writes; their bytes with the parts named | *Bus analyser*, *Exchanges* | `tests/web/ui.test.js`, `ui/08-analyser` |
| Pause, clear, save for Wireshark; listening goes on when the page is left | *Bus analyser*, status bar | `api.rs` (analyser), `ui/08-analyser` |
| Registers the master uses per unit: reads, writes, changes, last, min–max, every reading, the profile's points, changes over time as a chart | *Bus analyser*, *Registers* | `analyser/registers.rs`, `api.rs` (analyser), `tests/web/ui.test.js`, `ui/08-analyser` |
| The master's writes marked, with the value read before them | *Bus analyser*, *Exchanges* | `analyser/mod.rs`, `tests/web/ui.test.js`, `ui/08-analyser` |
| The raw frames with their gap and kind; answer times over time per unit | *Bus analyser*, *Frames*, unit details | `ui/08-analyser` |
| Units, exchanges and registers as CSV and Excel | *Bus analyser*, *CSV*, *Excel* | `analyser/tables.rs`, `api.rs` (analyser) |
| A draft profile from the registers the master uses at a unit, opened in the profile editor | *Bus analyser*, *Registers*, *Into a profile …* | `tests/web/ui.test.js`, `ui/08-analyser` |
| Open a capture file (pcapng or pcap, also from other tools) into the analyser; `analyse --file` | *Bus analyser*, *Open a capture …*; terminal | `pcap_read.rs`, `analyser/mod.rs` (saved and opened again), `api.rs` (capture file), `ui/08-analyser` |
| Notes in words on the trunk: missed answers (after a neighbour), a silent unit, a block refused every time, slow answers, damage from one unit or everywhere, nothing answering, a second master, broadcasts, a busy trunk | *Bus analyser*, strips; `analyse` at the end | `analyser/notes.rs` (one test each), `tests/analyser.rs`, `ui/08-analyser` |
| Command line: `interfaces`, `ports`, `scan`, `listen`, `analyse`, `read`, `explore`, `write`, `changed`, `restore`; exit code 1 when nothing could be read | terminal | `cli.rs` (output and exit code), tried against the simulators; the logic below it is tested above |

## 4. Scope

### Version 1

- **Modbus TCP** (port 502, configurable), IPv4
- **Modbus RTU** over a USB RS-485 adapter (Windows and Linux)
- **RTU over TCP** (serial gateways that pass RTU frames through, e.g. Moxa, USR, Waveshare in
  "transparent" mode), because many sites have them
- Function codes: read 01, 02, 03, 04; write 05, 06, 15, 16; 43/14 Read Device Identification
  where the device offers it; 0x11 Report Server ID where 43/14 is refused (search, device details;
  read only); 08/00 echo for the trunk test
- Find devices (section 5), register explorer, profiles (section 6), writing behind the unlock
  (section 7), diagnosis in words (section 8)
- Recording, watch list, CSV and Excel export, as in bacnetio
- UI in English and German from the start; French, Italian, Spanish as drafts like bacnetio
- Windows, Linux, without administrator rights; Android with TCP (section 10)

### Later or never

- Modbus ASCII: only if a field case asks for it
- Acting as a Modbus server or gateway: not planned (mbusio already serves its meters as Modbus)
- Function codes 20/21 (file records), 22, 23: on request
- Shared online library of profiles: later, kept apart from this repo like bacnetio's plugins

## 5. Finding devices

Modbus has no Who-Is. Finding means asking, carefully.

### 5.1 TCP

1. **Hosts:** TCP connect to port 502 on every address of the chosen subnet (up to /22), a few
   dozen at a time, short timeout. A connect needs no administrator rights and passes the Windows
   firewall because we open it. Over a VPN: the plant's subnet as in bacnetio.
2. **Unit IDs:** on each open port, ask unit 1, 255 and 0 first (the usual ones for a direct
   device), then, when the host answers 0x0B/0x0A or is a known gateway, 1–247 to find the devices
   behind it.
3. **Who is it:** 43/14 Read Device Identification (vendor, product, version) where offered;
   where it refuses 43/14 with exception 01 or 02, Report Server ID (0x11); a device that does not
   answer 43/14 at all is not asked again. Otherwise "Modbus device, no identification".
4. A connection refused while the port showed open, or reset after the first request: "the device
   takes only one connection; another program holds it".

### 5.2 RTU

1. **Listen first, sending nothing** (as bacnetio does on MS/TP): a few seconds on the trunk. Valid
   frames at some speed mean another master is active: say so, and that searching would collide.
2. **Speed and frame:** the user's setting, or *Find out*: try the usual ones (9600 8E1, 19200 8E1,
   9600 8N1, 19200 8N1, 38400, 4800, 2400, 115200 …) with a probe to the first answering unit.
3. **Unit IDs 1–247:** one request each (03 at register 0, then 04, 01 as fallback; *any* answer,
   including an exception, means a device). Turn-around delay after a broadcast and the 3.5-character
   gap respected; the time per address is estimated beforehand ("about 4 minutes at 9600").
4. Range, retries and timeout under *Search settings*, as in mbusio's primary scan.
5. CRC errors are counted per address; many of them point to wiring (section 8), not to the device.

### 5.3 Register explorer

For a device without a profile, or to check a profile against the device:

- Read an area (coils, discrete inputs, input registers, holding registers) over a range, in blocks
  sized to what the device takes; a block answered 02 is halved until the single addresses that
  exist are known (gaps are remembered per device).
- Each register with its raw value and the readings of it: u16, s16, hex, bits; with its neighbour
  as u32, s32, float32 in all four orders (ABCD, CDAB, BADC, DCBA); as text (two characters per
  register).
- **Plausibility:** for 32-bit values the order that gives plausible numbers across the range is
  suggested, not chosen silently. A single pair is marked plausible only in the chosen order: with
  swapped bytes two unrelated registers often make a float of a likely size.
- Read again: the addresses found, every 0.5 to 10 s as chosen, changes marked and counted
  (`docs/concept-bacnetio-sync-2.md` part F.1).
- Anything found becomes a point of the device's profile with one click (name, type, unit, scale).
- *Open (5 December 2026):* a block lost without an answer (timeout, damaged frame) lowers the
  learnt block limit for good, as a device that ignores a request too large would; on a lossy VPN
  the blocks shrink and never grow again. Only more requests follow, no wrong values. A fix would
  lower the limit only when the smaller half is answered and the whole is not.

## 6. Profiles (register maps)

The heart of modbusio. A **profile** describes a kind of device; a device on the site uses one.

| Field | Content |
| --- | --- |
| area | coil, discrete input, input register, holding register |
| address | as the device wants it on the wire (0-based); the convention of the source is kept beside it |
| type | bool, u16, s16, u32, s32, u64, s64, float32, float64, text(n), bits of a register |
| order | word and byte order for multi-register types (default per profile, per point overridable) |
| scale | factor and offset, or a scale register (`value × 10^SF`, as SunSpec and many meters do) |
| unit, name, group, description | what the user reads; groups as the list's plant parts |
| decimals | optional, 0 to 6: the shown value is rounded to exactly that many; the number itself (recording, charts, exports of values, limits, writes and their log) keeps every digit |
| state texts | numbers to words (`0 = off, 1 = heating, 2 = cooling`) |
| writable | whether a write is offered at all, with limits (min, max) where the source names them |

- **Import** from the vendor's list as CSV or Excel, with a preview: which column is what, which
  address convention (`40001`, `30001`, `0`-based, hex), and the first values read from the device
  beside each row to see at once whether offset and order are right.
- **Export** as CSV and Excel, the same columns, so a profile can be edited outside and loaded
  again.
- **Kept as files** in the data folder, one per profile, plain JSON; marked *own* or *imported*.
  A library of profiles shipped with modbusio comes later (open question 4).
- **Reading follows the profile:** points close together are read in one request, never across a
  known gap, never more than the device takes (125 registers, 2000 coils, or the device's own
  smaller limit learnt from exception 03 or a timeout).

## 7. Writing

Same rules as bacnetio: unlocked per session, confirmation in the page (never a browser dialog),
every write logged, refused or not, input checked at the server.

Modbus has no priority array and no relinquish. So:

- **Before every write the old value is read and logged.** *Changed by you* lists every point
  still differing from its old value, with *Restore* (one or all), also after a restart.
- **Read back after the write**; a device that answers OK and keeps the old value is shown so.
  Also after a write that got no confirmation (no answer, a damaged one): only an exception is a
  refusal. A device holding the new value then has taken the write, and it stands like any other.
- **Putting back** writes the value from before the first write of a run to a place, and the
  confirmation names that value and the place. A value written back by hand stands for nothing.
- **Leaving the site** lists what was changed and not restored, as bacnetio does for held values.
- Writes go only to points the profile marks writable, or in the explorer to a register after one
  more confirmation naming area and address.
- Coils and multi-register values: 05/15 and 16 by default; 06 for single registers where the
  device refuses 16 (remembered per device).
- Broadcast writes (unit 0) are not offered.

## 8. Diagnosis in words

Shown where the problem happens, as in bacnetio.

| Observation | Message (roughly) |
| --- | --- |
| serial port cannot be opened | "COM3 is used by another program" / "No permission: add the user to `dialout` once" |
| frames from another master while listening | "Another master is active on this trunk: searching now would collide." |
| CRC errors, answers at one speed only partly | "Answers arrive damaged: check A/B, termination, bias, cable." |
| answers only with another parity | "The devices use 8N1, not 8E1." |
| exception 01 / 02 / 03 / 04 | in words, with the address and a hint (wrong area, gap in the map, too many registers, device fault) |
| exception 0A / 0B | "The gateway has no path / the device behind the gateway does not answer: unit ID or its serial side." |
| values in the list look shifted by one | "The list may count from 40001: try offset −1." (suggested, not changed silently) |
| float values absurd in one order, plausible in another | "Word order looks like CDAB." |
| TCP connection reset after the first request | "The device takes one connection; close the other program." |
| timeout on a block, answer on single reads | "The device takes at most N registers per request; reading in smaller blocks." |

## 9. Stack

Taken over from bacnetio (its section 5), the reasons are the same:

- **Rust**, one binary, local web server with the UI embedded, Android as a WebView shell.
- **UI** in `web/`: plain HTML, CSS and JavaScript modules, no build step, bacnetio's tokens and
  components copied.
- **Protocol (decided in M0, 2026-11-08):** modbusio's own framing in `crates/modbusio-protocol/` (PDU, MBAP,
  RTU with CRC), without I/O, about 600 lines with the spec's examples as tests. tokio-modbus
  0.17 would have hidden what modbusio needs: the raw bytes for the capture, CRC errors to count,
  frames heard while listening, RTU over TCP on one code path with the serial line, late answers
  told apart. tokio-modbus serves as the **other side** in the simulators and tests instead, an
  implementation independent of modbusio's. Serial ports through `tokio-serial` as in bacnetio.
- **Layers:** server (HTTP) → logic (find, read, profiles, write, diagnosis) → transport (TCP,
  serial). The logic knows no HTTP, the server knows no Modbus.
- **Connections (`link.rs`, `links.rs`):** one per line, shared by everything.
  - A TCP connection is closed after 10 seconds without a request (`IDLE_CLOSE`): many devices
    take one or a few connections, and the plant's own master must get in again after a search.
    A serial port stays open; *Listen* closes it.
  - A read that finds the connection closed by the device is sent once more on a new one. A
    write never: the device may have taken the first.
  - What arrived of a TCP answer stays with the connection when the wait runs out, so a late
    answer is skipped by its transaction number instead of shifting every answer after it. A port
    answering something that is no Modbus TCP closes the connection (code `io`).
  - Two-wire adapters without direction control give back what they send. The echo is taken off
    before the answer, also when it arrives in pieces. The answer to 05, 06 and 08 repeats the
    request: whether a line echoes is learnt from the reads before (every write reads first), and
    where it is not known yet, the request coming back once with nothing after it is the answer.

## 10. Android

As bacnetio: Kotlin app, Rust core as a process, WebView on `127.0.0.1`. Modbus TCP works
directly. RTU on Android needs a USB serial bridge in Kotlin (mbusio-android has one for M-Bus);
open question 5.

## 11. Taken from bacnetio

Copied, no shared crate until after M2 (section 14, answer 6):

- server with Host/Origin guard, no CORS, `--web-port`, `--no-browser`, `--data-dir`
- the interface: shell, tokens, tree, tables, details, keys, help, languages, theme
- write journal and unlock, leaving check; recording, watch list, CSV and Excel export
- sites kept and named; capture for Wireshark (Modbus TCP as Ethernet/IP/TCP frames; RTU in the
  user link type Wireshark's `mbrtu` dissector reads)
- update check, builds, CI, release flow, Android shell
- the project rules (`AGENTS.md`), adapted (section 13)

Default web port **8082**, so bacnetio (8081) and mbusio can run beside it.

## 12. Testing and milestones

Testing as bacnetio (section 11 there): simulators in `examples/` built on tokio-modbus' server, on
loopback for TCP and on a pseudo-terminal for RTU (as `simulated_mstp`); a simulator for each field
behaviour (gaps, small block limit, CDAB floats, scale registers, a gateway with units behind it,
one connection only, slow answers). Never a real device in a test. Browser tests in Chromium,
Firefox and WebKit, in a network namespace.

| | Goal | Done when |
| --- | --- | --- |
| M0 | check tokio-modbus and serial timing | TCP and RTU read against a simulator and one real device; listening without sending works |
| M1 | CLI | `modbusio scan` (TCP subnet, RTU unit IDs), `read` (area, range, type, order), diagnosis as text |
| M2 | web UI | workspace, explorer, profiles with import, write with unlock and restore |
| M3 | field-ready | field test on a real trunk and a TCP site; first public release |
| M4 | Android | TCP on the phone; RTU per open question 5 |

**State 2026-11-08:** M0 done (own framing against tokio-modbus over TCP, RTU over TCP and a
pseudo-terminal), M1 done (the command line), M2 done (web interface with every function of
section 3.2, English and German, tests in Rust, `node --test` and the browsers in Chromium,
Firefox and WebKit). M4 built: the Android app (TCP), not yet tried on a phone. The check for a
new version (section 11) is built. French, Italian and Spanish are drafts (section 4), opened with
`?lang=` until someone from the trade has reviewed them. Open: M3 (a field test on a real line and
a real TCP site, the first release).

## 13. Skills and project rules

`AGENTS.md` as bacnetio's (English in the repo, German with the maintainer, branches and PRs,
"never lose a function", languages, real plants), with Modbus words. Project skills in
`.claude/skills/`, each created when the code it names exists, so none describes paths that are not
there. Built on 2026-11-08: all below except `plugin`.

| Skill | From bacnetio | What changes for Modbus | When |
| --- | --- | --- | --- |
| `concept` | same | — | now |
| `pull-request` | same | repo name | with the GitHub repo |
| `builds`, `release` | same, only on explicit request | file names | with CI |
| `review` | adapted | writing safety without priorities: old value logged, read back, restore, leaving check; block reads across gaps | with the first write |
| `field-data` | adapted | evidence is a register dump, serial settings, exception codes, a capture; known causes from section 1 | with M0 |
| `simulator` | adapted | tokio-modbus servers on loopback and pseudo-terminal; behaviours from section 12 | with the first simulator |
| `browser-tests` | adapted | other simulators and ports | with the first UI test |
| `try-it` | adapted | port 18082, simulators | with the UI |
| `api-route` | same pattern | Modbus logic instead of BACnet | with the server |
| `new-text` | same | glossary with Modbus terms (Holding-Register, Unit-ID, Wortreihenfolge) | with the UI |
| `standards` | adapted | Modbus Application Protocol 1.1b3 and Serial Line 1.02 (modbus.org, free) | when a rule is taken from them |
| **`register-map`** | new | transcribe a vendor's register list into a profile exactly: by machine, address convention named, types and scale checked against the document and against the device in the explorer, each point with its page in the source | with profiles (M2) |
| `plugin` | not now | only if modbusio gets bacnetio's plugin system | later |

## 14. Answers

Answered by the maintainer on 2026-11-08:

1. **RTU and TCP both in version 1**: RTU is the more common variant in building services and
   where the technician needs help most.
2. **Writing in version 1**, with unlock, old value and restore (section 7).
3. **Repository:** public on GitHub as `Wobi848/modbusio`, MIT, like bacnetio.
4. **No profiles shipped in version 1**: first own and imported profiles; a library later and
   apart from the repo, because each profile must be checked against the vendor's document (skill
   `register-map`).
5. **RTU on Android** through a USB serial bridge as in mbusio-android: after M4, only with a phone
   and an adapter to test with.
6. **Copy from bacnetio, no shared crate yet.** After M2, compare both projects and move into a
   shared crate only what stayed the same in both (likely: server guard, write journal, UI shell
   and tokens, languages). A shared crate now would couple two release cycles before it is known
   what really means the same.
   **The protocol is the first shared crate (decided 2026-11-24, after M2):** `src/protocol/`
   moved unchanged into `crates/modbusio-protocol/`, which iecio, the controller runtime, uses
   for its Modbus I/O; modbusio takes it as `crate::protocol` as before. It has no I/O and no
   release cycle of its own, so sharing it couples nothing but the bytes of Modbus.
   **Profiles are the second shared crate (decided 2026-11-24):** `src/profile.rs` and
   `src/values.rs` moved unchanged into `crates/modbusio-profile/`; iecio reads a profile as the
   description of a module, so a profile made here (by hand, imported from a vendor's list, or
   drafted from the bus analyser) binds the variables of a controller program by its points'
   names. modbusio takes them as `crate::profile` and `crate::values` as before. The profile's
   JSON becomes a format two programs read: a field is added, never renamed or taken away.

Open: nothing yet.
