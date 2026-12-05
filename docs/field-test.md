# Field test checklist

What the maintainer checks on real plants before a release, because the simulators cannot show it.
Run each test side by side with Modbus Poll or QModMaster and note the result here. Before a
release, every row needs a result.

Reading is safe. **Rows marked WRITES change a device**: do them only on a point you may change, and
put the value back before you leave (*Changed by you*, *Put back*). Never search a serial line while
another master is active on it.

## 1. A Modbus TCP device

| Check | Expected | Result |
| --- | --- | --- |
| Search the plant's subnet on port 502 (behind a VPN: enter the subnet) | The device is found with its unit; a note says why when it is not | |
| *Ask who it is* and *Report server ID* | Vendor, product and version as the vendor's tool shows them, or a clear sentence that the device refuses | |
| Read its points with a profile (or import the vendor's register list) | Values and units as Modbus Poll shows them; float word order and scaling right | |
| *Other word orders* in a point's details | The reading that matches Modbus Poll is among them | |
| *Registers*: explore the first 100 addresses of each area | The same addresses answer as in Modbus Poll; an exception 02 is shown as "does not exist" | |
| *Map the device* | The ranges found match the vendor's list; *Stop* keeps what was found | |
| *Test connection* | The connect time and one read, each in words | |
| Live reading, *Read every* 1 s | The values follow the plant; no timeouts in *Own traffic* | |
| A device that takes one connection only (Modbus Poll open) | The note names the cause; after closing Modbus Poll it reads | |

## 2. A TCP gateway with units behind it

| Check | Expected | Result |
| --- | --- | --- |
| Search the units behind the gateway, 1 to 32 | Every unit that answers is listed, the others are named as without answer | |
| A unit that does not exist | The gateway's exception 0A or 0B is explained as no path or no answer, not as an error of the device | |
| Several units read one after the other | Complete, without timeouts; slower units still read with a longer timeout under *Slow devices* | |
| Compare the unit IDs and values with Modbus Poll or QModMaster | The same | |

## 3. An RTU line over a USB RS-485 adapter

Listening sends nothing. **Searching, finding speed and frame and reading send**: never on a line
while another master is active.

| Check | Expected | Result |
| --- | --- | --- |
| *Search settings → Serial line*: the port list | The adapter first, with its name; on Linux the user is in the group `dialout` | |
| The warning about another master | Shown before a search, always | |
| *Listen first* on a line with a master | The master and its settings are named; nothing is sent | |
| *Find speed and frame* | Speed and parity as the line's devices use them | |
| Search with the right settings | Every device of the line is found | |
| Wrong speed or parity, A and B swapped | A sentence names the likely cause; no value is invented | |
| Read a device's points | Same values as QModMaster, without CRC errors in *Own traffic* | |
| *Find devices at other settings* (the line's master stopped) | A device set to another speed or parity is found and named | |

## 4. An adapter that needs RTS direction control

Every row here **sends**: only on a line without another master.

| Check | Expected | Result |
| --- | --- | --- |
| Without *Direction by RTS* on such an adapter | Nothing answers, and the note says so | |
| Turn *Direction by RTS* on, search again | The devices answer | |
| First bytes of answers lost | Raising *Delay after sending* fixes it; note the values that worked | |
| A port without an RTS line | Refused with a message; the switch is off there | |

## 5. RTU over TCP

| Check | Expected | Result |
| --- | --- | --- |
| A serial server in transparent mode, `scan --gateway <address>:<port> --rtu` and the same in the search settings | Units found as on a direct line | |
| Read a device's points | Same values as on the line itself, without CRC errors | |

## 6. The Windows build

| Check | Expected | Result |
| --- | --- | --- |
| Start `modbusio-windows-x86_64.exe` | A window of its own opens (Edge or Chrome), no address bar | |
| Without Edge or Chrome | The default browser opens and the console says so | |
| The data folder | Write log, profiles and sites are in the user's local application data; a second start opens the running one | |
| The Windows firewall at the first start | modbusio works without administrator rights | |
| A serial port (COM3) | Listed, searchable as on Linux | |

## 7. Android (Modbus TCP only)

| Check | Expected | Result |
| --- | --- | --- |
| Install the APK from the release | Installs once installing from this source is allowed | |
| Search a subnet and read a device | As on the computer | |
| The back key | Closes one layer per press, then goes back, then asks whether to leave | |
| Serial line | Not offered | |

## 8. An AI program over MCP

| Check | Expected | Result |
| --- | --- | --- |
| *Settings → AI access* off | `modbusio mcp` and the program's calls are refused with a reason | |
| AI access on, `claude mcp add modbusio -- modbusio mcp` | The program lists the devices and reads points | |
| WRITES: the program asks to write | modbusio asks for a decision; nothing is written before the OK | |
| WRITES: allow it once, on a point you may change | The old value is read and logged first, the write is in *Changed by you*; a second write asks again | |
| Put back what was written | The value is as before | |

## 9. The update check

| Check | Expected | Result |
| --- | --- | --- |
| With internet, with a newer release out | A link to it in the navigation pane | |
| Without internet | Nothing is shown, no error | |
| *Settings → About*: switch the check off | modbusio does not go online | |

## 10. Writing on a real device

**WRITES.** Only on a point the maintainer may change; note which one.

| Check | Expected | Result |
| --- | --- | --- |
| Change a value without the session unlock | Refused: the unlock comes first | |
| Unlock, change the value | A confirmation, the old value read and logged, the new value read back | |
| *Put back* | The old value is in the device again; *Changed by you* is empty | |
| Leave the site with a value not put back | modbusio asks and lists what was changed | |
