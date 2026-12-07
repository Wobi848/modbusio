//! AI access (docs/concept-ai.md): the MCP endpoint `/mcp` called as an AI program would, the
//! switches that keep it off by default, the reading tools against the simulated devices, and the
//! proof that the AI writes nothing without *AI may write*, without the unlock and without the
//! user's *Allow*. Copied from bacnetio's `tests/mcp.rs`, adapted to Modbus and to the writes.

mod common;

use std::net::SocketAddr;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use axum::Router;
use axum::http::StatusCode;
use common::call;
use modbusio::server::{AppState, router};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const SWITCHED_OFF: &str = "AI access is off; switch it on in modbusio under Settings → AI access.";
/// Modbus functions that write: 5, 6, 15, 16.
const WRITING_FUNCTIONS: [u64; 4] = [5, 6, 15, 16];

fn app() -> Router {
    router(Arc::new(AppState::new(None).expect("state")))
}

/// The answer of one JSON-RPC request: its `result`, or its `error`.
async fn rpc(app: &Router, method: &str, params: Value) -> Value {
    let body = json!({ "jsonrpc": "2.0", "id": 7, "method": method, "params": params });
    let (status, answer) = call(app, "POST", "/mcp", Some(body)).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer["id"], 7);
    answer
}

/// A tool's answer: the JSON in its text, and whether it is marked as an error.
async fn tool(app: &Router, name: &str, arguments: Value) -> (Value, bool) {
    let answer = rpc(
        app,
        "tools/call",
        json!({ "name": name, "arguments": arguments }),
    )
    .await;
    let result = &answer["result"];
    assert_eq!(result["content"][0]["type"], "text", "{answer}");
    let text = result["content"][0]["text"].as_str().expect("text");
    let is_error = result["isError"].as_bool().expect("isError");
    let content = serde_json::from_str(text).unwrap_or_else(|_| json!(text));
    (content, is_error)
}

/// A tool's answer that must not be an error.
async fn read(app: &Router, name: &str, arguments: Value) -> Value {
    let (content, is_error) = tool(app, name, arguments).await;
    assert!(!is_error, "{name}: {content}");
    content
}

/// The reason a tool gives for not answering.
async fn refused(app: &Router, name: &str, arguments: Value) -> String {
    let (content, is_error) = tool(app, name, arguments).await;
    assert!(is_error, "{name} answered: {content}");
    content.as_str().expect("a reason").to_string()
}

async fn post(app: &Router, path: &str, body: Value) -> (StatusCode, Value) {
    call(app, "POST", path, Some(body)).await
}

async fn switch(app: &Router, body: Value) -> (StatusCode, Value) {
    post(app, "/api/ai-access", body).await
}

/// The drive behind the simulated gateway on the site, with a profile of one writable point.
async fn drive(app: &Router) -> String {
    drive_at(app, common::gateway().await).await
}

/// The drive as unit 2 of the gateway at `address`.
async fn drive_at(app: &Router, address: SocketAddr) -> String {
    let key = format!("tcp:{address}/2");
    let (status, _) = post(
        app,
        "/api/devices/add",
        json!({ "key": key, "name": "Drive" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let profile = json!({ "id": "", "name": "FU-7", "points": [
        { "name": "Set frequency", "area": "holding_register", "address": 1, "type": "u16", "factor": 0.01, "unit": "Hz", "writable": true, "min": 0, "max": 50 },
        { "name": "Output frequency", "area": "holding_register", "address": 100, "type": "u16", "factor": 0.01, "unit": "Hz" }
    ] });
    post(app, "/api/profiles", profile).await;
    post(
        app,
        "/api/devices/update",
        json!({ "key": key, "profile": "fu-7" }),
    )
    .await;
    key
}

/// AI access on, writing unlocked and *AI may write* on: everything but the user's *Allow*.
async fn allow_writing(app: &Router) {
    switch(app, json!({ "on": true })).await;
    post(app, "/api/session", json!({ "unlocked": true })).await;
    let (status, answer) = switch(app, json!({ "may_write": true })).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer["may_write"], true);
}

async fn set_frequency(app: &Router, key: &str) -> Value {
    let (_, read) = post(
        app,
        "/api/devices/read",
        json!({ "key": key, "points": ["Set frequency"] }),
    )
    .await;
    read["points"][0]["reading"]["text"].clone()
}

/// The write requests modbusio sent, as its own traffic counts them.
async fn writes_sent(app: &Router) -> usize {
    let (_, traffic) = call(app, "GET", "/api/traffic", None).await;
    traffic["exchanges"]
        .as_array()
        .expect("exchanges")
        .iter()
        .filter(|exchange| WRITING_FUNCTIONS.contains(&exchange["function"].as_u64().unwrap_or(0)))
        .count()
}

async fn journal_entries(app: &Router) -> Vec<Value> {
    let (_, journal) = call(app, "GET", "/api/journal", None).await;
    journal["entries"].as_array().expect("entries").clone()
}

/// The request the page shows, once the tool has asked.
async fn waiting_request(app: &Router) -> Value {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        let (_, ai) = call(app, "GET", "/api/ai-access", None).await;
        if let Some(request) = ai["requests"].as_array().and_then(|all| all.first()) {
            return request.clone();
        }
        assert!(Instant::now() < deadline, "no request appeared: {ai}");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

/// Calls a writing tool in the background, as the AI waits for the user meanwhile.
fn ask_in_background(
    app: &Router,
    name: &'static str,
    arguments: Value,
) -> tokio::task::JoinHandle<(Value, bool)> {
    let app = app.clone();
    tokio::spawn(async move { tool(&app, name, arguments).await })
}

/// A connection to `target` whose answers are held back by the milliseconds the returned number
/// says, 0 at first: a device that answers slowly from a moment on.
async fn slowed(target: SocketAddr) -> (SocketAddr, Arc<AtomicU64>) {
    let (listener, address) = common::listener().await;
    let delay = Arc::new(AtomicU64::new(0));
    let slow = delay.clone();
    tokio::spawn(async move {
        while let Ok((client, _)) = listener.accept().await {
            let upstream = tokio::net::TcpStream::connect(target)
                .await
                .expect("the simulator");
            let (mut client_read, mut client_write) = client.into_split();
            let (mut upstream_read, mut upstream_write) = upstream.into_split();
            tokio::spawn(async move {
                let _ = tokio::io::copy(&mut client_read, &mut upstream_write).await;
            });
            let slow = slow.clone();
            tokio::spawn(async move {
                let mut buffer = [0u8; 512];
                while let Ok(read @ 1..) = upstream_read.read(&mut buffer).await {
                    let wait = Duration::from_millis(slow.load(Ordering::SeqCst));
                    tokio::time::sleep(wait).await;
                    if client_write.write_all(&buffer[..read]).await.is_err() {
                        break;
                    }
                }
            });
        }
    });
    (address, delay)
}

async fn call_results(app: &Router) -> Vec<String> {
    let (_, ai) = call(app, "GET", "/api/ai-access", None).await;
    ai["calls"]
        .as_array()
        .expect("calls")
        .iter()
        .map(|call| call["result"].as_str().expect("result").to_string())
        .collect()
}

async fn answer(app: &Router, id: &Value, allow: bool) -> (StatusCode, Value) {
    post(
        app,
        "/api/ai-requests/answer",
        json!({ "id": id, "allow": allow }),
    )
    .await
}

#[tokio::test]
async fn initialize_answers_with_the_version_asked_or_its_own() {
    let app = app();
    let answer = rpc(
        &app,
        "initialize",
        json!({ "protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": { "name": "test", "version": "1" } }),
    )
    .await;
    let result = &answer["result"];
    assert_eq!(result["protocolVersion"], "2025-03-26");
    assert_eq!(result["capabilities"], json!({ "tools": {} }));
    assert_eq!(result["serverInfo"]["name"], "modbusio");
    assert_eq!(result["serverInfo"]["version"], env!("CARGO_PKG_VERSION"));
    let unknown = rpc(
        &app,
        "initialize",
        json!({ "protocolVersion": "1999-01-01" }),
    )
    .await;
    assert_eq!(unknown["result"]["protocolVersion"], "2025-06-18");
    assert_eq!(rpc(&app, "ping", json!({})).await["result"], json!({}));
}

#[tokio::test]
async fn a_notification_is_taken_without_an_answer_and_wrong_requests_are_errors() {
    let app = app();
    let body = json!({ "jsonrpc": "2.0", "method": "notifications/initialized" });
    let (status, _) = call(&app, "POST", "/mcp", Some(body)).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let unknown = rpc(&app, "resources/list", json!({})).await;
    assert_eq!(unknown["error"]["code"], -32601);
    let no_tool = rpc(&app, "tools/call", json!({ "name": "unlock" })).await;
    assert_eq!(no_tool["error"]["code"], -32602);
    assert_eq!(no_tool["error"]["message"], "no tool unlock");
    let batch = json!([{ "jsonrpc": "2.0", "id": 1, "method": "ping" }]);
    let (_, answer) = call(&app, "POST", "/mcp", Some(batch)).await;
    assert_eq!(answer["error"]["code"], -32600);
}

#[tokio::test]
async fn every_tool_is_listed_and_refused_while_ai_access_is_off() {
    let app = app();
    let list = rpc(&app, "tools/list", json!({})).await;
    let names: Vec<&str> = list["result"]["tools"]
        .as_array()
        .expect("tools")
        .iter()
        .map(|tool| tool["name"].as_str().expect("name"))
        .collect();
    assert_eq!(
        names,
        [
            "status",
            "search",
            "devices",
            "read_device",
            "explore_registers",
            "map_device",
            "analyser_units",
            "analyser_register",
            "notes",
            "profiles",
            "save_profile",
            "use_profile",
            "journal",
            "write_point",
            "write_raw",
            "restore"
        ]
    );
    // the AI cannot unlock writing nor switch on its own permission: there is no tool for it
    assert!(!names.iter().any(|name| name.contains("unlock")));
    assert_eq!(refused(&app, "status", json!({})).await, SWITCHED_OFF);
    let (_, ai) = call(&app, "GET", "/api/ai-access", None).await;
    assert_eq!(ai["on"], false);
    assert_eq!(ai["may_write"], false);
    assert_eq!(
        ai["calls"],
        json!([]),
        "a refused call while off is not the AI's doing"
    );
}

#[tokio::test]
async fn the_reading_tools_answer_from_the_simulated_devices() {
    let app = app();
    let key = drive(&app).await;
    switch(&app, json!({ "on": true })).await;
    let status = read(&app, "status", json!({})).await;
    assert_eq!(status["devices"], 1);
    assert_eq!(status["writing_unlocked"], false);
    assert_eq!(status["ai_may_write"], false);
    let devices = read(&app, "devices", json!({})).await;
    assert_eq!(devices["devices"][0]["key"], key);
    let points = read(&app, "read_device", json!({ "device": key })).await;
    assert_eq!(points["points"][0]["reading"]["text"], "25 Hz");
    let explored = read(
        &app,
        "explore_registers",
        json!({ "device": key, "area": "holding_register", "start": 0, "count": 4 }),
    )
    .await;
    assert!(explored["found"].as_u64().expect("found") > 0, "{explored}");
    let profiles = read(&app, "profiles", json!({})).await;
    assert_eq!(profiles[0]["id"], "fu-7");
    let profile = read(&app, "profiles", json!({ "id": "fu-7" })).await;
    assert_eq!(profile["points"].as_array().map(Vec::len), Some(2));
    let journal = read(&app, "journal", json!({})).await;
    assert_eq!(journal["entries"], json!([]));
    let heard = read(&app, "analyser_units", json!({})).await;
    assert_eq!(heard["running"], false);
    let notes = read(&app, "notes", json!({})).await;
    assert!(notes["search"].is_array(), "{notes}");
    // the site's devices only, and only the arguments a tool offers
    let elsewhere =
        json!({ "device": "tcp:127.0.0.1:1/1", "area": "coil", "start": 0, "count": 1 });
    let refusal = refused(&app, "explore_registers", elsewhere).await;
    assert!(refusal.contains("no device"), "{refusal}");
    let refusal = refused(&app, "read_device", json!({ "device": key, "check": true })).await;
    assert_eq!(refusal, "read_device takes no argument check");
    // what the AI did, with its result
    let (_, ai) = call(&app, "GET", "/api/ai-access", None).await;
    let calls = ai["calls"].as_array().expect("calls");
    assert_eq!(calls[0]["tool"], "status");
    assert_eq!(calls[0]["result"], "answered");
    assert_eq!(calls[2]["device"], key.as_str());
    assert_eq!(calls.last().expect("a call")["result"], "error");
}

#[tokio::test]
async fn the_ai_makes_a_profile_gives_it_to_a_device_and_reads_by_it() {
    let app = app();
    let key = drive(&app).await;
    switch(&app, json!({ "on": true })).await;
    let point = json!({ "name": "Frequency", "area": "holding_register", "address": 1,
        "type": "u16", "factor": 0.01, "unit": "Hz" });
    let saved = read(
        &app,
        "save_profile",
        json!({ "profile": { "id": "", "name": "Drive by AI", "points": [point] } }),
    )
    .await;
    let id = saved["id"].as_str().expect("an id").to_string();
    assert_eq!(saved["origin"], "ai");
    let site = read(
        &app,
        "use_profile",
        json!({ "device": key, "profile": id, "name": "Pump drive" }),
    )
    .await;
    assert_eq!(site["devices"][0]["profile"], id.as_str());
    assert_eq!(site["devices"][0]["name"], "Pump drive");
    let points = read(&app, "read_device", json!({ "device": key })).await;
    assert_eq!(points["points"][0]["reading"]["text"], "25 Hz", "{points}");
    // its own profile it may change; one the user made it may not
    let renamed = json!({ "profile": { "id": id, "name": "Drive", "points": [point] } });
    assert_eq!(read(&app, "save_profile", renamed).await["name"], "Drive");
    let users = json!({ "profile": { "id": "fu-7", "name": "Mine now", "points": [] } });
    let refusal = refused(&app, "save_profile", users).await;
    assert!(refusal.contains("made by the user"), "{refusal}");
    let profile = read(&app, "profiles", json!({ "id": "fu-7" })).await;
    assert_eq!(
        profile["points"].as_array().map(Vec::len),
        Some(2),
        "unchanged"
    );
    // a point that cannot be is refused as in the page
    let wrong = json!({ "name": "x", "area": "coil", "address": 0, "type": "f32" });
    let refusal = refused(
        &app,
        "save_profile",
        json!({ "profile": { "id": "", "name": "Wrong", "points": [wrong] } }),
    )
    .await;
    assert!(!refusal.is_empty());
    // only the site's devices
    let elsewhere = json!({ "device": "tcp:127.0.0.1:1/1", "profile": id });
    assert!(
        refused(&app, "use_profile", elsewhere)
            .await
            .contains("no device")
    );
}

#[tokio::test]
async fn a_bit_area_explored_comes_without_word_readings_and_zeros_as_ranges() {
    let app = app();
    let key = drive(&app).await;
    switch(&app, json!({ "on": true })).await;
    let explored = read(
        &app,
        "explore_registers",
        json!({ "device": key, "area": "coil", "start": 0, "count": 8 }),
    )
    .await;
    let rows = explored["rows"].as_array().expect("rows");
    assert!(
        rows.iter()
            .all(|row| row["pairs"] == json!([]) && row["hex"].is_null()),
        "{explored}"
    );
    assert!(explored["zeros"].is_array(), "{explored}");
}

#[tokio::test]
async fn a_search_of_the_units_behind_a_gateway_finds_them() {
    let app = app();
    let address = common::gateway().await;
    switch(&app, json!({ "on": true })).await;
    let line = format!("tcp:{address}");
    let found = read(
        &app,
        "search",
        json!({ "kind": "units", "line": line, "from": 1, "to": 3 }),
    )
    .await;
    assert_eq!(found["finished"], true);
    assert_eq!(found["sent_on"], line.as_str(), "it says that it sent");
    assert_eq!(
        found["devices"].as_array().map(Vec::len),
        Some(2),
        "{found}"
    );
    let refusal = refused(&app, "search", json!({ "kind": "tcp", "line": line })).await;
    assert_eq!(refusal, "a search of kind tcp takes no line");
}

#[tokio::test]
async fn ai_may_write_needs_ai_access_and_the_unlock_and_ends_with_the_session() {
    let app = app();
    let (status, _) = switch(&app, json!({ "may_write": true })).await;
    assert_eq!(status, StatusCode::CONFLICT, "AI access is off");
    switch(&app, json!({ "on": true })).await;
    let (status, refusal) = switch(&app, json!({ "may_write": true })).await;
    assert_eq!(status, StatusCode::CONFLICT, "writing is locked");
    assert_eq!(
        refusal["error"],
        "writing is locked: unlock it for this session first"
    );
    post(&app, "/api/session", json!({ "unlocked": true })).await;
    let (_, ai) = switch(&app, json!({ "may_write": true })).await;
    assert_eq!(ai["may_write"], true);
    post(&app, "/api/session", json!({ "unlocked": false })).await;
    let (_, ai) = call(&app, "GET", "/api/ai-access", None).await;
    assert_eq!(ai["may_write"], false, "locking ends the permission");
    post(&app, "/api/session", json!({ "unlocked": true })).await;
    switch(&app, json!({ "may_write": true })).await;
    let (_, ai) = switch(&app, json!({ "on": false })).await;
    assert_eq!(
        ai["may_write"], false,
        "switching AI access off ends it too"
    );
}

#[tokio::test]
async fn ai_access_is_kept_over_a_restart_and_ai_may_write_is_not() {
    let dir = std::env::temp_dir().join(format!("modbusio-ai-access-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let started = || router(Arc::new(AppState::new(Some(dir.clone())).expect("state")));
    let app = started();
    allow_writing(&app).await;
    let app = started();
    let (_, ai) = call(&app, "GET", "/api/ai-access", None).await;
    assert_eq!(ai["on"], true);
    assert_eq!(ai["may_write"], false);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn without_ai_may_write_or_without_the_unlock_nothing_is_sent() {
    let app = app();
    let key = drive(&app).await;
    switch(&app, json!({ "on": true })).await;
    let write = json!({ "device": key, "point": "Set frequency", "value": "30", "reason": "test" });
    let refusal = refused(&app, "write_point", write.clone()).await;
    assert!(refusal.contains("\"AI may write\""), "{refusal}");
    post(&app, "/api/session", json!({ "unlocked": true })).await;
    let refusal = refused(&app, "write_point", write.clone()).await;
    assert!(refusal.contains("\"AI may write\""), "{refusal}");
    switch(&app, json!({ "may_write": true })).await;
    // the switch cannot be on while locked; the server checks the unlock on every call anyway
    post(&app, "/api/session", json!({ "unlocked": false })).await;
    refused(&app, "write_point", write).await;
    assert_eq!(writes_sent(&app).await, 0);
    assert_eq!(journal_entries(&app).await, Vec::<Value>::new());
    assert_eq!(set_frequency(&app, &key).await, "25 Hz");
}

#[tokio::test]
async fn a_refused_request_sends_nothing_and_an_allowed_one_is_written_and_marked_by_ai() {
    let app = app();
    let key = drive(&app).await;
    allow_writing(&app).await;
    let write = json!({ "device": key, "point": "Set frequency", "value": "30", "reason": "Raise the setpoint to test the drive" });
    let asked = ask_in_background(&app, "write_point", write.clone());
    let request = waiting_request(&app).await;
    let place = &request["places"][0];
    assert_eq!(place["device"], key.as_str());
    assert_eq!(place["point"], "Set frequency");
    assert_eq!(place["before_text"], "25 Hz", "the old value, read now");
    assert_eq!(place["text"], "30 Hz");
    assert_eq!(request["reason"], "Raise the setpoint to test the drive");
    assert_eq!(writes_sent(&app).await, 0, "nothing sent while it waits");
    let (status, _) = answer(&app, &request["id"], false).await;
    assert_eq!(status, StatusCode::OK);
    let (content, is_error) = asked.await.expect("the call");
    assert!(is_error);
    assert_eq!(content, "the user refused; nothing written");
    assert_eq!(writes_sent(&app).await, 0);
    assert_eq!(journal_entries(&app).await, Vec::<Value>::new());
    // a token is good once
    let (status, _) = answer(&app, &request["id"], true).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let asked = ask_in_background(&app, "write_point", write);
    let request = waiting_request(&app).await;
    let (status, answered) = answer(&app, &request["id"], true).await;
    assert_eq!(status, StatusCode::OK, "{answered}");
    let (content, is_error) = asked.await.expect("the call");
    assert!(!is_error, "{content}");
    let entry = &content["entries"][0];
    assert_eq!(entry["before"], json!([2500]));
    assert_eq!(entry["after"], json!([3000]), "read back");
    assert_eq!(set_frequency(&app, &key).await, "30 Hz");
    let entries = journal_entries(&app).await;
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0]["by"], "ai");
    assert_eq!(entries[0]["reason"], "Raise the setpoint to test the drive");
    assert_eq!(entries[0]["standing"], true);
    let (_, csv) = call(&app, "GET", "/api/journal.csv", None).await;
    let csv = csv.as_str().expect("csv");
    assert!(
        csv.lines()
            .next()
            .expect("head")
            .ends_with(";By;Reason;Set"),
        "{csv}"
    );
    assert!(csv.contains(";ai;Raise the setpoint"), "{csv}");
    let (_, ai) = call(&app, "GET", "/api/ai-access", None).await;
    let results: Vec<&str> = ai["calls"]
        .as_array()
        .expect("calls")
        .iter()
        .map(|call| call["result"].as_str().expect("result"))
        .collect();
    assert_eq!(results, ["refused", "written"]);

    // the AI's write is put back like any other, by the AI with the user's Allow
    let asked = ask_in_background(
        &app,
        "restore",
        json!({ "all": true, "reason": "Back to the old setpoint" }),
    );
    let request = waiting_request(&app).await;
    assert_eq!(request["places"][0]["before_text"], "3000");
    assert_eq!(request["places"][0]["written"], json!([2500]));
    answer(&app, &request["id"], true).await;
    let (content, is_error) = asked.await.expect("the call");
    assert!(!is_error, "{content}");
    assert_eq!(set_frequency(&app, &key).await, "25 Hz");
    let (_, journal) = call(&app, "GET", "/api/journal", None).await;
    assert_eq!(journal["standing"], 0);
}

#[tokio::test]
async fn locking_refuses_a_waiting_request_and_allow_needs_the_unlock() {
    let app = app();
    let key = drive(&app).await;
    allow_writing(&app).await;
    let write = json!({ "device": key, "point": "Set frequency", "value": "30", "reason": "test" });
    let asked = ask_in_background(&app, "write_point", write);
    let request = waiting_request(&app).await;
    post(&app, "/api/session", json!({ "unlocked": false })).await;
    let (status, _) = answer(&app, &request["id"], true).await;
    assert_eq!(status, StatusCode::CONFLICT, "Allow needs the unlock");
    let (content, is_error) = asked.await.expect("the call");
    assert!(is_error);
    assert_eq!(content, "writing was locked");
    assert_eq!(writes_sent(&app).await, 0);
    assert_eq!(set_frequency(&app, &key).await, "25 Hz");
}

#[tokio::test]
async fn raw_writes_above_the_limits_or_in_a_gap_are_refused_before_any_request() {
    let app = app();
    let key = drive(&app).await;
    allow_writing(&app).await;
    let raw = |address: u64, values: usize| json!({ "device": key, "area": "holding_register", "address": address, "values": vec!["1"; values], "reason": "test" });
    let refusal = refused(&app, "write_raw", raw(0, 124)).await;
    assert!(refusal.contains("at most 123"), "{refusal}");
    let input = json!({ "device": key, "area": "input_register", "address": 0, "values": ["1"], "reason": "test" });
    refused(&app, "write_raw", input).await;
    let refusal = refused(&app, "write_raw", raw(60000, 1)).await;
    assert!(refusal.contains("cannot be read"), "{refusal}");
    let long = json!({ "device": key, "area": "holding_register", "address": 1, "values": ["1"], "reason": "x".repeat(201) });
    let refusal = refused(&app, "write_raw", long).await;
    assert!(refusal.contains("200"), "{refusal}");
    let (_, ai) = call(&app, "GET", "/api/ai-access", None).await;
    assert_eq!(ai["requests"], json!([]), "none reached the page");
    assert_eq!(writes_sent(&app).await, 0);
}

#[tokio::test]
async fn several_raw_registers_are_one_request_listing_each() {
    let app = app();
    let key = drive(&app).await;
    allow_writing(&app).await;
    let raw = json!({ "device": key, "area": "holding_register", "address": 1, "values": ["2600", "7"], "reason": "test two" });
    let asked = ask_in_background(&app, "write_raw", raw);
    let request = waiting_request(&app).await;
    let places = request["places"].as_array().expect("places");
    assert_eq!(places.len(), 2);
    assert_eq!(places[0]["address"], 1);
    assert_eq!(places[1]["address"], 2);
    assert_eq!(places[0]["text"], "2600");
    answer(&app, &request["id"], true).await;
    let (content, is_error) = asked.await.expect("the call");
    assert!(!is_error, "{content}");
    assert_eq!(content["entries"].as_array().map(Vec::len), Some(2));
    assert_eq!(writes_sent(&app).await, 1, "one request for both");
}

#[tokio::test]
async fn a_value_changed_while_the_user_decided_is_not_written() {
    let app = app();
    let key = drive(&app).await;
    allow_writing(&app).await;
    let write = json!({ "device": key, "point": "Set frequency", "value": "30", "reason": "test" });
    let asked = ask_in_background(&app, "write_point", write);
    let request = waiting_request(&app).await;
    // someone else changes the value meanwhile: the request showed another old value
    let by_hand = json!({ "key": key, "point": "Set frequency", "value": "40" });
    let (status, _) = post(&app, "/api/write", by_hand).await;
    assert_eq!(status, StatusCode::OK);
    answer(&app, &request["id"], true).await;
    let (content, is_error) = asked.await.expect("the call");
    assert!(is_error);
    assert!(
        content.as_str().expect("reason").contains("changed"),
        "{content}"
    );
    assert_eq!(set_frequency(&app, &key).await, "40 Hz");
    assert_eq!(
        journal_entries(&app).await.len(),
        1,
        "only the write by hand"
    );
}

#[tokio::test]
async fn locking_while_the_old_value_is_read_again_writes_nothing() {
    let app = app();
    let (address, delay) = slowed(common::gateway().await).await;
    let key = drive_at(&app, address).await;
    allow_writing(&app).await;
    let write = json!({ "device": key, "point": "Set frequency", "value": "30", "reason": "test" });
    let asked = ask_in_background(&app, "write_point", write);
    let request = waiting_request(&app).await;
    delay.store(1000, Ordering::SeqCst);
    let (status, _) = answer(&app, &request["id"], true).await;
    assert_eq!(status, StatusCode::OK);
    // the old value is being read again, slowly: the user locks writing meanwhile
    tokio::time::sleep(Duration::from_millis(300)).await;
    post(&app, "/api/session", json!({ "unlocked": false })).await;
    let (content, is_error) = asked.await.expect("the call");
    assert!(is_error, "{content}");
    assert!(
        content.as_str().expect("reason").contains("not allowed"),
        "{content}"
    );
    delay.store(0, Ordering::SeqCst);
    assert_eq!(writes_sent(&app).await, 0);
    assert_eq!(journal_entries(&app).await, Vec::<Value>::new());
    assert_eq!(set_frequency(&app, &key).await, "25 Hz");
}

#[tokio::test]
async fn locking_while_the_old_value_is_read_last_before_the_write_sends_nothing() {
    let app = app();
    let (address, delay) = slowed(common::gateway().await).await;
    let key = drive_at(&app, address).await;
    allow_writing(&app).await;
    let write = json!({ "device": key, "point": "Set frequency", "value": "30", "reason": "test" });
    let asked = ask_in_background(&app, "write_point", write);
    let request = waiting_request(&app).await;
    delay.store(1000, Ordering::SeqCst);
    answer(&app, &request["id"], true).await;
    // read again after the Allow (until about 1 s), then once more as the write is logged (until
    // about 2 s): the user locks writing during that last read
    tokio::time::sleep(Duration::from_millis(1500)).await;
    post(&app, "/api/session", json!({ "unlocked": false })).await;
    let (content, is_error) = asked.await.expect("the call");
    delay.store(0, Ordering::SeqCst);
    assert!(is_error, "{content}");
    assert!(
        content.as_str().expect("reason").contains("not allowed"),
        "{content}"
    );
    assert_eq!(writes_sent(&app).await, 0);
    let entries = journal_entries(&app).await;
    assert!(
        entries.iter().all(|entry| entry["error"].is_string()),
        "logged as not written: {entries:?}"
    );
    assert_eq!(set_frequency(&app, &key).await, "25 Hz");
}

#[tokio::test]
async fn a_write_the_device_refuses_is_a_failure_to_the_ai_and_in_the_list() {
    let app = app();
    let key = drive(&app).await;
    allow_writing(&app).await;
    // the drive refuses writes to its read-only registers 100 to 103 with exception 03
    let raw = json!({ "device": key, "area": "holding_register", "address": 100, "values": ["1"], "reason": "test" });
    let asked = ask_in_background(&app, "write_raw", raw);
    let request = waiting_request(&app).await;
    answer(&app, &request["id"], true).await;
    let (content, is_error) = asked.await.expect("the call");
    assert!(is_error, "{content}");
    assert!(
        content
            .as_str()
            .expect("reason")
            .starts_with("not written: "),
        "{content}"
    );
    assert_eq!(call_results(&app).await, ["error"]);
    let entries = journal_entries(&app).await;
    assert_eq!(entries.len(), 1);
    assert!(entries[0]["error"].is_string(), "{}", entries[0]);
}

#[tokio::test]
async fn a_restore_by_the_ai_names_writes_of_one_device_only() {
    let app = app();
    let mut keys = Vec::new();
    for _ in 0..2 {
        let key = format!("tcp:{}/2", common::gateway().await);
        post(&app, "/api/devices/add", json!({ "key": key })).await;
        keys.push(key);
    }
    allow_writing(&app).await;
    for key in &keys {
        let by_hand = json!({ "key": key, "raw": { "area": "holding_register", "address": 1, "type": "u16" }, "confirm_raw": true, "value": "2600" });
        let (status, answer) = post(&app, "/api/write", by_hand).await;
        assert_eq!(status, StatusCode::OK, "{answer}");
    }
    let refusal = refused(&app, "restore", json!({ "all": true, "reason": "test" })).await;
    assert!(refusal.contains("one device per call"), "{refusal}");
    let ids: Vec<Value> = journal_entries(&app)
        .await
        .iter()
        .map(|entry| entry["id"].clone())
        .collect();
    let refusal = refused(&app, "restore", json!({ "ids": ids, "reason": "test" })).await;
    assert!(refusal.contains("one device per call"), "{refusal}");
    let (_, ai) = call(&app, "GET", "/api/ai-access", None).await;
    assert_eq!(ai["requests"], json!([]), "none reached the page");
    let (_, journal) = call(&app, "GET", "/api/journal", None).await;
    assert_eq!(journal["standing"], 2);
}

#[tokio::test]
async fn a_restore_with_nothing_standing_is_refused_without_a_request() {
    let app = app();
    allow_writing(&app).await;
    let refusal = refused(&app, "restore", json!({ "all": true, "reason": "test" })).await;
    assert!(refusal.contains("nothing to put back"), "{refusal}");
    let (_, ai) = call(&app, "GET", "/api/ai-access", None).await;
    assert_eq!(ai["requests"], json!([]), "none reached the page");
}

#[tokio::test]
async fn switching_ai_access_off_refuses_a_waiting_request() {
    let app = app();
    let key = drive(&app).await;
    allow_writing(&app).await;
    let write = json!({ "device": key, "point": "Set frequency", "value": "30", "reason": "test" });
    let asked = ask_in_background(&app, "write_point", write);
    let request = waiting_request(&app).await;
    switch(&app, json!({ "on": false })).await;
    let (status, _) = answer(&app, &request["id"], true).await;
    assert_ne!(status, StatusCode::OK, "nothing left to allow");
    let (content, is_error) = asked.await.expect("the call");
    assert!(is_error);
    assert_eq!(content, "the user switched off AI access");
    assert_eq!(writes_sent(&app).await, 0);
    assert_eq!(set_frequency(&app, &key).await, "25 Hz");
}

#[tokio::test]
async fn a_request_not_answered_expires_after_60_seconds_and_nothing_is_sent() {
    let app = app();
    let key = drive(&app).await;
    allow_writing(&app).await;
    let write = json!({ "device": key, "point": "Set frequency", "value": "30", "reason": "test" });
    let asked = ask_in_background(&app, "write_point", write);
    waiting_request(&app).await;
    // the old value is read and the request waits: from here on the clock is the test's
    tokio::time::pause();
    tokio::time::advance(Duration::from_secs(59)).await;
    let (_, ai) = call(&app, "GET", "/api/ai-access", None).await;
    assert_eq!(
        ai["requests"].as_array().map(Vec::len),
        Some(1),
        "still waits"
    );
    tokio::time::advance(Duration::from_secs(2)).await;
    let (content, is_error) = asked.await.expect("the call");
    tokio::time::resume();
    assert!(is_error);
    assert_eq!(
        content,
        "expired: the user did not answer within 60 seconds; nothing written"
    );
    assert_eq!(call_results(&app).await, ["expired"]);
    let (_, ai) = call(&app, "GET", "/api/ai-access", None).await;
    assert_eq!(ai["requests"], json!([]), "it left the page");
    assert_eq!(writes_sent(&app).await, 0);
    assert_eq!(set_frequency(&app, &key).await, "25 Hz");
}

#[tokio::test]
async fn while_a_change_of_several_points_runs_the_ai_is_refused_before_anyone_is_asked() {
    let app = app();
    let (slow, delay) = slowed(common::gateway().await).await;
    let key = drive_at(&app, slow).await;
    allow_writing(&app).await;
    let writes = json!([{ "key": key, "point": "Set frequency", "value": "31" }]);
    let (status, checked) = post(
        &app,
        "/api/write-points",
        json!({ "writes": writes, "check": true }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{checked}");
    // from now on each answer waits: the set runs long enough to ask the AI's tool meanwhile
    delay.store(800, Ordering::SeqCst);
    let before = checked["rows"][0]["before"].clone();
    let writes = json!([{ "key": key, "point": "Set frequency", "value": "31", "before": before }]);
    let (status, run) = post(&app, "/api/write-points", json!({ "writes": writes })).await;
    assert_eq!(status, StatusCode::OK, "{run}");
    let write = json!({ "device": key, "point": "Set frequency", "value": "30", "reason": "test" });
    let refusal = refused(&app, "write_point", write).await;
    assert!(
        refusal.contains("a change of several points is under way"),
        "{refusal}"
    );
    let (_, ai) = call(&app, "GET", "/api/ai-access", None).await;
    assert_eq!(ai["requests"], json!([]), "nobody was asked");
    delay.store(0, Ordering::SeqCst);
}
