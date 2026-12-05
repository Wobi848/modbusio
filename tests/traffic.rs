//! Own traffic (docs/concept-bacnetio-sync-2.md, F.2): what modbusio sent and what came back,
//! kept per exchange with counters, against the simulators.

mod common;

use std::sync::Arc;
use std::time::Duration;

use modbusio::capture::Capture;
use modbusio::endpoint::Endpoint;
use modbusio::links::Links;
use modbusio::protocol::{Area, Request};
use modbusio::traffic::{Counters, Outcome};

const WAIT: Duration = Duration::from_millis(300);

fn read(address: u16) -> Request {
    Request::Read {
        area: Area::HoldingRegister,
        address,
        count: 2,
    }
}

fn links() -> (Links, Arc<Capture>) {
    let capture = Arc::new(Capture::default());
    (Links::new(capture.clone()), capture)
}

#[tokio::test]
async fn a_tcp_exchange_keeps_request_and_answer_and_its_time() {
    let (links, capture) = links();
    let address = common::gateway().await;
    let target = common::target(Endpoint::Tcp(address), 2);
    links
        .exchange(&target, &read(100), WAIT)
        .await
        .expect("read");
    let kept = capture.traffic.exchanges(None, None);
    assert_eq!(kept.len(), 1);
    let exchange = &kept[0];
    assert_eq!(exchange.outcome, Outcome::Answered);
    assert_eq!(exchange.function, 3);
    assert!(!exchange.rtu);
    // MBAP header (7 bytes) and the PDU: function 03, address 100, count 2
    assert_eq!(exchange.request.len(), 12);
    assert_eq!(exchange.request[6], 2, "unit in the header");
    assert_eq!(exchange.request[7..], [3, 0, 100, 0, 2]);
    assert_eq!(exchange.answer[7], 3);
    assert!(exchange.answer_after.is_some());
    assert_eq!(
        capture.traffic.counters(),
        Counters {
            requests: 1,
            answers: 1,
            ..Counters::default()
        }
    );
}

#[tokio::test]
async fn an_exception_is_named_by_its_code_and_counted() {
    let (links, capture) = links();
    let address = common::gateway().await;
    // unit 3 is behind the gateway and not there: exception 0B
    let target = common::target(Endpoint::Tcp(address), 3);
    links
        .exchange(&target, &read(0), WAIT)
        .await
        .expect_err("exception");
    let kept = capture.traffic.exchanges(None, None);
    assert_eq!(kept[0].outcome, Outcome::Exception(0x0B));
    assert_eq!(capture.traffic.counters().exceptions, 1);
    assert_eq!(capture.traffic.counters().answers, 0);
}

#[tokio::test]
async fn a_silent_device_leaves_a_request_without_answer_and_a_timeout() {
    let (links, capture) = links();
    let address = common::gateway_without_answer().await;
    let target = common::target(Endpoint::RtuOverTcp(address), 1);
    links
        .exchange(&target, &read(0), Duration::from_millis(150))
        .await
        .expect_err("timeout");
    let kept = capture.traffic.exchanges(None, None);
    assert_eq!(kept[0].outcome, Outcome::Timeout);
    assert!(kept[0].rtu);
    assert!(kept[0].answer.is_empty());
    assert_eq!(kept[0].answer_after, None);
    assert_eq!(capture.traffic.counters().timeouts, 1);
}

#[tokio::test]
async fn an_exchange_dropped_after_its_request_went_out_is_kept_as_cancelled() {
    let (links, capture) = links();
    let address = common::gateway_without_answer().await;
    let target = common::target(Endpoint::RtuOverTcp(address), 1);
    // the caller gives up long before the link's own wait ends
    tokio::time::timeout(
        Duration::from_millis(150),
        links.exchange(&target, &read(0), Duration::from_secs(10)),
    )
    .await
    .expect_err("the caller's timeout ends first");
    let kept = capture.traffic.exchanges(None, None);
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0].outcome, Outcome::Cancelled);
    assert!(!kept[0].request.is_empty());
    assert!(kept[0].answer.is_empty());
    assert!(kept[0].cancelled_time.is_some());
    let counters = capture.traffic.counters();
    assert_eq!(counters.requests, 1);
    assert_eq!(counters.timeouts, 0);
}

#[tokio::test]
async fn a_modbus_tcp_exchange_dropped_after_its_request_went_out_is_kept_as_cancelled() {
    let (links, capture) = links();
    let address = common::gateway_without_answer().await;
    let target = common::target(Endpoint::Tcp(address), 1);
    tokio::time::timeout(
        Duration::from_millis(150),
        links.exchange(&target, &read(0), Duration::from_secs(10)),
    )
    .await
    .expect_err("the caller's timeout ends first");
    let kept = capture.traffic.exchanges(None, None);
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0].outcome, Outcome::Cancelled);
    assert!(!kept[0].request.is_empty());
}

#[tokio::test]
async fn an_exchange_dropped_before_anything_was_sent_is_not_kept() {
    let (links, capture) = links();
    let address = common::gateway_without_answer().await;
    let target = common::target(Endpoint::RtuOverTcp(address), 1);
    // never polled, so nothing went out
    drop(links.exchange(&target, &read(0), WAIT));
    assert!(capture.traffic.exchanges(None, None).is_empty());
    assert_eq!(capture.traffic.counters().requests, 0);
}

#[tokio::test]
async fn a_finished_exchange_is_not_kept_twice() {
    let (links, capture) = links();
    let address = common::gateway().await;
    let target = common::target(Endpoint::Tcp(address), 2);
    links
        .exchange(&target, &read(100), WAIT)
        .await
        .expect("read");
    assert_eq!(capture.traffic.exchanges(None, None).len(), 1);
}

#[tokio::test]
async fn a_device_filter_and_reset_work_on_what_is_kept() {
    let (links, capture) = links();
    let address = common::gateway().await;
    for unit in [1, 2, 2] {
        let target = common::target(Endpoint::Tcp(address), unit);
        links.exchange(&target, &read(0), WAIT).await.expect("read");
    }
    let key = format!("tcp:{address}/2");
    assert_eq!(capture.traffic.exchanges(Some(&key), None).len(), 2);
    let after = capture.traffic.exchanges(None, None)[1].number;
    assert_eq!(capture.traffic.exchanges(None, Some(after)).len(), 1);
    // request and answer of the two exchanges, for Wireshark
    assert_eq!(capture.traffic.frames(Some(&key)).len(), 4);
    capture.traffic.reset();
    assert!(capture.traffic.exchanges(None, None).is_empty());
    assert_eq!(capture.traffic.counters(), Counters::default());
}
