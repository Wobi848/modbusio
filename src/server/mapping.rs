//! Map the device (docs/concept-bacnetio-sync-2.md, B, step 9): how long it would take, starting
//! it in the background, its report and Stop. One map at a time; read requests only.

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;

use axum::Json;
use axum::extract::State;
use serde::Deserialize;
use serde_json::{Value, json};

use super::scanning::refuse_held;
use super::{ApiError, Shared};
use crate::access::Limits;
use crate::endpoint::{Endpoint, Target};
use crate::links::ANSWER_TIMEOUT;
use crate::map::{self, Failure, Mapping, Report};

const RUNNING: &str = "a map is running; stop it first";
/// How often a running map checks that its device is still on the site.
const SITE_CHECK: Duration = Duration::from_secs(1);
/// The code a map ends with when its device or line was taken off the site.
const DEVICE_REMOVED: &str = "device_removed";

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
    let on_site = state.device(&request.key).is_ok();
    let state = state.clone();
    tokio::spawn(async move {
        // a map that panics is finished all the same, so the next one can start
        let _finished = Finished(mapping.clone());
        let key = request.key;
        let mut limits = before;
        tokio::select! {
            () = map::map(&state.links, &target, &mut limits, ANSWER_TIMEOUT, &mapping) => {}
            () = end_when_removed(&state, &key, &mapping), if on_site => {}
        }
        keep_confirmed(&state, &key, before, limits);
    });
    Ok(Json(json!({})))
}

/// Marks the map finished when its task ends, however it ends.
struct Finished(Arc<Mapping>);

impl Drop for Finished {
    fn drop(&mut self) {
        self.0.finish();
    }
}

/// Ends the map after the request under way once its device left the site (removed alone, with its
/// line, or another site opened). Never returns: the map ends by itself after that request.
async fn end_when_removed(state: &Shared, key: &str, mapping: &Mapping) {
    loop {
        tokio::time::sleep(SITE_CHECK).await;
        if state.device(key).is_err() {
            mapping.end(Failure {
                code: DEVICE_REMOVED.to_string(),
                text: "the device was taken off the site".to_string(),
            });
            std::future::pending::<()>().await;
        }
    }
}

/// Keeps the limits the map confirmed, lowering what the device has now: reading, the explorer or
/// a write may have learnt something meanwhile, which stays.
fn keep_confirmed(state: &Shared, key: &str, before: Limits, confirmed: Limits) {
    if confirmed == before {
        return;
    }
    let kept = state.keep_learnt(key, |device| {
        device.limits.most_registers = device.limits.most_registers.min(confirmed.most_registers);
        device.limits.most_bits = device.limits.most_bits.min(confirmed.most_bits);
    });
    if let Err(error) = kept {
        // the map is still answered; the console window says why the site was not saved
        eprintln!("{}", error.message());
    }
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
    Json(report_now(&state))
}

/// The running or last map; finished and empty when there was none.
pub(super) fn report_now(state: &Shared) -> Report {
    let mapping = state.map.lock().expect("map lock").clone();
    mapping.map_or_else(
        || Report {
            finished: true,
            ..Report::default()
        },
        |mapping| mapping.report(),
    )
}

pub async fn stop(State(state): State<Shared>) -> Json<Value> {
    if let Some(mapping) = state.map.lock().expect("map lock").as_ref() {
        mapping.stop.store(true, Ordering::SeqCst);
    }
    Json(json!({}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::server::AppState;
    use crate::site::SiteDevice;

    #[test]
    fn the_map_keeps_only_what_it_confirmed_and_what_was_learnt_meanwhile_stays() {
        let state: Shared = Arc::new(AppState::new(None).expect("state"));
        let key = "tcp:10.0.0.5:502/1";
        let mut device = SiteDevice::new(key.into());
        // learnt by reading while the map ran: no reads across gaps, few bits
        device.limits = Limits {
            no_holes: true,
            most_bits: 40,
            ..Limits::default()
        };
        state.site.lock().expect("site lock").add(device);
        let confirmed = Limits {
            most_registers: 12,
            ..Limits::default()
        };
        keep_confirmed(&state, key, Limits::default(), confirmed);
        let (kept, _) = state.device(key).expect("on the site");
        assert_eq!(
            kept.limits,
            Limits {
                most_registers: 12,
                most_bits: 40,
                no_holes: true,
                single_register_write: false,
            }
        );
    }
}
