//! Map the device (docs/concept-bacnetio-sync-2.md, B, step 9): how long it would take, starting
//! it in the background, its report and Stop. One map at a time; read requests only.

use std::sync::Arc;
use std::sync::atomic::Ordering;

use axum::Json;
use axum::extract::State;
use serde::Deserialize;
use serde_json::{Value, json};

use super::scanning::refuse_held;
use super::{ApiError, Shared};
use crate::endpoint::{Endpoint, Target};
use crate::links::ANSWER_TIMEOUT;
use crate::map::{self, Mapping, Report};

const RUNNING: &str = "a map is running; stop it first";

#[derive(Deserialize)]
pub struct MapRequest {
    key: String,
    /// Only say how long it would take, for the question in the page: one read request is timed.
    #[serde(default)]
    check: bool,
}

pub async fn start(
    State(state): State<Shared>,
    Json(request): Json<MapRequest>,
) -> Result<Json<Value>, ApiError> {
    let target = Target::parse_key(&request.key).map_err(ApiError::bad_request)?;
    refuse_held(&state, &target.endpoint)?;
    let before = state
        .device(&request.key)
        .ok()
        .map(|(device, _)| device.limits)
        .unwrap_or_default();
    if request.check {
        let answer = map::answer_time(&state.links, &target, &before, ANSWER_TIMEOUT)
            .await
            .map_err(|error| ApiError::device(error.to_string()))?;
        let requests = map::planned_requests(&before);
        let answer_ms = answer.as_millis() as u64;
        return Ok(Json(json!({
            "slow": slow(&state, &target),
            "requests": requests,
            "answer_ms": answer_ms,
            "estimate_seconds": (u64::from(requests) * answer_ms).div_ceil(1000),
        })));
    }
    let mapping = begin(&state, &request.key)?;
    let state = state.clone();
    tokio::spawn(async move {
        let mut limits = before;
        map::map(&state.links, &target, &mut limits, ANSWER_TIMEOUT, &mapping).await;
        let key = mapping.report().key;
        if let Err(error) = state.keep_limits(&key, before, limits) {
            // the map is still answered; the console window says why the site was not saved
            eprintln!("{}", error.message());
        }
        mapping.finish();
    });
    Ok(Json(json!({})))
}

/// A serial line, RTU over TCP, or a TCP address the search found to be a gateway: every request
/// waits for a slow line, so the page asks first.
fn slow(state: &Shared, target: &Target) -> bool {
    match &target.endpoint {
        Endpoint::Tcp(address) => {
            let address = address.to_string();
            let site = state.site.lock().expect("site lock");
            site.gateways
                .iter()
                .any(|gateway| gateway.address == address)
        }
        other => other.is_serial_line(),
    }
}

/// A new map, unless one runs.
fn begin(state: &Shared, key: &str) -> Result<Arc<Mapping>, ApiError> {
    let mut current = state.map.lock().expect("map lock");
    if current
        .as_ref()
        .is_some_and(|mapping| !mapping.report().finished)
    {
        return Err(ApiError::conflict(RUNNING));
    }
    let mapping = Arc::new(Mapping::new(key));
    *current = Some(mapping.clone());
    Ok(mapping)
}

pub async fn report(State(state): State<Shared>) -> Json<Report> {
    let mapping = state.map.lock().expect("map lock").clone();
    Json(mapping.map_or_else(
        || Report {
            finished: true,
            ..Report::default()
        },
        |mapping| mapping.report(),
    ))
}

pub async fn stop(State(state): State<Shared>) -> Json<Value> {
    if let Some(mapping) = state.map.lock().expect("map lock").as_ref() {
        mapping.stop.store(true, Ordering::SeqCst);
    }
    Json(json!({}))
}
