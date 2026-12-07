# Web API

modbusio's interface talks to this JSON API. It listens on `127.0.0.1` only and answers only
pages it served itself: a request whose `Host` or `Origin` names another site gets `403`, so no
web page elsewhere can write to the plant through it.

Errors come as `{"error": "text in words"}` with the status:

| Status | Meaning |
| --- | --- |
| 400 | the request is wrong (a field out of range, not a number, a name missing) |
| 403 | a foreign page |
| 404 | nothing of that name (device, profile, site, write) |
| 409 | not possible now: writing locked, a search running, no profile yet |
| 422 | the body is not JSON of the expected form |
| 502 | the line or the device did not do what was asked |

A **device key** names a device everywhere: its line and unit ID, `tcp:10.0.0.5:502/1`,
`rtu-tcp:10.0.0.9:4001/2`, `serial:COM3:9600:8E1/5`. The key never holds the direction by RTS of an
adapter that does not switch between sending and receiving by itself: that is a setting of the
serial port on the site (`rts`, below), so turning it on or off changes no key. Areas are `coil`, `discrete_input`,
`input_register`, `holding_register`. Types are `bool u16 s16 u32 s32 u64 s64 f32 f64`, `textN`
(N characters) and `bitN` (bit N of a register). Word orders are `ABCD CDAB BADC DCBA`.

A reading is `{value, text, raw, error}`: the number after scaling (or `null`), the value in words
with its unit or state text, the registers as hex, and an error code (`timeout`, `damaged`, `crc`,
`malformed`, `other_unit`, `closed`, `open`, `io`, `exception_XX`).

A note is `{code, ...values, text}`; the codes are those of `src/diagnosis.rs`, the interface
translates them by code and shows `text` where it has none.

## General

`GET /api/info` → `{program: "modbusio", version, serial, ai_access, data_dir, problems}`. `serial`
and `ai_access` (whether *Settings → AI access* is offered) are false on Android; `problems` lists
files that could not be read at the start.

## Searching

`GET /api/adapters` → `[{name, ip, prefix_len, subnet, description, kind, default}]`; `kind` is
`cable`, `wireless` or `virtual`.

`GET /api/serial-ports` → `[{name, description, usb}]`, USB adapters first.

`POST /api/scan/tcp` `{subnet?, addresses?, interface?, port?, timeout_ms?}` starts a search of a
subnet (the adapter's when `subnet` is left out; up to /22). It stays fast: each host with the port
open is asked for units 1, 255 and 0 and who it is, then the search ends. A host that answers for a
unit it does not reach (exception 0A or 0B) is a gateway: it joins the site's `gateways` with its
units not searched (`POST /api/scan/gateways`). `addresses` narrows the search to single addresses,
ranges and subnets separated by commas (`10.0.0.21, 10.0.0.20-40, 10.0.1.0/24, 10.0.2.0/24`), at
most 4096 addresses, instead of a subnet; what it finds adds to the site. `400` for a subnet or an
address too large or wrong, or for `subnet` and `addresses` both, `409` while a search runs.

`POST /api/scan/gateways` `{gateways?, timeout_ms?, retries?}` is the second step of a search: it
asks units 1–247 behind these gateways (`["10.0.0.9:502"]`), or behind all of the site's when
`gateways` is left out. Gateways on different hosts are asked at the same time, those on one host
one after the other; a slow serial line only gets slower with every request more on it. It runs in
the background as a search: `GET /api/scan` shows phase `gateways` with `done` of `total` units,
then `identify`; `POST /api/scan/stop` ends it, and the units found so far stay. A gateway asked to
its last unit counts as `units_searched` in the site. `400` for an empty `gateways` or more than 5
`retries`, `404` for a gateway the site does not have, `409` when the site has no gateway or while
a search runs.

`POST /api/scan/units` `{endpoint, from?, to?, timeout_ms?, retries?, rts?}` asks units `from`–`to`
(1–247) on one line: `tcp:IP:PORT` (a gateway), `rtu-tcp:IP:PORT`, `serial:PORT:SPEED:FRAME`.
`rts` is described with `POST /api/site/rts`; on a serial line it is kept for the port.

`POST /api/scan/settings` `{port, units?, timeout_ms?, rts?}` tries the usual speeds and frames on a
serial port with units 1–10 (or the given ones) until one answers. `rts` as for `/api/scan/units`
is kept for the port and used by the search.

`GET /api/scan` → the report of the running or last search: `{phase, done, total, devices: [{key,
vendor, product, revision, server_id}], hosts: [{address, gateway, every_unit, answered}], notes, finished,
settings, estimate_seconds}`. When a search ends, its devices join the open site.

`POST /api/scan/stop` ends the running search; what it found so far stays.

`POST /api/scan/other-settings` `{port, baud, frame, from?, to?, timeout_ms?, all_speeds?, check?, rts?}`
finds devices at other serial settings (`docs/concept-other-settings.md`): `baud` and `frame` are
the trunk's setting, and `rts` (as above) the port's direction by RTS, kept for the port and used at every setting asked; it listens first and sends nothing while another master talks (note
`other_master`), then asks every unit at every setting (9600, 19200, 38400, 115200 and the trunk's
speed, with `all_speeds` also 1200, 2400, 4800, 57600; frames 8E1, 8N1, 8N2, 8O1) → `{started,
estimate_seconds}`. Without `timeout_ms` the wait suits each speed. With `check: true` nothing is
sent → `{estimate_seconds, settings}`. The report (`GET /api/scan`) holds `other_settings: [{unit,
answers_at, damaged_at}]` and notes `at_other_settings`, `damaged_at_trunk`, `meant_as`,
`all_at_trunk`; devices join the site at the setting they answer at. `409` while a search runs or
the bus analyser listens on the port.

`POST /api/listen` `{port, seconds?}` listens to a serial port at each usual setting without
sending → `{listened: {trials: [{settings, frames, stray_bytes, units}], active, quiet}, note}`.
`409` while a search runs or the bus analyser listens on the port.

Searches of a serial line answer `409` too while the bus analyser or `/api/listen` listens on its
port, and reads and writes there fail with `not sent`: modbusio sends nothing on a trunk it listens
to.

## Sites and devices

`GET /api/site` → `{id, name, devices: [{key, name, kind, line, unit, profile, profile_name, points,
vendor, product, revision, server_id, limits}], gateways: [{address, units_searched}], rts}`. `rts` is
*Direction by RTS* per serial port, `{PORT: {before_ms, after_ms}}`; a port missing, or the field
missing or empty, means off (`POST /api/site/rts`). `gateways`
are the gateways a search found; `units_searched` is false until every unit behind it was asked
(`POST /api/scan/gateways`, or `POST /api/scan/units` with its `tcp:` line). `limits` is what modbusio learnt: `{most_registers,
most_bits, no_holes, single_register_write}`. `server_id` is what Report Server ID (0x11) told in
one line: the server ID and the additional data, each as text where printable and longer than one byte, else hex
(`07 · FU-7 3.04`); a search asks it of a device that refuses 43/14 with exception 01 or 02, and only then: a device
that does not answer 43/14 at all (timeout) is not asked Report Server ID.

`POST /api/site/rename` `{name}` → the site.

`POST /api/site/rts` `{port, rts}` sets the direction by RTS of a serial port's adapter for the open
site: `rts` is `{before_ms, after_ms}` (0–1000 ms each, `400` otherwise) to turn it on, `null` to turn
it off → the site. modbusio raises RTS, waits `before_ms`, sends, waits until the bytes have left
the adapter and `after_ms`, and lowers RTS; the port's line is closed and opens again with the
setting. No device key, profile, write-log entry or learnt limit changes. In `rts` of the search
routes a left-out `rts` keeps the site's setting, `null` turns it off. The command line has no RTS
option: it never reads the site's setting and leaves RTS alone.

`GET /api/sites` → `[{id, name, devices, open}]`.

`POST /api/sites/new` `{name}` creates a site and opens it → the site.

`POST /api/sites/open` `{id}` → the site. `POST /api/sites/delete` `{id}` → the list of sites.

`GET /api/site.json` downloads the open site with the profiles its devices use.
`POST /api/site.json` with such a file opens it as a new site; its profiles join unless one of the
same id exists. The file is checked whole before anything of it is kept: `400` for a device key
that is none, a name over 80 characters, or a profile that could not be saved by
`POST /api/profiles` (its points, or an id that is no file name). A device named twice is there
once.

Opening another site (`sites/new`, `sites/open`, `site.json`, deleting the open one) answers `409`
while a search runs: what a search finds joins the open site.

`POST /api/devices/add` `{key, name?}` → the site with `check`: on Modbus TCP the device is asked
once whether it answers, `{answered, error}` with the error code when not; `null` on a serial line or
RTU over TCP, where another master may be active and nothing is sent unasked. The device is added
either way. `409` when the device is on it already.

`POST /api/devices/update` `{key, name?, profile?}` → the site; `profile: ""` removes the profile.

`POST /api/devices/remove` `{key}` → the site. Nothing changes in the device.

`POST /api/devices/remove-line` `{line}` removes every device of one line (`line` as the site gives
it, `COM3 9600 8E1`), and a gateway of that address → the site; `404` when nothing is on that line. Nothing changes in the
devices.

`POST /api/devices/identify` `{key}` asks Read Device Identification (43/14) →
`{objects: [{id, text}]}` and keeps vendor, product and version; `502` when the device does not
offer it.

`POST /api/devices/test` `{key}` is *Test connection*, for a device on the site or one not added yet
(`400` for a key that is none). Read requests only, no ICMP ping. On TCP and RTU over TCP it opens
the connection and times it (an open connection is used as it is, `connect` then `{ok: true, open: true}`:
tearing it down would cut live reading or a recording on a device that takes one connection only), then sends one read of the device's first known register (the first
point of its profile; holding register 0 without one) and times the answer. On a serial port there is
no connect step, the read only → `{connect, read, area, address}`. `connect` is `null` on a serial
port, else `{ok: true, ms}` or `{ok: false, code, text, answered}` with `code` `refused` (nothing
listens on the port), `timeout` (no answer in time), `not_sent` or `open`. `read` is `null` when no
connection could be made, else `{ok: true, ms}` or `{ok: false, code, text, answered}` with the codes
of `stopped` in `/api/explore/again`; `answered` is true when the device itself answered, with an
exception. Failures are part of the answer, not errors; nothing is kept on the device.

`POST /api/devices/server-id` `{key}` asks Report Server ID (0x11, Application Protocol 1.1b3,
6.13), a read request only, also on TCP, where many devices and gateways answer it →
`{error: null, bytes, server_id: {hex, text}, run_indicator, additional: {hex, text}}` and keeps
`server_id` on the device. `bytes` is all the answer after its byte count in hex; `text` has the
printable ASCII characters, a dot for each other byte, spaces at both ends removed, empty when
none is printable. The spec
gives the server ID a device specific length and puts the run indicator after it, so the split
is a guess: the first byte 00 or FF after at least one byte of server ID is taken as the run
indicator (`"on"` FF, `"off"` 00); without one `run_indicator` is null and all bytes are the server
ID. An exception or no answer → `{error: {code, text}}` with the codes of `stopped` in `/api/explore/again`
(`exception_01`: the device does not offer the function); `404` for a device not on the site.

## Reading

`POST /api/devices/read` `{key, points?}` reads the points of the device's profile (only the named
ones with `points`) → `{profile: {id, name, order}, points: [point fields, effective_order, count,
reading], failed, notes}`. `409` when the device has no profile. What the device refused is learnt
and kept (`notes`).

`POST /api/values` `{items: [{key, point}]}` reads points across devices, each device once →
`[{key, point, unit, reading, writable, area, type, states, min, max}]` or `[{key, point, error}]`.

`POST /api/explore` `{key, area, start, count}` reads up to 2000 addresses, halving blocks the
device refuses → `{rows: [{address, value, error, hex, signed, text, pairs: [{order, u32, s32,
float, plausible}]}], order, found, stopped, limits, most_per_read, notes}`. `order` is the word order
that makes the floats plausible, where one does.

`POST /api/explore/again` `{key, area, addresses}` reads again 1 to 2000 addresses an exploration
found with data (rate in *Read every*, started by *Read again* beside *Explore* in *Registers*),
read requests only: consecutive addresses in blocks of at most what the device takes, never across
an address left out, nothing halved or retried. → `{rows, found, stopped, took_ms, serial_line,
notes}`, `rows` as above. The first sign that the device is gone (no answer, line closed, gateway
without path) ends the round: `stopped` is `{code, text}` naming it (else null) and the remaining
rows carry its code, so a silent device costs one timeout per round. `serial_line` is true on a
serial line or RTU over TCP, where the page pauses after each round at least as long as the round
took (`took_ms`), and at least the rate chosen after a round without answer. A block refused as too
large (exception 03) lowers the device's limit for the next round (`notes`). 400 for an empty list
or more than 2000 addresses, or a key that is not a device address.

`POST /api/map` `{key, check?}` maps the device (*Map the device* in *Registers*): all four areas
over 0–65535 in blocks of 100 (fewer per request where the device takes fewer), read requests only.
A block that answers exists whole; a refused block is asked once more for its first address and
for the one after it; only where an address answers is the block halved until every address is
known, and a range reaching down into the block before is followed there. A range inside a block
that neither starts on its first two addresses nor touches a range found is not found. A request
refused with exception 03 is asked again in halves for that span; only when all its addresses
answered in smaller requests was it too large, and only then is the map's limit lowered (many
devices answer 03 for a gap too). At the end the lower of these limits and the device's saved ones
is kept with the device; what reading, the explorer or a write learnt meanwhile stays. With
`check: true` nothing is started: one read request is timed → `{slow, requests, answer_ms,
estimate_seconds}`, `slow` true on a serial line, RTU over TCP or a TCP address the search found
to be a gateway, where the page asks before it starts. `requests` and `estimate_seconds` are an
estimate, not a bound: from the device's saved limits and one answer; fewer where a block is refused at
once, more where ranges are found or a block is refused as too large, and the waits of requests
that get no answer come on top.
`409` while the bus analyser listens to the line, `400` for a key that is not a device address,
`502` when the line fails at the check. Without `check` the map starts in the background → `{}`;
`409` while a map runs or the bus analyser listens to the line, `400` for a key that is not a
device address. A map of a device on the site ends after the request under way once the device is
taken off the site (alone, with its line, or another site opened).

`GET /api/map` → the running or last map: `{key, finished, ranges: [{area, start, end}], refused:
[{area, code}], mapped, area, done, total, requests, timeouts, stopped, stopped_by_user}`;
`timeouts` counts the requests without answer, each of which cost a whole wait. `ranges` grow while
it runs, `end` included; `refused` names an area whose read function the device refused (exception
01); `mapped` lists the areas asked to their end, so one of them without ranges has none; `done` of `total` addresses (four areas of 65,536) are covered, `area` is the one being
mapped. `stopped` is `{code, text}` when the line, a gateway (exception 0A or 0B) or a device that
never answered (three timeouts before any answer) ended it, `{code: "device_removed"}` when the
device was taken off the site while it ran. `POST /api/map/stop` ends it after the
request under way; `stopped_by_user` is then true and what was found stays, and removing the
device afterwards leaves `stopped` empty.

## Profiles

`GET /api/profiles` → `[{id, name, vendor, model, origin, points, used_by}]`.

`GET /api/profiles/get?id=` → `{profile, points}`.

`POST /api/profiles` with a whole profile `{id, name, vendor, model, origin, source, order,
points}` saves it; an empty `id` makes a new one from the name. A point is `{name, group, area,
address, type, order?, factor, offset, scale_register?, unit, decimals?, description, states:
[[number, text]], writable, min?, max?, source_address}`. `decimals` (0 to 6) rounds a reading's
`text` to exactly that many; its `value` and the texts of writes keep every digit. `400` for a
point that cannot be (a coil of type `f32`, an input register marked writable, more than 6
decimals, two points of one name).

`POST /api/profiles/delete` `{id}` → the list; `409` while devices of the open site use it.

`POST /api/profiles/import` `{file_name, content_base64, options?, key?, order?}` reads a register
list (CSV, or the first sheet of an Excel or OpenDocument file) → `{imported: {header_row,
headers, columns, convention, convention_reason, points, skipped}, preview, rows, source}`. With
`key`, `preview` holds the readings of the first 40 points from that device. `options` may set
`header_row`, `columns` (role → column), `convention` (`zero_based`, `one_based`, `reference`) and
`area`. Nothing is saved.

`GET /api/profile.csv?id=`, `GET /api/profile.xlsx?id=`: a profile as a list that imports back the
same.

## Writing

`GET /api/session` → `{unlocked}`. `POST /api/session` `{unlocked}` unlocks or locks writing for
this session. Every write and restore is refused with `409` while locked. Locked while a request
writes (putting several back), the writes not sent yet are logged with `error` and not sent.

`POST /api/write` `{key, point, value}` writes a point of the device's profile that is marked
writable; `{key, raw: {area, address, type, order?, factor?}, confirm_raw: true, value}` writes
without one. `value` is a number (decimal point or comma), a state text, or on/off. The old value is
read and logged first, marked `pending: true`, before anything is sent: without it nothing is
written, and a log file that cannot be saved stops the write as well. → the log entry `{id, time,
device, point, area, address, before, written, after, text, before_text, restores, error, uncertain?}`, no
longer pending; a device that refused has `error` set (status 200, it is logged). A write is
completed even when the request is dropped (the page closed, the connection lost). A line left
`pending` in the log means modbusio stopped while the write was under way: at the next start the
registers are read back, and the entry completed with `after` (with `error` where the device holds
the old value). Where they cannot be read, the entry gets `uncertain: true`: whether the device
took the write is not known, so it stands and can be put back. `400` for a value the point does not take, `409` for a
point not writable, `400` for unit 0, the broadcast. With `check: true` only the value is checked,
as the confirmation is asked: → `{checked: true, text}`, the value as it would be written; nothing
is read, written or logged.

`POST /api/write-many` `{key, area, address, type?, order?, values, confirm_raw: true}` writes
several raw holding registers or coils next to one another in one request (function 16 or 15). A
single coil goes out as 5; a single register goes out as 16, as `/api/write` sends it, and as 6
once the device has refused 16 with illegal function (exception 01): modbusio then keeps that for
the device.
Each of `values` is typed as for `/api/write`; with `type` left out (`u16`, `bool` for coils) each
takes one address, with `u32`, `f32` … in the word order `order` each takes the registers of its
type after the one before. The old values of all are read in one request and logged, an entry per
value marked pending, before anything is sent: without them, as in a gap, nothing is written. Read
back after. → `{entries: [entry]}`, one log entry per value, each put back alone by
`/api/restore`; a refusal (an exception) is set as `error` on each. Where the request gets no
answer or the connection drops, the registers are read back: a value whose registers now differ
from before was taken, at least in part, has no `error`, stands and can be put back; the others
carry the error. `400` without
`confirm_raw`, for a value the type does not take, above 123 registers or 1968 coils in one write
(Modbus Application Protocol 1.1b3, 6.12 and 6.11), past address 65535, and for unit 0; `409`
while locked. With `check: true` → `{checked: true, texts, registers}`: each value in words and
every register as it would be written; nothing is read, written or logged.

`POST /api/write-points` `{writes: [{key, point, value, before?}], check?}` changes several profile
points at once, of one device or of several (docs/concept-change-many.md). The whole set is checked
first, each row as `/api/write` checks a point; one row refused refuses the set, naming the row:
`400` for an empty set, more than 100 points, a point named twice, a value the point does not
take, unit 0; `404` for a device or point that is not there; `409` for a point not marked writable
or with a scale register, while locked, and while another set runs. With `check: true` each old
value is read now → `{rows: [{key, point, text, before, before_text, holds}|{key, point, text,
error}]}`; `holds` says the point holds the new value already. Nothing is written or logged.
Without `check` every row needs `before`, the registers the confirmation showed; the set then runs
at the server, one point after the other → the run as `GET /api/write-points` gives it. For each
point, unless the set was stopped, writing locked, or its device did not answer for an earlier
point (*not tried*): the old value is read again and compared with `before`; if it differs, or
already holds the new value, the point is not sent and logged with that reason; else it is logged
pending, written and read back as every write. Each log entry carries `group`, the set's number
(its start in milliseconds). A refused point does not end the set.

`GET /api/write-points` → `{group, running, stopping, rows: [{key, point, text, state, error?,
entry?}]}`, the running or last set; `state` is `waiting`, `writing`, `written`, `kept` (the device
answered and holds another value), `refused`, `not_sent` or `not_tried`. `POST
/api/write-points/stop` ends the set after the point being written → the same. While a set runs,
`/api/write`, `/api/write-many`, `/api/restore` and the AI's writes answer `409` *a change of
several points is under way*.

`GET /api/journal` → `{entries: [entry, standing, kept_other, original, original_text], standing}`.
`standing` marks writes not put back yet; `original` is what restoring writes, in registers, and
`original_text` the same in words.

`POST /api/restore` `{ids}` or `{all: true}` writes the old values of standing writes again, each
logged as a write with `restores` → `{results: [{id, entry}|{id, error}]}`. It stops at the first
that fails (an `error`, or an `entry` with `error`): the rest get `error` *not tried: an earlier put
back failed* and stay standing. Several are put back
as an undo, the run of writes begun last first: a run begun earlier holds the older value of a
register written over by several, so it is written last (a u32 at 2–3, a u16 at 3, the u32 again:
all put back, 2–3 hold what they held before the first). A standing write is tracked by its first
address: of writes over one another with different first addresses (a u32 at 2–3, then a u16 at
3), putting back only the older one leaves the newer standing with the value the older wrote as
its old value. Put such writes back all together, or the newest first.

`GET /api/journal.csv?offset=`, `GET /api/journal.xlsx?offset=`: the log; `offset` is the viewer's
time zone in minutes east of UTC. The last column, *Set*, is the `group` of a write made as part of
several points changed at once.

## Recording

`GET /api/recording` → `{series: [{device, point, label, unit, samples: [[ms, value]], total}],
interval, running}`. With `?after=ms` each series holds only its samples later than that time, for a
page that has the rest; `total` is how many the series holds in modbusio, so the page sees when its
own do not fit (emptied meanwhile, or the oldest dropped) and asks for all of them.

`POST /api/recording/add` `{key, point}`, `POST /api/recording/remove` `{key, point}` → the
recording. At most 50 points.

`POST /api/recording/start` `{interval}` (5, 10, 15, 30 or 60 s), `POST /api/recording/stop`,
`POST /api/recording/clear` → the recording.

`GET /api/recording.csv?offset=`, `GET /api/recording.xlsx?offset=`: one row per time.

## Bus analyser

Listens to an RS-485 trunk without sending (`docs/concept-analyser.md`). The port is opened to be
read only; modbusio's own requests to it are refused until the analyser stops.

`POST /api/analyser/start` `{port, baud?, frame?}` starts listening; without `baud` and `frame`
(`19200`, `8E1`) the settings are found by listening first, which takes up to half a minute. → the
state below. `409` while a search runs or the analyser listens already; `502` when nothing valid is
heard at any setting or the port cannot be opened.

`GET /api/analyser?frames=N&exchanges=M` → `{running, ended, port, settings, started_ms, elapsed_ms,
bus: {frames, damaged, bytes, broadcasts}, load, notes, units, exchanges, frames}`, or `{running: false}`
before the first start. `ended` says why listening ended: `stopped`, or the port's failure.
`notes` are the analysis in words, as the search's (`{code, …, text}`). `started_ms` is in milliseconds since 1970, `load` the share of time the trunk carried bytes (0 to 1).
`frames` and `exchanges` hold what came after the numbers given, at most 500 of the newest.

- `units`: `[{unit, requests, answers, no_answer, damaged, exceptions: {code: count}, writes,
  answer_only, answer_ms, cycle_ms, last_seen_ms}]`; `answer_ms` and `cycle_ms` are `{min, median,
  p95, max}` or `null`.
- `exchanges`: `[{number, at, unit, function, asked: {area, address, count, write}, outcome,
  answer_micros, request, answer}]`; `at` in microseconds since listening began, `request` and
  `answer` the frames in hex. `outcome.kind` is `registers` (with `values`), `bits`, `written`,
  `exception` (with `code`), `answered`, `malformed` (with `reason`), `damaged`, `no_answer`,
  `broadcast` or `answer_only`.
- `frames`: `[{number, at, role, bytes}]`, `role` `request`, `answer` or `damaged`.

`POST /api/analyser/stop` ends listening and gives the port back; what was heard stays.
`POST /api/analyser/clear` starts the counts and lists again while listening goes on.
`GET /api/analyser.pcapng` → the frames kept, for Wireshark (RTU as in the capture below); `409`
before the first start.

`POST /api/analyser/open` `{file_name, content_base64}` analyses a capture file (pcapng or pcap;
RTU frames of the user link types 147 to 162, other packets left out) as if heard → the state
above with `file: true`, `port` the file's name, `settings` and `load` unknown (`null`, 0),
`ended: "opened"`. `400` for another kind of file or one without RTU frames, `409` while the
analyser listens.

`GET /api/analyser/unit?unit=N` → `{unit, order, registers, points, answer_times}`: the registers
the master read or wrote at this unit, each `{area, reads, writes, changes, min, max, last_at,
reading}` with `reading` as a row of the explorer (`{address, value, hex, signed, text, pairs}`);
`order` the word order that makes floats plausible, or `null`; `points` the points of the profile
the site gives this unit on the analyser's port whose registers were all heard, `{name, group,
area, address, count, text}`; `answer_times` `[[at, micros]]`. `404` for a unit not heard.

`GET /api/analyser/register?unit=N&area=holding_register&address=A` → `{history: [[at, value]]}`:
the first value heard and each change, at most 500.

`GET /api/analyser.csv?table=units|exchanges|registers&offset=M` → that table as CSV (exchanges
when left out), times at the offset from UTC in minutes. `GET /api/analyser.xlsx?offset=M` → the
three tables as sheets of one Excel file.

## Capture for Wireshark

`GET /api/capture` → `{running, frames, kept}`. `POST /api/capture/start`, `POST
/api/capture/stop` → the same. `GET /api/capture.pcapng` → the last capture stopped; `409` before
the first.

## Own traffic

What modbusio itself sent and what came back, kept always (not only while a capture runs): the
last 2000 exchanges in memory, and counters since the last reset.

`GET /api/traffic?device=KEY&after=N` → `{counters: {requests, answers, exceptions, timeouts,
damaged}, kept, started_ms, exchanges}`. `answers` are valid answers; an exception counts as an exception
only; `damaged` are answers that came back wrong (CRC, wrong speed or parity). `exchanges`, oldest
first, each `{number, at_ms, device, unit, function, rtu, request, answer, answer_us, outcome,
cancelled_ms}`:
`request` and `answer` are the frames as hex (`""` when no answer came; Modbus TCP frames start
with the MBAP header, RTU frames end with the CRC), `answer_us` the time to the answer in
microseconds (`null` without one), `outcome` is `{kind: "answered"}`, `{kind: "exception", code}`,
`{kind: "timeout"}`, `{kind: "damaged"}`, `{kind: "failed", code}` (the link error's code) or
`{kind: "cancelled"}` (the request went out, then its caller gave up: page closed, search stopped,
a timeout around the link; `answer` is what had come back by then, usually nothing, and
`cancelled_ms` is when, in milliseconds since
1970, `null` for every other outcome; counted in `requests` only). Only
the device `KEY` (as `tcp:10.0.0.5:502/1`) and only what came after number `N` when given; the
counters count everything. `started_ms` is when the server started, in milliseconds since 1970: the numbers begin again
with a restart, so a page that sees it change drops what it holds and asks again without `after`.
`POST /api/traffic/reset` → the same, emptied: the list and the counters.
`GET /api/traffic.pcapng?device=KEY` → request and answer frames kept, for Wireshark (as the
capture below; a cancelled request is there without an answer); `409` when there are none.

## AI access

Copied from bacnetio (`docs/api.md`, *AI access*), adapted: modbusio's AI may also ask to write.
The concept is [concept-ai.md](concept-ai.md).

`GET /api/ai-access` → `{on, may_write, reading, calls, requests}`. `on` is the switch *AI access*,
off by default and kept in `ai-access.json` in the data folder; `may_write` the switch *AI may
write*, never kept: it ends when writing is locked and when modbusio restarts. `reading` is the call
under way (the latest if several), `null` while the AI does nothing; `calls` the calls of this
session, oldest first, the latest 500, each `{time, tool, device, result}`: `time` in seconds since
1970, `device` the key the call named or `null`, `result` `answered`, `error`, `refused`, `expired`
or `written`. `requests` are the writes the AI asks for, waiting for the user, each `{id, tool,
places, reason, read_ms, expires_ms}`: `places` each `{device, point, area, address, before,
before_text, written, text}` with the value read when the request appeared, `reason` the AI's own
words (at most 200 characters, not checked), the times in milliseconds since 1970; a request waits
60 seconds.

`POST /api/ai-access` `{on?, may_write?}` switches either → the same as `GET`. Switching AI access
off also ends *AI may write*. `may_write: true` is `409` while AI access is off or writing is
locked. Ending *AI may write* in any way refuses every request still waiting.

`POST /api/ai-requests/answer` `{id, allow}` answers a request: `allow: true` lets the tool write,
`false` refuses it (the AI hears *the user refused*). `409` for `allow: true` while writing is
locked or the AI may not write, `404` for a request that no longer waits (answered, expired, or its
call ended). The answer writes nothing itself: the tool that asked checks the permission and the
unlock again, reads the old value again (a changed value ends the request, nothing written) and
writes as `/api/write` and `/api/write-many` do; each value is logged with `by: "ai"` and
`reason` in the journal entry, which old entries do not have.

`POST /mcp` is the MCP endpoint (Model Context Protocol, JSON-RPC 2.0 over Streamable HTTP, protocol
versions `2025-06-18`, `2025-03-26`, `2024-11-05`), behind the same Host/Origin guard. Each answer
is one `application/json` body; a notification gets `202` with none. Methods: `initialize`,
`ping`, `tools/list`, `tools/call`. While AI access is off every tool call answers with
`isError: true` and how to switch it on. A tool's answer is one text: compact JSON, or with
`isError: true` the reason in words.

| Tool | Arguments | Through |
| --- | --- | --- |
| `status` | | version, site, what runs, unlock, `ai_may_write`, requests waiting |
| `search` | `kind` (`tcp`, `units`, `gateways`) and that kind's `subnet`, `addresses`, `port`, `line`, `from`, `to`, `gateways`, `timeout_ms`, `retries` | `/api/scan/*`, waits for the end (at most 2 minutes) |
| `devices` | | `/api/site` |
| `read_device` | `device`, `points?` | `/api/devices/read` |
| `explore_registers` | `device`, `area`, `start`, `count` | `/api/explore`; rows that read 0 with the next one 0 too come as ranges `zeros: [[first, last]]` |
| `map_device` | `device` | `/api/map`, waits for the end |
| `analyser_units` | `unit?` | `/api/analyser`, `/api/analyser/unit` |
| `analyser_register` | `unit`, `area`, `address` | `/api/analyser/register` |
| `notes` | | the notes of search, map and analyser |
| `profiles` | `id?` | `/api/profiles`, `/api/profiles/get` |
| `save_profile` | `profile` (as `POST /api/profiles` takes it) | `/api/profiles`; `origin` becomes `ai`; an id of a profile of another origin is refused |
| `use_profile` | `device`, `profile` (`""` takes it away), `name?` | `/api/devices/update` |
| `journal` | | `/api/journal`, the latest 100 |
| `write_point` | `device`, `point`, `value`, `reason` | `/api/write` after the user's *Allow* |
| `write_raw` | `device`, `area` (`holding_register`, `coil`), `address`, `values`, `type?`, `order?`, `reason` | `/api/write-many` after the user's *Allow* |
| `restore` | `ids` or `all`, `reason`; writes of one device only | `/api/restore` after the user's *Allow* |

An argument a tool does not name is refused. The writing tools are refused unless AI access and *AI
may write* are on and writing is unlocked, checked when the call comes and again right before each
write, after *Allow* and after the old value was read again; each shows a request (above) and waits
for the answer, at most 60 seconds. One call names one device: a `restore` of writes on several
devices is refused. A write the device refuses, or whose old value cannot be read, answers with
`isError: true`, `not written:` and the journal entries, and is `error` in `calls`.

## Exports

Every Excel file except a profile's takes its wording from the page: `heads`, a JSON object with
the reader's text for each English column head and sheet name, and `title`, a line that stands
above the heads (together at most 8192 bytes; `400` otherwise). Without them the heads are the
CSV's English ones. The column of the unit ID is headed `Unit ID`, the physical unit `Unit`.

`GET /api/devices.csv`: the site's devices. `GET /api/points.csv?key=`, `GET /api/points.xlsx?key=`:
a device's points, read now. `GET /api/site.xlsx`: the device list and a sheet per device with a
profile, each read now.

## New versions

`GET /api/update` → `{current, latest: {version, url} | null, newer}`: the newest release on GitHub,
read from the redirect of `…/releases/latest`; `502` without an answer. The page asks at most once a
day and only while *Look for new versions* is on; without that, modbusio never goes online.
