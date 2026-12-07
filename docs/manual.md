# modbusio manual

Everything modbusio does, in detail. The [README](../README.md) is the short version; the web API
is in [api.md](api.md), the concept in [concept.md](concept.md).

## Download

[Releases](https://github.com/Wobi848/modbusio/releases/latest): `modbusio-windows-x86_64.exe`,
`modbusio-linux-x86_64` and `modbusio-android.apk`. Nothing to install: start the program, and its
window opens. On Android, allow installing from this source.

## Start

`modbusio` without a command starts the local web server on http://127.0.0.1:8082/ and opens the
page **in a window of its own**: Microsoft Edge, then Google Chrome (Windows) or Chrome and
Chromium (Linux), started with `--app`, in the user's normal profile, so it has no address bar and no
tabs. Where none of them is found or can be started, the page opens in the default browser, and the
console says so. `--tab` opens a tab in the default browser instead, `--no-browser` opens nothing
(`--web-port`, `--data-dir` as below). On Android and macOS the default browser is used. A second
start with the same data folder opens the running one instead of starting another. The page keeps
its settings in the browser it runs in (language, theme, widths, *Look for new versions once a day*): a window
of Edge or Chrome does not see what was set in another browser.

`--web-port` sets the port and `--data-dir` the folder for the write log, profiles, sites and the
recording backup.

## The interface

The interface is bacnetio's: three panes (a navigation pane with the site, its
search, the devices by wire and the areas; the list; the details), a title bar of one line with the
page's title and facts, *Read again*, *More …* and the one next step, a status bar, light and dark,
the system's language (English or German; French, Italian and Spanish as drafts for review
with `?lang=fr|it|es`, see [Translation review](translation-review.md)), keys `1`–`8` for the areas (`1`–`7` on Android), the next one for the settings, `?` for the help, `/`
to search the whole site, `f` to search the points, the arrow keys (Page Up/Down, Home, End) through the list on screen, Enter to
open a marked row, Escape to close what lies on top, one layer per press.

The details column is there only while something is chosen: a point in the point list, a device
chosen with Ctrl or a tick box in the device list. A device's own data (name, profile, *Compare
with*, *Import register list …*, *Ask who it is*, *Report server ID*, what was learnt, *Remove from
site*) open in the same column with a click on the device in the navigation (from 1200 px), with
*More → Device data* and with the context menu; *Close* or Escape closes it. The width you dragged
is remembered and returns when the column opens. Below 1200 px the column lies over the list with
*Back*; making the window narrower or wider turns the open one into the other.

Rows are chosen as in a file manager, in the points, the devices, the profile's points, the
registers of the explorer and the watch list: a click chooses a row, Ctrl+click adds or takes one away, Shift+click
and Shift+arrows choose a range, Ctrl+A all shown, Escape clears the choice. A chosen row is filled
in the accent while its list has the focus and grey when not. With several chosen the details say
*N chosen* and offer what applies to all: *Watch*, *Record* and *Copy rows* for points (the row says
*watched* or *recorded*), *Copy rows* for devices and profile points, and for registers
*Add selected to profile …* (each register becomes a point named by its address, with the type and
word order the explorer suggests; nothing is written to the device). Without Ctrl and Shift (a
phone) *More … → Choose several* turns on tick boxes. A right-click on a row, a group, a device or a
wire (Shift+F10 or the menu key on the keyboard) opens a menu of what can be done there: *Open*,
*Read again*, *Watch*, *Record*, *Change value …*, *Copy rows*, *Show in Registers*, *Device data*.
Every entry is also in a button or on a key: Ctrl+F searches the list, F5 reads again, Ctrl+C
copies the chosen rows as tab-separated text, F2 *Change value …* (the same question behind the
session unlock as the button; it never writes by itself).

- **Search** (*Search settings* in the navigation pane): a **network** (every address of the subnet asked
  for port 502, then units 1, 255 and 0 on each open one; a device answering every unit is shown
  once, a gateway is named and shows *units not searched*; the search then ends), *Narrow the
  search → Only these addresses* (`10.0.0.21, 10.0.0.20-40, 10.0.1.0/24, 10.0.2.0/24`) for a large
  site in parts, *Search units behind gateways* in the device list as a second step (all gateways
  or the chosen ones, in the background, progress and *Stop* in the status bar), the units **behind
  a gateway** (Modbus TCP, or RTU over TCP for serial gateways in transparent mode), or a **serial line** over a USB RS-485 adapter (Windows and Linux):
  *Listen first* hears without sending whether another master is active and at which settings;
  *Find speed and frame* tries the usual ones; the search asks units 1–247 one by one. Devices found
  join the open site with what they say about themselves (43/14 Read Device Identification; a
  device that refuses it with exception 01 or 02 is asked Report Server ID, 0x11; one that does not answer
  43/14 at all is not asked 0x11). *Find devices at other settings* asks every unit at every
  usual setting, after listening first and only while the plant's master is stopped, and names the
  devices set to another speed, parity or stop bits than the trunk.
- **Devices**: the site's wires and devices in the navigation pane (a wire folds, marks devices set
  unevenly and devices with problems, and chosen it lists its devices and can be removed with *More …* → *Remove the line from the site*), the
  device list, a device's points from its profile as a quiet list grouped by plant part (bold only
  for a fault or a value you changed; *All, Faults, Changed by you* and *Areas ▾* narrow it;
  *More …* holds *Live* (reads every two seconds), the device's data, exports, compare and print;
  *Leave the site* is in the site field); the chosen point with its value, raw
  registers, type, word order and scaling. What a device refused is learnt and kept (registers per
  request, no reading across gaps, 06 for single registers). A Modbus TCP connection the device has
closed (seen before sending) is opened anew before the next request, so a write is not lost on it; a read the device answers busy
(exception 06) is asked once more after 100 ms. A device's data ask *who it is*
  (43/14) or *Report server ID* (0x11: the server ID as hex and text, the run indicator, the
  additional data), read requests only.
- **Registers** (explorer): which addresses of an area exist (blocks the device refuses are halved
  until each address is known) and what each register could mean: u16, s16, hex, text, and with
  the next register u32, s32 and float32 in each word order, the plausible order suggested.
  *Read again* every 0.5 to 10 s reads the addresses found (read requests only; on a serial line
  no faster than a round takes), marks a value that changed and counts its changes, so the
  register that follows the room temperature is found by looking. What you recognise goes into the
  device's profile with one click. *Map the device* asks all four areas over 0–65535 in blocks of
  100, halving only where an address answers, and lists the ranges that exist (the simulated
  meter, among others: `HR 100–101`, `HR 1000–1063`, `IR 5000–5049`, `coil 0–7`; *none found* for an area
  without any), each with *Open in Registers*. Read requests only; on a serial line, RTU over TCP
  or through a gateway the search found it first says about how long it takes and asks; *Stop*
  keeps what was found.
- **Profiles**: what the registers of a kind of device mean: area, address, type, word order,
  factor and offset or a scale register, unit, decimals, state texts, writable with limits.
  *Decimals* (0 to 6, empty for none) rounds what is shown to exactly that many (21.5 with 2:
  21.50); without it a value has the digits it needs, up to six. A state word still wins over the
  number. The rounded text is what the points and their details, the watch list, *Compare with*
  (which therefore marks only differences that show), *Copy rows*, the import preview and the bus
  analyser's registers show. Recording, charts, the CSV and Excel files of values, limits, the
  value offered for writing, the write confirmation and the write log keep every digit. **Import** the
  vendor's register list as CSV or Excel: the columns and the address convention (`40001`,
  `30001`, from 1, from 0, hex) are recognised, and the preview reads the first points from the
  device, so a wrong offset or word order shows at once. A column of decimals (*Decimals*,
  *Decimal places*, *Precision*, *Nachkommastellen*, *Dezimalstellen*) is taken where it holds a
  whole number from 0 to 6; anything else in it leaves the point without. Export as CSV and Excel, which import back
  the same.
- **Writing** behind the session unlock and one more confirmation each: the old value is read and
  logged first (without it nothing is written), the new one read back. A write the device answers
  with exception 05 (acknowledge: taken, still working on it) counts as done when the read-back
  shows the new value, otherwise as *maybe written*: it stands and can be put back. A value may be
  typed with a decimal comma (21,5), also several raw values written at once. **Changed by you** lists
  every write still standing, with *Put back* one or all, also after a restart; putting all back
  stops at the first that fails, and the rest stay standing; locking writing meanwhile stops the
  ones not sent yet. Leaving the page while values stand asks first. Raw registers can be written from the explorer after a
  confirmation naming the address. Several holding registers or coils chosen next to one another
  go in one request (function 16 or 15): one value per address, or one typed value (u32, f32 …
  in the word order chosen) over its registers; the confirmation lists each address with its old
  and new value, and each address is a line of its own in *Changed by you*. At most 123 registers
  or 1968 coils at once, as the standard allows. When such a write gets no answer, the registers
  are read back, and each address that changed stands in *Changed by you*. A write under way
  when modbusio stopped is read back at the next start; where the device cannot be read, it stands
  marked *maybe written* and can be put back. Writes over one another that start at different addresses (a u32 at 2–3, then a single register at 3) are best put back
  all together or the newest first.
- **Watch list** across devices; *Change …* writes a writable point right in its row, with the same unlock and confirmation as in its details; *Open* (or a click on the row) shows the point in its device.
  Several watched points chosen (Ctrl+click, Shift+click or *Choose several*), or several points of
  one device (in the details of *N chosen* or the context menu), are changed at once with *Change
  chosen …* or F2. With several devices chosen, *Change a point on these devices …* (details,
  context menu, F2) changes one point of their profile on each: the devices of the first chosen
  device's profile take part, the others are named as left out, and a field chooses the point among
  those the profile marks writable. The form offers one value for all where the points share unit
  and type, else one each; points their profile does not mark writable are named and left out.
  *Check and read old values* reads each point now; the confirmation shows old and new value and
  leaves out what holds the new value already or could not be read. modbusio then writes one point
  after the other, each with its old value read and logged first and read back after, and goes on
  while the page is closed. A point whose value changed since the check is not sent; the other
  points of a device that does not answer are not tried. *Stop* ends the set after the point being
  written; the status bar shows how far it is, and a click on it leads back. Meanwhile other writes
  wait. At the end *Put back the set …* writes the old values back. At most 100 points. In *Changed
  by you* the lines of a set stand together under *Set of N points* with *Put back the set …*;
  each line keeps its own *Put back*. Leaving the site while a set runs asks first: *Stop and
  leave* or *Stay*.
- **Recording** every 5 s to 1 min as charts, CSV and Excel.
- **Bus analyser**: a USB RS-485 adapter hung on a trunk in parallel hears the plant's own master
  without ever sending (the adapter's termination and bias off; modbusio sends nothing on that
  port meanwhile). Per unit: requests, answers, problems, answer times, poll cycle; each exchange
  in words with its bytes; the registers the master reads and writes with every reading, the
  profile's points and their changes as a chart; the master's writes with the value before them;
  the raw frames; what is wrong in plain words (a silent unit, answers missed after a neighbour, a
  block refused every time, damage at one unit, a second master). A draft profile from the
  registers used, CSV and Excel, saved for Wireshark and opened again later. Not on Android.
- **Capture for Wireshark** (*Settings*): modbusio's own traffic as pcapng. Modbus TCP opens as it
  is; RTU frames use the user link type 147: in Wireshark map *DLT_USER* User 0 (147) to `mbrtu`.
- **Own traffic** (*Settings*): every request modbusio sends and its answer as bytes side by side, with
  the parts of the frame named, time, answer time and the exception or timeout in words; bytes that
  came at a wrong speed or parity are shown too; a request whose caller gave up after it went out
  (a page closed, a search stopped) shows as *Cancelled* and counts as a request only; counters (requests, answers, exceptions, timeouts,
  damaged answers) with *Reset*; filter by device; *Save for Wireshark*. The last 2000 exchanges are
  kept in memory.
- **Sites**: several kept, named, opened again, saved to and read from a file with their profiles.
- **AI access** (*Settings*, off by default): an AI program on this computer (Claude Desktop, Claude
  Code and others) uses modbusio's functions over MCP: search, the devices, read a device's points,
  explore registers, map a device, the bus analyser's units and registers, the notes, the profiles
  and *Changed by you*. It may also save a profile and give it to a device, which sends nothing to
  the plant: it changes only profiles it saved itself, never one you made or imported. The card shows how to connect: `claude mcp add modbusio -- modbusio mcp`
  for Claude Code, `modbusio mcp` for other programs (it forwards to the modbusio running and
  starts one without a window if none runs), or `http://127.0.0.1:<port>/mcp`. What the AI reads
  goes to the AI's provider. *What the AI did* lists the latest 20 calls with their result; the status bar
  shows *AI access on* and what the AI reads. The AI may also ask to write a point, raw registers
  or coils, or to put back writes, but only when *AI may write* is on, which needs writing
  unlocked and ends when writing is locked, AI access is switched off or modbusio closes. Each write it asks for appears in
  the page with the device, the place, the value read just now, the new value and the AI's reason
  (its own words, not checked): *Allow and write* writes it, *Refuse* answers the AI, and after 60
  seconds without an answer it expires. Without the page open nothing is written. A value changed
  on the device meanwhile is not written. Each write by the AI is a line in *Changed by you*
  marked *by AI*, with *Put back*, in the leaving check and in the CSV and Excel (columns *By* and
  *Reason*). A restore by the AI puts back the writes of one device per request. These switches
  hold against an AI that speaks only MCP; a program on this computer that can run commands can
  call modbusio's local API as the browser does, like any program you run. Not on Android.
- **Exports**: device list, a device's points, the whole site in one Excel file.

## Command line

```text
modbusio interfaces                          list network adapters (* = used by default)
modbusio ports                               list serial ports, USB adapters first
modbusio scan                                search the adapter's subnet on port 502
modbusio scan --subnet 192.168.10.0/24       search a plant's subnet, e.g. behind a VPN
modbusio scan --addresses "10.0.0.21, 10.0.0.20-40, 10.0.1.0/24"   only these addresses, as the page's Narrow the search
modbusio scan --gateway 192.168.10.50 --to 32          the units behind a gateway
modbusio scan --gateway 192.168.10.50:4001 --rtu       … passing RTU over TCP
modbusio scan --serial /dev/ttyUSB0 --baud 19200 --frame 8N1
modbusio scan --serial COM3 --find           find speed and frame first, then the units
modbusio scan --serial COM3 --baud 19200 --frame 8E1 --other-settings
                                             devices set to another speed, parity or stop bits
modbusio listen COM3                         listen without sending: another master?
modbusio analyse COM3                        bus analyser: each exchange of the trunk's master
modbusio analyse COM3 --baud 19200 --frame 8E1 --seconds 600 --pcap trunk.pcapng
modbusio analyse --file trunk.pcapng         units and notes of a saved capture
modbusio read 192.168.10.20/1 ir 0 3 --type f32        three float32 from input register 0
modbusio read serial:COM3:9600:8E1/5 hr 10 --factor 0.1 --csv values.csv
modbusio explore 192.168.10.20/1 hr 0 200    which addresses exist, what they could mean
modbusio write 192.168.10.20/2 hr 1 3000     reads the old value, writes, reads back, logs
modbusio changed                             values written and not put back yet
modbusio restore 4                           put back write number 4 (or: restore all)
modbusio mcp                                 for an AI program: MCP over stdin and stdout (AI access)
```

`analyse` listens to a trunk through a USB RS-485 adapter hung on it in parallel and never sends:
connect A, B and GND anywhere on the trunk, with the adapter's own termination and bias switched
off (the trunk has them already). It finds speed and frame by listening unless they are given,
prints each request of the trunk's master with its answer and answer time, and ends at Ctrl+C or
after `--seconds` with a table per unit: requests, answers, no answer, damaged answers, exceptions,
answer times and poll cycle. Times are when the adapter handed the bytes over: a USB adapter waits
up to 16 ms before it passes on a small chunk (FTDI's default *latency timer*), so answer times are
exact to about that. `--file` reads a saved capture (pcapng or pcap with RTU frames of the user
link types 147 to 162, from modbusio or another tool) and prints the same table and notes.

A device is named by its line and unit ID: `192.168.10.20/1` (TCP, port 502),
`tcp:192.168.10.20:5020/1`, `rtu-tcp:192.168.10.50:4001/2`, `serial:/dev/ttyUSB0:19200:8N1/5`.
Addresses are as on the wire, from 0: holding register `40001` in a vendor's list is `hr 0`.
`write`, `changed` and `restore` use the same log as the interface. `read` and `explore` end with
exit code 1 when no value could be read, so a script sees it.

On Linux the user must be in the group `dialout` once to open a serial port.

Most USB RS-485 adapters switch between sending and receiving by themselves. For one that does not,
the search settings of a serial line have a group *Adapter* with *Direction by RTS* (off until you
turn it on): modbusio raises RTS, waits *Delay before sending*, sends, waits until the bytes have
left the adapter and *Delay after sending*, and lowers RTS again. Raise the second delay if the
first bytes of an answer are lost. The setting belongs to the serial port and is kept in the site,
not in the devices: turning it on changes no device, profile or log entry, and a site saved before
keeps working without it. For a port already in the site, choose its line, then *More …*, *Direction by RTS on
the line …*; a line with RTS on is marked *RTS* in the site tree. The command line has no RTS
option. A port that has no RTS line (a virtual port) is refused with a
message; switch the direction off there. It is for polling only: the bus analyser never sends.

## Simulators

To try it without a plant, start the simulators on loopback addresses:

- `cargo run --example simulated_meter -- 127.0.0.2 5020` an electricity meter on Modbus TCP,
  answering every unit, floats in ABCD, identification (43/14 and Report Server ID), ranges far
  apart in all four areas for *Map the device*;
  `--one-connection` takes one connection at a time.
- `cargo run --example simulated_gateway -- 127.0.0.3 5020` a gateway with a heat meter (unit 1,
  floats CDAB, a scale register), a drive (unit 2, gaps, 16 registers per request, refuses 16 for
  one register, refuses 43/14 but answers Report Server ID) and a room controller (unit 5); other units answer exception 0B (with `--rtu` they stay silent). `--rtu` passes
  RTU frames over TCP instead.
- `cargo run --example simulated_rtu` (Linux) the same three devices on a pseudo-terminal; it prints
  the terminal's name (`/dev/pts/7`), which modbusio opens like a USB RS-485 adapter.
  `--settings` gives the devices settings of their own (the drive at 9600, the room controller
  with two stop bits), for finding devices at other settings; a pseudo-terminal carries speed and
  stop bits, not parity.
- `cargo run --example simulated_trunk` (Linux) a whole trunk for the bus analyser: a master
  polling units 1, 5, 7, 9 and 12 on a pseudo-terminal, with a silent unit, a refused block, slow
  and missing answers, damaged frames, writes and broadcasts; `--clean` without the faults,
  `--second-master`, `--cycle-ms 2000`.
- `cargo run --example simulated_field -- 127.0.0.4 5020` what real plants do, one unit per case:
  unit 1 is busy (exception 06 for every third request, exception 05 for a write, which it takes),
  unit 2 leaves every fifth request unanswered, unit 3 holds the floats 1234.5 and 21.5 (from
  0, 4, 8, 12), the u32 123456789 (from 20), the u64 1234567890123 (from 30) and the f64 −9876.5
  (from 50) in ABCD, CDAB, BADC and DCBA, in that order, unit 4 answers after 2 s (longer than
  the default timeout), unit 5 numbers its registers from 1 (each holds its number in the manual,
  the set point 21.5 is register 11, a float at address 10). Other units stay silent. `--rtu`
  passes RTU frames over TCP, `--close-after 3` closes the connection after every 3 answers,
  `--late` makes unit 2 answer after 2 s instead of never.

## New versions

Once a day modbusio asks GitHub whether a newer release is out and, if so, shows a link to it in
the navigation pane. GitHub sees the computer's internet address, nothing else; modbusio never downloads or
installs anything. *Settings → About* switches the check off, and then modbusio does not go online
at all. Without internet, as on most plants, nothing is shown.

## Build

```sh
cargo build --release
cargo test
node --test tests/web/*.test.js   # interface logic, no browser needed
node tests/ui/run.mjs             # the interface in a browser (tests/ui/README.md)
node tests/ui/screenshots.mjs     # the pictures of the README, before each release
```

The interface lives in `web/` (plain HTML, CSS and JavaScript modules, no build step); the JSON
API it uses is described in [api.md](api.md).

## Android

The app in [android/](../android/README.md) runs the same program with the same interface on a phone,
Modbus TCP only (Android gives a program no serial port).

The back key closes what lies on top, one layer per press, as Escape does; then it goes back a page,
and with nothing left it asks whether to leave. While an AI program asks to write, it does nothing:
the request is answered only by its buttons.

## Protocol

The Modbus framing (PDU, MBAP, RTU with CRC) is modbusio's own, in `crates/modbusio-protocol/`
without I/O (shared with iecio, as are the profiles in `crates/modbusio-profile/`), so the capture, the CRC counts, listening to a line and RTU over
TCP see the bytes. The simulators and tests use
[tokio-modbus](https://github.com/slowtec/tokio-modbus) (MIT/Apache-2.0) as the other side, an
implementation independent of modbusio's.

The wait for an RTU answer starts once the request has left (Serial Line 1.02, 2.4.1), so the
delays of *Direction by RTS* take nothing from it. What is left on the line from before is dropped
before each request, and a noise byte in front of an answer is skipped. RTU has no transaction
number: an answer that comes only after the next request was sent cannot be told from the right
one. On a line where answers come late, raise the timeout rather than read faster.

## Contributing

See [CONTRIBUTING.md](../CONTRIBUTING.md); security problems please as described in
[SECURITY.md](../SECURITY.md), not as a public issue.
