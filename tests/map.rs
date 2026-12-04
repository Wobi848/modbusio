//! Map the device (docs/concept-bacnetio-sync-2.md, B, step 9): the ranges of all four areas over
//! 0–65535, against the simulators.

mod common;

use std::time::Duration;

use common::sim;
use modbusio::access::Limits;
use modbusio::endpoint::Endpoint;
use modbusio::map::{self, Mapping, Range};

const WAIT: Duration = Duration::from_millis(300);

async fn device(device: sim::Device) -> std::net::SocketAddr {
    let (listener, address) = common::listener().await;
    tokio::spawn(sim::serve_tcp(
        listener,
        sim::Units::new(vec![(1, device)]),
        false,
    ));
    address
}

async fn mapped(endpoint: Endpoint, unit: u8, limits: &mut Limits) -> map::Report {
    let mapping = Mapping::new("test");
    map::map(
        &common::links(),
        &common::target(endpoint, unit),
        limits,
        WAIT,
        &mapping,
    )
    .await;
    mapping.report()
}

fn texts(ranges: &[Range]) -> Vec<String> {
    ranges
        .iter()
        .map(|range| format!("{:?} {}-{}", range.area, range.start, range.end))
        .collect()
}

#[tokio::test]
async fn the_meter_shows_its_ranges_far_apart_in_all_four_areas() {
    let mut limits = Limits::default();
    let report = mapped(Endpoint::Tcp(common::meter(false).await), 1, &mut limits).await;
    assert_eq!(
        texts(&report.ranges),
        [
            "HoldingRegister 100-101",
            "HoldingRegister 1000-1063",
            "InputRegister 0-15",
            "InputRegister 20-21",
            "InputRegister 5000-5049",
            "Coil 0-7",
            "DiscreteInput 0-3",
            "DiscreteInput 100-103",
        ]
    );
    assert_eq!(report.done, report.total);
    assert_eq!(report.mapped.len(), 4);
    assert!(report.stopped.is_none());
    assert!(!report.stopped_by_user);
    assert!(
        report.requests < 8000,
        "coarse blocks, halved only where an address answered: {} requests",
        report.requests
    );
}

#[tokio::test]
async fn a_device_taking_few_registers_is_mapped_in_its_blocks_and_the_limit_is_kept() {
    let mut limits = Limits::default();
    let gateway = common::gateway().await;
    let report = mapped(Endpoint::Tcp(gateway), 2, &mut limits).await;
    assert_eq!(
        texts(&report.ranges),
        [
            "HoldingRegister 0-3",
            "HoldingRegister 100-103",
            "Coil 0-1",
            "DiscreteInput 0-1",
        ]
    );
    assert!(limits.most_registers <= 16, "the drive's limit, learnt");
}

#[tokio::test]
async fn a_range_reaching_into_the_block_before_is_followed_there() {
    let mut map = sim::Device {
        most_registers: 125,
        ..sim::Device::default()
    };
    // 95–130 crosses the block boundary at 100; 140–141 shares a block with it; 250–255 lies inside
    // a block alone, off its first address: not found, the price of few requests; 65500–65535 ends
    // with the area
    for address in (95..=130)
        .chain(140..=141)
        .chain(250..=255)
        .chain(65500..=65535)
    {
        map.holding.insert(address, 1);
    }
    let mut limits = Limits::default();
    let report = mapped(Endpoint::Tcp(device(map).await), 1, &mut limits).await;
    assert_eq!(
        texts(&report.ranges),
        [
            "HoldingRegister 95-130",
            "HoldingRegister 140-141",
            "HoldingRegister 65500-65535"
        ]
    );
}

#[tokio::test]
async fn a_device_answering_across_its_whole_area_is_one_range() {
    let mut map = sim::Device {
        most_registers: 125,
        ..sim::Device::default()
    };
    for address in 0..=u16::MAX {
        map.input.insert(address, address);
    }
    let mut limits = Limits::default();
    let report = mapped(Endpoint::Tcp(device(map).await), 1, &mut limits).await;
    assert_eq!(texts(&report.ranges), ["InputRegister 0-65535"]);
}

#[tokio::test]
async fn stop_keeps_what_was_found() {
    let mapping = Mapping::new("test");
    mapping
        .stop
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let mut limits = Limits::default();
    let target = common::target(Endpoint::Tcp(common::meter(false).await), 1);
    map::map(&common::links(), &target, &mut limits, WAIT, &mapping).await;
    let report = mapping.report();
    assert!(report.stopped_by_user);
    assert_eq!(report.requests, 0);
    assert!(report.mapped.is_empty(), "no area counts as without ranges");
    assert!(report.done < report.total);
}

#[tokio::test]
async fn a_device_that_never_answers_ends_the_map_after_a_few_requests() {
    let mut limits = Limits::default();
    let silent = common::gateway_without_answer().await;
    let report = mapped(Endpoint::RtuOverTcp(silent), 1, &mut limits).await;
    assert_eq!(
        report.stopped.as_ref().map(|stop| stop.code.as_str()),
        Some("timeout")
    );
    assert_eq!(report.requests, 3);
    assert!(report.ranges.is_empty());
}

#[tokio::test]
async fn a_unit_the_gateway_does_not_reach_ends_the_map_at_once() {
    let mut limits = Limits::default();
    let gateway = common::gateway().await;
    let report = mapped(Endpoint::Tcp(gateway), 9, &mut limits).await;
    assert_eq!(
        report.stopped.as_ref().map(|stop| stop.code.as_str()),
        Some("exception_0b")
    );
    assert_eq!(report.requests, 1);
}

#[test]
fn the_planned_requests_follow_the_learnt_block_limit() {
    // every block in pieces the device takes, and its first address once more
    assert_eq!(map::planned_requests(&Limits::default()), 4 * 656 * 2);
    let small = Limits {
        most_registers: 16,
        ..Limits::default()
    };
    assert_eq!(map::planned_requests(&small), 2 * 656 * 8 + 2 * 656 * 2);
}
