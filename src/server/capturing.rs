//! The capture for Wireshark: started and stopped from *Settings*, the last one as a file; and
//! *Own traffic* beside it, the exchanges modbusio kept (`traffic.rs`).

use axum::Json;
use axum::extract::{Query, State};
use axum::response::Response;
use serde::Deserialize;
use serde_json::{Value, json};

use super::{ApiError, Shared, download};
use crate::scan::hex;
use crate::traffic::{Exchange, Outcome};

pub async fn state(State(state): State<Shared>) -> Json<Value> {
    let kept = state
        .captured
        .lock()
        .expect("captured lock")
        .as_ref()
        .map(Vec::len);
    Json(json!({
        "running": state.capture.count().is_some(),
        "frames": state.capture.count(),
        "kept": kept,
    }))
}

pub async fn start(State(state): State<Shared>) -> Json<Value> {
    state.capture.start();
    self::state(State(state)).await
}

pub async fn stop(State(state): State<Shared>) -> Json<Value> {
    if let Some(frames) = state.capture.stop() {
        *state.captured.lock().expect("captured lock") = Some(frames);
    }
    self::state(State(state)).await
}

pub async fn file(State(state): State<Shared>) -> Result<Response, ApiError> {
    let captured = state.captured.lock().expect("captured lock");
    let frames = captured
        .as_ref()
        .ok_or_else(|| ApiError::conflict("no capture yet: start one and stop it"))?;
    Ok(download(
        "modbusio-capture.pcapng",
        "application/octet-stream",
        crate::pcap::write(frames),
    ))
}

#[derive(Deserialize)]
pub struct Own {
    /// Only this device, by its key (`tcp:10.0.0.5:502/1`).
    device: Option<String>,
    /// Only what came after this number.
    after: Option<u64>,
}

fn outcome_json(outcome: &Outcome) -> Value {
    match outcome {
        Outcome::Answered => json!({ "kind": "answered" }),
        Outcome::Exception(code) => json!({ "kind": "exception", "code": code }),
        Outcome::Timeout => json!({ "kind": "timeout" }),
        Outcome::Damaged => json!({ "kind": "damaged" }),
        Outcome::Failed(code) => json!({ "kind": "failed", "code": code }),
        Outcome::Cancelled => json!({ "kind": "cancelled" }),
    }
}

fn exchange_json(exchange: &Exchange) -> Value {
    json!({
        "number": exchange.number,
        "at_ms": super::analysing::millis_since_epoch(exchange.request_time),
        "device": exchange.target.key(),
        "unit": exchange.target.unit,
        "function": exchange.function,
        "rtu": exchange.rtu,
        "request": hex(&exchange.request),
        "answer": hex(&exchange.answer),
        "answer_us": exchange.answer_after.map(|after| after.as_micros() as u64),
        "outcome": outcome_json(&exchange.outcome),
        "cancelled_ms": exchange.cancelled_time.map(super::analysing::millis_since_epoch),
    })
}

pub async fn own(State(state): State<Shared>, Query(query): Query<Own>) -> Json<Value> {
    let traffic = &state.capture.traffic;
    let counters = traffic.counters();
    let exchanges = traffic.exchanges(query.device.as_deref(), query.after);
    Json(json!({
        "counters": {
            "requests": counters.requests,
            "answers": counters.answers,
            "exceptions": counters.exceptions,
            "timeouts": counters.timeouts,
            "damaged": counters.damaged,
        },
        "kept": crate::traffic::KEPT,
        "started_ms": traffic.started_ms(),
        "exchanges": exchanges.iter().map(exchange_json).collect::<Vec<_>>(),
    }))
}

pub async fn own_reset(State(state): State<Shared>) -> Json<Value> {
    state.capture.traffic.reset();
    own(
        State(state),
        Query(Own {
            device: None,
            after: None,
        }),
    )
    .await
}

pub async fn own_file(
    State(state): State<Shared>,
    Query(query): Query<Own>,
) -> Result<Response, ApiError> {
    let frames = state.capture.traffic.frames(query.device.as_deref());
    if frames.is_empty() {
        return Err(ApiError::conflict("no own traffic yet"));
    }
    Ok(download(
        "modbusio-own-traffic.pcapng",
        "application/octet-stream",
        crate::pcap::write(&frames),
    ))
}
