//! A benchmark of reading speed against the simulators (concept-bacnetio-sync-2, step F0). Run by
//! hand, not in CI (the tests are `#[ignore]`d):
//!
//! ```text
//! cargo test --release --test bench -- --ignored --nocapture --test-threads=1
//! ```
//!
//! Reads one block of 100 holding registers many times and prints the mean and the 95th percentile
//! of the time per request: on TCP and on a pseudo-terminal at 9600 and 19200 baud. A
//! pseudo-terminal carries no wire time, so on it the figures are the program's own work plus the
//! 3.5-character silence modbusio keeps before each request; the time the bytes would need on a
//! real line is printed beside them, computed from the baud rate, not measured.
//!
//! Where libmodbus (QModMaster's library) is installed (`pkg-config --exists libmodbus` and a C
//! compiler), `tests/bench/libmodbus_read.c` reads the same block from the same simulators and its
//! figure is printed too. Otherwise the benchmark says so and measures modbusio alone.
//!
//! Unix only: the serial figures need a pseudo-terminal, and the rest is not worth a second path.
#![cfg(unix)]

mod common;

use std::time::{Duration, Instant};

use common::sim;
use modbusio::endpoint::Endpoint;
use modbusio::protocol::{Area, Request};

const UNIT: u8 = 1;
const START: u16 = 0;
const COUNT: u16 = 100;
const REQUESTS: usize = 300;
const WAIT: Duration = Duration::from_secs(2);

fn block_device() -> sim::Device {
    let mut device = sim::Device {
        most_registers: 125,
        ..sim::Device::default()
    };
    for address in START..START + COUNT {
        device.holding.insert(address, address * 3);
    }
    device
}

async fn tcp_endpoint() -> std::net::SocketAddr {
    let (listener, address) = common::listener().await;
    let units = sim::Units::new(vec![(UNIT, block_device())]);
    tokio::spawn(sim::serve_tcp(listener, units, false));
    address
}

fn serial_endpoint(baud: u32) -> Endpoint {
    use modbusio::endpoint::{Parity, SerialSettings};
    use tokio_serial::SerialPort;
    let (ours, theirs) = tokio_serial::SerialStream::pair().expect("a pseudo-terminal");
    let port = theirs.name().expect("a name");
    std::mem::forget(theirs);
    let units = sim::Units::new(vec![(UNIT, block_device())]);
    tokio::spawn(tokio_modbus::server::rtu::Server::new(ours).serve_forever(units));
    Endpoint::Serial(SerialSettings {
        port,
        baud,
        parity: Parity::Even,
        stop_bits: 1,
    })
}

/// Mean and 95th percentile of the time per request of modbusio, in microseconds.
async fn measure_modbusio(endpoint: Endpoint) -> (f64, f64) {
    let links = common::links();
    let target = common::target(endpoint, UNIT);
    let request = Request::Read {
        area: Area::HoldingRegister,
        address: START,
        count: COUNT,
    };
    // the first request opens the connection; it does not count
    links
        .exchange(&target, &request, WAIT)
        .await
        .expect("an answer");
    let mut micros = Vec::with_capacity(REQUESTS);
    for _ in 0..REQUESTS {
        let begin = Instant::now();
        links
            .exchange(&target, &request, WAIT)
            .await
            .expect("an answer");
        micros.push(begin.elapsed().as_secs_f64() * 1e6);
    }
    micros.sort_by(f64::total_cmp);
    let mean = micros.iter().sum::<f64>() / micros.len() as f64;
    (mean, micros[micros.len() * 95 / 100])
}

/// Whether libmodbus can be built against here; the reason if not.
fn libmodbus_program() -> Result<std::path::PathBuf, String> {
    use std::process::Command;
    let flags = Command::new("pkg-config")
        .args(["--cflags", "--libs", "libmodbus"])
        .output()
        .map_err(|error| format!("pkg-config not found ({error})"))?;
    if !flags.status.success() {
        return Err("libmodbus is not installed (pkg-config does not know it)".into());
    }
    let program = std::env::temp_dir().join("modbusio_libmodbus_read");
    let built = Command::new("cc")
        .arg("tests/bench/libmodbus_read.c")
        .args(String::from_utf8_lossy(&flags.stdout).split_whitespace())
        .arg("-o")
        .arg(&program)
        .status()
        .map_err(|error| format!("no C compiler ({error})"))?;
    if built.success() {
        Ok(program)
    } else {
        Err("tests/bench/libmodbus_read.c did not compile".into())
    }
}

/// libmodbus' mean time per request in microseconds, reading from the same simulator.
async fn measure_libmodbus(program: &std::path::Path, endpoint: &Endpoint) -> f64 {
    let (kind, place, speed) = match endpoint {
        Endpoint::Tcp(address) => ("tcp", address.ip().to_string(), address.port() as u32),
        Endpoint::Serial(settings) => ("rtu", settings.port.clone(), settings.baud),
        Endpoint::RtuOverTcp(_) => unreachable!("not benchmarked"),
    };
    let program = program.to_owned();
    let arguments = [
        kind.to_string(),
        place,
        speed.to_string(),
        UNIT.to_string(),
        START.to_string(),
        COUNT.to_string(),
        REQUESTS.to_string(),
    ];
    // blocking, so the simulator keeps running on the other threads of the runtime
    let output = tokio::task::spawn_blocking(move || {
        std::process::Command::new(program).args(arguments).output()
    })
    .await
    .expect("the task ends")
    .expect("libmodbus_read runs");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8_lossy(&output.stdout)
        .trim()
        .parse()
        .expect("a number")
}

/// What the answer's bytes need on a real line of `baud`, 11 bits a character (8E1): computed.
fn wire_millis(baud: u32) -> f64 {
    let answer_bytes = 1 + 1 + 1 + 2 * usize::from(COUNT) + 2;
    let request_bytes = 8;
    (answer_bytes + request_bytes) as f64 * 11.0 / f64::from(baud) * 1e3
}

async fn report(label: &str, endpoint: Endpoint, program: &Result<std::path::PathBuf, String>) {
    let (mean, p95) = measure_modbusio(endpoint.clone()).await;
    print!(
        "{label:<10} modbusio mean {:>8.0} us, p95 {:>8.0} us",
        mean, p95
    );
    if let Ok(program) = program {
        // a second simulator for libmodbus keeps the two tools apart; a pseudo-terminal serves one master
        let other = match &endpoint {
            Endpoint::Tcp(_) => Endpoint::Tcp(tcp_endpoint().await),
            #[cfg(unix)]
            Endpoint::Serial(settings) => serial_endpoint(settings.baud),
            _ => unreachable!("not benchmarked"),
        };
        print!(
            ", libmodbus mean {:>8.0} us",
            measure_libmodbus(program, &other).await
        );
    }
    if let Endpoint::Serial(settings) = &endpoint {
        print!(
            "  (bytes on a real line: {:.0} ms, computed)",
            wire_millis(settings.baud)
        );
    }
    println!();
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "a benchmark, run by hand"]
async fn reading_speed_of_a_block_of_100_registers() {
    println!("\n{REQUESTS} reads of {COUNT} holding registers, release build advised");
    let program = libmodbus_program();
    match &program {
        Ok(_) => println!("libmodbus found: compared"),
        Err(reason) => println!("libmodbus not compared: {reason}; modbusio alone"),
    }
    report("TCP", Endpoint::Tcp(tcp_endpoint().await), &program).await;
    for baud in [9600, 19200] {
        report(&format!("RTU {baud}"), serial_endpoint(baud), &program).await;
    }
}
