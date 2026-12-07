//! What real plants do, against `simulated_field` (examples/sim/field.rs): busy devices, lost and
//! late answers, the four word orders and 64-bit values, slow devices, lists numbered from 1, and
//! devices that close the connection.

mod common;

use std::time::Duration;

use common::sim;
use common::sim::field;
use modbusio::access::{self, Limits};
use modbusio::endpoint::{Endpoint, Target};
use modbusio::explore::{explore, interpret};
use modbusio::link::LinkError;
use modbusio::links::{ANSWER_TIMEOUT, Links};
use modbusio::profile::Point;
use modbusio::profile_import::{self, Convention, Options};
use modbusio::protocol::{Area, Exception};
use modbusio::read::read_points;
use modbusio::values::{DataType, WordOrder};
use modbusio::write;

const WAIT: Duration = Duration::from_millis(500);
/// Short enough for the tests, long enough for a loaded machine to answer a present request.
const SHORT_WAIT: Duration = Duration::from_millis(300);

/// `simulated_field` on a free port; `rtu` passes RTU frames over TCP.
async fn field(late: Option<Duration>, close_after: Option<usize>, rtu: bool) -> Endpoint {
    let (listener, address) = common::listener().await;
    let mut units = field::units(late);
    if let Some(answers) = close_after {
        units = units.closing_after(answers);
    }
    if rtu {
        tokio::spawn(sim::serve_rtu_over_tcp(listener, units));
        Endpoint::RtuOverTcp(address)
    } else {
        tokio::spawn(sim::serve_tcp(listener, units, false));
        Endpoint::Tcp(address)
    }
}

async fn read_one(
    links: &Links,
    target: &Target,
    address: u16,
    timeout: Duration,
) -> Result<u16, LinkError> {
    access::read(links, target, Area::HoldingRegister, address, 1, timeout)
        .await
        .map(|values| values[0])
}

fn point(name: &str, address: u16, kind: DataType, order: Option<WordOrder>) -> Point {
    let mut point = Point::new(name, Area::HoldingRegister, address, kind);
    point.order = order;
    point
}

async fn texts(links: &Links, target: &Target, points: &[Point]) -> Vec<String> {
    read_points(
        links,
        target,
        WordOrder::Abcd,
        points,
        &mut Limits::default(),
        WAIT,
    )
    .await
    .into_iter()
    .map(|reading| reading.error.unwrap_or(reading.text))
    .collect()
}

#[tokio::test]
async fn reading_goes_past_a_busy_device() {
    let target = common::target(field(None, None, false).await, 1);
    let links = common::links();
    let points = [point("First", 0, DataType::U16, None)];
    // every third request is answered busy: six reads meet it twice
    for _ in 0..6 {
        assert_eq!(texts(&links, &target, &points).await, ["100"]);
    }
    let mut limits = Limits::default();
    for _ in 0..3 {
        let explored = explore(
            &links,
            &target,
            Area::HoldingRegister,
            0,
            10,
            &mut limits,
            WAIT,
        )
        .await;
        assert_eq!(explored.stopped, None);
        assert!(
            explored.cells.iter().all(|cell| cell.error.is_none()),
            "{:?}",
            explored.cells
        );
    }
}

#[tokio::test]
async fn a_write_the_device_acknowledges_is_taken_and_read_back() {
    let target = common::target(field(None, None, false).await, 1);
    let links = common::links();
    let outcome = write::write(
        &links,
        &target,
        Area::HoldingRegister,
        5,
        &[7],
        &mut Limits::default(),
        WAIT,
    )
    .await;
    assert_eq!(outcome.error, None, "{outcome:?}");
    assert_eq!(outcome.before, Some(vec![105]));
    assert_eq!(outcome.after, Some(vec![7]));
}

#[tokio::test]
async fn a_write_answered_busy_is_reported_in_words_and_not_taken() {
    let target = common::target(field(None, None, false).await, 1);
    let links = common::links();
    // one request before, so that the write is the third: the old value, then the write
    read_one(&links, &target, 0, WAIT)
        .await
        .expect("first read");
    let outcome = write::write(
        &links,
        &target,
        Area::HoldingRegister,
        5,
        &[7],
        &mut Limits::default(),
        WAIT,
    )
    .await;
    assert_eq!(outcome.error, Some(LinkError::Exception(Exception::BUSY)));
    assert_eq!(
        outcome.error.expect("busy").to_string(),
        "exception 06: the device is busy"
    );
    assert_eq!(read_one(&links, &target, 5, WAIT).await, Ok(105));
}

/// After the timeout of [`SHORT_WAIT`], and before that of the next request: the device answers
/// one request after the other.
const LATE: Duration = Duration::from_millis(400);

/// Ten reads of unit 2, address after address: the fifth and the tenth get no answer.
async fn ten_reads(endpoint: Endpoint) {
    let target = common::target(endpoint, 2);
    let links = common::links();
    for address in 0..10u16 {
        let read = read_one(&links, &target, address, SHORT_WAIT).await;
        if address % 5 == 4 {
            assert_eq!(read, Err(LinkError::Timeout), "address {address}");
            assert_eq!(LinkError::Timeout.to_string(), "no answer in time");
        } else {
            assert_eq!(read, Ok(500 + address), "address {address}: its own value");
        }
    }
}

#[tokio::test]
async fn a_lost_answer_is_a_timeout_and_the_next_read_works() {
    ten_reads(field(None, None, false).await).await;
}

#[tokio::test]
async fn a_lost_answer_on_rtu_over_tcp_is_a_timeout_and_the_next_read_works() {
    ten_reads(field(None, None, true).await).await;
}

#[tokio::test]
async fn a_late_answer_is_not_taken_for_the_next_request() {
    ten_reads(field(Some(LATE), None, false).await).await;
}

/// RTU frames carry no transaction number: the late answer to address 4 is taken for address 5.
/// Opening a new connection after each timeout would leave it behind, but costs a connection per
/// silent unit in a search and forgets that an adapter echoes; which way is open.
#[tokio::test]
#[ignore = "open: a late answer on RTU over TCP is taken for the next request"]
async fn a_late_answer_on_rtu_over_tcp_is_not_taken_for_the_next_request() {
    ten_reads(field(Some(LATE), None, true).await).await;
}

#[tokio::test]
async fn a_slow_device_times_out_at_the_default_and_reads_with_a_longer_timeout() {
    let target = common::target(field(None, None, false).await, 4);
    let links = common::links();
    assert!(field::SLOW_ANSWER > ANSWER_TIMEOUT);
    assert_eq!(
        read_one(&links, &target, 1, ANSWER_TIMEOUT).await,
        Err(LinkError::Timeout)
    );
    // the late answer to the first read comes meanwhile and is not taken for this one
    let longer = field::SLOW_ANSWER * 2 + Duration::from_millis(500);
    assert_eq!(read_one(&links, &target, 2, longer).await, Ok(402));
}

fn orders() -> impl Iterator<Item = (usize, WordOrder)> {
    field::ORDERS
        .into_iter()
        .enumerate()
        .map(|(index, name)| (index, WordOrder::parse(name).expect("an order")))
}

#[tokio::test]
async fn each_word_order_reads_its_values_and_64_bit_types() {
    let target = common::target(field(None, None, false).await, 3);
    let links = common::links();
    for (index, order) in orders() {
        let points = [
            point(
                "Float 1",
                field::floats_at(index),
                DataType::F32,
                Some(order),
            ),
            point(
                "Float 2",
                field::floats_at(index) + 2,
                DataType::F32,
                Some(order),
            ),
            point("Count", field::u32_at(index), DataType::U32, Some(order)),
            point(
                "Long count",
                field::u64_at(index),
                DataType::U64,
                Some(order),
            ),
            point("Double", field::f64_at(index), DataType::F64, Some(order)),
        ];
        assert_eq!(
            texts(&links, &target, &points).await,
            ["1234.5", "21.5", "123456789", "1234567890123", "-9876.5"],
            "{order:?}"
        );
    }
    // read in the wrong order, the float is another number
    let wrong = [point("Float", field::floats_at(1), DataType::F32, None)];
    assert_ne!(texts(&links, &target, &wrong).await, ["1234.5"]);
}

#[tokio::test]
async fn the_explorer_finds_the_word_order_of_the_floats() {
    let target = common::target(field(None, None, false).await, 3);
    let links = common::links();
    let mut limits = Limits::default();
    for (index, order) in orders() {
        let explored = explore(
            &links,
            &target,
            Area::HoldingRegister,
            field::floats_at(index),
            4,
            &mut limits,
            WAIT,
        )
        .await;
        let (rows, likely) = interpret(&explored.cells, Area::HoldingRegister);
        // ABCD is what is taken without a hint
        let expected = (order != WordOrder::Abcd).then_some(order);
        assert_eq!(likely, expected, "{order:?}");
        let pair = rows[0]
            .pairs
            .iter()
            .find(|pair| pair.order == order)
            .expect("each order");
        assert_eq!(pair.float, "1234.5", "{order:?}");
        assert!(pair.plausible);
    }
}

fn list(text: &str) -> Vec<Vec<String>> {
    text.lines()
        .map(|line| line.split(';').map(String::from).collect())
        .collect()
}

#[tokio::test]
async fn a_list_numbered_from_1_reads_the_right_registers() {
    let target = common::target(field(None, None, false).await, 5);
    let links = common::links();
    // the list names no area: the user says which, as in the import's preview
    let holding = Options {
        area: Some(Area::HoldingRegister),
        ..Options::default()
    };
    for (rows, convention) in [
        (
            "Register;Name;Type\n1;Register 1;uint16\n2;Register 2;uint16\n11;Set point;float\n",
            Convention::OneBased,
        ),
        (
            "Register;Name;Type\n40001;Register 1;uint16\n40002;Register 2;uint16\n40011;Set point;float\n",
            Convention::Reference,
        ),
    ] {
        let imported = profile_import::import(&list(rows), &holding).expect("imported");
        assert_eq!(imported.convention, convention);
        assert_eq!(
            texts(&links, &target, &imported.points).await,
            ["1", "2", "21.5"]
        );
    }
    // the same list taken as counting from 0 reads one off, and the values show it
    let options = Options {
        convention: Some(Convention::ZeroBased),
        ..holding
    };
    let imported =
        profile_import::import(&list("Register;Name;Type\n1;Register 1;uint16\n"), &options)
            .expect("imported");
    assert_eq!(texts(&links, &target, &imported.points).await, ["2"]);
}

#[tokio::test]
async fn reading_goes_on_when_the_device_closes_the_connection() {
    for answers in [1, 2, 3] {
        let target = common::target(field(None, Some(answers), false).await, 5);
        let links = common::links();
        for address in 0..10 {
            assert_eq!(
                read_one(&links, &target, address, WAIT).await,
                Ok(address + 1),
                "closing after {answers}"
            );
        }
    }
}

#[tokio::test]
async fn writing_goes_on_when_the_device_closes_the_connection() {
    for answers in [3, 2, 1] {
        let target = common::target(field(None, Some(answers), false).await, 5);
        let links = common::links();
        for value in 100..104 {
            let outcome = write::write(
                &links,
                &target,
                Area::HoldingRegister,
                3,
                &[value],
                &mut Limits::default(),
                WAIT,
            )
            .await;
            assert_eq!(outcome.error, None, "closing after {answers}: {outcome:?}");
            assert_eq!(outcome.after, Some(vec![value]));
        }
    }
}
