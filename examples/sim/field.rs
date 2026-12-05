//! The devices of `simulated_field`: one unit per thing real plants do that the other simulators
//! do not show. Names and numbers are made up.

use std::collections::BTreeMap;
use std::time::Duration;

use super::{Device, Units};

/// How long the slow device (unit 4) takes to answer: longer than modbusio's default timeout of
/// 1.5 s, so that the default times out and a longer one reads.
pub const SLOW_ANSWER: Duration = Duration::from_secs(2);

/// How late the answers of unit 2 come with `--late`: after modbusio's default timeout.
pub const LATE_ANSWER: Duration = Duration::from_secs(2);

/// Units 1 to 5 of `simulated_field`; with `late`, unit 2 answers the requests it would leave
/// unanswered after that time.
pub fn units(late: Option<Duration>) -> Units {
    Units::new(vec![
        (1, busy()),
        (2, lossy(late)),
        (3, word_orders()),
        (4, slow()),
        (5, one_based()),
    ])
}

/// Ten holding registers of a device whose register `address` holds `first + address`.
fn counted(name: &'static str, first: u16) -> Device {
    let mut device = Device {
        name,
        most_registers: 125,
        ..Device::default()
    };
    for address in 0..10 {
        device.holding.insert(address, first + address);
    }
    device
}

/// Unit 1: busy with its own work. Every third request gets exception 06 (server device busy); a
/// write is taken and answered with exception 05 (acknowledge), as devices do that store it slowly.
pub fn busy() -> Device {
    Device {
        busy_every: 3,
        acknowledges_writes: true,
        ..counted("BX-6 busy controller", 100)
    }
}

/// Unit 2: every fifth request stays unanswered, as on a VPN or a noisy line; with `late`, it is
/// answered after that time instead.
pub fn lossy(late: Option<Duration>) -> Device {
    Device {
        silent_every: 5,
        late,
        ..counted("LX-5 remote I/O", 500)
    }
}

/// Unit 4: answers after [`SLOW_ANSWER`].
pub fn slow() -> Device {
    Device {
        delay: SLOW_ANSWER,
        ..counted("SX-2 slow controller", 400)
    }
}

/// The values of unit 3, each in the four orders.
pub const FLOATS: [f32; 2] = [1234.5, 21.5];
pub const U32: u32 = 123_456_789;
pub const U64: u64 = 1_234_567_890_123;
pub const F64: f64 = -9876.5;

/// The four orders as manuals name them, in the order unit 3 holds them.
pub const ORDERS: [&str; 4] = ["ABCD", "CDAB", "BADC", "DCBA"];

/// Where unit 3 holds its values in the order `ORDERS[index]`: two floats from 4 × index, a u32 at
/// 20 + 2 × index, a u64 at 30 + 4 × index, an f64 at 50 + 4 × index.
pub fn floats_at(index: usize) -> u16 {
    4 * index as u16
}
pub fn u32_at(index: usize) -> u16 {
    20 + 2 * index as u16
}
pub fn u64_at(index: usize) -> u16 {
    30 + 4 * index as u16
}
pub fn f64_at(index: usize) -> u16 {
    50 + 4 * index as u16
}

/// Unit 3: the same float, u32, u64 and f64 values in ABCD, CDAB, BADC and DCBA, holding registers.
pub fn word_orders() -> Device {
    let mut device = Device {
        name: "WX-4 word order meter",
        most_registers: 125,
        ..Device::default()
    };
    for (index, order) in ORDERS.into_iter().enumerate() {
        for (offset, value) in FLOATS.into_iter().enumerate() {
            let at = floats_at(index) + 2 * offset as u16;
            put(&mut device.holding, at, &value.to_be_bytes(), order);
        }
        put(
            &mut device.holding,
            u32_at(index),
            &U32.to_be_bytes(),
            order,
        );
        put(
            &mut device.holding,
            u64_at(index),
            &U64.to_be_bytes(),
            order,
        );
        put(
            &mut device.holding,
            f64_at(index),
            &F64.to_be_bytes(),
            order,
        );
    }
    device
}

/// Puts `bytes` (most significant first) from `address` in `order`: DCBA is the bytes reversed,
/// BADC the bytes of each register swapped, CDAB both, which reverses the registers.
fn put(registers: &mut BTreeMap<u16, u16>, address: u16, bytes: &[u8], order: &str) {
    let mut bytes = bytes.to_vec();
    if matches!(order, "DCBA" | "CDAB") {
        bytes.reverse();
    }
    let swapped = matches!(order, "BADC" | "CDAB");
    for (offset, pair) in bytes.chunks(2).enumerate() {
        let pair = if swapped {
            [pair[1], pair[0]]
        } else {
            [pair[0], pair[1]]
        };
        registers.insert(address + offset as u16, u16::from_be_bytes(pair));
    }
}

/// Unit 5: its manual numbers the registers from 1 (register 1, or 40001, is address 0). Each
/// holding register holds its number in the manual, so a read one off shows at once; the set point
/// 21.5 °C, register 11 in the manual, is a float at addresses 10 and 11.
pub fn one_based() -> Device {
    let mut device = Device {
        name: "OB-1 one-based controller",
        most_registers: 125,
        ..Device::default()
    };
    for address in 0..20 {
        device.holding.insert(address, address + 1);
    }
    put(&mut device.holding, 10, &21.5f32.to_be_bytes(), "ABCD");
    device
}
