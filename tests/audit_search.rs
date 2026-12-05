//! Audit of the device search and the map: what a stop leaves behind, and input from a site file.

mod common;

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;

use axum::http::StatusCode;
use common::call;
use modbusio::access::Limits;
use modbusio::diagnosis::Note;
use modbusio::endpoint::Endpoint;
use modbusio::protocol::Area;
use modbusio::scan::{self, Search};
use modbusio::server::{AppState, router};
use serde_json::{Value, json};

async fn finished_search(app: &axum::Router) -> Value {
    for _ in 0..400 {
        let report = call(app, "GET", "/api/scan", None).await.1;
        if report["finished"] == true {
            return report;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("the search did not end");
}

#[tokio::test]
async fn a_unit_search_stopped_before_its_end_does_not_say_nothing_answered() {
    let line = common::gateway_without_answer().await;
    let search = Arc::new(Search::default());
    search.stop.store(true, Ordering::SeqCst);
    scan::search_units(
        Arc::new(common::links()),
        Endpoint::RtuOverTcp(line),
        1,
        247,
        Duration::from_millis(100),
        0,
        search.clone(),
    )
    .await;
    let report = search.report.lock().expect("report");
    assert!(
        !report
            .notes
            .iter()
            .any(|note| matches!(note.note, Note::NothingAnswered { .. })),
        "no unit was asked: {report:?}"
    );
}

#[tokio::test]
async fn a_tcp_search_stopped_while_asking_hosts_does_not_say_no_host_is_open() {
    let app = router(Arc::new(AppState::new(None).expect("state")));
    let meter = common::meter(false).await;
    let (status, answer) = call(
        &app,
        "POST",
        "/api/scan/tcp",
        Some(json!({ "addresses": "127.0.0.1", "port": meter.port(), "timeout_ms": 300 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    // the search task has not run yet: this test's runtime has one thread, and nothing above
    // waited for it
    call(&app, "POST", "/api/scan/stop", None).await;
    let report = finished_search(&app).await;
    let codes: Vec<&Value> = report["notes"]
        .as_array()
        .expect("notes")
        .iter()
        .map(|note| &note["code"])
        .collect();
    assert!(
        !codes.contains(&&json!("no_host_open")),
        "the meter's port is open; the stop came first: {report}"
    );
}

#[tokio::test]
async fn an_exploration_with_a_limit_of_zero_from_a_site_file_still_ends() {
    let meter = common::meter(false).await;
    let mut limits = Limits {
        most_registers: 0,
        ..Limits::default()
    };
    let explored = tokio::time::timeout(
        Duration::from_secs(5),
        modbusio::explore::explore(
            &common::links(),
            &common::target(Endpoint::Tcp(meter), 1),
            Area::HoldingRegister,
            0,
            4,
            &mut limits,
            Duration::from_millis(300),
        ),
    )
    .await
    .expect("the exploration ends");
    assert_eq!(explored.cells.len(), 4, "{explored:?}");
}

#[cfg(unix)]
#[tokio::test]
async fn a_settings_search_is_refused_on_a_port_modbusio_listens_to() {
    let (_ours, theirs) = tokio_serial::SerialStream::pair().expect("a pseudo-terminal pair");
    let port = tokio_serial::SerialPort::name(&theirs).expect("its name");
    let app = router(Arc::new(AppState::new(None).expect("state")));
    let listening = {
        let app = app.clone();
        let port = port.clone();
        tokio::spawn(async move {
            call(
                &app,
                "POST",
                "/api/listen",
                Some(json!({ "port": port, "seconds": 0.2 })),
            )
            .await
        })
    };
    tokio::time::sleep(Duration::from_millis(200)).await;
    let (status, answer) = call(
        &app,
        "POST",
        "/api/scan/settings",
        Some(json!({ "port": port, "units": [1] })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{answer}");
    let (status, answer) = listening.await.expect("the listening");
    assert_eq!(status, StatusCode::OK, "{answer}");
    let (status, answer) = call(
        &app,
        "POST",
        "/api/scan/settings",
        Some(json!({ "port": port, "units": [1], "timeout_ms": 200 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "released after listening: {answer}");
    call(&app, "POST", "/api/scan/stop", None).await;
}
