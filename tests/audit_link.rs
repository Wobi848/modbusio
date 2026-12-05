//! The transports at their edges: RTU framing with noise, wrong units and functions, short and
//! long answers, MBAP checks and late answers on TCP, against devices simulated in the test.

mod common;

use std::net::SocketAddr;
use std::time::Duration;

use modbusio::endpoint::Endpoint;
use modbusio::link::LinkError;
use modbusio::protocol::{Area, Request, Response, rtu};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const WAIT: Duration = Duration::from_millis(800);

fn read(area: Area, address: u16, count: u16) -> Request {
    Request::Read {
        area,
        address,
        count,
    }
}

/// A device on TCP that answers each request with the bytes `answer` gives for it, written in
/// one piece; nothing when they are empty.
async fn raw_device(answer: impl Fn(&[u8]) -> Vec<u8> + Send + Sync + 'static) -> SocketAddr {
    let (listener, address) = common::listener().await;
    tokio::spawn(async move {
        loop {
            let (mut stream, _) = listener.accept().await.expect("a master");
            let mut request = [0u8; 300];
            while let Ok(length @ 1..) = stream.read(&mut request).await {
                let bytes = answer(&request[..length]);
                if !bytes.is_empty() && stream.write_all(&bytes).await.is_err() {
                    break;
                }
            }
        }
    });
    address
}

/// An RTU answer of `unit` to a read of one holding register: the value 0x1234.
fn rtu_register_answer(unit: u8) -> Vec<u8> {
    rtu::frame(unit, &[0x03, 0x02, 0x12, 0x34])
}

#[tokio::test]
async fn a_noise_byte_before_an_rtu_answer_does_not_spoil_it() {
    // a transceiver switching on puts a 00 or FF on the line before the answer
    for noise in [0x00, 0xFF] {
        let address = raw_device(move |_| {
            let mut bytes = vec![noise];
            bytes.extend(rtu_register_answer(1));
            bytes
        })
        .await;
        let links = common::links();
        let target = common::target(Endpoint::RtuOverTcp(address), 1);
        let answer = links
            .exchange(&target, &read(Area::HoldingRegister, 0, 1), WAIT)
            .await;
        assert_eq!(
            answer,
            Ok(Response::Registers(vec![0x1234])),
            "noise {noise:02X}"
        );
    }
}

#[tokio::test]
async fn a_damaged_rtu_answer_of_the_unit_asked_is_a_crc_error_at_once() {
    let address = raw_device(|_| {
        let mut bytes = rtu_register_answer(1);
        bytes[3] ^= 0x01;
        bytes
    })
    .await;
    let links = common::links();
    let target = common::target(Endpoint::RtuOverTcp(address), 1);
    let started = std::time::Instant::now();
    let answer = links
        .exchange(&target, &read(Area::HoldingRegister, 0, 1), WAIT)
        .await;
    assert_eq!(answer, Err(LinkError::Crc));
    assert!(started.elapsed() < WAIT / 2, "{:?}", started.elapsed());
}
