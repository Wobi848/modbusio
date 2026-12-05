# Concept: catching up with bacnetio, second round

Status: **built** on 5 December 2026; **approved** on 3 December 2026 with every recommendation of section 7 (the maintainer:
"schreib es nach deinen empfehlungen fertig"; part F the same day: "ja konzept fertig bauen"),
branch `concept-bacnetio-sync-2`. The mockup (step 0) was dropped on the maintainer's word the same
evening: the design is known from bacnetio. Built: F.1 (`guardian/registers-read-again`), step 1 (`guardian/details-order`), step 2 (`guardian/search-settings-short`), F.3 (`guardian/report-server-id`), step 3 (`guardian/notes-one-line`), step 5 (`guardian/three-panes`), step 6 (`guardian/selection-context-menu`), step 7 (`guardian/right-column-device-data`), step 8 (`guardian/phone-areas`), step 4 (`guardian/search-stages`), F.6 (`guardian/test-connection`), step 10 (`guardian/app-window`), step 9 (`guardian/map-device`), F.2 (`guardian/own-traffic`), F.5 (`guardian/rts-direction`), F.4 (`guardian/raw-write-many`), F0 (`guardian/benchmark`), E (`guardian/mcp-access`); step 11 is E's concept (`docs/concept-ai.md`, `guardian/ai-concept`). Every step is built and merged (pull requests up to #77).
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

Six parts. Each says what the user sees; part A is the largest. Part F does not come from
bacnetio: it closes what QModMaster can do and modbusio cannot.

### A. Design, second round (from `concept-design-2.md`)

Principles taken over unchanged: desktop first (1366 × 768 and 1920 × 1080 judged first, 390
last), it feels like a desktop program (bacnetio's section 2.2: title bar, panes, file-manager
selection, right-click, desktop keys, arrow pointer on rows).

#### A.1 Three panes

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
  blocks, halving only where an answer comes, and draws a map of the ranges that exist (the
  simulated meter: `HR 100–101`, `HR 1000–1063`, `IR 5000–5049`, `coil 0–7`; an area without any
  says *none found*). Read requests only; on a serial line, RTU over TCP or a TCP address the search
  found to be a gateway it says first how long it takes at least. This is the step before a register list is known and is what the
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
registers, map a device (B), the bus analyser's units and registers, the notes. **Writing only
when the user allows it** (changed by the maintainer on 4 December 2026: "MCP soll alles machen
können wenn der user das freigibt"): a second switch *AI may write*, the session unlock and
*Allow* in the browser for each write, every rule of section 3; bacnetio reads only. Off by default, listed in *Settings → AI access*. An AI could then do what
the maintainer does on site: explore a device, suggest types and word orders, draft a profile for
the maintainer to check. Its own concept (`docs/concept-ai.md`), copied from bacnetio's, before
any code; after parts A and B (section 7, 4).

### F. Everything QModMaster can do (not from bacnetio)

The maintainer (3 December 2026): "wir müssen sicher am schluss alles können was QModMaster auch
kann!! oder noch besser und schneller sein". Compared with QModMaster's source
(`github.com/elbarbas/QModMaster`, `src/mainwindow.ui`, `forms/tools.cpp`, `forms/settings*.ui`,
`forms/busmonitor.ui`), read on 3 December 2026:

| QModMaster | modbusio today |
| --- | --- |
| a block read by hand: slave, function code 01–04, start, count | the same in *Registers*, plus the search and the halving of refused blocks |
| *Scan* with *Scan Rate (ms)*: the block read again and again | read once (on 3 December; built since as F.1) |
| Bin, Dec, Hex, Signed, Float with precision; endian big or little | every reading side by side, four word orders, the plausible one suggested |
| *Base Addr* 0 or 1 | both conventions shown, recognised on import |
| write 05, 06, 0F, 10 from the table, floats too | a point by its profile; a raw register as one whole number |
| *Bus Monitor*: own frames raw, sent and received side by side, counters, *Save*, *Reset Counters* | a capture for Wireshark only |
| *Tools*: Report Slave ID (0x11); on TCP *Ping* and *Port Status* | 43/14 only; *Add device* asks once whether it answers |
| RTU: port, baud, data bits, parity, stop bits, **RTS** | all but RTS (RTU has 8 data bits by the standard) |
| *Load / Save Session*, log file | sites, the write log, recording |

What modbusio adds:

1. **Registers, read again (first, it helps most in the field).** *Read every* `[1 s ▾]` (0.5,
   1, 2, 5, 10 s; on a serial line not below what a round takes) beside *Explore*. Only the
   addresses found are read, in the blocks learnt. A value that changed is marked for a few
   seconds, and a column *Changes* counts how often each one moved since the start: the register
   that moves with the room temperature is found by looking. Stops when the page is left (also
   through the site search), the area or the device chosen changes, or a new exploration starts.
   Read requests only.
2. **Own traffic, seen in the program.** *Settings → Own traffic* (beside the capture): each
   request and its answer as bytes, side by side, with time, unit, function, answer time, and the
   exception or timeout in words; counters for requests, answers, exceptions, timeouts, damaged
   answers, with *Reset*; filter by device; *Save for Wireshark* uses the capture that exists.
   It reuses the bus analyser's frame view (`web/analyser.js`), which already names the parts of a
   frame. The last 2000 exchanges are kept in memory.
3. **Report Server ID (0x11).** In *Device data*, beside *Ask who it is* (43/14), and in the
   search for a device that refuses 43/14 with exception 01 or 02. In the details the answer shows
   as server ID, run indicator and the rest as hex and text; in the search as one line, the server
   ID and the additional data, without the run indicator. The spec gives no length of the server
   ID: the run indicator is taken as the first 00 or FF after at least one byte, said as an
   assumption, every byte shown. Built. (The standard says *server*; QModMaster's *slave* is the older word.)
4. **Write several at once, raw.** In *Registers*, with several registers or coils chosen (A.3):
   *Write …* takes one value per address, or one typed value over its registers (u32, float, …).
   Sent with 0F or 10. **It writes:** behind the session unlock checked by the server, a
   confirmation listing each address with old and new value, the old values read and logged
   first, read back, every address a line in *Changed by you* and put back on its own or all
   together. The server refuses more than 123 registers or 1968 coils (the standard's limits for
   10 and 0F, Application Protocol 1.1b3, 6.11 and 6.12; skill `standards`).
5. **RTS for adapters without automatic direction.** In the serial settings, folded under
   *Adapter*: *Direction by RTS* (off by default), with the delay before and after sending. Only
   if the serial crate offers it on Windows and Linux; checked in step F5 before anything is
   promised.
   *Finding of step F5 (checked in `serialport` 4.10 and `mio-serial` 5.0, which `tokio-serial` 5
   uses):* yes. `SerialPort::write_request_to_send` exists on both systems (Linux: the modem-line
   ioctls `TIOCMBIS`/`TIOCMBIC`; Windows: `EscapeCommFunction` with `SETRTS`/`CLRRTS`, with RTS
   control disabled by `FlowControl::None`, which modbusio already sets), and `tokio-serial`'s
   async port offers it. What is not reliable is *when the last byte has left*: Linux's flush is
   `tcdrain`, which waits for the driver; Windows' flush on the async port does not wait for the
   wire at all; a USB adapter buffers further on both. So modbusio does not trust the flush alone:
   after writing it waits for the time the bytes need at the line's speed (11 bits per byte,
   `rtu::character_micros`), then *Delay after sending*, then lowers RTS. Timers are exact to
   about a millisecond on Linux and about 1 to 16 ms on Windows, so the delays are set by the user
   and the manual says to raise the second one when the first bytes of an answer are lost. RTS is
   lowered also when sending fails, and when the port is opened (most systems raise RTS then).
   Not checked: a real adapter on either system (a pseudo-terminal has no modem lines; the order
   and the delays are tested with a port that notes them). RTS high means *transmit*, as on
   nearly every adapter; an adapter with the opposite sense is not served. The direction belongs
   to the serial port, not to a line's settings: it is stored in the site per port (`rts`,
   missing means off, so every saved site loads as before) and is no part of any device key,
   which profiles, the write log and *Restore*, watch, recording and learnt limits hang on; turning
   it on or off changes none of them (`tests/api.rs`). It is set in the search settings (the
   search writes it for its port), and for an existing port in *More …* of the chosen line; the
   line is closed and opens again with it. Sending lowers RTS also when the future is dropped
   (a guard, tested in `src/link.rs`). The bus analyser never sends and does not use it; the
   command line has no RTS option and leaves RTS alone.
6. **Is it there?** *Add device …* and *Device data* get *Test connection*: TCP connect time, then
   one read, each result in words (refused, no answer, exception, answered in 23 ms). No ICMP
   ping: it needs rights the program does not have on Windows without admin, and many plants block
   it while port 502 is open.

**Faster:** modbusio is faster in the work (it searches, finds the addresses, suggests the order).
Reading speed depends on the device and the line; it is measured, not claimed: a benchmark against
the simulators (step F0) reads the same block with both tools and records the time per request,
on TCP and on a pseudo-terminal at 9600 and 19200.

**F0, the benchmark** (`tests/bench.rs`, run by hand, `#[ignore]`d so CI skips it):

```text
cargo test --release --test bench -- --ignored --nocapture --test-threads=1
```

It starts the simulators of `examples/sim` in the test, reads one block of 100 holding registers
300 times through modbusio's own link (`Links::exchange`, the connection already open) and prints
mean and 95th percentile per request: on TCP and on a pseudo-terminal at 9600 and 19200 baud.
RTU over TCP is not measured: it is the TCP path with RTU framing, and adds nothing a loopback
could show. The benchmark runs on Unix only (a pseudo-terminal).

*Measured* on 5 December 2026, Intel Core i7-12700H (20 threads), Linux 6.12, rustc 1.99, release
build, three runs, simulator and client in one process. Per request, modbusio alone:

| Line | mean | 95th percentile |
| --- | --- | --- |
| TCP, loopback | 15 to 32 µs | 17 to 42 µs |
| pseudo-terminal, 9600 | 5.34 to 5.39 ms | 5.78 to 5.87 ms |
| pseudo-terminal, 19200 | 3.25 to 3.31 ms | 3.71 to 3.73 ms |

What these figures are and are not: a pseudo-terminal carries no wire time, so they are the
program's own work, on RTU plus the 3.5-character silence modbusio keeps before each request
(about 4 ms at 9600, 2 ms at 19200). On a real line the 213 bytes of answer and request need, at
11 bits a character, 244 ms at 9600 and 122 ms at 19200 (computed from the baud rate, not
measured); there the line dominates and no program can be faster than it. Real devices and real
adapters were not measured.

*Comparison with libmodbus (QModMaster's library): not made.* libmodbus is not installed on the
machine of the measurement and nothing was installed; the benchmark says so and measures modbusio
alone. Where libmodbus exists (`libmodbus-dev` with `pkg-config`, and a C compiler), the same
command builds `tests/bench/libmodbus_read.c` and reads the same block from a second simulator
of the same kind, and prints libmodbus' mean beside modbusio's. That path has not been run yet.
Only after it has run may this section say which tool is faster.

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

Part F adds one kind of write: several raw registers or coils at once (F.4). It follows the rules
of every write (AGENTS.md, *Real plants*): the unlock checked by the server, the confirmation in
the page naming each address with its old and new value, the old values read and logged before
anything is sent, read back after, a line per address in *Changed by you*, each put back alone or
all together, and the leaving check counts them. The server refuses it without the unlock, above
the standard's limits, and to an address the device refused to read (a gap). *Read every* (F.1),
*Report Server ID* (F.3) and *Test connection* (F.6) send read requests only. *Own traffic* (F.2)
sends nothing.

## 4. Functions and where they live

Rows of `concept.md` section 3.2 that change place; updated there when built, no second list.

| Function | Old place | New place | Test |
| --- | --- | --- | --- |
| Devices grouped by wire, fault marks, a wire chosen and removed | tree column | navigation pane | `ui/19-panes`, `ui/01-search` |
| Areas (Registers, Profiles, Watch list, Recording, Changed by you, Problems, Bus analyser) and help | sidebar | navigation pane, after the devices; *Settings*, *Help* at its foot | `ui/19-panes`, `ui/10-keyboard`, `ui/11-help` |
| Page title, sentence, next step | page head | title bar; the sentence in empty states and help | `ui/19-panes`, `tests/web/panes.test.js` |
| Read again, Export, Print, Compare, Add device | toolbar of the list | title bar, *More …* (the context menu comes in step 6) | `ui/19-panes`, `ui/02-explore`, `ui/12-print` |
| A point's value, address, type, order, scale, raw registers, states | point details | details in the order of A.2 | `ui/03-write` |
| Write a point | point details, below the facts | action row of the details; F2; context menu | `ui/03-write` |
| Watch and record, also on many points | switches in the rows, dragging (`drag-toggle.js`) | details and context menu, on the chosen rows; the row says *watched* / *recorded* | `ui/14-switches-problems` (rewritten), `ui/06-live` |
| A register into the profile | *Registers*, *Add to profile …*, one at a time | also several chosen at once | `ui/02-explore` |
| Device identification, learnt limits, profile chosen, compare, import | device details | *Device data*: click on the device, *More*, context menu | `ui/02-explore`, `ui/04-import`, `ui/13-search-compare` |
| Diagnosis notes | strips of several lines | one line, *Details*, *Hide* into the status bar | `diagnosis.rs`, `ui/01-search` |
| Leave the site | *Changed by you* | site field in the navigation pane | `ui/19-panes`, `ui/03-write` |
| Search the units behind a gateway | *Search settings*, *Gateway* | there, and *Search units behind gateways* in the device list | `scan.rs`, `ui/01-search` |
| Search settings' fields and hints | one long form | groups, explanations on request | `ui/01-search`, `ui/05-serial` |
| Areas on a phone | tabs | *Areas* button | `ui/19-panes`, `ui/07-settings` |
| New: selection, context menu, Ctrl+C, Ctrl+F, F5, F2 | — | every list | a new `ui/15-selection` |
| New: *Map the device* | — | *Registers* | `tests/map.rs`, `tests/api.rs`, the simulated meter with ranges far apart, `tests/web/device-map.test.js`, `ui/23-map` |
| New: narrowed search by addresses and several subnets | — | *Search settings*, *Narrow the search* | `scan.rs`, `api.rs` |
| New: registers read again at a chosen rate, changes marked and counted | — | *Registers*, *Read every*, *Read again* | `explore.rs`, `api.rs`, `tests/web/explore-again.test.js`, `ui/02-explore` |
| New: own traffic as frames, counters, saved | — (capture for Wireshark only) | *Settings → Own traffic* | `capture.rs`, `api.rs`, a new `ui/16-own-traffic` |
| New: Report Server ID (0x11) | — | *Device data*; the search | `modbusio-protocol` (`pdu.rs`), `tests/link.rs`, `tests/scan.rs`, `tests/api.rs`, `tests/web/server-id.test.js`, `ui/17-server-id` |
| New: several raw registers or coils written at once | — | *Registers*, several chosen, *Write …* | `write.rs`, `api.rs` (refused without unlock, above the limits, in a gap), `ui/03-write` |
| New: RTS direction for serial adapters | — | serial settings, *Adapter* | `serial.rs`, by hand with an adapter |
| New: test a connection | — | *Add device …*, *Device data* | `api.rs`, `ui/01-search` |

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
  field, the second search step for gateways, *Map the device*, the app window; registers read
  again, own traffic, Report Server ID, several raw values written at once, RTS, *Test connection*.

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
| 9 | *Map the device* (B) | `src/map.rs`, `src/server/mapping.rs`, `web/device-map.js`, `web/map-actions.js`, `web/explorer.js`, `examples/sim` | after 6 |
| 10 | App window, short README and manual (D) | `src/main.rs`, `README.md`, `docs/manual.md`, `tests/docs.rs` | any |
| 11 | AI access (E): concept first | `docs/concept-ai.md` | after approval |
| F0 | Benchmark against the simulators, modbusio and QModMaster's library (libmodbus) | `benches/` or a script in `tests/`, results in this concept | any |
| F1 | Registers read again (F.1) | `web/explorer.js`, `src/server/` explorer route, texts | 1 |
| F2 | Own traffic (F.2) | `src/capture.rs`, a new route, `web/` settings, reuse of `web/analyser.js` | 2 |
| F3 | Report Server ID (F.3) | `crates/modbusio-protocol`, `src/link.rs`, a simulator | 1 |
| F4 | Several raw values written at once (F.4) | `src/write.rs`, `src/server/writing.rs`, `web/explorer.js` | after 6 |
| F5 | RTS (F.5): first whether the serial crate can | `src/serial.rs` | any |
| F6 | Test connection (F.6) | `src/server/devices.rs`, `web/` | 2 |

Steps 1 to 4 touch different files; 5, 6, 7 share the shell and the list and go one after the
other. F1 and F3 come in the first wave: F1 is what the field job of 4 December missed most. F1
and step 6 both touch `web/explorer.js`; F1 goes first, 6 builds on it. The field job's findings
(skill `field-data`) come before the second wave and may change its order.

## 7. Decisions (3 December 2026: each as recommended)

1. **Everything of part A, or the parts the maintainer missed first?** *Recommendation:* all of A,
   in the order above; it is built and approved in bacnetio already, and two tools that look
   alike are learnt once.
2. **Mockup first (step 0)?** *Changed:* dropped by the maintainer on 3 December 2026, the design
   is known from bacnetio. *Recommendation was:* yes, short: copy bacnetio's mockup and put Modbus
   data in it; judge A.1 to A.3 by clicking before step 5.
3. **Map the device (B):** wanted, and in which form: a map of ranges only, or the readings at
   once? *Recommendation:* ranges only, then *Open in Registers* for one range; reading all of
   65,536 addresses in four areas over a serial line takes too long to be the default.
4. **AI access (E):** now, after the design, or not at all? *Recommendation:* after part A and
   B, with its own concept; reading only (changed on 4 December 2026: writing when the user allows
   it, `docs/concept-ai.md`). It helps most where modbusio is weakest without the
   vendor's list: guessing what a register means.
5. **The app window (D) also on Linux?** *Recommendation:* yes, as bacnetio: Chrome or Chromium
   where installed, else the default browser.
6. **Part F: everything QModMaster can do.** *Recommendation:* all six, *Registers read again*
   first; the raw write of several values with every rule of section 3; RTS only if the serial
   crate offers it on both systems; no ICMP ping. Speed measured (F0), not claimed.
