<img src="web/icon.svg" alt="" width="96" align="right">

# modbusio

A Modbus browser for service and commissioning. It finds devices on a network, behind a gateway or
on an RS-485 line, shows their registers as named values with units, and says in plain words why
when something fails. bacnetio's sibling for Modbus.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/points-dark.png">
  <img src="docs/screenshots/points-light.png" alt="A heat meter's points grouped by topic with values and units, the chosen point's value and how it is read beside the list">
</picture>

## Download

Get the latest [release](https://github.com/Wobi848/modbusio/releases/latest):

| System  | File                          |
|---------|-------------------------------|
| Windows | `modbusio-windows-x86_64.exe` |
| Linux   | `modbusio-linux-x86_64`       |
| Android | `modbusio-android.apk`        |

Nothing to install. Start the program and its window opens. On Android, allow installing from this
source once.

## First steps

1. **Start modbusio.** It opens in a window of its own (Microsoft Edge or Chrome on Windows, Chrome
   or Chromium on Linux), else in your default browser. `--tab` opens a tab instead, `--no-browser`
   opens nothing.
2. **Search.** Open *Search settings* in the site card and choose where: a network (TCP, port
   502), the units behind a gateway, or a serial line (USB RS-485). Behind a VPN, enter the plant's
   subnet first.
3. **Open a device.** Click it in the list or in the navigation. Its points show as named values
   with units; without a profile, use *Explore registers* or *Import register list …*.
4. **Look at a point.** Click it. The details show its value, its address in both conventions and
   how it is read.
5. **Change a value** only after *Unlock writing*. Every write asks once more, reads the old
   value first and is logged, and *Put back* restores it.

Press `?` in the program for guides to the usual tasks.

## What it does

- **Search** a network, the units behind a gateway or a serial line (USB RS-485) for devices.
- **Devices** show their points as named values with units; profiles say what the registers mean
  and import a vendor's register list.
- **Registers** explore which addresses exist and what they could mean.
- **Writing** only behind the session unlock, with the old value logged and *Put back*; several
  watched points at once, on several devices.
- **Watch list**, **recording**, **bus analyser**, **capture for Wireshark**, **sites** and
  **exports** (CSV, Excel).
- **AI access** (off by default): an AI program on this computer works through modbusio over MCP;
  it writes only what the user allows, each write on its own.
- **Command line**: the same functions as commands (`scan`, `read`, `explore`, `write`, `analyse`
  and more, see below).
- **Simulators** in `examples/` to try it without a plant.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/devices-dark.png">
  <img src="docs/screenshots/devices-light.png" alt="The device list of a site with a device's data beside it">
</picture>

Every function in detail, with the keys: **[docs/manual.md](docs/manual.md)**.

## When nothing answers

| Situation | What to do |
|-----------|------------|
| No device on port 502 | A firewall or a VPN blocks it, or the device uses another port. Search again with the right port, or with the device's address under *Narrow the search*. |
| Wrong unit ID | A device behind a gateway answers only to its own unit. Search the units behind the gateway (1 to 247). |
| Gateway answers 0x0A or 0x0B | The gateway has no path to the unit, or the unit does not answer on its line. Check the unit's address, the line and its wiring. |
| Exception 02, illegal address | The register does not exist in this device. Use *Registers* to explore which addresses exist, or *Map the device*. |
| Serial line: nothing heard | Check speed and parity (*Check the line* finds them by listening), and whether A and B are swapped. |
| Serial line: another master | Two masters on one line destroy each other's frames. Never search while another master is active; listen first. |
| The device takes one connection only | Close the other program, such as Modbus Poll, that holds it. |
| Slow devices | Raise the timeout and the retries under *Slow devices* in the search settings. |

modbusio explains each case in the program as well.

## Command line

`modbusio` alone starts the program. Commands for scripts and quick checks:

| Command | What it does |
|---------|--------------|
| `modbusio interfaces` | list the network adapters |
| `modbusio ports` | list the serial ports, USB adapters first |
| `modbusio scan` | search the adapter's subnet on port 502 |
| `modbusio scan --subnet 192.168.10.0/24` | search a plant's subnet, such as behind a VPN |
| `modbusio scan --addresses "10.0.0.21, 10.0.0.20-40"` | ask only these addresses |
| `modbusio scan --gateway 192.168.10.50 --to 32` | the units behind a gateway (`--rtu` for RTU over TCP) |
| `modbusio scan --serial /dev/ttyUSB0 --baud 19200 --frame 8N1` | the units on a serial line |
| `modbusio scan --serial COM3 --find` | find speed and frame first (`--other-settings` finds devices at other settings) |
| `modbusio listen COM3` | listen to a line without sending |
| `modbusio analyse COM3 --pcap trunk.pcapng` | bus analyser: the traffic of the trunk's master (`--file` reads a capture) |
| `modbusio read 192.168.10.20/1 ir 0 3 --type f32 --csv values.csv` | read values |
| `modbusio explore 192.168.10.20/1 hr 0 200` | which addresses exist and what they could mean |
| `modbusio write 192.168.10.20/2 hr 1 3000` | write a value; reads the old value first and logs it |
| `modbusio changed` | list the values written and not put back |
| `modbusio restore 4` | put back write number 4 (or `restore all`) |
| `modbusio mcp` | for AI programs: MCP over stdin and stdout, forwarded to the running modbusio |

Options of the program itself: `--web-port`, `--data-dir`, `--tab`, `--no-browser`. A device is
named by line and unit: `192.168.10.20/1`, `rtu-tcp:192.168.10.50:4001/2`,
`serial:COM3:9600:8E1/5`. All options: [docs/manual.md](docs/manual.md#command-line).

## Try it without a plant

Simulated devices in `examples/`, started with `cargo run --example <name>`:

| Simulator | What it is |
|-----------|------------|
| `simulated_meter` | an electricity meter on Modbus TCP, answering every unit |
| `simulated_gateway` | a gateway with a heat meter, a drive and a room controller (`--rtu` for RTU over TCP) |
| `simulated_rtu` | the same three devices on a pseudo-terminal (Linux), like a USB RS-485 adapter |
| `simulated_trunk` | a whole trunk with its own master, for the bus analyser (Linux) |
| `simulated_field` | what real plants do: a busy device, lost and late answers, all four word orders, a slow device, a list numbered from 1, closed connections |

How to start them: [docs/manual.md](docs/manual.md#simulators).

## Build

```sh
cargo build --release
cargo test
node --test tests/web/*.test.js   # interface logic, no browser needed
node tests/ui/run.mjs             # the interface in a browser (tests/ui/README.md)
```

The interface lives in `web/` (plain HTML, CSS and JavaScript modules, no build step). The Android
app in [android/](android/README.md) runs the same program on a phone, Modbus TCP only (Android
gives a program no serial port). The pictures above are made by `node tests/ui/screenshots.mjs`
before each release ([tests/ui/README.md](tests/ui/README.md)).

## More

- [docs/manual.md](docs/manual.md): every function in detail
- [docs/api.md](docs/api.md): the local web API
- [docs/concept.md](docs/concept.md): the concept and its state
- [docs/field-test.md](docs/field-test.md): what is checked on real plants before a release
- [CONTRIBUTING.md](CONTRIBUTING.md); security problems as described in [SECURITY.md](SECURITY.md),
  not as a public issue

## Protocol

The Modbus framing (PDU, MBAP, RTU with CRC) is modbusio's own, in `crates/modbusio-protocol/`
without I/O (shared with iecio, as are the profiles in `crates/modbusio-profile/`), so the capture,
the CRC counts, listening to a line and RTU over TCP see the bytes. The simulators and tests use
[tokio-modbus](https://github.com/slowtec/tokio-modbus) (MIT/Apache-2.0) as the other side, an
implementation independent of modbusio's.
