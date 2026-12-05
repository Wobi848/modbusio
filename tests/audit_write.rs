//! Writing through the web API against devices that let the test step in between requests: the
//! session unlock holds for every write, not only for the request that started them.

mod common;

use std::net::SocketAddr;
use std::sync::Arc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use axum::http::StatusCode;
use common::call;
use modbusio::server::{AppState, router};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::Notify;

/// A TCP device with ten holding registers, answering reads (3) and writes (6, 16). While `hold`
/// is set it notes each write, tells `arrived` and answers only after `release`.
struct Holding {
    registers: Mutex<Vec<u16>>,
    writes: Mutex<Vec<(u16, Vec<u16>)>>,
    hold: AtomicBool,
    /// The next write is refused with exception 04, once.
    refuse_next: AtomicBool,
    arrived: Notify,
    release: Notify,
}

async fn holding_device(device: Arc<Holding>) -> SocketAddr {
    let (listener, address) = common::listener().await;
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            tokio::spawn(answer_all(stream, device.clone()));
        }
    });
    address
}

async fn answer_all(mut stream: tokio::net::TcpStream, device: Arc<Holding>) {
    let mut request = [0u8; 260];
    while let Ok(length @ 1..) = stream.read(&mut request).await {
        let request = &request[..length];
        let word = |at: usize| u16::from_be_bytes([request[at], request[at + 1]]);
        let start = word(8);
        let pdu = match request[7] {
            0x03 => {
                let count = usize::from(word(10));
                let held = device.registers.lock().expect("registers")
                    [usize::from(start)..usize::from(start) + count]
                    .to_vec();
                let mut pdu = vec![0x03, (2 * count) as u8];
                pdu.extend(held.iter().flat_map(|value| value.to_be_bytes()));
                pdu
            }
            function @ (0x06 | 0x10) if device.refuse_next.swap(false, Ordering::SeqCst) => {
                vec![function | 0x80, 0x04]
            }
            function @ (0x06 | 0x10) => {
                let values: Vec<u16> = if function == 0x06 {
                    vec![word(10)]
                } else {
                    (0..usize::from(word(10)))
                        .map(|index| word(13 + 2 * index))
                        .collect()
                };
                {
                    let mut registers = device.registers.lock().expect("registers");
                    let at = usize::from(start);
                    registers[at..at + values.len()].copy_from_slice(&values);
                }
                device.writes.lock().expect("writes").push((start, values));
                if device.hold.load(Ordering::SeqCst) {
                    device.arrived.notify_one();
                    device.release.notified().await;
                }
                request[7..12].to_vec()
            }
            _ => return,
        };
        let mut answer = request[..4].to_vec();
        answer.extend(u16::try_from(pdu.len() + 1).expect("short").to_be_bytes());
        answer.push(request[6]);
        answer.extend(pdu);
        if stream.write_all(&answer).await.is_err() {
            return;
        }
    }
}

async fn unlock(app: &axum::Router, unlocked: bool) {
    let (status, _) = call(
        app,
        "POST",
        "/api/session",
        Some(json!({ "unlocked": unlocked })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn locking_while_putting_all_back_stops_the_writes_not_sent_yet() {
    let device = Arc::new(Holding {
        registers: Mutex::new(vec![100; 10]),
        writes: Mutex::new(Vec::new()),
        hold: AtomicBool::new(false),
        refuse_next: AtomicBool::new(false),
        arrived: Notify::new(),
        release: Notify::new(),
    });
    let address = holding_device(device.clone()).await;
    let app = router(Arc::new(AppState::new(None).expect("state")));
    let key = format!("tcp:{address}/1");
    let (status, _) = call(
        &app,
        "POST",
        "/api/devices/add",
        Some(json!({ "key": key, "name": "Holding" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    unlock(&app, true).await;
    for place in [0, 1] {
        let raw = json!({ "area": "holding_register", "address": place, "type": "u16" });
        let write = json!({ "key": key, "raw": raw, "confirm_raw": true, "value": "200" });
        let (status, written) = call(&app, "POST", "/api/write", Some(write)).await;
        assert_eq!(status, StatusCode::OK, "{written}");
    }

    // the user locks writing while the first write of putting all back is under way
    device.hold.store(true, Ordering::SeqCst);
    let restoring = tokio::spawn({
        let app = app.clone();
        async move { call(&app, "POST", "/api/restore", Some(json!({ "all": true }))).await }
    });
    device.arrived.notified().await;
    unlock(&app, false).await;
    device.hold.store(false, Ordering::SeqCst);
    device.release.notify_one();
    let (status, restored) = restoring.await.expect("the restore");
    assert_eq!(status, StatusCode::OK, "{restored}");

    let results = restored["results"].as_array().expect("results");
    assert_eq!(results.len(), 2, "{restored}");
    let refused = &results[1]["entry"];
    assert!(
        refused["error"]
            .as_str()
            .is_some_and(|error| error.contains("locked")),
        "the second is not sent once writing is locked: {restored}"
    );
    let writes = device.writes.lock().expect("writes").clone();
    assert_eq!(writes.len(), 3, "two writes and one put back: {writes:?}");
    let (_, journal) = call(&app, "GET", "/api/journal", None).await;
    assert_eq!(journal["standing"], 1, "{journal}");
    let held: Value = json!(device.registers.lock().expect("registers")[..2]);
    assert_eq!(held, json!([200, 100]));
}

#[tokio::test]
async fn putting_all_back_stops_at_the_first_failure() {
    let device = Arc::new(Holding {
        registers: Mutex::new(vec![100; 10]),
        writes: Mutex::new(Vec::new()),
        hold: AtomicBool::new(false),
        refuse_next: AtomicBool::new(false),
        arrived: Notify::new(),
        release: Notify::new(),
    });
    let address = holding_device(device.clone()).await;
    let app = router(Arc::new(AppState::new(None).expect("state")));
    let key = format!("tcp:{address}/1");
    let (status, _) = call(
        &app,
        "POST",
        "/api/devices/add",
        Some(json!({ "key": key, "name": "Holding" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    unlock(&app, true).await;
    for place in [0, 1] {
        let raw = json!({ "area": "holding_register", "address": place, "type": "u16" });
        let write = json!({ "key": key, "raw": raw, "confirm_raw": true, "value": "200" });
        let (status, written) = call(&app, "POST", "/api/write", Some(write)).await;
        assert_eq!(status, StatusCode::OK, "{written}");
    }

    // the device refuses the first put back: the second is not tried, the log keeps both standing
    device.refuse_next.store(true, Ordering::SeqCst);
    let (status, restored) = call(&app, "POST", "/api/restore", Some(json!({ "all": true }))).await;
    assert_eq!(status, StatusCode::OK, "{restored}");
    let results = restored["results"].as_array().expect("results");
    assert_eq!(results.len(), 2, "{restored}");
    assert!(results[0]["entry"]["error"].is_string(), "{restored}");
    assert_eq!(results[1]["error"], "not tried: an earlier put back failed");
    let held: Value = json!(device.registers.lock().expect("registers")[..2]);
    assert_eq!(held, json!([200, 200]));
    let (_, journal) = call(&app, "GET", "/api/journal", None).await;
    assert_eq!(journal["standing"], 2, "{journal}");
}
