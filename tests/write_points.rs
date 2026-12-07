//! Several profile points changed at once (docs/concept-change-many.md), against the simulated
//! gateway: the drive (unit 2) and the room controller (unit 5).

mod common;

use std::sync::Arc;
use std::time::Duration;

use axum::http::StatusCode;
use common::call;
use modbusio::server::{AppState, router};
use serde_json::{Value, json};

fn app() -> axum::Router {
    router(Arc::new(AppState::new(None).expect("state")))
}

/// The drive and the room controller, each with a profile of writable points; writing unlocked.
async fn plant(app: &axum::Router) -> (String, String) {
    let address = common::gateway().await;
    let drive = format!("tcp:{address}/2");
    let room = format!("tcp:{address}/5");
    let profiles = [
        (
            &drive,
            json!({ "id": "", "name": "FU-7", "points": [
            { "name": "Set frequency", "area": "holding_register", "address": 1, "type": "u16", "factor": 0.01, "unit": "Hz", "writable": true, "min": 0, "max": 50 },
            { "name": "Ramp up", "area": "holding_register", "address": 2, "type": "u16", "factor": 0.1, "unit": "s", "writable": true },
            { "name": "Output frequency", "area": "holding_register", "address": 100, "type": "u16", "factor": 0.01, "unit": "Hz" }
        ] }),
        ),
        (
            &room,
            json!({ "id": "", "name": "RC-10", "points": [
            { "name": "Set point", "area": "holding_register", "address": 1, "type": "u16", "factor": 0.1, "unit": "°C", "writable": true }
        ] }),
        ),
    ];
    for (key, profile) in profiles {
        let (status, _) = call(app, "POST", "/api/devices/add", Some(json!({ "key": key }))).await;
        assert_eq!(status, StatusCode::OK);
        let (_, saved) = call(app, "POST", "/api/profiles", Some(profile)).await;
        let body = json!({ "key": key, "profile": saved["id"] });
        call(app, "POST", "/api/devices/update", Some(body)).await;
    }
    let (status, _) = call(
        app,
        "POST",
        "/api/session",
        Some(json!({ "unlocked": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    (drive, room)
}

fn item(key: &str, point: &str, value: &str) -> Value {
    json!({ "key": key, "point": point, "value": value })
}

/// Checks `writes`, then sends them with the old values the check read.
async fn check_and_send(app: &axum::Router, writes: Vec<Value>) -> Value {
    let (status, checked) = call(
        app,
        "POST",
        "/api/write-points",
        Some(json!({ "writes": writes, "check": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{checked}");
    let confirmed: Vec<Value> = writes
        .into_iter()
        .zip(checked["rows"].as_array().expect("rows"))
        .map(|(mut write, row)| {
            write["before"] = row["before"].clone();
            write
        })
        .collect();
    let (status, started) = call(
        app,
        "POST",
        "/api/write-points",
        Some(json!({ "writes": confirmed })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{started}");
    assert_eq!(started["running"], true);
    finished(app).await
}

async fn finished(app: &axum::Router) -> Value {
    for _ in 0..200 {
        let (_, run) = call(app, "GET", "/api/write-points", None).await;
        if run["running"] == false {
            return run;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("the set did not end");
}

fn states(run: &Value) -> Vec<String> {
    run["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .map(|row| row["state"].as_str().unwrap_or("").to_string())
        .collect()
}

async fn journal(app: &axum::Router) -> Vec<Value> {
    let (_, journal) = call(app, "GET", "/api/journal", None).await;
    journal["entries"].as_array().expect("entries").clone()
}

#[tokio::test]
async fn a_check_reads_each_old_value_and_writes_nothing() {
    let app = app();
    let (drive, room) = plant(&app).await;
    let writes = json!({ "check": true, "writes": [
        item(&drive, "Set frequency", "30"),
        item(&room, "Set point", "21"),
    ] });
    let (status, checked) = call(&app, "POST", "/api/write-points", Some(writes)).await;
    assert_eq!(status, StatusCode::OK, "{checked}");
    let rows = checked["rows"].as_array().expect("rows");
    assert_eq!(rows[0]["before"], json!([2500]));
    assert_eq!(rows[0]["before_text"], "25 Hz");
    assert_eq!(rows[0]["text"], "30 Hz");
    assert_eq!(rows[0]["holds"], false);
    assert_eq!(rows[1]["before_text"], "21 °C");
    assert_eq!(
        rows[1]["holds"], true,
        "the room controller holds 21 °C already"
    );
    assert!(journal(&app).await.is_empty());
}

#[tokio::test]
async fn a_set_is_written_point_by_point_each_logged_with_its_set() {
    let app = app();
    let (drive, room) = plant(&app).await;
    let run = check_and_send(
        &app,
        vec![
            item(&drive, "Set frequency", "30"),
            item(&drive, "Ramp up", "12"),
            item(&room, "Set point", "22,5"),
        ],
    )
    .await;
    assert_eq!(states(&run), ["written", "written", "written"], "{run}");
    let entries = journal(&app).await;
    assert_eq!(entries.len(), 3);
    let group = run["group"].as_u64().expect("group");
    assert!(
        entries.iter().all(|entry| entry["group"] == group),
        "{entries:?}"
    );
    assert_eq!(entries[0]["text"], "30 Hz");
    assert_eq!(entries[0]["before_text"], "25 Hz");
    // each line can be put back on its own, and the set as one through its ids
    let ids: Vec<Value> = entries.iter().map(|entry| entry["id"].clone()).collect();
    let (status, back) = call(&app, "POST", "/api/restore", Some(json!({ "ids": ids }))).await;
    assert_eq!(status, StatusCode::OK, "{back}");
    let (_, journal) = call(&app, "GET", "/api/journal", None).await;
    assert_eq!(journal["standing"], 0, "{journal}");
}

#[tokio::test]
async fn a_set_sent_twice_writes_nothing_the_second_time() {
    let app = app();
    let (drive, _) = plant(&app).await;
    let writes = || vec![item(&drive, "Set frequency", "31")];
    let first = check_and_send(&app, writes()).await;
    assert_eq!(states(&first), ["written"]);
    // the same set again, confirmed with the old value of before the first one
    let again = json!({ "writes": [{ "key": drive, "point": "Set frequency", "value": "31", "before": [2500] }] });
    let (status, _) = call(&app, "POST", "/api/write-points", Some(again)).await;
    assert_eq!(status, StatusCode::OK);
    let second = finished(&app).await;
    assert_eq!(states(&second), ["not_sent"], "{second}");
    assert_eq!(
        second["rows"][0]["error"],
        "not sent: it already holds the new value"
    );
    let written = journal(&app)
        .await
        .iter()
        .filter(|entry| entry["error"].is_null())
        .count();
    assert_eq!(written, 1, "the second set wrote nothing");
}

#[tokio::test]
async fn a_value_changed_since_the_confirmation_is_not_sent() {
    let app = app();
    let (drive, room) = plant(&app).await;
    // confirmed with a value the drive no longer holds; the room controller's row goes on
    let writes = json!({ "writes": [
        { "key": drive, "point": "Set frequency", "value": "40", "before": [1234] },
        { "key": room, "point": "Set point", "value": "19", "before": [210] },
    ] });
    let (status, _) = call(&app, "POST", "/api/write-points", Some(writes)).await;
    assert_eq!(status, StatusCode::OK);
    let run = finished(&app).await;
    assert_eq!(states(&run), ["not_sent", "written"], "{run}");
    assert_eq!(
        run["rows"][0]["error"],
        "not sent: the value changed since the confirmation"
    );
    let entries = journal(&app).await;
    assert_eq!(
        entries[0]["before"],
        json!([2500]),
        "the old value read is logged"
    );
    assert!(entries[0]["error"].is_string());
}

#[tokio::test]
async fn a_device_that_does_not_answer_is_not_tried_again_and_the_rest_goes_on() {
    let app = app();
    let (drive, _) = plant(&app).await;
    // a unit the gateway has nothing behind: it says so (exception 0B), so add one that is silent
    let silent = common::gateway_without_answer().await;
    let dead = format!("rtu-tcp:{silent}/7");
    call(
        &app,
        "POST",
        "/api/devices/add",
        Some(json!({ "key": dead })),
    )
    .await;
    let (_, profile) = call(
        &app,
        "POST",
        "/api/profiles",
        Some(json!({ "id": "", "name": "Dead", "points": [
        { "name": "A", "area": "holding_register", "address": 0, "type": "u16", "writable": true },
        { "name": "B", "area": "holding_register", "address": 1, "type": "u16", "writable": true }
    ] })),
    )
    .await;
    call(
        &app,
        "POST",
        "/api/devices/update",
        Some(json!({ "key": dead, "profile": profile["id"] })),
    )
    .await;
    let writes = json!({ "writes": [
        { "key": dead, "point": "A", "value": "1", "before": [0] },
        { "key": dead, "point": "B", "value": "1", "before": [0] },
        { "key": drive, "point": "Set frequency", "value": "33", "before": [2500] },
    ] });
    let (status, _) = call(&app, "POST", "/api/write-points", Some(writes)).await;
    assert_eq!(status, StatusCode::OK);
    let run = finished(&app).await;
    assert_eq!(states(&run), ["refused", "not_tried", "written"], "{run}");
    assert_eq!(
        run["rows"][1]["error"],
        "not tried: the device did not answer"
    );
}

#[tokio::test]
async fn a_set_is_refused_whole_before_anything_is_sent() {
    let app = app();
    let (drive, room) = plant(&app).await;
    let refused = |writes: Value| {
        let app = app.clone();
        async move {
            let (status, answer) = call(
                &app,
                "POST",
                "/api/write-points",
                Some(json!({ "writes": writes, "check": true })),
            )
            .await;
            (status, answer["error"].as_str().unwrap_or("").to_string())
        }
    };
    let (status, error) = refused(json!([])).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
    let many: Vec<Value> = (0..101)
        .map(|_| item(&drive, "Set frequency", "1"))
        .collect();
    let (_, error) = refused(json!(many)).await;
    assert!(error.contains("at most 100"), "{error}");
    let (_, error) = refused(json!([
        item(&drive, "Set frequency", "1"),
        item(&drive, "Set frequency", "2")
    ]))
    .await;
    assert!(error.contains("named twice"), "{error}");
    let (status, error) = refused(json!([
        item(&room, "Set point", "20"),
        item(&drive, "Output frequency", "1")
    ]))
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert!(
        error.contains("Output frequency") && error.contains("not marked writable"),
        "{error}"
    );
    let (status, error) = refused(json!([item(&drive, "Set frequency", "70")])).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(error.contains("Set frequency"), "{error}");
    // without the old value confirmed nothing is written
    let (status, answer) = call(
        &app,
        "POST",
        "/api/write-points",
        Some(json!({ "writes": [item(&drive, "Set frequency", "30")] })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{answer}");
    // locked: refused, also the check
    call(
        &app,
        "POST",
        "/api/session",
        Some(json!({ "unlocked": false })),
    )
    .await;
    let (status, _) = refused(json!([item(&drive, "Set frequency", "30")])).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert!(journal(&app).await.is_empty());
}

#[tokio::test]
async fn while_a_set_runs_other_writes_wait_and_stop_ends_it_after_the_point_in_flight() {
    let app = app();
    let (drive, room) = plant(&app).await;
    // a silent device first: its wait keeps the set running long enough to look at it
    let silent = common::gateway_without_answer().await;
    let dead = format!("rtu-tcp:{silent}/7");
    call(
        &app,
        "POST",
        "/api/devices/add",
        Some(json!({ "key": dead })),
    )
    .await;
    let (_, profile) = call(
        &app,
        "POST",
        "/api/profiles",
        Some(json!({ "id": "", "name": "Dead", "points": [
        { "name": "A", "area": "holding_register", "address": 0, "type": "u16", "writable": true }
    ] })),
    )
    .await;
    call(
        &app,
        "POST",
        "/api/devices/update",
        Some(json!({ "key": dead, "profile": profile["id"] })),
    )
    .await;
    let writes = json!({ "writes": [
        { "key": dead, "point": "A", "value": "1", "before": [0] },
        { "key": drive, "point": "Set frequency", "value": "33", "before": [2500] },
        { "key": room, "point": "Set point", "value": "19", "before": [210] },
    ] });
    let (status, _) = call(&app, "POST", "/api/write-points", Some(writes)).await;
    assert_eq!(status, StatusCode::OK);
    let single = json!({ "key": drive, "point": "Ramp up", "value": "5" });
    let (status, answer) = call(&app, "POST", "/api/write", Some(single)).await;
    assert_eq!(status, StatusCode::CONFLICT, "{answer}");
    assert_eq!(answer["error"], "a change of several points is under way");
    let (status, _) = call(&app, "POST", "/api/restore", Some(json!({ "all": true }))).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let another = json!({ "writes": [item(&room, "Set point", "20")], "check": true });
    let (status, _) = call(&app, "POST", "/api/write-points", Some(another)).await;
    assert_eq!(status, StatusCode::CONFLICT);
    // stopped while the silent device's point is in flight: that one ends, the rest is not sent
    for _ in 0..100 {
        let (_, run) = call(&app, "GET", "/api/write-points", None).await;
        if run["rows"][0]["state"] == "writing" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    let (_, stopping) = call(&app, "POST", "/api/write-points/stop", None).await;
    assert_eq!(stopping["stopping"], true);
    let run = finished(&app).await;
    assert_eq!(states(&run), ["refused", "not_sent", "not_sent"], "{run}");
    assert_eq!(run["rows"][1]["error"], "not sent: stopped");
    // after the set, a single write goes through again
    let single = json!({ "key": drive, "point": "Ramp up", "value": "5" });
    let (status, _) = call(&app, "POST", "/api/write", Some(single)).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn locked_midway_the_rest_of_the_set_is_not_sent() {
    let app = app();
    let (drive, room) = plant(&app).await;
    let silent = common::gateway_without_answer().await;
    let dead = format!("rtu-tcp:{silent}/7");
    call(
        &app,
        "POST",
        "/api/devices/add",
        Some(json!({ "key": dead })),
    )
    .await;
    let points = json!({ "id": "", "name": "Dead", "points": [
        { "name": "A", "area": "holding_register", "address": 0, "type": "u16", "writable": true }
    ] });
    let (_, profile) = call(&app, "POST", "/api/profiles", Some(points)).await;
    let body = json!({ "key": dead, "profile": profile["id"] });
    call(&app, "POST", "/api/devices/update", Some(body)).await;
    let writes = json!({ "writes": [
        { "key": dead, "point": "A", "value": "1", "before": [0] },
        { "key": drive, "point": "Set frequency", "value": "33", "before": [2500] },
        { "key": room, "point": "Set point", "value": "19", "before": [210] },
    ] });
    call(&app, "POST", "/api/write-points", Some(writes)).await;
    for _ in 0..100 {
        let (_, run) = call(&app, "GET", "/api/write-points", None).await;
        if run["rows"][0]["state"] == "writing" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    call(
        &app,
        "POST",
        "/api/session",
        Some(json!({ "unlocked": false })),
    )
    .await;
    let run = finished(&app).await;
    assert_eq!(states(&run), ["refused", "not_sent", "not_sent"], "{run}");
    let error = run["rows"][1]["error"].as_str().unwrap_or("");
    assert!(error.contains("writing is locked"), "{error}");
    let sent = journal(&app)
        .await
        .iter()
        .filter(|entry| entry["device"] != dead.as_str())
        .count();
    assert_eq!(
        sent, 0,
        "nothing of the drive or the room controller was read or written"
    );
}
