<img src="web/icon.svg" alt="" width="96" align="right">

# modbusio

Modbus browser for service and commissioning: finds devices on a network, behind a gateway or on an
RS-485 line, makes their registers readable as named values with units, and says in plain words
why when something fails. bacnetio's sibling for Modbus; see [docs/concept.md](docs/concept.md).

## Download

[Releases](https://github.com/Wobi848/modbusio/releases/latest): `modbusio-windows-x86_64.exe`,
`modbusio-linux-x86_64` and `modbusio-android.apk`. Nothing to install: start the program, and the
window opens. On Android, allow installing from this source.

## Usage

Start the program: it opens **one window of its own** (Microsoft Edge or Chrome on Windows, Chrome or
Chromium on Linux), otherwise your default browser. `--tab` opens a tab in the default browser,
`--no-browser` opens nothing, `--web-port` and `--data-dir` set the port and the folder for the
write log, profiles and sites.

- **Search** a network, the units behind a gateway or a serial line (USB RS-485) for devices.
- **Devices** show their points as named values with units; profiles say what the registers mean
  and import a vendor's register list.
- **Registers** explore which addresses exist and what they could mean.
- **Writing** only behind the session unlock, with the old value logged and *Put back*.
- **Watch list**, **recording**, **bus analyser**, **capture for Wireshark**, **sites** and
  **exports** (CSV, Excel).
- **AI access** (off by default): an AI program on this computer works through modbusio over MCP;
  it writes only what the user allows, each write on its own.
- The same functions as commands: `modbusio scan`, `read`, `explore`, `write`, `analyse` and more.
- Simulators in `examples/` to try it without a plant.

Everything in detail, with the keys and every command: [docs/manual.md](docs/manual.md).

## Build

```sh
cargo build --release
cargo test
node --test tests/web/*.test.js   # interface logic, no browser needed
node tests/ui/run.mjs             # the interface in a browser (tests/ui/README.md)
```

The interface lives in `web/` (plain HTML, CSS and JavaScript modules, no build step); the JSON
API it uses is described in [docs/api.md](docs/api.md).

## Android

The app in [android/](android/README.md) runs the same program with the same interface on a phone,
Modbus TCP only (Android gives a program no serial port).

## Protocol

The Modbus framing (PDU, MBAP, RTU with CRC) is modbusio's own, in `crates/modbusio-protocol/`
without I/O (shared with iecio, as are the profiles in `crates/modbusio-profile/`), so the capture, the CRC counts, listening to a line and RTU over
TCP see the bytes. The simulators and tests use
[tokio-modbus](https://github.com/slowtec/tokio-modbus) (MIT/Apache-2.0) as the other side, an
implementation independent of modbusio's.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md); security problems please as described in
[SECURITY.md](SECURITY.md), not as a public issue.
