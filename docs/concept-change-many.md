# Concept: change several points at once

Status: **built** on 7 December 2026, steps 0 to 7: 0 to 3 and 4a (the watch list) on branches
`watch-change` and `change-many`, 4 to 7 on `change-many-points`. **Approved** on 7 December 2026
with every recommendation of section 8 (the maintainer: "ok nach deinen empfehlungen"), together
with the watch list as a third place to choose from (section 3a). Proposed on 5 December 2026,
branch `guardian/change-many-concept`.

Built otherwise than proposed: while the form is open, the details of *N chosen* step aside (below
1200 px they would lie over the form); a set still running when the page opens again shows in the
watch list, since the page no longer knows where it was started; the AI's writes are refused
before the user is asked, not only when sent. The README's pictures stay as they are; they are
taken anew before a release (`tests/ui/screenshots.mjs`).

Mockup: [mockup/change-many.html](mockup/change-many.html) (static data, nothing talks to a device).

Follows decision 2 of [concept-bacnetio-sync.md](concept-bacnetio-sync.md) (*change many* gets a
concept of its own before anything is built: it writes) and A.3 of
[concept-bacnetio-sync-2.md](concept-bacnetio-sync-2.md) (F2 *Change value …* for the chosen rows).

## 1. Why

- bacnetio has it built (`web/change-many.js`, `web/change-many-actions.js`, as of `df0a324`):
  several points chosen in the list, *Change selected …*, one value for all, one more question,
  then one write after the other with a result per row and *Stop*. modbusio has the selection
  (`web/selection.js`, the context menu, F2) but F2 on several points does nothing today
  (`web/change-value.js`: one writable point only).
- The work it saves on a plant: the same set point on ten room controllers of one profile, the
  night set-back of all zones, the comfort set points of one floor. Today that is ten devices
  opened and ten single writes, each with its own question.
- Raw several-at-once exists (F.4, `POST /api/write-many`, `write::journaled_many`): registers next
  to one another of **one** device in **one** request. This concept is about **profile points**,
  possibly far apart and on several devices, each a request of its own.

## 2. What bacnetio does, and what changes for Modbus

| bacnetio | modbusio |
| --- | --- |
| Points of the open device only | Points of the open device, **or one point on several devices** of the site with the same profile |
| One property (value, release, out of service, limits, description) | The value only: Modbus has no priority, no release, no properties |
| One value for all | One value for all, **or a value per point** |
| The page sends one `POST …/write` per point; *Stop* in the page | One run at the server, `POST /api/write-points`; *Stop* at the server; the server enforces the limits |
| Old value as the list last read it | **Old value read just now**, for the confirmation, and read again and logged right before each write |
| Each write held at its priority; *Release* | Each write a line in *Changed by you*, **the set put back as one** |
| At most 200 points | At most 100 points (section 8, question 2) |

## 3. Proposal: what the user sees

**1. Choose.** In a device's points: Click, Ctrl+click, Shift+click, Ctrl+A, as today. Or in the
device list: several devices chosen.

Or in the *Watch list* (section 3a).

**2. Open.** *Change selected …* in the details of *N chosen* (next to *Watch*, *Record*, *Copy
rows*), in the context menu (it replaces *Change value …* while several rows are chosen, as in
bacnetio) and on F2. With several devices chosen the details and the context menu offer *Change a
point on these devices …*: only devices of **one profile** take part (the profile of the first
chosen; devices of another profile or none are named as left out), and a field offers the points
that profile marks writable. Disabled, with the reason in the hint, when nothing chosen is writable
or more than 100 rows are chosen.

**3. Fill in.** The form takes the place of the list (as in bacnetio), the details stay:

```
Change 10 points                                         profile «Room controller RC200»
New value for all [ 22,0 ] °C      ( ) a value per point
Device               Point               Now       New       Note
RC-01 Office 1.01    Comfort set point   21,0 °C   22,0 °C
RC-02 Office 1.02    Comfort set point   21,5 °C   22,0 °C
RC-07 Meeting 1.07   Comfort set point   22,0 °C   –         already holds it: left out
RC-09 Store 1.09     Comfort set point   –         –         not writable in its profile
[ Check values ]  [ Cancel ]
```

- *New value for all* is offered when every chosen point has the same unit and type; otherwise the
  form opens with *a value per point*: the *New* column becomes a field per row, filled with the
  value now.
- Typed in the point's unit, decimal comma or point, or a state word (`Auto`, `Off`) where the
  point has states; on and off for coils.
- *Now* is what the list last read; *Check values* asks the server, which checks each row and
  **reads each old value now**. Rows that cannot be written are greyed with the reason and left out;
  rows that hold the new value already are left out (*already holds it*).

**4. Confirm.** Behind the session unlock: while writing is locked, *Check values* shows the unlock
question first, as for every write, and the confirmation only after it. In the page, never a
browser dialog:

```
Write 8 points on 8 devices?
modbusio reads each old value once more and logs it before writing, reads back after,
and keeps the set in «Changed by you», to put back as one.
The devices are on a serial line (behind 10.0.4.20): modbusio does not know whether another
master is active on it.
Device            Point               Old (read 14:32:05)   New
RC-01 Office 1.01 Comfort set point   21,0 °C               22,0 °C
…
[ Write 8 points ]  [ Back ]
```

**5. Write.** One point after the other, in the order of the table. Each row shows a pulsing dot
while written, then its result. The head says *4 of 8 written*; the status bar too. *Stop* says
*Stopping after the point being written …* and is disabled until it has.

**6. Result.** Per row: *written 21,0 → 22,0 °C* (green), *device kept 21,0 °C* (warn: it answered
OK and holds the old value), *refused: exception 02 …* (err), *no answer* (err), *not sent* (with
why). Below: *7 written, 1 refused, 0 not sent* and **Put back the set (7)** and *Close*.

**7. Changed by you.** The lines of one set stand together under a head *Set of 7 points, 14:32*
with *Put back the set*; each line keeps its own *Put back*. Putting back the set asks once,
listing each device and point with the value it gets back.

## 3a. The watch list

The maintainer, trying a real IO module: "am besten direkt von der watchlist editierbar machen??
evtl noch multiselect multi change??". The watch list shows points of several devices; until now
each row could only be opened (*Open*) or removed.

- **One point, in its row.** A writable point has *Change …* in its row (beside *Open* and
  *Remove*). It opens the same question as in the point's details, below the row: unlock if
  locked, the value with what the point takes, *Next*, the confirmation, *Write*. The server's
  `POST /api/write` checks, reads the old value, logs and reads back as for every single write.
  A point the profile does not mark writable has no *Change …*. So that the row knows, `POST
  /api/values` gives each point's `writable`, `area`, `type`, `states`, `min` and `max` besides its
  `unit` and `reading` (added fields; the old ones stay).
- **Several points.** The rows are chosen as in every list (click on the tick box, Ctrl+click,
  Shift+click, Ctrl+A); *Change selected …* opens the form of section 3 with the chosen points.
  They are usually of different devices, units and types, so the form opens with *a value per
  point*; *a value for all* is offered when all share unit and type. From there everything is as
  in sections 3 and 4.

## 4. Writing to plants

The rules of every write (`concept.md` section 7, AGENTS.md *Real plants*), for each point of the
set:

- **Unlock checked by the server.** `POST /api/write-points` is refused with `409` while writing is
  locked, `check: true` included: checking leads straight to the confirmation, so the page asks to
  unlock before it checks, and the confirmation follows.
- **Confirmation in the page** listing every device and point with its old value read just now and
  its new value, and the count on the button.
- **Old value read and logged first**, per point, right before its write (the value of the
  confirmation may be minutes old by then): the entry is logged `pending`, then sent. Without the
  old value that point is not written (logged with the error) and the run goes on.
- **Old value compared with the confirmed one**, per point, in `journaled_many`'s `go_on` (as the
  AI's writes do, `concept-ai.md` section 5 point 3, `CHANGED` in `src/server/mcp_writes.rs`): if
  the value read right before sending differs from the one the confirmation showed, the point is
  not sent (*not sent: value changed since the confirmation*) and the run goes on with the next.
  Test: `tests/write_points.rs`, `a_value_changed_since_the_confirmation_is_not_sent` (the
  simulator's register changed between check and run).
- **Already holding the new value** when read right before sending (another master or an earlier
  set wrote it): not sent either (*not sent: already holds it*), also in `go_on`. So the same set
  sent twice writes nothing the second time. Test:
  `tests/write_points.rs`, `a_set_sent_twice_writes_nothing_the_second_time`.
- **Read back** after each write; a device that answers OK and keeps the old value is shown so.
- **Put back the set**: `POST /api/restore {ids}` with the set's standing lines, as *put back all*
  does today: newest first, **stops at the first failure**, the rest *not tried* and still
  standing. Lines of the set put back alone, or written over later, are left as the journal has them.
- **Refused at the server, nothing sent** (`400` naming the row, `409` where marked):
  - more than 100 points in one set; an empty set; the same point twice;
  - a device not on the site; unit 0 (the broadcast);
  - a point not in the device's profile, not marked writable (`409`), with a scale register, of a
    type not written as a value;
  - a value the point does not take: not a number or state word, outside the point's min … max;
  - locked (`409`); another set still running (`409`).
  The page offers only rows that passed the check; one refused row refuses the whole request, so
  what was confirmed is what is written.
- **During the run** the server checks, before each point, that writing is still unlocked, and once
  more after its old value is read (the existing check of `journaled_many`).
  - **Locked midway**: the point being written ends and is logged; the next and the rest are not
  sent (*not sent: writing was locked*), as locking during *put back all* does today
  (`tests/audit_write.rs`, `locking_while_putting_all_back_stops_the_writes_not_sent_yet`).
  - **Stop**: the same, with *not sent: stopped*.
  - **Journal for points not sent**: a point whose old value was read and then refused in
  `go_on` (changed, already holds it, locked between the read and the send) gets a journal line
  with the reason as its error, as `journaled_many` logs a refusal today: the log shows what was
  read from the device. A point whose old value could not be read (no answer, an exception) gets a
  journal line with the error, as `journaled_many` logs a failed read today. Points never touched
  (locked or stopped before their turn, the rest of a device that did not answer: *not tried*) get
  a result row only, no journal line: nothing was read or sent (question 9).
  - **A refusal** (an exception, also 06 *busy* from a gateway's unit) is that point's result; the
  run goes on with the next point. A busy answer to the read of the old value is asked once more
  after 100 ms, as every read; a busy answer to the write is not repeated.
  - **No answer** from a device: its other points of the set are not tried (*not tried: the device
  did not answer*), so a dead unit on a serial line does not cost a timeout per point; the run goes
  on with the other devices. Where the write got no answer, the read back decides as today: a
  point holding the new value has taken it and stands.
  - **One connection per line.** The run sends through modbusio's existing links
  (`src/links.rs`: one connection per line, one request at a time), shared with watching,
  recording and the list's reading; it never opens a second connection. Their requests take turns
  with the run's; the run adds no pause of its own.
  - **Foreign master.** Writing does not check whether another master is active on an RTU line
  (direct, RTU over TCP, or units behind a gateway); it cannot know. The confirmation says so
  when devices on a serial line are in the set (section 3, step 4). Searching a trunk keeps its
  own check.
- **The page closed or lost** while the run goes on: the run ends at the server as it began (as
  *put back all* and *Map the device* do); the page shows it again when opened, with *Stop*.
- **Leaving check**: while a set runs, *leave* asks *A change of 8 points is under way* with
  *Stop and leave* and *Stay*. After, the set's standing lines count among what was changed and not
  put back, as every write.
- **The AI's access**: none in the first round. The MCP gets no tool for a set; `write_point` stays
  one point per request with the user's permission. While a set runs, an AI write request is
  answered *a change of several points is under way* (`409`), so the journal does not interleave.
  After the run, the set's lines can be put back by the AI's `restore` one device per request, as
  any line.
- **Other writes while a set runs** are refused with `409` (*a change of several points is under
  way*), so the journal does not interleave and nothing writes the set's points under it: single
  writes from the page (`POST /api/write`, the details), raw writes (`POST /api/write-many`,
  F.4), put back (`POST /api/restore`, one line or all), and the AI's `write_point`, `write_raw`
  and `restore`. Reading, watching and recording go on.

## 5. Functions and where they live

New functions; nothing moves. Rows for `docs/concept.md` section 3.2 when built.

| Function | Where | Test |
| --- | --- | --- |
| *Change selected …* for several chosen writable points; F2; context menu | `web/chosen-detail.js`, `web/change-value.js`, `web/context-actions.js`, `web/keys.js` | `tests/web/change-many.test.js` (what is offered when), `ui/31-change-many` |
| *Change a point on these devices …* with several devices chosen; one profile, its writable points | `web/chosen-detail.js`, new `web/change-many.js` | `tests/web/change-many.test.js` (same profile only, left-out devices named) |
| The form: value for all or per point, unit shown, decimal comma | new `web/change-many.js` (copied from bacnetio, adapted) | `tests/web/change-many.test.js`, `ui/31-change-many` |
| Check: each row checked, the old value read now, left-out rows with their reason | `src/server/write_points.rs` (`check: true`) | `tests/write_points.rs`: nothing written in check, limits, not writable, scale register, unit 0, duplicate, over 100 |
| Confirmation with old and new per row; unlock first; the serial-line warning | `web/change-many.js` | `ui/31-change-many` |
| The run: one point after the other, each read, logged pending, written, read back; `group` on each line | `src/server/write_points.rs`, `src/write.rs` (`Entry.group`) | `tests/write_points.rs` against `simulated_gateway` units of one profile |
| Progress, *Stop*, the result per row | `GET /api/write-points`, `POST /api/write-points/stop`, new `web/change-many-actions.js` | `tests/write_points.rs` (stop ends after the point in flight), `ui/31-change-many` |
| Old value changed since the confirmation, or already the new value: not sent, a journal line with the reason | `src/server/write_points.rs` (`go_on`) | `tests/write_points.rs` (`a_value_changed_since_the_confirmation_is_not_sent`, `a_set_sent_twice_writes_nothing_the_second_time`) |
| Locked midway: the rest not sent | `src/server/write_points.rs` | `tests/audit_write.rs` (new case beside the put-back one) |
| No answer: the device's other points not tried; busy is a refusal of that point | `src/server/write_points.rs` | `tests/audit_write.rs` with a silent and a busy unit |
| A set running: single and raw writes, restores, the AI's writes and restores refused | `src/server/writing.rs`, `src/server/mcp_writes.rs` | `tests/write_points.rs`, `tests/mcp.rs` |
| *Changed by you*: a set's lines together, *Put back the set* | `web/` journal view | `tests/web/change-many.test.js` (grouping), `ui/31-change-many` |
| Leaving while a set runs | `web/leave.js` | `ui/31-change-many` |
| Texts in every language (`many.*`, next to `write.*`) | `web/lang/*.js` | the language test |

## 6. Compatibility

- **Journal**: each point stays a line of its own. A new optional field `group` on the lines of a
  set: a number of the run's own, its start time in milliseconds, given when the run starts (not a
  line's id: ids are given by `log_new` when a line is logged, and the set's first point may be
  refused or never sent). It stays unique across restarts, since the journal is loaded from its
  file; old lines and files without it load as today, and a
  modbusio before this one reads files with it (unknown fields are ignored). The CSV and Excel of the
  log get a column *Set* at the end.
- **API**: new routes `POST /api/write-points` (`{writes: [{key, point, value}], check?}`),
  `GET /api/write-points` (the run: `{group, running, stopping, rows: [{key, point, state, entry?,
  error?}]}`), `POST /api/write-points/stop`; described in `docs/api.md` (`tests/docs.rs`).
  `/api/write`, `/api/write-many` and `/api/restore` keep their fields; they gain the `409` while a
  set runs. Put back the set uses `/api/restore {ids}` unchanged.
- **MCP**: no new tool; `write_point`, `write_raw` and `restore` gain the refusal while a set runs.
- **CHANGELOG**: *Change several points at once*, in a device or one point on several devices; the
  log's new column *Set*; single writes wait while a set runs.

## 7. Order of building

| Step | What | Files | Leaves working |
| --- | --- | --- | --- |
| 0 | One point changed in its watch list row; `/api/values` gives what the row needs | `web/pages.js`, `web/asking.js`, `web/actions.js`, `src/server/devices.rs` | everything; single writes only |
| 1 | `Entry.group`, the log's column *Set* | `src/write.rs`, journal export | everything; nothing sets it yet |
| 2 | `POST /api/write-points` with `check` only: the checks and the old values read | `src/server/write_points.rs`, `docs/api.md` | nothing writes yet |
| 3 | The run, progress, *Stop*, lock midway, no answer, the refusals while running | same, `src/server/writing.rs`, `src/server/mcp_writes.rs`, tests | usable by the API |
| 4 | The form, confirmation, run and result in the points of one device; F2, context menu, details | `web/change-many*.js`, `web/chosen-detail.js`, `web/change-value.js`, texts | the feature for one device |
| 4a | The same from the watch list: rows chosen, *Change selected …*, a value per point | `web/pages.js`, `web/change-many.js` | the feature across the watch list |
| 5 | One point on several devices from the device list | `web/chosen-detail.js`, `web/change-many.js` | the feature across devices |
| 6 | *Changed by you* grouped, *Put back the set*; leaving check | journal view, `web/leave.js` | complete |
| 7 | Manual, README Usage, screenshots | `docs/manual.md`, `README.md` | |

## 8. Decided

Every recommendation below was taken on 7 December 2026.

1. **After a refused point, go on or stop?** *Recommendation:* go on with the next point (the
   points are independent, each result is shown and each line can be put back), but skip the
   remaining points of a device that did not answer. Putting back stays *stop at the first failure*.
2. **How many points at most in one set?** *Recommendation:* 100. Each point is three exchanges
   (old value, write, read back); at 9600 baud on a serial line that is about half a minute for 100.
   bacnetio allows 200, read from its live-value limit.
3. **One point on several devices: only devices of the same profile?** *Recommendation:* yes in the
   first round, not the points several profiles share by name; the profile is what makes *Comfort
   set point* the same thing on each device. Other devices among the chosen are named as left out.
4. **Rows already holding the new value: left out or written?** *Recommendation:* left out and shown
   so; writing them adds lines to the log that change nothing.
5. **The page closed during a run: the run goes on?** *Recommendation:* yes, as *put back all* and
   *Map the device*; it is shown with *Stop* when the page opens again.
6. **The AI and sets.** *Recommendation:* no tool in the first round; refused while a set runs. A
   tool later only with a concept of its own and the same per-point permission.
7. **Single writes while a set runs: refused?** *Recommendation:* yes (`409` with the reason), so
   the log of a set is not interleaved with other writes; reading, watching and recording go on.
8. **The old value changed between confirmation and sending: skip the point or ask again?**
   *Recommendation:* skip it (*not sent: value changed since the confirmation*) and go on; the
   result lists it, and the user can start a new set for it. Asking again in the middle of a run
   leaves the run waiting on a person; the AI's request asks again because it is one point.
9. **Points not sent: a journal line or only a result row?** *Recommendation:* a journal line with
   the reason where the old value was read (refused in `go_on`), as `journaled_many` does today;
   only a result row where nothing was read or sent (locked or stopped before their turn, the
   rest of a device that did not answer). A failed read of the old value is a journal line with the
   error. The journal stays a record of what was exchanged with devices.
