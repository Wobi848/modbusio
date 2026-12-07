# Concept: an AI that works with modbusio, and writes only when the user allows it

Status: **approved and built** (approved on 4 December 2026 with every recommendation of the last
section, the maintainer: "ok nach deinen empfehlungen"; built as step 11, `guardian/mcp-access`).
Step 11 of [concept-bacnetio-sync-2.md](concept-bacnetio-sync-2.md) (part E, decision 4). Copied and adapted
from bacnetio's `docs/concept-ai.md` and `src/mcp_bridge.rs`; where modbusio differs, the text says
so.

## Why

bacnetio has an MCP server since 1 December 2026: an AI program on the same computer can search,
read and diagnose through the functions the interface has. For modbusio the same is wanted, and
it helps most where modbusio is weakest without the vendor's list: guessing what a register
means (`concept-bacnetio-sync-2.md`, decision 4). An AI could do what the maintainer does on
site: explore a device, suggest types and word orders, map the ranges, draft a profile for the
maintainer to check.

**Changed by the maintainer on 4 December 2026:** "MCP soll alles machen können wenn der user das
freigibt". The AI may do everything, including writing to devices, when the user allows it. This
replaces *reading only* of part E and **differs from bacnetio**, whose AI reads only and has no
route to a write. Every rule of `concept-bacnetio-sync-2.md` section 3 (*Writing to plants*) and
of AGENTS.md (*Real plants*) stays binding for a write by the AI.

## Proposal

modbusio offers its functions as an **MCP server** (Model Context Protocol, the open standard AI
programs use for tools). The AI program the user already has (Claude Desktop, Claude Code, others)
connects to the modbusio that is running.

```
AI program (Claude Desktop, Claude Code …)
   │  MCP
   ▼
modbusio (running, 127.0.0.1)  ──  same functions as the interface  ──  Modbus  ──  plant
   ▲
   └── a request to write waits here, in the browser, for the user's *Allow*
```

modbusio holds no AI, no API key and no account. Nothing goes online from modbusio.

### Switching it on: two switches

**Settings → AI access**, both off by default (copied from bacnetio: the card, the connection help,
the list of calls; new: the second switch):

```
┌ AI access ───────────────────────────────────────────────┐
│ An AI program on this computer can read what modbusio     │
│ reads: devices, points, registers, the bus analyser,      │
│ the notes. What it reads goes to the AI's provider.       │
│ [ Allow AI access ]                                       │
│                                                           │
│ ☐ AI may write      (only while writing is unlocked)      │
│ Every write the AI asks for waits for your Allow here in  │
│ the page. Nothing is sent without it.                     │
│                                                           │
│ Connect your AI program:                                  │
│  Claude Code: claude mcp add modbusio -- modbusio mcp [Copy]│
│  Others:      modbusio mcp                         [Copy] │
│  Over HTTP:   http://127.0.0.1:<port>/mcp            [Copy] │
│ What the AI did: time · tool · device · result            │
└───────────────────────────────────────────────────────────┘
```

- **AI access** off: the endpoint refuses every call and says how to switch it on. On: stays on over
  restarts (a new file `ai-access.json` in the data folder, as in bacnetio); the status bar shows
  **AI access on**; while the AI reads, it says so (*AI: reading Heat meter 1 …*).
- **AI may write** is a second switch that needs the first. It is **not kept**: it ends with the
  session, that is when writing is locked again, when the session times out and when modbusio
  restarts, and it is off again next time. A user who wants the AI to write switches it on each
  session, after unlocking.
- Without the permission the writing tools are still listed (so the AI can say why it cannot), and
  each call is refused with the reason in words (*writing is not allowed: the user has not switched
  on "AI may write"*, or *writing is locked*).

### How the AI program connects

Copied from bacnetio (`src/mcp_bridge.rs`, unchanged apart from names and the port):

- **`modbusio mcp`**: a command the AI program starts (stdio). It opens no connection to a device
  itself: it forwards each JSON-RPC line to `POST /mcp` of the modbusio already running, and starts
  one without a window if none runs (with the start lock in the data folder, so two bridges do not
  start two). So there is still one modbusio holding the serial port and the one TCP connection a
  device may take, and the user sees in the interface what the AI did.
- **`http://127.0.0.1:<port>/mcp`**: the same over HTTP, behind the Host/Origin guard of the web
  API.

Modbusio differs: a serial line can be used by one process only, and many devices take one TCP
connection. That is a reason for the bridge to forward, never to open anything.

### Tools

Each goes through the same server function as the interface, so the same checks, limits, block
sizes learnt from exception 03, pauses on a serial line and the one-search-at-a-time rule apply.
Answers are compact JSON in English, with the interface's words for exceptions and states.

**Reading** (switch *AI access* only):

| Tool | What it gives | Through |
|---|---|---|
| `status` | version, open site, running jobs, whether writing is unlocked and the AI may write | `/api/info`, `/api/scan`, `/api/session` |
| `search` | starts a search with the given settings (TCP subnet, gateway units, serial line) and returns devices and notes; refused while another search runs | `/api/scan/*` |
| `devices` | the devices of the open site: wire, unit, identification, learnt limits, profile, state | `/api/site`, `/api/scan` |
| `read_device` | reads a device by its profile: points with value, unit, state | `/api/devices/read`, `/api/values` |
| `explore_registers` | reads one area from an address on, as *Registers* does (blocks, gaps, readings side by side, the plausible word order) | `/api/explore`, `/api/explore/again` |
| `map_device` | the ranges that answer, far apart or not, ranges only (part B) | the route of *Map the device* |
| `analyser_units`, `analyser_register` | the bus analyser's units and one register: who asks, who answers, values seen, notes | `/api/analyser`, `/api/analyser/unit`, `/api/analyser/register` |
| `notes` | the notes of a search, of reading, of the explorer and of the analyser, with the technical text | the notes of the pages |
| `profiles` | the profiles saved (to compare what the AI drafts) | `/api/profiles` |
| `journal` | *Changed by you*: every write, by whom, old value, new value, restored or not | `/api/journal` |

**Profiles** (with AI access alone: nothing goes to the plant; added on 7 December 2026, the
maintainer: "die ki soll gleich alles machen können"):

| Tool | What it does | Through |
|---|---|---|
| `save_profile` | saves a profile the AI drafted, checked as one saved in the page; `origin` becomes `ai`. It changes only a profile of origin `ai`: one the user made or imported is refused, the AI saves its own beside it | `/api/profiles` |
| `use_profile` | gives a device of the site a profile (or takes it away) and, if asked, a name; the page loads the site anew after it | `/api/devices/update` |

**Writing** (switch *AI may write*, session unlocked, and the user's *Allow* per request):

| Tool | What it asks for | Through |
|---|---|---|
| `write_point` | one point of a profile: device, point, value, **reason** | the route behind `/api/write` |
| `write_raw` | one or several registers or coils: device, area, address, type or raw values, **reason**; limits of the standard (`concept-bacnetio-sync-2.md` F.4: 123 registers, 1968 coils) | the same route, raw form |
| `restore` | put back one change or all, from *Changed by you*, **reason** | `/api/restore` |

There is no tool for the unlock, for the switches of this card, for deleting sites, profiles or
the log, or for broadcast writes (unit 0 is never offered, as in `concept.md` section 7). The AI
cannot unlock writing, and cannot switch on *AI may write*: the MCP endpoint has no route to them.

What the AI does with it is the AI's: "find the register that follows the room temperature",
"suggest type and word order for these four registers", "draft a profile of this heat meter".

## Writing to plants

The maintainer's decision, written as the proposal: **the AI may ask for any write the user could
do, and nothing is sent unless the user allows each one.** The rules:

1. **Two switches and the unlock.** The server refuses a writing tool unless *AI access* is on, *AI
   may write* is on, and the session is unlocked (`state.unlocked()`), all checked at the server on
   every call. The permission ends with the session: locking writing, switching AI access off and a
   restart all switch it off (modbusio's unlock has no timeout), and a request waiting for *Allow* is
   refused with them. These gates hold against an AI that speaks only MCP; a local program with
   shell access can call modbusio's local API as the user's browser can, as for any program the
   user runs.
2. **Each write is a request in the browser.** The AI's call returns only after the user answered,
   and meanwhile the page shows a request (a window of its own, with the status bar chip *AI asks
   to write*, and a note in a page that is not open on the right device):

   ```
   ┌ The AI asks to write ─────────────────────────────────────┐
   │ Device     Heat meter 1 · unit 12 · 10.0.0.21:502         │
   │ Place      Holding register 40 (point "Setpoint flow")    │
   │ Now        63.2 °C  (read just now, 09:14:02)             │
   │ New        65.0 °C                                        │
   │ Reason     "The meter's setpoint must be raised to test…"  │
   │ (the AI's words, not checked by modbusio)                 │
   │              [ Allow ]  [ Refuse ]       expires in 0:48  │
   └───────────────────────────────────────────────────────────┘
   ```

   *Allow* sends it. *Refuse* answers the AI *the user refused*. A request that is not answered
   expires (after 60 seconds; the AI hears *expired*) and is gone from the page. **No unattended
   writes**: with no browser open there is nobody to allow, so nothing is sent. Several raw values
   list every address with old and new value, as the confirmation of F.4 does. The confirmation is in
   the page, never a browser dialog.
3. **Old value read now, logged, read back.** The old value shown in the request is read when the
   request appears, and again before the write; if it changed meanwhile, the user sees it and must
   allow again. It goes into the log first (`write.rs`), the value is read back after the write, and a device
   that answers OK and keeps the old value is shown so. All as `concept.md` section 7.
4. **Changed by you, marked by AI.** Every write is a line in *Changed by you* with the old value,
   the new, the time and the mark **by AI** and the AI's reason; *Restore* works as for any line,
   one or all, also after a restart. A refused or expired request is a line in the log of the AI's
   calls (*What the AI did*), not in *Changed by you*, since nothing was changed. The leaving check
   lists changes by the AI with the others. The CSV and Excel export carry the mark in a new
   column, after the existing ones.
5. **The server checks everything again.** Never trusting the page or the AI: limits of the standard
   (123 registers, 1968 coils, the area writable, the address inside 0 to 65535), a point the
   profile marks writable or, for raw writes, a register the device did not refuse to read, a
   device that is in the site, the unlock, the permission and a request that was allowed (a one-time
   token the page sends with *Allow*, bound to this device, place and value). A changed value
   needs a new request. Nothing writes from the MCP endpoint by itself: the endpoint only creates a
   request and waits.
6. **Raw writes need the same extra step as in the explorer**: the request names area and address
   (`concept.md` section 7). The AI may write a point of a profile or a raw register, never more
   than the interface offers.
7. **Tests only against the simulators.** `tests/mcp.rs` proves, with a simulator that counts what
   it receives: without *AI may write* nothing is sent; without the unlock nothing is sent;
   without *Allow* (refused, expired, no browser) nothing is sent; with all three the value is
   written, read back, logged *by AI* and restorable; above the limits and in a gap it is
   refused. Never against a real device (AGENTS.md).

## Traffic on the plant

`search`, `read_device`, `explore_registers`, `map_device` send read requests, as the same buttons
do, with the same timeouts, retries and pauses, and on a serial line the pause after each round.
Another search or exploration while one runs is refused as in the interface. An AI that loops
should not hammer a slow trunk: the tools take the same one-at-a-time queue as the interface,
and `explore_registers` refuses more than the blocks one *Explore* reads. *Never search a real RTU
trunk while another master is active* (AGENTS.md): the analyser tools only listen; a `search` on
a serial line says in its answer that it sends, and `status` says whether the analyser is listening on
that port, since both cannot use it. Every call goes into the list *What the AI did* (time, tool,
device, result: answered, refused, expired), kept for the session (500 latest, as in bacnetio).

## Data leaving the computer

modbusio sends nothing anywhere. What the AI program reads, it sends to its provider; the text at
the switch says so. This includes site names and addresses of devices read. On a site whose data
must stay there, the user leaves *AI access* off. Writing through an AI means the AI's provider
also sees which values were written.

## Functions and where they live

Nothing moves. New: *Settings → AI access* (switches, connection help, what the AI did), the
status bar chips, the request window with *Allow* and *Refuse*, the column *by AI* in *Changed by
you* and the leaving check, `modbusio mcp`, `/mcp`. Each enters `docs/concept.md` section 3.2 with
its test when built:

| Function | Where | Test |
|---|---|---|
| MCP endpoint (`initialize`, `tools/list`, `tools/call`), off by default | `/mcp` | `tests/mcp.rs` |
| Reading tools against the simulators | `/mcp` | `tests/mcp.rs` |
| Stdio bridge to the running modbusio | `modbusio mcp` | `tests/mcp_bridge.rs` |
| Switches *AI access*, *AI may write*, kept or not kept | *Settings → AI access* | `tests/mcp.rs`, `tests/web/ai-access.test.js`, `ui/26-ai-access` |
| The list *What the AI did* | *Settings → AI access* | `tests/mcp.rs`, `ui/26-ai-access` |
| Writing refused without the permission, without unlock, without *Allow* | `/mcp` | `tests/mcp.rs` |
| A request with old value, new value and reason; *Allow*, *Refuse*, expiry | page | `tests/mcp.rs`, `tests/web/ai-access.test.js`, `ui/26-ai-access` |
| A change by the AI marked *by AI*, restorable, in the leaving check | *Changed by you* | `tests/mcp.rs`, `ui/26-ai-access` |

## Compatibility

- New files: `ai-access.json` in the data folder (only the first switch). Sites, profiles, the
  write log and recordings keep loading; a log line gets an optional field *by* and *reason*, old
  lines have none and are shown as before. The journal's CSV and Excel get two columns at the end, *By* and *Reason*.
- `docs/api.md`: `/mcp`, `GET` and `POST /api/ai-access`, the requests to answer (`GET
  /api/ai-requests`, `POST /api/ai-requests/answer`). `tests/docs.rs` demands them.
- Not on Android for now (no AI program on the phone talks to a local MCP server): `/api/info`
  says `ai_access: false` there and the card is not shown.
- `CHANGELOG.md`: Added, *AI access*, including that writing by the AI needs a second switch, the
  unlock and the user's *Allow* for each write. `docs/manual.md`: a point *AI access* in *The interface*.
- Texts in every language (`web/lang/`, skill `new-text`).

## As built

Where the build differs from the text above:

- The requests waiting for *Allow* come with `GET /api/ai-access` (field `requests`), which the
  page polls anyway; there is no separate `GET /api/ai-requests`. `POST /api/ai-requests/answer`
  answers them.
- modbusio's unlock has no timeout of its own: the session, and with it *AI may write*, ends when
  writing is locked, when AI access is switched off, and when modbusio restarts.
- The request window opens on every page as soon as the page sees it (within a second), with the
  status bar chip *AI asks to write*; there is no extra note in the pages.
- The browser test is `tests/ui/26-ai-access.test.mjs` (`ui/20` was taken meanwhile).
- The permission and the unlock are checked again right before each write, after the old value was
  read the second time: a lock during that read writes nothing.
- A write the device refuses, or whose old value cannot be read, is a failure to the AI (with the
  journal entries) and *failed* in *What the AI did*; a restore stops at the first such write.
- A `restore` by the AI names writes of one device (decision 4); writes on several devices are
  refused with a note to name the ids of one device.

## Order of building

Each step leaves everything working; waits for approval.

1. `/mcp` over HTTP, off by default, with `status` and `devices`; `tests/mcp.rs` calls it as a
   client would.
2. The other reading tools, each with a test against the simulators; `GET`/`POST /api/ai-access`.
3. *Settings → AI access* (first switch, connection help, what the AI did), status bar chip;
   `ui/20-ai-access`.
4. `modbusio mcp` (the bridge, copied from bacnetio's `mcp_bridge.rs`, `tests/mcp_bridge.rs`).
5. Writing: the second switch, the request in the page, `write_point`, `write_raw`, `restore`; the
   server's checks; *by AI* in *Changed by you* and in the leaving check; the proofs of rule 7.
   Built after the reading steps have been used once, and after `concept-bacnetio-sync-2.md` F.4
   (raw writes), since `write_raw` is built on it.
6. A hand test with Claude Code against the simulators; README and manual.

## Decisions (4 December 2026: each as recommended)

1. **May the AI write at all?** The maintainer said yes, when the user allows it. *Recommendation:*
   as written above: two switches, the unlock, *Allow* per write, nothing unattended.
2. **Does *AI may write* stay on after a restart?** *Recommendation:* no, it ends with the session
   (lock, AI access off, restart), as the unlock does.
3. **How long does a request wait?** *Recommendation:* 60 seconds, then *expired*; the AI may ask
   again. Longer risks that the user allows what the AI has forgotten.
4. **May one *Allow* cover several writes** (a list of values the AI asks for at once, for
   example a profile's setpoints)? *Recommendation:* only one request of one device and one tool
   call, listing each address with old and new value, up to the standard's limits; never "allow all
   for ten minutes".
5. **Raw writes by the AI**: also allowed, or only points the profile marks writable?
   *Recommendation:* both, since the AI is most useful in the explorer, but a raw write shows area
   and address in words and the user needs to read it; start with points only if the maintainer
   wants a cautious first release.
6. **Should *AI may write* be asked per device** (a list of devices the AI may write to)?
   *Recommendation:* no; the request already names the device and the user answers it; a list
   adds a setting nobody will keep true.
7. **The reason of the AI**: shown and logged as the AI's own words, marked as not checked?
   *Recommendation:* yes, up to 200 characters.
8. **The name in the interface**: *AI access* (*KI-Zugriff*), the second switch *AI may write*
   (*KI darf schreiben*). *Recommendation:* yes, as in bacnetio.
9. **Android**: leave out for now. *Recommendation:* leave out.
10. **A library or own code for MCP**: the part needed is small (three JSON-RPC methods).
    *Recommendation:* own code on axum, copied from bacnetio, no new dependency.
11. **The port in the connection help**: the one modbusio runs on, read from `/api/info`, not
    written into the text. *Recommendation:* yes.
