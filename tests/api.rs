//! The web API without a browser, against the simulated devices: the router is called directly.

mod common;

use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use common::call;
use modbusio::server::{AppState, router};
use serde_json::{Value, json};
use tower::ServiceExt;

fn app() -> axum::Router {
    router(Arc::new(AppState::new(None).expect("state")))
}

async fn drive_on_site(app: &axum::Router) -> String {
    let address = common::gateway().await;
    let key = format!("tcp:{address}/2");
    let (status, _) = call(
        app,
        "POST",
        "/api/devices/add",
        Some(json!({ "key": key, "name": "Drive" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    key
}

fn drive_profile() -> Value {
    json!({
        "id": "", "name": "FU-7", "points": [
            { "name": "Set frequency", "area": "holding_register", "address": 1, "type": "u16", "factor": 0.01, "unit": "Hz", "writable": true, "min": 0, "max": 50 },
            { "name": "Output frequency", "area": "holding_register", "address": 100, "type": "u16", "factor": 0.01, "unit": "Hz" },
            { "name": "Run", "area": "coil", "address": 0, "type": "bool", "writable": true },
            { "name": "Ready", "area": "discrete_input", "address": 0, "type": "bool" }
        ]
    })
}

#[tokio::test]
async fn a_device_added_by_hand_is_asked_whether_it_answers() {
    let app = app();
    let address = common::gateway().await;
    let add = |key: String| json!({ "key": key });
    let (status, site) = call(
        &app,
        "POST",
        "/api/devices/add",
        Some(add(format!("tcp:{address}/2"))),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{site}");
    assert_eq!(site["check"], json!({ "answered": true, "error": null }));
    assert_eq!(site["devices"].as_array().map(Vec::len), Some(1));
    // behind the gateway unit 9 is not reached: the gateway says so, the device is kept anyway
    let (_, site) = call(
        &app,
        "POST",
        "/api/devices/add",
        Some(add(format!("tcp:{address}/9"))),
    )
    .await;
    assert_eq!(
        site["check"],
        json!({ "answered": false, "error": "exception_0b" })
    );
    let (_, site) = call(
        &app,
        "POST",
        "/api/devices/add",
        Some(add("tcp:127.0.0.1:1/1".into())),
    )
    .await;
    assert_eq!(site["check"]["error"], "open");
    // a serial line is not asked: another master may be active on it
    let (_, site) = call(
        &app,
        "POST",
        "/api/devices/add",
        Some(add(format!("rtu-tcp:{address}/3"))),
    )
    .await;
    assert_eq!(site["check"], Value::Null);
    assert_eq!(site["devices"].as_array().map(Vec::len), Some(4));
}

#[tokio::test]
async fn info_names_the_program() {
    let (status, info) = call(&app(), "GET", "/api/info", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(info["program"], "modbusio");
    assert_eq!(info["ai_access"], true, "AI access is offered off Android");
    // built from a git checkout: the version stays a release number, the commit stands beside it
    assert_eq!(info["version"], env!("CARGO_PKG_VERSION"));
    let commit = info["commit"].as_str().expect("commit");
    assert!(
        commit.len() == 7 && commit.chars().all(|c| c.is_ascii_hexdigit()),
        "{commit}"
    );
}

#[tokio::test]
async fn foreign_pages_are_refused() {
    let state = AppState {
        web_address: Some("127.0.0.1:8082".parse().expect("address")),
        ..AppState::new(None).expect("state")
    };
    let app = router(Arc::new(state));
    let request = Request::builder()
        .uri("/api/info")
        .header(header::HOST, "127.0.0.1:8082")
        .header(header::ORIGIN, "http://evil.example")
        .body(Body::empty())
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("answer");
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    // the AI's endpoint and the answer to its requests are guarded as every route
    for (path, body) in [
        ("/mcp", r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#),
        ("/api/ai-requests/answer", r#"{"id":"x","allow":true}"#),
    ] {
        let request = Request::builder()
            .method("POST")
            .uri(path)
            .header(header::HOST, "127.0.0.1:8082")
            .header(header::ORIGIN, "http://evil.example")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body))
            .expect("request");
        let response = app.clone().oneshot(request).await.expect("answer");
        assert_eq!(response.status(), StatusCode::FORBIDDEN, "{path}");
    }
}

#[tokio::test]
async fn a_device_with_a_profile_is_read() {
    let app = app();
    let key = drive_on_site(&app).await;
    let (status, read) = call(
        &app,
        "POST",
        "/api/devices/read",
        Some(json!({ "key": key })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "no profile yet: {read}");
    let (status, profile) = call(&app, "POST", "/api/profiles", Some(drive_profile())).await;
    assert_eq!(status, StatusCode::OK, "{profile}");
    assert_eq!(profile["id"], "fu-7");
    let (status, _) = call(
        &app,
        "POST",
        "/api/devices/update",
        Some(json!({ "key": key, "profile": "fu-7" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, read) = call(
        &app,
        "POST",
        "/api/devices/read",
        Some(json!({ "key": key })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{read}");
    let texts: Vec<&str> = read["points"]
        .as_array()
        .expect("points")
        .iter()
        .map(|point| point["reading"]["text"].as_str().unwrap_or(""))
        .collect();
    assert_eq!(texts, ["25 Hz", "24.98 Hz", "0", "1"]);
    assert_eq!(read["failed"], 0);
    // across devices, as the watch list reads: with what a row needs to offer a change
    let items = json!({ "items": [
        { "key": key, "point": "Set frequency" },
        { "key": key, "point": "Ready" },
    ] });
    let (status, values) = call(&app, "POST", "/api/values", Some(items)).await;
    assert_eq!(status, StatusCode::OK, "{values}");
    assert_eq!(values[0]["reading"]["text"], "25 Hz");
    assert_eq!(values[0]["writable"], true);
    assert_eq!(values[0]["area"], "holding_register");
    assert_eq!(values[0]["type"], "u16");
    assert_eq!(values[0]["max"], 50.0);
    assert_eq!(values[1]["writable"], false);
    assert_eq!(values[1]["type"], "bool");
}

#[tokio::test]
async fn decimals_round_the_readings_text_but_not_what_a_write_names() {
    let app = app();
    let key = drive_on_site(&app).await;
    let mut profile = drive_profile();
    profile["points"][0]["decimals"] = json!(0);
    let (status, saved) = call(&app, "POST", "/api/profiles", Some(profile)).await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["points"][0]["decimals"], 0);
    call(
        &app,
        "POST",
        "/api/devices/update",
        Some(json!({ "key": key, "profile": "fu-7" })),
    )
    .await;
    call(
        &app,
        "POST",
        "/api/session",
        Some(json!({ "unlocked": true })),
    )
    .await;
    let write = json!({ "key": key, "point": "Set frequency", "value": "30.25" });
    let mut check = write.clone();
    check["check"] = json!(true);
    let (_, checked) = call(&app, "POST", "/api/write", Some(check)).await;
    assert_eq!(checked["text"], "30.25 Hz", "{checked}");
    let (status, entry) = call(&app, "POST", "/api/write", Some(write)).await;
    assert_eq!(status, StatusCode::OK, "{entry}");
    assert_eq!(entry["text"], "30.25 Hz");
    assert_eq!(entry["before_text"], "25 Hz");
    let (_, read) = call(
        &app,
        "POST",
        "/api/devices/read",
        Some(json!({ "key": key, "points": ["Set frequency"] })),
    )
    .await;
    assert_eq!(read["points"][0]["decimals"], 0, "{read}");
    assert_eq!(read["points"][0]["reading"]["text"], "30 Hz");
    assert_eq!(read["points"][0]["reading"]["value"], 30.25);
}

#[tokio::test]
async fn writing_needs_the_unlock_and_can_be_put_back() {
    let app = app();
    let key = drive_on_site(&app).await;
    call(&app, "POST", "/api/profiles", Some(drive_profile())).await;
    call(
        &app,
        "POST",
        "/api/devices/update",
        Some(json!({ "key": key, "profile": "fu-7" })),
    )
    .await;
    let write = json!({ "key": key, "point": "Set frequency", "value": "30" });
    let (status, refused) = call(&app, "POST", "/api/write", Some(write.clone())).await;
    assert_eq!(status, StatusCode::CONFLICT, "{refused}");
    call(
        &app,
        "POST",
        "/api/session",
        Some(json!({ "unlocked": true })),
    )
    .await;
    let (status, _) = call(
        &app,
        "POST",
        "/api/write",
        Some(json!({ "key": key, "point": "Set frequency", "value": "60" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "above the point's max");
    // checking a value, as the confirmation is asked, writes nothing and logs nothing
    let check = |value: &str| json!({ "key": key, "point": "Set frequency", "value": value, "check": true });
    let (status, refused) = call(&app, "POST", "/api/write", Some(check("abc"))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
    let (status, checked) = call(&app, "POST", "/api/write", Some(check("30"))).await;
    assert_eq!(status, StatusCode::OK, "{checked}");
    assert_eq!(checked, json!({ "checked": true, "text": "30 Hz" }));
    let (_, journal) = call(&app, "GET", "/api/journal", None).await;
    assert_eq!(journal["entries"], json!([]), "a check is not logged");
    let (status, entry) = call(&app, "POST", "/api/write", Some(write)).await;
    assert_eq!(status, StatusCode::OK, "{entry}");
    assert_eq!(entry["before"], json!([2500]));
    assert_eq!(entry["after"], json!([3000]));
    assert_eq!(entry["before_text"], "25 Hz");
    // a second write to the same place: putting back still means the value before the first
    let again = json!({ "key": key, "point": "Set frequency", "value": "35" });
    let (status, entry) = call(&app, "POST", "/api/write", Some(again)).await;
    assert_eq!(status, StatusCode::OK, "{entry}");
    assert_eq!(entry["before_text"], "30 Hz");
    let (status, coil) = call(
        &app,
        "POST",
        "/api/write",
        Some(json!({ "key": key, "point": "Run", "value": "on" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{coil}");
    let (_, journal) = call(&app, "GET", "/api/journal", None).await;
    assert_eq!(journal["standing"], 2);
    let standing = &journal["entries"][1];
    assert_eq!(standing["standing"], true, "{standing}");
    assert_eq!(standing["original"], json!([2500]));
    assert_eq!(standing["original_text"], "25 Hz");
    let (status, restored) = call(&app, "POST", "/api/restore", Some(json!({ "all": true }))).await;
    assert_eq!(status, StatusCode::OK, "{restored}");
    // the newest, the coil, goes back first
    let put_back = &restored["results"][1]["entry"];
    assert_eq!(put_back["written"], json!([2500]), "{restored}");
    assert_eq!(put_back["text"], "25 Hz", "the words of the value written");
    let (_, journal) = call(&app, "GET", "/api/journal", None).await;
    assert_eq!(journal["standing"], 0, "{journal}");
    let (_, read) = call(
        &app,
        "POST",
        "/api/devices/read",
        Some(json!({ "key": key, "points": ["Set frequency", "Run"] })),
    )
    .await;
    assert_eq!(read["points"][0]["reading"]["text"], "25 Hz");
    assert_eq!(read["points"][1]["reading"]["text"], "0");
}

#[tokio::test]
async fn a_raw_write_needs_its_own_confirmation() {
    let app = app();
    let key = drive_on_site(&app).await;
    call(
        &app,
        "POST",
        "/api/session",
        Some(json!({ "unlocked": true })),
    )
    .await;
    let raw = json!({ "area": "holding_register", "address": 2, "type": "u16" });
    let (status, _) = call(
        &app,
        "POST",
        "/api/write",
        Some(json!({ "key": key, "raw": raw, "value": "250" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, entry) = call(
        &app,
        "POST",
        "/api/write",
        Some(json!({ "key": key, "raw": raw, "value": "250", "confirm_raw": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{entry}");
    assert_eq!(entry["written"], json!([250]));
    let (_, refused) = call(&app, "POST", "/api/write", Some(json!({ "key": key, "raw": { "area": "holding_register", "address": 100, "type": "u16" }, "value": "1", "confirm_raw": true }))).await;
    assert!(
        refused["error"].is_string(),
        "a read-only register refuses: {refused}"
    );
}

#[tokio::test]
async fn nothing_is_written_to_unit_0_the_broadcast() {
    let app = app();
    let address = common::meter(false).await;
    let key = format!("tcp:{address}/0");
    call(
        &app,
        "POST",
        "/api/devices/add",
        Some(json!({ "key": key })),
    )
    .await;
    call(
        &app,
        "POST",
        "/api/session",
        Some(json!({ "unlocked": true })),
    )
    .await;
    let raw = json!({ "area": "holding_register", "address": 100, "type": "u16" });
    let (status, answer) = call(
        &app,
        "POST",
        "/api/write",
        Some(json!({ "key": key, "raw": raw, "value": "60", "confirm_raw": true })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{answer}");
    assert!(
        answer["error"]
            .as_str()
            .expect("error")
            .contains("broadcast")
    );
}

#[tokio::test]
async fn the_explorer_finds_the_addresses_and_the_limit() {
    let app = app();
    let key = drive_on_site(&app).await;
    let (status, explored) = call(
        &app,
        "POST",
        "/api/explore",
        Some(json!({ "key": key, "area": "holding_register", "start": 0, "count": 120 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(explored["found"], 8);
    assert!(
        explored["limits"]["most_registers"]
            .as_u64()
            .expect("limit")
            <= 16
    );
    let (status, _) = call(
        &app,
        "POST",
        "/api/explore",
        Some(json!({ "key": key, "area": "holding_register", "start": 0, "count": 5000 })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

fn addresses_with_data(explored: &Value) -> Vec<u64> {
    explored["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .filter(|row| !row["value"].is_null())
        .map(|row| row["address"].as_u64().expect("address"))
        .collect()
}

#[tokio::test]
async fn what_was_explored_is_read_again_in_the_blocks_the_device_takes() {
    let app = app();
    let key = drive_on_site(&app).await;
    let (_, explored) = call(
        &app,
        "POST",
        "/api/explore",
        Some(json!({ "key": key, "area": "holding_register", "start": 0, "count": 120 })),
    )
    .await;
    let found = addresses_with_data(&explored);
    let again = json!({ "key": key, "area": "holding_register", "addresses": found });
    let (status, read) = call(&app, "POST", "/api/explore/again", Some(again)).await;
    assert_eq!(status, StatusCode::OK, "{read}");
    assert_eq!(read["found"], 8, "{read}");
    assert_eq!(
        addresses_with_data(&read),
        found,
        "only the addresses asked for"
    );
    assert_eq!(read["rows"][1]["value"], 2500);
    assert!(read["stopped"].is_null());
    assert_eq!(read["serial_line"], false);
    assert!(read["took_ms"].is_u64());
    let (status, _) = call(
        &app,
        "POST",
        "/api/explore/again",
        Some(json!({ "key": key, "area": "holding_register", "addresses": [] })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let too_many: Vec<u16> = (0..2001).collect();
    let (status, _) = call(
        &app,
        "POST",
        "/api/explore/again",
        Some(json!({ "key": key, "area": "holding_register", "addresses": too_many })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = call(
        &app,
        "POST",
        "/api/explore/again",
        Some(json!({ "key": "not a device", "area": "holding_register", "addresses": [0] })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn a_register_that_moves_reads_otherwise_the_next_time() {
    let app = app();
    let key = format!("tcp:{}/1", common::meter(false).await);
    let again = json!({ "key": key, "area": "input_register", "addresses": [20, 21] });
    let (_, first) = call(&app, "POST", "/api/explore/again", Some(again.clone())).await;
    tokio::time::sleep(Duration::from_millis(1100)).await;
    let (_, second) = call(&app, "POST", "/api/explore/again", Some(again)).await;
    assert_ne!(
        first["rows"][1]["value"], second["rows"][1]["value"],
        "{first} {second}"
    );
}

#[tokio::test]
async fn a_silent_device_costs_one_timeout_per_round_and_says_so() {
    let app = app();
    let key = format!("rtu-tcp:{}/1", common::gateway_without_answer().await);
    let again =
        json!({ "key": key, "area": "holding_register", "addresses": [0, 1, 50, 100, 200] });
    let (status, read) = call(&app, "POST", "/api/explore/again", Some(again)).await;
    assert_eq!(status, StatusCode::OK, "{read}");
    assert_eq!(read["stopped"]["code"], "timeout", "{read}");
    assert_eq!(read["serial_line"], true);
    assert_eq!(read["found"], 0);
    let rows = read["rows"].as_array().expect("rows");
    assert_eq!(rows.len(), 5);
    assert!(rows.iter().all(|row| row["error"] == "timeout"), "{read}");
    assert!(
        read["took_ms"].as_u64().expect("took") < 3000,
        "one timeout, not one per block: {read}"
    );
}

#[tokio::test]
async fn an_imported_list_is_previewed_with_values_from_the_device() {
    let app = app();
    let address = common::gateway().await;
    let key = format!("tcp:{address}/1");
    call(
        &app,
        "POST",
        "/api/devices/add",
        Some(json!({ "key": key })),
    )
    .await;
    let list = "Register;Name;Type;Unit\n40001;Energy;float;kWh\n40003;Flow temperature;float;°C\n40009;Volume;uint16;m³\n";
    let encoded = base64(list.as_bytes());
    let (status, preview) = call(&app, "POST", "/api/profiles/import", Some(json!({ "file_name": "hm50.csv", "content_base64": encoded, "key": key, "order": "CDAB" }))).await;
    assert_eq!(status, StatusCode::OK, "{preview}");
    assert_eq!(preview["imported"]["convention"], "reference");
    assert_eq!(
        preview["imported"]["points"]
            .as_array()
            .expect("points")
            .len(),
        3
    );
    assert_eq!(preview["preview"][0]["text"], "1234.5 kWh");
}

#[tokio::test]
async fn a_search_of_the_units_behind_a_gateway_adds_them_to_the_site() {
    let app = app();
    let address = common::gateway().await;
    let (status, _) = call(
        &app,
        "POST",
        "/api/scan/units",
        Some(
            json!({ "endpoint": format!("tcp:{address}"), "from": 1, "to": 6, "timeout_ms": 300 }),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = call(
        &app,
        "POST",
        "/api/scan/units",
        Some(json!({ "endpoint": format!("tcp:{address}") })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "one search at a time");
    // what it finds joins the open site, so no other site is opened meanwhile
    let other = json!({ "name": "Other plant" });
    let (status, refused) = call(&app, "POST", "/api/sites/new", Some(other)).await;
    assert_eq!(status, StatusCode::CONFLICT, "{refused}");
    let mut report = json!({});
    for _ in 0..100 {
        report = call(&app, "GET", "/api/scan", None).await.1;
        if report["finished"] == true {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    let keys: Vec<&str> = report["devices"]
        .as_array()
        .expect("devices")
        .iter()
        .filter_map(|device| device["key"].as_str())
        .collect();
    assert_eq!(keys.len(), 3, "{report}");
    let (_, site) = call(&app, "GET", "/api/site", None).await;
    assert_eq!(site["devices"].as_array().expect("devices").len(), 3);
}

/// Waits until the search ends; its report.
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
async fn a_narrowed_search_names_a_gateway_and_its_units_are_searched_as_a_second_step() {
    let app = app();
    let gateway = common::gateway_answering_after(Duration::from_millis(2)).await;
    let (status, refused) = call(&app, "POST", "/api/scan/gateways", Some(json!({}))).await;
    assert_eq!(status, StatusCode::CONFLICT, "no gateway yet: {refused}");
    let (status, answer) = call(
        &app,
        "POST",
        "/api/scan/tcp",
        Some(json!({ "addresses": "127.0.0.1, 127.0.0.250-251", "port": gateway.port(), "timeout_ms": 300 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    let report = finished_search(&app).await;
    assert_eq!(report["hosts"][0]["gateway"], true, "{report}");
    let (_, site) = call(&app, "GET", "/api/site", None).await;
    // the search stays fast: unit 1 answered, the units behind are not searched yet
    assert_eq!(site["devices"].as_array().expect("devices").len(), 1);
    assert_eq!(
        site["gateways"],
        json!([{ "address": gateway.to_string(), "units_searched": false }])
    );

    for (body, expected) in [
        (json!({ "gateways": [] }), StatusCode::BAD_REQUEST),
        (
            json!({ "gateways": ["10.0.0.9:502"] }),
            StatusCode::NOT_FOUND,
        ),
        (json!({ "retries": 6 }), StatusCode::BAD_REQUEST),
    ] {
        let (status, answer) = call(&app, "POST", "/api/scan/gateways", Some(body)).await;
        assert_eq!(status, expected, "{answer}");
    }
    let (status, answer) = call(
        &app,
        "POST",
        "/api/scan/gateways",
        Some(json!({ "gateways": [gateway.to_string()], "timeout_ms": 300 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    let report = finished_search(&app).await;
    assert_eq!(
        report["devices"].as_array().expect("devices").len(),
        3,
        "{report}"
    );
    let (_, site) = call(&app, "GET", "/api/site", None).await;
    let units: Vec<&str> = site["devices"]
        .as_array()
        .expect("devices")
        .iter()
        .filter_map(|device| device["key"].as_str())
        .collect();
    assert_eq!(units.len(), 3, "{site}");
    assert_eq!(site["gateways"][0]["units_searched"], true);

    // taking the gateway's wire off the site takes the gateway too
    let (status, site) = call(
        &app,
        "POST",
        "/api/devices/remove-line",
        Some(json!({ "line": gateway.to_string() })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{site}");
    assert_eq!(site["gateways"], json!([]));
}

#[tokio::test]
async fn report_server_id_is_shown_in_parts_and_kept_and_a_refusal_named() {
    let app = app();
    let key = drive_on_site(&app).await;
    let (status, answer) = call(
        &app,
        "POST",
        "/api/devices/server-id",
        Some(json!({ "key": key })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer["error"], Value::Null);
    assert_eq!(answer["server_id"], json!({ "hex": "07", "text": "" }));
    assert_eq!(answer["run_indicator"], "off");
    assert_eq!(answer["additional"]["text"], "FU-7 3.04");
    assert_eq!(answer["additional"]["hex"], "46 55 2D 37 20 33 2E 30 34");
    assert_eq!(answer["bytes"], "07 00 46 55 2D 37 20 33 2E 30 34");
    let (_, site) = call(&app, "GET", "/api/site", None).await;
    assert_eq!(site["devices"][0]["server_id"], "07 · FU-7 3.04");
    // the room controller does not offer 0x11: exception 01, said in the answer
    let room = key.replace("/2", "/5");
    call(
        &app,
        "POST",
        "/api/devices/add",
        Some(json!({ "key": room })),
    )
    .await;
    let (status, refused) = call(
        &app,
        "POST",
        "/api/devices/server-id",
        Some(json!({ "key": room })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{refused}");
    assert_eq!(refused["error"]["code"], "exception_01");
    let (status, _) = call(
        &app,
        "POST",
        "/api/devices/server-id",
        Some(json!({ "key": "tcp:127.0.0.1:1/1" })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "a device not on the site");
}

#[tokio::test]
async fn test_connection_times_the_connect_and_reads_the_first_register() {
    let app = app();
    let address = common::gateway().await;
    let test = |key: String| {
        let app = app.clone();
        async move {
            let (status, answer) = call(
                &app,
                "POST",
                "/api/devices/test",
                Some(json!({ "key": key })),
            )
            .await;
            assert_eq!(status, StatusCode::OK, "{answer}");
            answer
        }
    };
    // a device not on the site: connect time, then holding register 0
    let answer = test(format!("tcp:{address}/2")).await;
    assert_eq!(answer["connect"]["ok"], true);
    assert!(answer["connect"]["ms"].is_u64());
    assert_eq!(answer["read"]["ok"], true);
    assert!(answer["read"]["ms"].is_u64());
    assert_eq!(answer["area"], "holding_register");
    assert_eq!(answer["address"], 0);
    // a unit the gateway cannot reach, on the connection now open: it is used as it is, not torn
    // down (a device with one connection would lose its live reading), and the exception named
    let answer = test(format!("tcp:{address}/9")).await;
    assert_eq!(
        answer["connect"],
        json!({ "ok": true, "open": true }),
        "{answer}"
    );
    assert_eq!(answer["read"]["ok"], false);
    assert_eq!(answer["read"]["code"], "exception_0b");
    assert_eq!(answer["read"]["answered"], false);
    // nothing listens on the port: refused, no read
    let answer = test("tcp:127.0.0.1:1/1".into()).await;
    assert_eq!(answer["connect"]["code"], "refused");
    assert_eq!(answer["read"], Value::Null);
    // a device on the site with a profile: its first known register
    let key = drive_on_site(&app).await;
    call(&app, "POST", "/api/profiles", Some(drive_profile())).await;
    let update = json!({ "key": key, "profile": "fu-7" });
    call(&app, "POST", "/api/devices/update", Some(update)).await;
    let answer = test(key).await;
    assert_eq!(answer["read"]["ok"], true);
    assert_eq!(answer["address"], 1);
    // a serial line: no connect step, the read only
    #[cfg(unix)]
    {
        let answer = test(format!("serial:{}:9600:8N1/1", common::trunk())).await;
        assert_eq!(answer["connect"], Value::Null);
        assert_eq!(answer["read"]["ok"], true, "{answer}");
    }
    let (status, _) = call(
        &app,
        "POST",
        "/api/devices/test",
        Some(json!({ "key": "nonsense" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn wrong_requests_are_refused_in_words() {
    let app = app();
    for (path, body) in [
        (
            "/api/scan/units",
            json!({ "endpoint": "tcp:10.0.0.1", "from": 0, "to": 5 }),
        ),
        (
            "/api/scan/units",
            json!({ "endpoint": "serial:COM3:fast:8E1" }),
        ),
        ("/api/scan/tcp", json!({ "subnet": "10.0.0.0/8" })),
        ("/api/scan/tcp", json!({ "addresses": "10.0.0.40-20" })),
        (
            "/api/scan/tcp",
            json!({ "subnet": "10.0.0.0/24", "addresses": "10.0.0.5" }),
        ),
        ("/api/devices/add", json!({ "key": "10.0.0.1" })),
        (
            "/api/profiles",
            json!({ "id": "", "name": "", "points": [] }),
        ),
        (
            "/api/profiles",
            json!({ "id": "", "name": "X", "points": [{ "name": "a", "area": "coil", "address": 0, "type": "f32" }] }),
        ),
    ] {
        let (status, answer) = call(&app, "POST", path, Some(body.clone())).await;
        assert!(status.is_client_error(), "{path} {body}: {status}");
        assert!(
            answer["error"].is_string() || answer.is_string(),
            "{path}: {answer}"
        );
    }
}

#[tokio::test]
async fn a_site_file_is_checked_whole_before_anything_of_it_is_kept() {
    let folder = std::env::temp_dir().join(format!("modbusio-api-site-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&folder);
    let data = folder.join("data");
    let app = router(Arc::new(AppState::new(Some(data.clone())).expect("state")));
    let device = json!({ "key": "tcp:10.0.0.5:502/1", "name": "Drive", "profile": "fu-7" });
    let file = |profile_id: &str| {
        let mut profile = drive_profile();
        profile["id"] = json!(profile_id);
        json!({
            "modbusio_site": 1,
            "site": { "id": "plant", "name": "Plant", "devices": [device.clone(), device.clone()] },
            "profiles": [profile],
        })
    };

    // a profile's id names its file: one that leads out of the data folder is refused
    let (status, refused) = call(&app, "POST", "/api/site.json", Some(file("../../escaped"))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
    assert!(!folder.join("escaped.json").exists());
    let (_, sites) = call(&app, "GET", "/api/sites", None).await;
    assert_eq!(sites.as_array().map(Vec::len), Some(1), "no site was added");

    let (status, site) = call(&app, "POST", "/api/site.json", Some(file("fu-7"))).await;
    assert_eq!(status, StatusCode::OK, "{site}");
    assert_eq!(site["name"], "Plant");
    let devices = site["devices"].as_array().expect("devices");
    assert_eq!(devices.len(), 1, "a device named twice is there once");
    assert_eq!(devices[0]["profile_name"], "FU-7");
    assert!(data.join("profiles/fu-7.json").exists());

    let (status, exported) = call(&app, "GET", "/api/site.json", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(exported["modbusio_site"], 1);
    assert_eq!(exported["site"]["devices"][0]["key"], "tcp:10.0.0.5:502/1");
    assert_eq!(exported["profiles"][0]["id"], "fu-7");
    let _ = std::fs::remove_dir_all(folder);
}

#[tokio::test]
async fn several_raw_values_are_written_at_once_and_put_back_each_alone() {
    let app = app();
    let key = drive_on_site(&app).await;
    // the two ramps, 300 each
    let many = |address: u16, values: Value| json!({ "key": key, "area": "holding_register", "address": address, "values": values, "confirm_raw": true });
    let (status, refused) = call(
        &app,
        "POST",
        "/api/write-many",
        Some(many(2, json!(["7", "9"]))),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "locked: {refused}");
    call(
        &app,
        "POST",
        "/api/session",
        Some(json!({ "unlocked": true })),
    )
    .await;
    let mut unconfirmed = many(2, json!(["7", "9"]));
    unconfirmed["confirm_raw"] = json!(false);
    let (status, _) = call(&app, "POST", "/api/write-many", Some(unconfirmed)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, refused) = call(
        &app,
        "POST",
        "/api/write-many",
        Some(many(0, json!(vec!["1"; 124]))),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        refused["error"],
        "at most 123 holding registers in one write (Modbus Application Protocol 1.1b3, 6.12)"
    );
    let coils = json!({ "key": key, "area": "coil", "address": 0, "values": vec!["on"; 1969], "confirm_raw": true });
    let (status, refused) = call(&app, "POST", "/api/write-many", Some(coils)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
    // a check, as the confirmation is asked: one typed value over two registers
    let mut typed = many(2, json!(["458761"]));
    typed["type"] = json!("u32");
    typed["check"] = json!(true);
    let (status, checked) = call(&app, "POST", "/api/write-many", Some(typed)).await;
    assert_eq!(status, StatusCode::OK, "{checked}");
    assert_eq!(
        checked,
        json!({ "checked": true, "texts": ["458761"], "registers": [7, 9] })
    );
    let (_, journal) = call(&app, "GET", "/api/journal", None).await;
    assert_eq!(journal["entries"], json!([]), "a check is not logged");

    let (status, written) = call(
        &app,
        "POST",
        "/api/write-many",
        Some(many(2, json!(["7", "9"]))),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{written}");
    let entries = written["entries"].as_array().expect("entries");
    let each: Vec<(&Value, &Value, &Value)> = entries
        .iter()
        .map(|entry| (&entry["address"], &entry["before"], &entry["after"]))
        .collect();
    assert_eq!(
        each,
        [
            (&json!(2), &json!([300]), &json!([7])),
            (&json!(3), &json!([300]), &json!([9]))
        ]
    );
    let (_, journal) = call(&app, "GET", "/api/journal", None).await;
    assert_eq!(journal["standing"], 2, "a line per address");
    // one address put back alone, the other stays
    let first = entries[0]["id"].clone();
    let (status, restored) = call(
        &app,
        "POST",
        "/api/restore",
        Some(json!({ "ids": [first] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{restored}");
    let ramps = json!({ "key": key, "area": "holding_register", "start": 2, "count": 2 });
    let held = |explored: &Value| -> Vec<Value> {
        explored["rows"]
            .as_array()
            .expect("rows")
            .iter()
            .map(|row| row["value"].clone())
            .collect()
    };
    let (_, explored) = call(&app, "POST", "/api/explore", Some(ramps.clone())).await;
    assert_eq!(held(&explored), [json!(300), json!(9)], "{explored}");
    call(&app, "POST", "/api/restore", Some(json!({ "all": true }))).await;
    let (_, explored) = call(&app, "POST", "/api/explore", Some(ramps)).await;
    assert_eq!(held(&explored), [json!(300), json!(300)], "{explored}");

    // into a gap: the old values cannot be read, so nothing is written
    let (status, gap) = call(
        &app,
        "POST",
        "/api/write-many",
        Some(many(3, json!(["1", "2"]))),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{gap}");
    assert!(gap["entries"][0]["error"].is_string(), "{gap}");
    assert_eq!(gap["entries"][0]["before"], Value::Null);
    let coils = json!({ "key": key, "area": "coil", "address": 0, "values": ["on", "on"], "confirm_raw": true });
    let (status, written) = call(&app, "POST", "/api/write-many", Some(coils)).await;
    assert_eq!(status, StatusCode::OK, "{written}");
    assert_eq!(written["entries"][1]["after"], json!([1]), "{written}");
}

#[tokio::test]
async fn writes_over_one_another_are_put_back_newest_first() {
    let app = app();
    let key = drive_on_site(&app).await;
    call(
        &app,
        "POST",
        "/api/session",
        Some(json!({ "unlocked": true })),
    )
    .await;
    // the two ramps, 300 each: written as one 32-bit value, then the second register alone
    let raw = |address: u16, kind: &str, value: &str| {
        let place = json!({ "area": "holding_register", "address": address, "type": kind });
        json!({ "key": key, "raw": place, "confirm_raw": true, "value": value })
    };
    let (status, both) = call(&app, "POST", "/api/write", Some(raw(2, "u32", "458761"))).await;
    assert_eq!(
        (status, &both["after"]),
        (StatusCode::OK, &json!([7, 9])),
        "{both}"
    );
    let (status, second) = call(&app, "POST", "/api/write", Some(raw(3, "u16", "50"))).await;
    assert_eq!(
        (status, &second["before"]),
        (StatusCode::OK, &json!([9])),
        "{second}"
    );
    let (status, restored) = call(&app, "POST", "/api/restore", Some(json!({ "all": true }))).await;
    assert_eq!(status, StatusCode::OK, "{restored}");
    let results = restored["results"].as_array().expect("results");
    assert_eq!(
        (&results[0]["id"], &results[1]["id"]),
        (&json!(2), &json!(1))
    );
    assert_eq!(
        results[1]["entry"]["after"],
        json!([300, 300]),
        "{restored}"
    );
    let ramps = json!({ "key": key, "area": "holding_register", "start": 2, "count": 2 });
    let (_, explored) = call(&app, "POST", "/api/explore", Some(ramps)).await;
    let held: Vec<&Value> = explored["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .map(|row| &row["value"])
        .collect();
    assert_eq!(held, [&json!(300), &json!(300)], "{explored}");
}

#[tokio::test]
async fn a_write_from_the_command_line_beside_the_server_keeps_its_number() {
    let data = std::env::temp_dir().join(format!("modbusio-api-log-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&data);
    let app = router(Arc::new(AppState::new(Some(data.clone())).expect("state")));
    let key = drive_on_site(&app).await;
    call(
        &app,
        "POST",
        "/api/session",
        Some(json!({ "unlocked": true })),
    )
    .await;
    let raw = json!({ "area": "holding_register", "address": 1, "type": "u16" });
    let write =
        |value: &str| json!({ "key": key, "raw": raw, "confirm_raw": true, "value": value });
    let (status, first) = call(&app, "POST", "/api/write", Some(write("3000"))).await;
    assert_eq!(
        (status, &first["id"]),
        (StatusCode::OK, &json!(1)),
        "{first}"
    );

    // the command line, started with the same data folder, logs a write of its own
    let log = data.join(modbusio::storage::JOURNAL);
    let (stored, _) = modbusio::storage::load_entries(&log).expect("the log file");
    let mut beside = stored[0].clone();
    beside.id = 2;
    beside.address = 7;
    modbusio::storage::append_entry(&log, &beside).expect("the log file");

    let (_, journal) = call(&app, "GET", "/api/journal", None).await;
    assert_eq!(journal["entries"].as_array().map(Vec::len), Some(2));
    assert_eq!(
        journal["standing"], 2,
        "its write stands as well: {journal}"
    );
    let (status, next) = call(&app, "POST", "/api/write", Some(write("3500"))).await;
    assert_eq!((status, &next["id"]), (StatusCode::OK, &json!(3)), "{next}");
    let _ = std::fs::remove_dir_all(data);
}

/// Samples of the one recorded point.
async fn samples(app: &axum::Router) -> usize {
    let (_, recording) = call(app, "GET", "/api/recording", None).await;
    recording["series"][0]["samples"]
        .as_array()
        .map_or(0, Vec::len)
}

/// One point to record, of a device on a port that does not exist: every round records that
/// reading failed, and nothing waits for a device.
async fn one_point_to_record(app: &axum::Router) {
    let key = "serial:/dev/modbusio-no-such-port:9600:8N1/1";
    call(app, "POST", "/api/devices/add", Some(json!({ "key": key }))).await;
    call(app, "POST", "/api/profiles", Some(drive_profile())).await;
    let update = json!({ "key": key, "profile": "fu-7" });
    call(app, "POST", "/api/devices/update", Some(update)).await;
    let point = json!({ "key": key, "point": "Set frequency" });
    let (status, added) = call(app, "POST", "/api/recording/add", Some(point)).await;
    assert_eq!(status, StatusCode::OK, "{added}");
}

// The clock is the test's.
#[tokio::test(start_paused = true)]
async fn stopping_and_starting_again_leaves_one_sampling() {
    let app = app();
    one_point_to_record(&app).await;
    let start = json!({ "interval": 5 });

    call(&app, "POST", "/api/recording/start", Some(start.clone())).await;
    tokio::time::sleep(Duration::from_secs(1)).await;
    assert_eq!(samples(&app).await, 1);
    // stopped and started while the first sampling sleeps until its next round
    call(&app, "POST", "/api/recording/stop", None).await;
    call(&app, "POST", "/api/recording/start", Some(start)).await;
    tokio::time::sleep(Duration::from_secs(11)).await;
    assert_eq!(
        samples(&app).await,
        4,
        "one from the first start, then one every 5 s from the second"
    );

    call(&app, "POST", "/api/recording/stop", None).await;
    tokio::time::sleep(Duration::from_secs(11)).await;
    assert_eq!(samples(&app).await, 4, "stopped");
}

#[tokio::test(start_paused = true)]
async fn a_page_holding_samples_is_sent_the_new_ones_only() {
    let app = app();
    one_point_to_record(&app).await;
    call(
        &app,
        "POST",
        "/api/recording/start",
        Some(json!({ "interval": 5 })),
    )
    .await;
    tokio::time::sleep(Duration::from_secs(1)).await;
    for _ in 0..3 {
        // the samples carry the system's time, which the test's clock does not move
        std::thread::sleep(Duration::from_millis(2));
        tokio::time::sleep(Duration::from_secs(5)).await;
    }
    let (_, whole) = call(&app, "GET", "/api/recording", None).await;
    let all = whole["series"][0]["samples"].as_array().expect("samples");
    assert_eq!((all.len(), &whole["series"][0]["total"]), (4, &json!(4)));

    let held = all[1][0].as_u64().expect("a time");
    let path = format!("/api/recording?after={held}");
    let (status, new) = call(&app, "GET", &path, None).await;
    assert_eq!(status, StatusCode::OK, "{new}");
    let series = &new["series"][0];
    assert_eq!(series["samples"], json!(all[2..]), "{new}");
    assert_eq!(
        (&series["total"], &series["point"], &new["running"]),
        (&json!(4), &json!("Set frequency"), &json!(true)),
        "the rest of the answer stays as it is: {new}"
    );
    let last = all[3][0].as_u64().expect("a time");
    let path = format!("/api/recording?after={last}");
    let (_, none) = call(&app, "GET", &path, None).await;
    assert_eq!(none["series"][0]["samples"], json!([]), "{none}");
}

fn base64(bytes: &[u8]) -> String {
    const LETTERS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut text = String::new();
    for chunk in bytes.chunks(3) {
        let bits = chunk
            .iter()
            .fold(0u32, |bits, &byte| (bits << 8) | u32::from(byte))
            << (8 * (3 - chunk.len()));
        for index in 0..=chunk.len() {
            text.push(LETTERS[((bits >> (18 - 6 * index)) & 63) as usize] as char);
        }
    }
    while !text.len().is_multiple_of(4) {
        text.push('=');
    }
    text
}

#[cfg(unix)]
#[tokio::test]
async fn the_analyser_hears_a_trunk_and_modbusio_sends_nothing_there_meanwhile() {
    let port = common::played_trunk(common::sim::trunk::Options {
        clean: true,
        cycle: Duration::from_millis(500),
        ..Default::default()
    });
    let app = app();
    // no settings given: found by listening, the first that hears frames
    let (status, started) = call(
        &app,
        "POST",
        "/api/analyser/start",
        Some(json!({ "port": port })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{started}");
    assert_eq!(started["running"], json!(true));
    assert_eq!(started["settings"], json!("9600 8E1"));
    let (status, again) = call(
        &app,
        "POST",
        "/api/analyser/start",
        Some(json!({ "port": port })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{again}");

    let line = format!("serial:{port}:19200:8E1");
    let (status, refused) = call(
        &app,
        "POST",
        "/api/scan/units",
        Some(json!({ "endpoint": line })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(
        refused["error"],
        json!(format!("the bus analyser listens on {port}; stop it first"))
    );
    let (status, _) = call(&app, "POST", "/api/listen", Some(json!({ "port": port }))).await;
    assert_eq!(status, StatusCode::CONFLICT);

    tokio::time::sleep(Duration::from_millis(2500)).await;
    let (_, heard) = call(&app, "GET", "/api/analyser", None).await;
    let meter = heard["units"]
        .as_array()
        .and_then(|units| units.iter().find(|unit| unit["unit"] == json!(1)))
        .expect("unit 1 heard")
        .clone();
    assert!(meter["answers"].as_u64() >= Some(2), "{meter}");
    assert_eq!(meter["no_answer"], json!(0));
    let exchanges = heard["exchanges"].as_array().expect("exchanges");
    let read = exchanges
        .iter()
        .find(|exchange| exchange["unit"] == json!(1))
        .expect("an exchange of unit 1");
    assert_eq!(
        read["asked"],
        json!({ "area": "holding_register", "address": 0, "count": 8, "write": false })
    );
    assert_eq!(read["outcome"]["kind"], json!("registers"));
    assert!(
        read["request"]
            .as_str()
            .is_some_and(|hex| hex.starts_with("01 03 00 00 00 08"))
    );
    assert!(
        heard["frames"]
            .as_array()
            .is_some_and(|frames| frames.len() >= 4)
    );

    // only what came after the last exchange the page has
    let last = exchanges.last().expect("one")["number"]
        .as_u64()
        .expect("number");
    let (_, newer) = call(
        &app,
        "GET",
        &format!("/api/analyser?exchanges={last}&frames=999999"),
        None,
    )
    .await;
    assert!(
        newer["exchanges"]
            .as_array()
            .expect("list")
            .iter()
            .all(|exchange| exchange["number"].as_u64() > Some(last))
    );
    assert_eq!(newer["frames"], json!([]));

    let (status, _) = call(&app, "GET", "/api/analyser.pcapng", None).await;
    assert_eq!(status, StatusCode::OK);

    // the meter's registers as the master reads them, with every reading of them
    let (status, meter) = call(&app, "GET", "/api/analyser/unit?unit=1", None).await;
    assert_eq!(status, StatusCode::OK, "{meter}");
    let registers = meter["registers"].as_array().expect("registers");
    assert_eq!(registers.len(), 8);
    assert_eq!(registers[0]["area"], json!("holding_register"));
    assert_eq!(registers[0]["reading"]["address"], json!(0));
    assert_eq!(
        registers[0]["reading"]["pairs"].as_array().map(Vec::len),
        Some(4)
    );
    assert!(registers[0]["reads"].as_u64() >= Some(2));
    assert!(
        meter["answer_times"]
            .as_array()
            .is_some_and(|times| !times.is_empty())
    );
    // the energy counts up each cycle: its low word changes
    let (_, energy) = call(
        &app,
        "GET",
        "/api/analyser/register?unit=1&area=holding_register&address=1",
        None,
    )
    .await;
    assert!(
        energy["history"]
            .as_array()
            .is_some_and(|history| history.len() >= 2),
        "{energy}"
    );
    let (status, _) = call(&app, "GET", "/api/analyser/unit?unit=99", None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, units) = call(&app, "GET", "/api/analyser.csv?table=units", None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        units
            .as_str()
            .is_some_and(|csv| csv.contains("Unit") && csv.contains("Requests")),
        "{units}"
    );
    let (status, _) = call(&app, "GET", "/api/analyser.csv?table=everything", None).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = call(&app, "GET", "/api/analyser.xlsx?offset=60", None).await;
    assert_eq!(status, StatusCode::OK);
    // worded for its reader: heads as a JSON object of texts and a title line; anything else refused
    let worded =
        "/api/analyser.xlsx?offset=60&title=Site&heads=%7B%22Requests%22%3A%22Anfragen%22%7D";
    let (status, _) = call(&app, "GET", worded, None).await;
    assert_eq!(status, StatusCode::OK);
    let (status, refused) = call(&app, "GET", "/api/analyser.xlsx?heads=%5B1%5D", None).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
    let long = format!("/api/analyser.xlsx?title={}", "x".repeat(9000));
    let (status, _) = call(&app, "GET", &long, None).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (_, stopped) = call(&app, "POST", "/api/analyser/stop", None).await;
    assert_eq!(stopped["running"], json!(false));
    assert_eq!(stopped["ended"], json!("stopped"));
    // the line is modbusio's again
    let (status, _) = call(
        &app,
        "POST",
        "/api/scan/units",
        Some(json!({ "endpoint": line, "from": 1, "to": 1 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    call(&app, "POST", "/api/scan/stop", None).await;
}

#[tokio::test]
async fn the_analyser_wants_a_port_and_speed_with_frame() {
    let app = app();
    let (status, _) = call(
        &app,
        "POST",
        "/api/analyser/start",
        Some(json!({ "port": " " })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = call(
        &app,
        "POST",
        "/api/analyser/start",
        Some(json!({ "port": "COM3", "baud": 9600 })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (_, idle) = call(&app, "GET", "/api/analyser", None).await;
    assert_eq!(idle, json!({ "running": false }));
    let (status, _) = call(&app, "GET", "/api/analyser.pcapng", None).await;
    assert_eq!(status, StatusCode::CONFLICT);
}

#[tokio::test]
async fn a_capture_file_opens_in_the_analyser_and_other_files_are_refused() {
    use modbusio::capture::{Direction, Frame};
    use modbusio::protocol::rtu;
    use std::time::{Duration, SystemTime};
    let app = app();
    let at = |millis: u64| SystemTime::UNIX_EPOCH + Duration::from_millis(1_000_000 + millis);
    let frame = |millis, bytes: Vec<u8>| Frame {
        time: at(millis),
        direction: Direction::Sent,
        addresses: None,
        bytes,
        rtu: true,
    };
    let file = modbusio::pcap::write(&[
        frame(0, rtu::frame(7, &[0x03, 0, 100, 0, 21])),
        frame(21, rtu::frame(7, &[0x83, 0x02])),
        frame(1000, rtu::frame(7, &[0x03, 0, 0, 0, 1])),
        frame(1020, rtu::frame(7, &[0x03, 2, 0, 9])),
    ]);
    let base64 = |bytes: &[u8]| {
        const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        bytes
            .chunks(3)
            .flat_map(|chunk| {
                let bits = chunk
                    .iter()
                    .fold(0u32, |bits, byte| (bits << 8) | u32::from(*byte))
                    << (8 * (3 - chunk.len()));
                (0..=chunk.len())
                    .map(move |index| ALPHABET[(bits >> (18 - 6 * index) & 63) as usize] as char)
            })
            .collect::<String>()
    };
    let (status, opened) = call(
        &app,
        "POST",
        "/api/analyser/open",
        Some(json!({ "file_name": "trunk.pcapng", "content_base64": base64(&file) })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{opened}");
    assert_eq!(opened["file"], json!(true));
    assert_eq!(opened["running"], json!(false));
    assert_eq!(opened["port"], json!("trunk.pcapng"));
    assert_eq!(opened["settings"], json!(null));
    assert_eq!(opened["started_ms"], json!(1_000_000));
    assert_eq!(opened["units"][0]["requests"], json!(2));
    assert_eq!(
        opened["exchanges"][0]["outcome"],
        json!({ "kind": "exception", "code": 2 })
    );
    let (status, unit) = call(&app, "GET", "/api/analyser/unit?unit=7", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(unit["registers"][0]["reading"]["value"], json!(9));

    let (status, refused) = call(
        &app,
        "POST",
        "/api/analyser/open",
        Some(
            json!({ "file_name": "list.xlsx", "content_base64": base64(b"PK\x03\x04 a workbook") }),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(refused["error"], json!("not a pcapng or pcap file"));
}

#[cfg(unix)]
#[tokio::test]
async fn the_search_at_other_settings_sends_nothing_while_another_master_talks() {
    let port = common::played_trunk(common::sim::trunk::Options {
        clean: true,
        cycle: Duration::from_millis(300),
        ..Default::default()
    });
    let app = app();
    let (status, started) = call(
        &app,
        "POST",
        "/api/scan/other-settings",
        Some(json!({ "port": port, "baud": 19200, "frame": "8E1", "to": 10 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{started}");
    assert!(started["estimate_seconds"].as_u64() > Some(0));
    let mut report = json!({});
    for _ in 0..300 {
        report = call(&app, "GET", "/api/scan", None).await.1;
        if report["finished"] == json!(true) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(report["finished"], json!(true), "{report}");
    assert_eq!(
        report["notes"][0]["code"],
        json!("other_master"),
        "{report}"
    );
    assert_eq!(report["devices"], json!([]));
    let (status, _) = call(
        &app,
        "POST",
        "/api/scan/other-settings",
        Some(json!({ "port": port, "baud": 19200, "frame": "8X1" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn delays_of_a_direction_by_rts_beyond_a_second_are_refused() {
    let app = app();
    for (route, body) in [
        (
            "/api/scan/other-settings",
            json!({ "port": "COM3", "baud": 19200, "frame": "8E1", "rts": { "before_ms": 1001, "after_ms": 0 } }),
        ),
        (
            "/api/scan/settings",
            json!({ "port": "COM3", "rts": { "before_ms": 0, "after_ms": 5000 } }),
        ),
        (
            "/api/scan/units",
            json!({ "endpoint": "serial:COM3:9600:8E1", "rts": { "before_ms": 0, "after_ms": 5000 } }),
        ),
        (
            "/api/site/rts",
            json!({ "port": "COM3", "rts": { "before_ms": 2000, "after_ms": 0 } }),
        ),
    ] {
        let (status, _) = call(&app, "POST", route, Some(body)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{route}");
    }
}

#[tokio::test]
async fn turning_rts_on_for_a_port_keeps_every_device_key_profile_and_log_entry() {
    use modbusio::protocol::Area;
    use modbusio::write::Entry;
    let state = Arc::new(AppState::new(None).expect("state"));
    let app = router(state.clone());
    call(&app, "POST", "/api/profiles", Some(drive_profile())).await;
    let keys = ["serial:COM3:9600:8E1/5", "serial:COM3:19200:8N1/6"];
    for key in keys {
        call(
            &app,
            "POST",
            "/api/devices/add",
            Some(json!({ "key": key, "name": "Meter" })),
        )
        .await;
    }
    call(
        &app,
        "POST",
        "/api/devices/update",
        Some(json!({ "key": keys[0], "profile": "fu-7" })),
    )
    .await;
    state.journal().entries.push(Entry {
        id: 1,
        time: 1,
        device: keys[0].into(),
        point: None,
        area: Area::HoldingRegister,
        address: 0,
        before: Some(vec![1]),
        written: vec![2],
        after: Some(vec![2]),
        text: "2".into(),
        before_text: None,
        restores: None,
        error: None,
        pending: false,
        uncertain: false,
        by: None,
        reason: None,
        group: None,
    });
    let (_, before) = call(&app, "GET", "/api/site", None).await;
    assert_eq!(before["rts"], json!({}));
    let journal = state.journal().entries.clone();

    let (status, on) = call(
        &app,
        "POST",
        "/api/site/rts",
        Some(json!({ "port": "COM3", "rts": { "before_ms": 2, "after_ms": 3 } })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{on}");
    assert_eq!(
        on["rts"],
        json!({ "COM3": { "before_ms": 2, "after_ms": 3 } })
    );
    assert_eq!(
        on["devices"], before["devices"],
        "no key, name or profile changed"
    );
    assert_eq!(state.journal().entries, journal);

    let (_, off) = call(
        &app,
        "POST",
        "/api/site/rts",
        Some(json!({ "port": "COM3", "rts": null })),
    )
    .await;
    assert_eq!(off["rts"], json!({}));
    assert_eq!(off["devices"], before["devices"]);
}

#[tokio::test]
async fn a_search_keeps_the_ports_direction_by_rts_on_the_site_and_leaves_it_when_left_out() {
    let app = app();
    let rts = json!({ "before_ms": 1, "after_ms": 4 });
    // no such port: the search ends with a note, but the setting was asked for
    call(
        &app,
        "POST",
        "/api/scan/units",
        Some(json!({ "endpoint": "serial:modbusio-no-such-port:9600:8E1", "rts": rts })),
    )
    .await;
    let (_, site) = call(&app, "GET", "/api/site", None).await;
    assert_eq!(site["rts"], json!({ "modbusio-no-such-port": rts }));
    call(&app, "POST", "/api/scan/stop", Some(json!({}))).await;
    // left out: unchanged
    call(
        &app,
        "POST",
        "/api/scan/units",
        Some(json!({ "endpoint": "serial:modbusio-no-such-port:9600:8E1" })),
    )
    .await;
    let (_, site) = call(&app, "GET", "/api/site", None).await;
    assert_eq!(site["rts"], json!({ "modbusio-no-such-port": rts }));
}

#[tokio::test]
async fn a_whole_line_leaves_the_site_and_the_others_stay() {
    let app = app();
    for key in [
        "serial:COM3:9600:8E1/1",
        "serial:COM3:9600:8E1/2",
        "serial:COM3:19200:8N2/5",
    ] {
        let (status, _) = call(
            &app,
            "POST",
            "/api/devices/add",
            Some(json!({ "key": key })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
    }
    let (status, site) = call(
        &app,
        "POST",
        "/api/devices/remove-line",
        Some(json!({ "line": "COM3 9600 8E1" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{site}");
    let keys: Vec<&str> = site["devices"]
        .as_array()
        .expect("devices")
        .iter()
        .filter_map(|device| device["key"].as_str())
        .collect();
    assert_eq!(keys, ["serial:COM3:19200:8N2/5"]);
    let (status, _) = call(
        &app,
        "POST",
        "/api/devices/remove-line",
        Some(json!({ "line": "COM3 9600 8E1" })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn map_the_device_asks_first_on_a_slow_line_then_lists_the_ranges() {
    let app = app();
    let meter = format!("tcp:{}/1", common::meter(false).await);
    let (status, check) = call(
        &app,
        "POST",
        "/api/map",
        Some(json!({ "key": meter, "check": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{check}");
    assert_eq!(check["slow"], false, "a direct TCP device starts at once");
    assert_eq!(check["requests"], 4 * 656 * 3);
    assert!(check["estimate_seconds"].is_u64());
    let serial = format!("rtu-tcp:{}/5", common::rtu_gateway().await);
    let (_, check) = call(
        &app,
        "POST",
        "/api/map",
        Some(json!({ "key": serial, "check": true })),
    )
    .await;
    assert_eq!(check["slow"], true, "RTU over TCP is a serial line");
    let (_, report) = call(&app, "GET", "/api/map", None).await;
    assert_eq!(report["finished"], true, "checking starts nothing");

    let (status, _) = call(&app, "POST", "/api/map", Some(json!({ "key": meter }))).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = call(&app, "POST", "/api/map", Some(json!({ "key": meter }))).await;
    assert_eq!(status, StatusCode::CONFLICT, "one map at a time");
    let report = loop {
        let (_, report) = call(&app, "GET", "/api/map", None).await;
        if report["finished"] == true {
            break report;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    };
    assert_eq!(report["key"], meter.as_str());
    assert_eq!(report["ranges"].as_array().expect("ranges").len(), 8);
    assert_eq!(
        report["ranges"][1],
        json!({ "area": "holding_register", "start": 1000, "end": 1063 })
    );
    assert_eq!(report["done"], report["total"]);
    let (status, _) = call(&app, "POST", "/api/map/stop", None).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = call(&app, "POST", "/api/map", Some(json!({ "key": "nothing" }))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn a_map_ends_when_its_device_is_taken_off_the_site() {
    let app = app();
    // a slow device, so the map is still running when it is taken off
    let (listener, address) = common::listener().await;
    let slow = common::sim::Device {
        most_registers: 125,
        delay: Duration::from_millis(5),
        ..common::sim::Device::default()
    };
    tokio::spawn(common::sim::serve_tcp(
        listener,
        common::sim::Units::new(vec![(1, slow)]),
        false,
    ));
    let key = format!("tcp:{address}/1");
    let (status, _) = call(
        &app,
        "POST",
        "/api/devices/add",
        Some(json!({ "key": key, "name": "Slow" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = call(&app, "POST", "/api/map", Some(json!({ "key": key }))).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = call(
        &app,
        "POST",
        "/api/devices/remove",
        Some(json!({ "key": key })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let report = loop {
        let (_, report) = call(&app, "GET", "/api/map", None).await;
        if report["finished"] == true {
            break report;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    };
    assert_eq!(report["stopped"]["code"], "device_removed");
    assert_eq!(report["stopped_by_user"], false);
    assert!(report["done"].as_u64() < report["total"].as_u64());
    let (status, _) = call(&app, "POST", "/api/map", Some(json!({ "key": key }))).await;
    assert_eq!(status, StatusCode::OK, "the next map can start");
}

/// A TCP device with holding registers 0–15 at 0, answering reads (3) at once and a write of
/// several (16) only after `delay`; other functions are refused (exception 01).
async fn device_slow_to_write(delay: Duration) -> std::net::SocketAddr {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let (listener, address) = common::listener().await;
    let registers = Arc::new(std::sync::Mutex::new(vec![0u16; 16]));
    tokio::spawn(async move {
        while let Ok((mut stream, _)) = listener.accept().await {
            let registers = registers.clone();
            tokio::spawn(async move {
                let mut buffer = [0u8; 260];
                while let Ok(length @ 12..) = stream.read(&mut buffer).await {
                    let request = &buffer[..length];
                    let start = usize::from(u16::from_be_bytes([request[8], request[9]]));
                    let count = usize::from(u16::from_be_bytes([request[10], request[11]]));
                    let mut body = vec![request[6], request[7]];
                    match request[7] {
                        0x03 if start + count <= 16 => {
                            let held =
                                registers.lock().expect("registers")[start..start + count].to_vec();
                            body.push(u8::try_from(2 * count).expect("short"));
                            body.extend(held.iter().flat_map(|value| value.to_be_bytes()));
                        }
                        0x10 if start + count <= 16 => {
                            tokio::time::sleep(delay).await;
                            let mut held = registers.lock().expect("registers");
                            for index in 0..count {
                                let at = 13 + 2 * index;
                                held[start + index] =
                                    u16::from_be_bytes([request[at], request[at + 1]]);
                            }
                            body.extend_from_slice(&request[8..12]);
                        }
                        function => body = vec![request[6], function | 0x80, 1],
                    }
                    let mut answer = request[..4].to_vec();
                    answer.extend(u16::try_from(body.len()).expect("short").to_be_bytes());
                    answer.extend(body);
                    if stream.write_all(&answer).await.is_err() {
                        return;
                    }
                }
            });
        }
    });
    address
}

#[tokio::test]
async fn a_write_whose_request_is_dropped_is_still_completed_in_the_log() {
    let app = app();
    let address = device_slow_to_write(Duration::from_millis(300)).await;
    let key = format!("tcp:{address}/1");
    call(
        &app,
        "POST",
        "/api/devices/add",
        Some(json!({ "key": key })),
    )
    .await;
    call(
        &app,
        "POST",
        "/api/session",
        Some(json!({ "unlocked": true })),
    )
    .await;
    let request = json!({
        "key": key, "area": "holding_register", "address": 2, "values": ["7", "9"],
        "confirm_raw": true
    });
    // the page is closed while the device has not answered the write yet
    let dropped = tokio::time::timeout(
        Duration::from_millis(150),
        call(&app, "POST", "/api/write-many", Some(request)),
    )
    .await;
    assert!(dropped.is_err(), "the device answers after 300 ms");
    let mut journal = Value::Null;
    for _ in 0..40 {
        tokio::time::sleep(Duration::from_millis(50)).await;
        journal = call(&app, "GET", "/api/journal", None).await.1;
        if journal["standing"] == 2 {
            break;
        }
    }
    let entries: Vec<(Value, Value, Value)> = journal["entries"]
        .as_array()
        .expect("entries")
        .iter()
        .map(|entry| {
            (
                entry["after"].clone(),
                entry["pending"].clone(),
                entry["error"].clone(),
            )
        })
        .collect();
    assert_eq!(
        entries,
        [
            (json!([7]), Value::Null, Value::Null),
            (json!([9]), Value::Null, Value::Null)
        ]
    );
}

#[tokio::test]
async fn writes_left_pending_by_a_stop_are_read_back_or_stand_as_maybe_written() {
    let folder = std::env::temp_dir().join(format!("modbusio-left-over-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&folder);
    let drive = format!("tcp:{}/2", common::gateway().await);
    // nothing listens on port 9 (discard): the device cannot be read
    let gone = "tcp:127.0.0.1:9/1";
    let left = |id: u64, device: &str, address: u16, before: u16, written: u16| {
        json!({
            "id": id, "time": 1, "device": device, "area": "holding_register", "address": address,
            "before": [before], "written": [written], "text": written.to_string(),
            "before_text": before.to_string(), "pending": true
        })
        .to_string()
    };
    // the drive holds 300 at 2 and 3: the first write was not taken, the second was
    let lines = [
        left(1, &drive, 2, 300, 7),
        left(2, &drive, 3, 12, 300),
        left(3, gone, 4, 55, 66),
    ];
    std::fs::create_dir_all(&folder).expect("folder");
    std::fs::write(
        folder.join(modbusio::storage::JOURNAL),
        lines.join("\n") + "\n",
    )
    .expect("log");
    let state = Arc::new(AppState::new(Some(folder.clone())).expect("state"));
    state.settle_left_over().await;
    let app = router(state);
    let (_, journal) = call(&app, "GET", "/api/journal", None).await;
    let entries = journal["entries"].as_array().expect("entries");
    let seen: Vec<(Value, Value, bool, Value, Value)> = entries
        .iter()
        .map(|entry| {
            (
                entry["after"].clone(),
                entry["pending"].clone(),
                entry["error"].is_string(),
                entry["uncertain"].clone(),
                entry["standing"].clone(),
            )
        })
        .collect();
    assert_eq!(
        seen,
        [
            (json!([300]), Value::Null, true, Value::Null, json!(false)),
            (json!([300]), Value::Null, false, Value::Null, json!(true)),
            (Value::Null, Value::Null, false, json!(true), json!(true)),
        ]
    );
    // the one not read stands with its old value, to be put back behind the unlock as any other
    assert_eq!(entries[2]["original"], json!([55]));
    let restore = json!({ "ids": [3] });
    let (status, _) = call(&app, "POST", "/api/restore", Some(restore.clone())).await;
    assert_eq!(status, StatusCode::CONFLICT);
    // settled in the file as well: a restart finds nothing left pending
    let (stored, _) =
        modbusio::storage::load_entries(&folder.join(modbusio::storage::JOURNAL)).expect("read");
    assert!(stored.iter().all(|entry| !entry.pending));
    let _ = std::fs::remove_dir_all(folder);
}

#[tokio::test]
async fn own_traffic_lists_exchanges_filters_by_device_resets_and_saves_for_wireshark() {
    let app = app();
    let key = drive_on_site(&app).await;
    // adding the device asked it once already
    let (_, own) = call(&app, "GET", "/api/traffic", None).await;
    assert_eq!(own["counters"]["requests"], 1, "{own}");
    call(&app, "POST", "/api/traffic/reset", None).await;
    let (status, own) = call(&app, "GET", "/api/traffic", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(own["counters"]["requests"], 0);
    assert_eq!(own["kept"], 2000);
    let (status, _) = call(&app, "GET", "/api/traffic.pcapng", None).await;
    assert_eq!(status, StatusCode::CONFLICT, "nothing to save yet");

    let (status, _) = call(
        &app,
        "POST",
        "/api/devices/read",
        Some(json!({ "key": key })),
    )
    .await;
    // no profile: the call is refused before anything is sent, so ask the device directly
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, _) = call(
        &app,
        "POST",
        "/api/devices/test",
        Some(json!({ "key": key })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (_, own) = call(&app, "GET", "/api/traffic", None).await;
    let exchanges = own["exchanges"].as_array().expect("exchanges");
    assert!(!exchanges.is_empty(), "{own}");
    assert_eq!(exchanges[0]["device"], key);
    assert_eq!(exchanges[0]["unit"], 2);
    assert_eq!(exchanges[0]["outcome"]["kind"], "answered");
    assert!(!exchanges[0]["request"].as_str().expect("hex").is_empty());
    assert!(!exchanges[0]["answer"].as_str().expect("hex").is_empty());
    assert_eq!(own["counters"]["requests"], own["counters"]["answers"]);
    assert!(own["started_ms"].as_u64().expect("start time") > 0);

    let (_, other) = call(&app, "GET", "/api/traffic?device=tcp:1.2.3.4:502/9", None).await;
    assert!(other["exchanges"].as_array().expect("list").is_empty());
    let last = exchanges.last().expect("one")["number"]
        .as_u64()
        .expect("number");
    let (_, later) = call(&app, "GET", &format!("/api/traffic?after={last}"), None).await;
    assert!(later["exchanges"].as_array().expect("list").is_empty());

    let (status, _) = call(
        &app,
        "GET",
        &format!("/api/traffic.pcapng?device={key}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, reset) = call(&app, "POST", "/api/traffic/reset", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(reset["counters"]["requests"], 0);
    assert!(reset["exchanges"].as_array().expect("list").is_empty());
}

#[cfg(unix)]
#[tokio::test]
async fn own_traffic_shows_the_bytes_of_an_answer_at_a_wrong_speed() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio_serial::SerialPort;
    // a line that answers every request with noise, as a device at another speed or parity does
    let (mut ours, theirs) = tokio_serial::SerialStream::pair().expect("a pseudo-terminal");
    let name = theirs.name().expect("a name");
    std::mem::forget(theirs);
    tokio::spawn(async move {
        let mut request = [0u8; 64];
        while ours.read(&mut request).await.is_ok() {
            let _ = ours.write_all(&[0xff, 0x00, 0x55, 0xaa, 0x13]).await;
        }
    });
    let app = app();
    let key = format!("serial:{name}:9600:8N1/1");
    let (status, _) = call(
        &app,
        "POST",
        "/api/devices/test",
        Some(json!({ "key": key })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (_, own) = call(&app, "GET", "/api/traffic", None).await;
    let exchange = &own["exchanges"].as_array().expect("exchanges")[0];
    assert_eq!(own["counters"]["damaged"], 1, "{own}");
    assert_eq!(
        exchange["answer"], "FF 00 55 AA 13",
        "the bytes thrown away are shown: {own}"
    );
}
