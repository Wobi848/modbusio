# Changelog

## v0.3.0 (07.12.2026)

### Added

- AI access: the AI may save a profile it drafted and give it to a device, with a name. It changes
  only profiles it saved itself (`origin` `ai`), never one you made or imported. The page shows
  the change without a reload.
- *Map the device* says so when an area answers at every address: the device does not check
  addresses, and only its register list says what exists.
- *Watch list*: *Open* (or a click on the row) shows the point in its device, read, where it can be
  changed. On a phone the buttons have a line of their own below name and value.
- *Watch list*: *Change …* writes a writable point right in its row, behind the same unlock and
  confirmation as in its details. `POST /api/values` also gives each point's `writable`, `area`,
  `type`, `states`, `min` and `max`.
- *Watch list*: rows are chosen as in the other lists. *Change chosen …* (or F2) changes several
  points at once, on several devices: one value for all or one each, checked and the old values
  read first, a confirmation with old and new value, then written one after the other by modbusio
  (on even with the page closed), with *Stop*, a result per point and *Put back the set*. Every
  write is logged as before and names its set in the new column *Set* of the log's CSV and Excel.
  New `/api/write-points`. *Remove chosen* takes several rows off the list.
- Several points of one device are changed at once the same way: *Change chosen …* in the details
  of *N chosen*, in the context menu and on F2. While a set runs, the status bar shows how far it is.
- Several devices chosen in the device list: *Change a point on these devices …* changes one point
  of their profile on each; devices of another profile or none are named as left out.
- *Changed by you*: the lines of a set stand together under *Set of N points* with *Put back the
  set …*. Leaving the site while a set runs asks: *Stop and leave* or *Stay*.

### Changed

- While a change of several points runs, other writes (also the AI's and *Put back*) are refused
  with the reason; the AI's before you are asked to allow them.
- Coils and discrete inputs in *Registers* and the bus analyser no longer show hex, text and 32-bit
  readings, which mean nothing for a bit; the details of a bit show on or off.
- For an AI, `explore_registers` gives addresses that read 0 (with the next one 0 too) as ranges in
  `zeros` instead of one row each, so a large area costs it far less.

### Fixed

- On a phone, status bar chips that do not fit scroll sideways instead of being cut off.
- After 20 calls of the AI, the page no longer missed a write of the AI and loads *Changed by you*
  anew.

## v0.2.0 (05.12.2026)

### Changed

- For code that uses the crate `modbusio-protocol` (iecio pins it): `Request::ReportServerId`,
  `Response::ServerId` and `Exception::ACKNOWLEDGE` are new; a `match` over `Request` without a
  wildcard needs the new variant (in iecio's `modbus_answer.rs` next to `Identify`).
- `modbusio scan` prints the new column *Server ID* after *Key for read/write*, so the columns of
  version 0.1.0 keep their places.
- Each write is logged twice in `writes.jsonl`: first as *pending* with the old value, before it is
  sent, then completed; a script reading the file sees both lines (the later one counts). When the
  log cannot be saved before sending, nothing is written (version 0.1.0 wrote first and then said
  the log could not be saved).
- A read answered busy (exception 06) is asked once more; a write the device acknowledges (exception
  05) is read back and counts as written, or as *maybe written* when the device does not hold the
  value yet; a Modbus TCP connection the device has closed is opened anew before sending, so a write
  is not lost on it.
- A noise byte before an RTU answer no longer turns it into a CRC error, and the delays of
  *Direction by RTS* no longer shorten the wait for the answer.
- A double click on a write's confirmation, on *Put back* or on the AI's *Allow* sends it once;
  closing the question while the value is checked no longer fails. Several raw values written at
  once take a decimal comma (21,5), as a point's value already did.
- *Put back* all stops at the first write that fails, in the interface and with `modbusio restore
  all`; the rest stay standing, marked as not tried. Locking writing while several are put back
  stops those not sent yet. An AI's restore with nothing standing is refused instead of showing an
  empty request.
- A search stopped early no longer says that no unit answered or that no host is open; listening to
  a serial port for other masters keeps modbusio from sending there meanwhile; a block limit of 0 in
  a site file no longer makes the register explorer run forever.
- The Android back key closes what Escape closes, one layer at a time (also the context menu, the
  compare view and a choice of rows), then goes back a page and asks to leave only when no step is
  left; it leaves the AI's write request alone. The search settings forget their question when
  closed with *Cancel* or by starting a search.
- *Own traffic* keeps a request that was sent but then cancelled (a page closed while reading, a
  search stopped) as *cancelled*, counted in the requests and in the Wireshark file without an
  answer.
- A click is no longer lost in any live view (points read live, watch list, recording, own traffic,
  search and map progress) when it redraws while the mouse button or a finger is down.
- Escape closes one layer at a time (also the question in the search settings) and leaves the AI's
  write request and what lies beneath it alone; the data of a chosen device stay on screen when the
  window gets narrower or wider.
- An open *Own traffic* card shows new exchanges again after modbusio restarted, and a map stopped
  before its device was removed ends as stopped, not with an error.
- A write the AI asks for names the device's address (line and unit) beneath its name, so two
  devices of the same name cannot be mistaken; the AI card shows only where the server says AI
  access exists.
- modbusio opens in a window of its own (Microsoft Edge, Chrome or Chromium) instead of a browser
  tab; `--tab` keeps the tab, `--no-browser` opens nothing. The README is short; the details are in
  `docs/manual.md`. What the page keeps in the browser (language, theme, column widths, *Look for
  new versions once a day* turned off) belongs to that browser: if the default browser was another
  one, set it again in the window once, or start with `--tab`.
- The network search stays fast and ends: gateways show *units not searched*, and *Search units
  behind gateways* (all or the chosen ones) asks the units behind them in the background, with
  progress and *Stop* in the status bar. *Narrow the search → Only these addresses* takes addresses,
  ranges and several subnets (`10.0.0.21`, `10.0.0.20-40`, `10.0.1.0/24, 10.0.2.0/24`). Sites keep
  their gateways; older site files load as before.
- On a phone the areas are one button *Areas* with the current area's name; its list holds every
  area and *Settings* and *Help* in words. The point list's views (*All*, *Faults*, *Changed*) are a
  select field there.
- The right column shows only while something is chosen. A device's own data (name, profile, Ask who
  it is, Report server ID, Remove …) open there with a click on the device in the navigation, with
  *More → Device data* or from the context menu, at the width you dragged last time.
- Rows are chosen as in a file manager: click, Ctrl+click, Shift+click, Shift+arrows, Ctrl+A, Esc,
  or tick boxes with *More → Choose several* on a phone. With several chosen the details offer
  *Watch*, *Record* and *Copy rows* for the points shown, in *Registers* also *Add selected to
  profile …*. The switches in the point list and dragging over them are gone; a row says *watched*
  or *recorded*. Right-click (or Shift+F10) opens a menu of what can be done there; Ctrl+F, F5,
  Ctrl+C and F2 work as in a desktop program, F2 behind the unlock and the confirmation as ever.
- Three panes: a navigation pane (the site, its search, the devices by their wire with fault marks,
  the areas, *Settings* and *Help* at its foot), the list and the details. The tree column is gone.
  Each page has a title bar of one line with its facts, *Read again* or the next step, and *More …*,
  which holds *Export*, *Live*, *Print …*, *Compare with* and *Add device …*. *Workspace* is now
  *Devices*. The point list is quiet: bold only for a fault or a value you changed, with *All*,
  *Faults*, *Changed by you* and *Areas ▾* (coils, discrete inputs, input and holding registers)
  with counts. A device in the navigation counts its problems, no longer only its failed points.
- Notes above the device, point and register lists are one line: what happened and what to do; the
  technical text behind *Details*. *Hide* moves them into the status bar (*2 notes*), from where
  they open again; hidden stays hidden while Live reads, and a note not seen before shows itself.
  Points that could not be read and an exploration that stopped are notes of the same kind. Section
  heads in sentence case; an empty *Recording*, *Watch list* or *Registers* offers the next step as
  a button.
- The search settings are shorter: fields most searches leave empty sit in the groups *Narrow the
  search*, *Slow devices* and, on a serial line, *Check the line*; a group opens by itself when
  something is set in it and names it in its title. The explanations show with *Show explanations*
  (kept in this browser); the warning that another master on a serial line would collide always
  shows. *Cancel* and *Search* stay visible, also on a phone.
- A point's details read in the order of the work: the value, then *Change value …*, *Watch* and
  *Record* in one row, then how it is read (type, word order, scale, raw registers, the readings in
  the other word orders, *Show in Registers*), the details, and the technical details folded. The
  address shows in both conventions and is copied with a click.

### Added

- Review sheets for the draft languages (French, Italian, Spanish): `node tools/review-sheet.mjs`
  writes a CSV with English, German and the draft side by side and applies the corrections a
  reviewer returns; guide in [docs/translation-review.md](docs/translation-review.md).
- A profile point can set how many decimals (0 to 6) its value is shown with, rounded as on paper
  (in the profile editor, a column of an imported register list, the profile's CSV and Excel);
  recording, charts, exports of values and writes keep the full number.
- `simulated_field`, a simulator of what real plants do: a busy device, lost and late answers, the
  four word orders and 64-bit values, a slow device, a register list numbered from 1, connections
  the device closes.
- `modbusio scan --addresses` searches only the given addresses, ranges and subnets (`10.0.0.21`,
  `10.0.0.20-40`, `10.0.1.0/24, 10.0.2.0/24`), as *Only these addresses* does in the page.
- *AI access* (*Settings → AI access*, off by default): an AI program on this computer (Claude
  Desktop, Claude Code and others) uses modbusio's functions over MCP (`modbusio mcp`, or
  `http://127.0.0.1:<port>/mcp`): search, read devices and registers, map a device, the bus
  analyser, the notes. It may ask to write only with *AI may write* on and writing unlocked; each
  write waits for *Allow* in the page with the old and new value and the AI's reason, is logged *by
  AI* and can be put back. Not on Android.
- Several raw holding registers or coils chosen next to one another in *Registers* are written in
  one request (function 16 or 15), behind the unlock, with a confirmation listing each address with
  its old and new value; each address is a line of its own in *Changed by you*. A write still under
  way when modbusio stopped is read back at the next start; where the device cannot be read it
  stands marked *maybe written* and can be put back.
- *Direction by RTS* for serial adapters that do not switch between sending and receiving by
  themselves: *Search settings → Serial line → Adapter*, or *More …* of the line, with the delays
  before and after sending; off by default. It is kept per serial port, so turning it on changes no
  device, profile or log entry. Not tried on a real adapter yet.
- *Settings → Own traffic*: every request modbusio sends and its answer as named bytes, with time,
  answer time and the outcome in words (also the bytes of an answer at a wrong speed or parity);
  counters with *Reset*, a device filter and *Save for Wireshark*. The last 2000 are kept in memory.
- *Map the device* in *Registers*: the ranges of all four areas over 0–65535, each with *Open in
  Registers*. Read requests only; on a serial line or behind a gateway the search found it says
  first about how long it takes and asks; *Stop* keeps what was found.
- *Test connection* in *Add device …* and in a device's data: on TCP the connect time, then one
  read, each result in words (refused, no answer, an exception, answered in 23 ms). A connection
  that is open already is used, not cut. No ICMP ping.
- *Leave the site* in the site field: asks first while values you wrote are not put back.
- Report Server ID (0x11): asked in the search where a device refuses 43/14, and with *Report server
  ID* in a device's details: the server ID, the run indicator and the additional data as hex and
  text. Read only.
- Registers: *Read every* reads the addresses found again every 0.5 to 10 s (*Read again*), marks a
  value that changed and counts its changes; on a serial line it pauses after each round at least as
  long as the round took. Read requests only.

## v0.1.0 (15.11.2026)

First version, a pre-release: tested against the simulators in `examples/`, not yet on real
devices or a real RS-485 line. Take care before writing to a plant.

### Added

- Search a TCP subnet for Modbus devices (port 502, units 1, 255 and 0), naming devices that answer
  every unit and gateways; the units behind a gateway, over Modbus TCP or RTU over TCP; the units
  on an RS-485 line over a USB adapter, with listening first (it names the unit IDs heard) and
  finding speed and frame.
- Devices set to another speed, parity or stop bits than their trunk found by asking every unit
  at every setting, after listening first and only while the plant's master is stopped; named in
  plain words and added to the site at the setting they answer at (also `scan --other-settings`).
- Read Device Identification (43/14) for vendor, product and version.
- Profiles: what a device's registers mean, with types, word orders, scaling, scale registers,
  units, state texts and limits; import of vendor register lists from CSV and Excel with the
  address convention recognised, the access column deciding what may be written, and a preview read
  from the device; export as CSV and Excel.
  Closing a profile with changes not saved asks first.
- Register explorer: existing addresses found by halving refused blocks, every register's readings,
  the plausible word order suggested, points taken into the profile.
- Reading by profile in blocks sized to what each device takes, learnt and kept.
- Writing behind the session unlock with a confirmation, the old value read and logged first, read
  back; *Changed by you* with putting old values back, the newest first, also after a restart. A write the device
  did not confirm is read back too, and putting back names the value it writes.
- Watch list, recording with charts, CSV and Excel exports, capture for Wireshark, several sites.
- Connections kept out of the plant's way: a TCP connection is closed after 10 seconds without a
  request, so a device taking only one lets its own master in again; RS-485 adapters that give
  back what they send are recognised.
- Command line: `interfaces`, `ports`, `scan`, `listen`, `read`, `explore`, `write`, `changed`,
  `restore`.
- Bus analyser for RS-485 trunks, listening without ever sending through an adapter hung on the
  trunk in parallel: each request of the trunk's master paired with its answer, answer times, poll
  cycle, no answers, damaged answers and exceptions per unit, the frames for Wireshark. While it
  listens, modbusio sends nothing on that port. A page of its own (*Bus analyser*) with the units
  and the exchanges, filters, the bytes of each frame, and units added to the site; the registers
  the master uses with every reading, the profile's points and their changes as a chart; the
  master's writes with the value before them; the raw frames; answer times as a chart; what is
  wrong in plain words (a silent unit, answers missed after a neighbour, a block refused every
  time, slow answers, damage at one unit, a second master, a busy trunk); units,
  exchanges and registers as CSV and Excel; a draft profile from the registers the master uses;
  capture files (pcapng or pcap, also from other tools) opened into the same views; on the
  command line `analyse`, and `analyse --file` for a saved capture. The keys count up: the bus
  analyser is `8`, *Settings* `9`.
- The tree groups devices by their wire (serial port or TCP address), folds open and shut, and marks a
  device set to other serial settings than most on its wire; a wire whose devices are not all set alike
  shows it as a fault, in the tree and above its device list.
- Tables show all their columns while their list has room and fold to the few that matter below
  that, by the width of the list instead of the window; between 1000 and 1200 px of window the
  list uses the room the hidden details left empty.
- A line in the tree can be chosen: the list shows its devices, and the whole line can be removed
  from the site at once, after a question.
- Serial ports without a chip behind them (Linux lists `ttyS0` to `ttyS3` on every PC) are left
  out of the port lists.
- Sidebar, tree and details as wide as you drag them (or move their border with the arrow keys),
  kept in this browser; a double-click gives the width back to the window.
- Lists sorted by a click on a column head, and their columns as wide as you drag them: devices,
  points, profiles, the watch list and the bus analyser's tables.
- The arrow keys, Page Up/Down, Home and End move through the list on screen and through an open
  menu; Enter opens a marked device or profile; Tab stays inside a dialog.
- Toolbar menus stay inside the window; network adapters and serial ports are read again while
  the search settings are open.
- Charts name every line's value at the time under the pointer, show a span drawn with the pointer
  closer (*Show everything* goes back) and give each line's lowest, highest and mean.
- Help (sidebar or the key `?`): guides for the usual tasks, from searching a network, a gateway or
  an RS-485 line to register lists, writing, recording and the bus analyser, and the keys.
- *Print …* shows an open device's points as a page to print or save as PDF (also Ctrl+P).
- Excel files carry their column heads and a title line in the interface's language; the CSV files
  keep English heads. The unit ID's column is headed `Unit ID` in the device list and the bus
  analyser's tables.
- A search over the whole site in the sidebar (key `/`): devices and the points of the devices
  read; `f` now goes to the search of the points.
- *Compare with* in a device's details puts two devices of one profile side by side and marks
  what differs.
- Watch and record are switched in the point list too; press on one switch and drag over the rows
  to switch many.
- *Problems* lists what needs a look across the site: devices that do not answer, points that
  could not be read, values written and not put back. The bus analyser's key is now `8`, the
  settings' `9`.
- The bus analyser's notes fold away, and their lower border is dragged to give them or the
  table more room; both are kept in this browser.
- Accent colour (blue, crimson, violet, teal) and a background for the light and for the dark theme,
  chosen in the settings and kept in this browser.
- Interface in English and German; French, Italian and Spanish as drafts for review (`?lang=`).
- A note in the sidebar when a newer release is out, looked for once a day; can be switched off.
- Android app with the same interface, Modbus TCP only.
