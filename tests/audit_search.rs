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
