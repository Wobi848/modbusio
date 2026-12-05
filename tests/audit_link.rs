//! The transports at their edges: RTU framing with noise, wrong units and functions, short and
//! long answers, MBAP checks and late answers on TCP, against devices simulated in the test.

mod common;

use std::net::SocketAddr;
use std::time::Duration;

use modbusio::endpoint::Endpoint;
use modbusio::link::LinkError;
use modbusio::protocol::{Area, Exception, Request, Response, rtu, tcp};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const WAIT: Duration = Duration::from_millis(800);

fn read(area: Area, address: u16, count: u16) -> Request {
    Request::Read {
        area,
        address,
        count,
    }
}

/// A device on TCP that answers each request with the pieces `answer` gives for it, 20 ms apart;
/// nothing when there are none.
async fn raw_device(answer: impl Fn(&[u8]) -> Vec<Vec<u8>> + Send + Sync + 'static) -> SocketAddr {
    let (listener, address) = common::listener().await;
    tokio::spawn(async move {
        loop {
            let (mut stream, _) = listener.accept().await.expect("a master");
            let mut request = [0u8; 300];
            'requests: while let Ok(length @ 1..) = stream.read(&mut request).await {
                for (index, piece) in answer(&request[..length]).into_iter().enumerate() {
                    if index > 0 {
                        tokio::time::sleep(Duration::from_millis(20)).await;
                    }
                    if stream.write_all(&piece).await.is_err() {
                        break 'requests;
                    }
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
            vec![bytes]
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
        vec![bytes]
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

/// What an RTU device answering every request with `answer` makes of a read of one holding
/// register at unit 1.
async fn rtu_read_answered_with(answer: Vec<Vec<u8>>) -> Result<Response, LinkError> {
    let address = raw_device(move |_| answer.clone()).await;
    let links = common::links();
    let target = common::target(Endpoint::RtuOverTcp(address), 1);
    links
        .exchange(&target, &read(Area::HoldingRegister, 0, 1), WAIT)
        .await
}

#[tokio::test]
async fn an_rtu_answer_in_pieces_is_put_together() {
    let answer = rtu_register_answer(1);
    let pieces = vec![
        answer[..1].to_vec(),
        answer[1..4].to_vec(),
        answer[4..].to_vec(),
    ];
    assert_eq!(
        rtu_read_answered_with(pieces).await,
        Ok(Response::Registers(vec![0x1234]))
    );
}

#[tokio::test]
async fn an_rtu_answer_of_another_unit_says_which_one() {
    assert_eq!(
        rtu_read_answered_with(vec![rtu_register_answer(3)]).await,
        Err(LinkError::OtherUnit(3))
    );
}

#[tokio::test]
async fn an_rtu_exception_is_reported_with_its_code() {
    assert_eq!(
        rtu_read_answered_with(vec![rtu::frame(1, &[0x83, 0x02])]).await,
        Err(LinkError::Exception(Exception::ILLEGAL_ADDRESS))
    );
}

#[tokio::test]
async fn an_rtu_answer_that_does_not_fit_the_request_is_malformed() {
    for answer in [
        // another function
        rtu::frame(1, &[0x04, 0x02, 0x12, 0x34]),
        // an exception of another function
        rtu::frame(1, &[0x84, 0x02]),
        // fewer registers than asked
        rtu::frame(1, &[0x03, 0x00]),
        // more registers than asked
        rtu::frame(1, &[0x03, 0x04, 0x12, 0x34, 0x56, 0x78]),
    ] {
        let result = rtu_read_answered_with(vec![answer.clone()]).await;
        assert!(
            matches!(result, Err(LinkError::Malformed(_))),
            "{answer:02X?}: {result:?}"
        );
    }
}

#[tokio::test]
async fn bytes_after_an_rtu_answer_do_not_spoil_the_next_one() {
    let address = raw_device(|request| {
        let mut bytes = rtu::frame(1, &[0x03, 0x02, 0x00, request[3]]);
        bytes.extend([0x00, 0xFF, 0x55]);
        vec![bytes]
    })
    .await;
    let links = common::links();
    let target = common::target(Endpoint::RtuOverTcp(address), 1);
    for address in [4, 5] {
        let answer = links
            .exchange(&target, &read(Area::HoldingRegister, address, 1), WAIT)
            .await;
        assert_eq!(answer, Ok(Response::Registers(vec![address])));
    }
}

/// A Modbus TCP answer to a read of one holding register at `request`'s address, with the value of
/// that address, under `transaction` and `unit`.
fn tcp_register_answer(request: &[u8], transaction: u16, unit: u8) -> Vec<u8> {
    tcp::frame(transaction, unit, &[0x03, 0x02, 0x00, request[9]])
}

#[tokio::test]
async fn a_late_tcp_answer_to_an_earlier_request_is_not_taken_for_the_current_one() {
    // before each answer, one to the request before it, under that request's transaction
    let address = raw_device(|request| {
        let transaction = u16::from_be_bytes([request[0], request[1]]);
        let mut late = request.to_vec();
        late[9] = 99;
        vec![
            tcp_register_answer(&late, transaction.wrapping_sub(1), request[6]),
            tcp_register_answer(request, transaction, request[6]),
        ]
    })
    .await;
    let links = common::links();
    let target = common::target(Endpoint::Tcp(address), 1);
    for address in [4, 5] {
        let answer = links
            .exchange(&target, &read(Area::HoldingRegister, address, 1), WAIT)
            .await;
        assert_eq!(answer, Ok(Response::Registers(vec![address])));
    }
}

#[tokio::test]
async fn a_tcp_answer_under_another_unit_is_taken_by_its_transaction() {
    // devices holding one unit answer with their own, whatever was asked
    let address = raw_device(|request| {
        let transaction = u16::from_be_bytes([request[0], request[1]]);
        vec![tcp_register_answer(request, transaction, 255)]
    })
    .await;
    let links = common::links();
    let target = common::target(Endpoint::Tcp(address), 1);
    let answer = links
        .exchange(&target, &read(Area::HoldingRegister, 7, 1), WAIT)
        .await;
    assert_eq!(answer, Ok(Response::Registers(vec![7])));
}

#[tokio::test]
async fn a_tcp_answer_in_pieces_is_put_together() {
    let address = raw_device(|request| {
        let transaction = u16::from_be_bytes([request[0], request[1]]);
        let answer = tcp_register_answer(request, transaction, request[6]);
        vec![
            answer[..3].to_vec(),
            answer[3..8].to_vec(),
            answer[8..].to_vec(),
        ]
    })
    .await;
    let links = common::links();
    let target = common::target(Endpoint::Tcp(address), 1);
    let answer = links
        .exchange(&target, &read(Area::HoldingRegister, 6, 1), WAIT)
        .await;
    assert_eq!(answer, Ok(Response::Registers(vec![6])));
}

#[tokio::test]
async fn a_tcp_exception_is_reported_with_its_code() {
    let address = raw_device(|request| {
        let transaction = u16::from_be_bytes([request[0], request[1]]);
        vec![tcp::frame(transaction, request[6], &[0x83, 0x02])]
    })
    .await;
    let links = common::links();
    let target = common::target(Endpoint::Tcp(address), 1);
    let answer = links
        .exchange(&target, &read(Area::HoldingRegister, 6, 1), WAIT)
        .await;
    assert_eq!(
        answer,
        Err(LinkError::Exception(Exception::ILLEGAL_ADDRESS))
    );
}
