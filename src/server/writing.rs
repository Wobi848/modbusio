//! Writing (concept section 7): the session unlock, a write with the old value read and logged,
//! the log, putting old values back. Every write is refused here while the session is locked,
//! whatever the page shows.

use std::sync::atomic::Ordering;
use std::time::SystemTime;

use axum::Json;
use axum::extract::{Query, State};
use axum::response::Response;
use serde::Deserialize;
use serde_json::{Value, json};

use super::views::{EntryView, registers_text};
use super::{ApiError, Shared, Wording, Zone, csv_file, xlsx_file};
use crate::export::journal_table;
use crate::links::ANSWER_TIMEOUT;
use crate::profile::{self, Point};
use crate::protocol::Area;
use crate::protocol::pdu::{MOST_WRITE_BITS, MOST_WRITE_REGISTERS};
use crate::values::{DataType, WordOrder};
use crate::write::{self, Planned};

pub async fn session(State(state): State<Shared>) -> Json<Value> {
    Json(json!({ "unlocked": state.unlocked() }))
}

#[derive(Deserialize)]
pub struct Session {
    unlocked: bool,
}

pub async fn set_session(State(state): State<Shared>, Json(request): Json<Session>) -> Json<Value> {
    state.unlocked.store(request.unlocked, Ordering::SeqCst);
    if !request.unlocked {
        // the AI's permission to write ends with the session (docs/concept-ai.md)
        state.ai.end_writing("writing was locked");
    }
    Json(json!({ "unlocked": request.unlocked }))
}

pub(super) const LOCKED: &str = "writing is locked: unlock it for this session first";

pub(super) fn require_unlocked(state: &Shared) -> Result<(), ApiError> {
    if state.unlocked() {
        Ok(())
    } else {
        Err(ApiError::conflict(LOCKED))
    }
}

/// A place the explorer writes to directly, without a profile point.
#[derive(Deserialize)]
pub struct Raw {
    area: Area,
    address: u16,
    #[serde(rename = "type")]
    kind: DataType,
    #[serde(default)]
    order: WordOrder,
    #[serde(default = "one")]
    factor: f64,
}

fn one() -> f64 {
    1.0
}

#[derive(Deserialize)]
pub struct WriteRequest {
    key: String,
    /// The point of the device's profile, by name.
    point: Option<String>,
    /// Or a place without a profile; needs `confirm_raw`.
    raw: Option<Raw>,
    #[serde(default)]
    confirm_raw: bool,
    /// The new value as the user typed it: a number, a state word, on or off.
    value: String,
    /// Only check the value, as the confirmation is asked: nothing is read or written.
    #[serde(default)]
    check: bool,
}

impl WriteRequest {
    /// A write of a profile point, as a set of several points has one (write_points.rs).
    pub(super) fn point(key: &str, point: &str, value: &str) -> Self {
        WriteRequest {
            key: key.to_string(),
            point: Some(point.to_string()),
            raw: None,
            confirm_raw: false,
            value: value.to_string(),
            check: false,
        }
    }
}

/// The point to write and the word order to write it in.
fn point_to_write(state: &Shared, request: &WriteRequest) -> Result<(Point, WordOrder), ApiError> {
    match (&request.point, &request.raw) {
        (Some(name), None) => {
            let profile = super::devices::profile_of(state, &request.key)?;
            let point = profile
                .points
                .iter()
                .find(|point| &point.name == name)
                .cloned()
                .ok_or_else(|| ApiError::not_found(format!("the profile has no point {name}")))?;
            if !point.writable {
                return Err(ApiError::conflict(format!(
                    "{name} is not marked writable in the profile"
                )));
            }
            let order = point.order(&profile);
            // the confirmation and the log name exactly what is sent and what stood there
            let point = Point {
                decimals: None,
                ..point
            };
            Ok((point, order))
        }
        (None, Some(raw)) => {
            if !request.confirm_raw {
                return Err(ApiError::bad_request(
                    "a write without a profile point needs confirm_raw",
                ));
            }
            if !raw.area.writable() {
                return Err(ApiError::bad_request(format!(
                    "{} cannot be written",
                    raw.area
                )));
            }
            let mut point = Point::new(
                &format!("{} {}", raw.area.short(), raw.address),
                raw.area,
                raw.address,
                raw.kind,
            );
            point.scale.factor = raw.factor;
            point.order = Some(raw.order);
            point.writable = true;
            point.check().map_err(ApiError::bad_request)?;
            Ok((point, raw.order))
        }
        _ => Err(ApiError::bad_request("give either a point or a raw place")),
    }
}

/// A write checked and planned, not sent yet: what the confirmation of the page and the request
/// of an AI program (ai_requests.rs) show, and what [`carry_out`] then does.
pub(super) struct Prepared {
    pub key: String,
    pub limits: crate::access::Limits,
    pub plans: Vec<Planned>,
    /// The old registers in words.
    pub describe: Describe,
}

pub(super) type Describe = Box<dyn Fn(&[u16]) -> String + Send + Sync>;

/// Checks a write of one point or one raw place at the server and plans it; nothing is read or
/// written. Refused for unit 0, the broadcast, and for what the profile does not offer.
pub(super) fn prepare_write(state: &Shared, request: &WriteRequest) -> Result<Prepared, ApiError> {
    let (device, target) = state.device(&request.key)?;
    if target.unit == 0 {
        return Err(ApiError::bad_request(write::BROADCAST));
    }
    let (point, order) = point_to_write(state, request)?;
    if point.scale_register.is_some() {
        return Err(ApiError::conflict(format!(
            "{} has a scale register; writing such points is not offered",
            point.name
        )));
    }
    let values =
        profile::registers_for(&point, order, &request.value, 0).map_err(ApiError::bad_request)?;
    let text = profile::evaluate(&point, order, &values, 0).text;
    let planned = Planned {
        target,
        point: request.point.clone(),
        area: point.area,
        address: point.address,
        text,
        values,
        restores: None,
        ai_reason: None,
        group: None,
    };
    Ok(Prepared {
        key: request.key.clone(),
        limits: device.limits,
        plans: vec![planned],
        describe: Box::new(move |registers| profile::evaluate(&point, order, registers, 0).text),
    })
}

pub async fn write(
    State(state): State<Shared>,
    Json(request): Json<WriteRequest>,
) -> Result<Json<Value>, ApiError> {
    require_unlocked(&state)?;
    let prepared = prepare_write(&state, &request)?;
    if request.check {
        return Ok(Json(
            json!({ "checked": true, "text": prepared.plans[0].text }),
        ));
    }
    let mut entries = carry_out(&state, prepared, |_| Ok(())).await?;
    Ok(Json(json!(entries.remove(0))))
}

#[derive(Deserialize)]
pub struct WriteManyRequest {
    key: String,
    area: Area,
    /// Where the first value goes; each next one follows the registers of the one before.
    address: u16,
    /// What each value is: `u16` (`bool` for coils) when left out, one value per address.
    #[serde(rename = "type")]
    kind: Option<DataType>,
    #[serde(default)]
    order: WordOrder,
    /// The new values as the user typed them, in the order of their addresses.
    values: Vec<String>,
    #[serde(default)]
    confirm_raw: bool,
    /// Only check the values, as the confirmation is asked: nothing is read or written.
    #[serde(default)]
    check: bool,
}

/// The most items one write may carry (Modbus Application Protocol 1.1b3, 6.11 and 6.12).
fn most_written(area: Area) -> (u16, &'static str) {
    if area.is_bits() {
        (MOST_WRITE_BITS, "6.11")
    } else {
        (MOST_WRITE_REGISTERS, "6.12")
    }
}

/// Each value of a write of several as a point of its own, at its address.
fn points_to_write_many(request: &WriteManyRequest) -> Result<Vec<Point>, ApiError> {
    if !request.confirm_raw {
        return Err(ApiError::bad_request(
            "a write without a profile point needs confirm_raw",
        ));
    }
    let area = request.area;
    if !area.writable() {
        return Err(ApiError::bad_request(format!("{area} cannot be written")));
    }
    if request.values.is_empty() {
        return Err(ApiError::bad_request("give the values to write"));
    }
    let bits = area.is_bits();
    let kind = request
        .kind
        .unwrap_or(if bits { DataType::Bool } else { DataType::U16 });
    if bits && kind != DataType::Bool {
        return Err(ApiError::bad_request("coils take on or off, not a type"));
    }
    let words = usize::from(kind.registers());
    let count = request.values.len() * words;
    let (most, section) = most_written(area);
    if count > usize::from(most) {
        return Err(ApiError::bad_request(format!(
            "at most {most} {area} in one write (Modbus Application Protocol 1.1b3, {section})"
        )));
    }
    if usize::from(request.address) + count > 0x1_0000 {
        return Err(ApiError::bad_request("the write runs past address 65535"));
    }
    (0..request.values.len())
        .map(|index| {
            // below 65536, checked above
            let address = request.address + (index * words) as u16;
            let mut point = Point::new(&format!("{} {address}", area.short()), area, address, kind);
            point.order = Some(request.order);
            point.writable = true;
            point.check().map_err(ApiError::bad_request)?;
            Ok(point)
        })
        .collect()
}

/// Checks a write of several raw registers or coils at the server and plans it, each address as
/// a write of its own; nothing is read or written.
pub(super) fn prepare_write_many(
    state: &Shared,
    request: &WriteManyRequest,
) -> Result<Prepared, ApiError> {
    let (device, target) = state.device(&request.key)?;
    if target.unit == 0 {
        return Err(ApiError::bad_request(write::BROADCAST));
    }
    let points = points_to_write_many(request)?;
    let order = request.order;
    let plans = points
        .iter()
        .zip(&request.values)
        .map(|(point, value)| {
            let values = profile::registers_for(point, order, value, 0)?;
            Ok(Planned {
                target: target.clone(),
                point: None,
                area: point.area,
                address: point.address,
                text: profile::evaluate(point, order, &values, 0).text,
                values,
                restores: None,
                ai_reason: None,
                group: None,
            })
        })
        .collect::<Result<Vec<_>, String>>()
        .map_err(ApiError::bad_request)?;
    let first = points[0].clone();
    Ok(Prepared {
        key: request.key.clone(),
        limits: device.limits,
        plans,
        describe: Box::new(move |registers| profile::evaluate(&first, order, registers, 0).text),
    })
}

/// Several raw registers or coils next to one another written in one request (concept
/// docs/concept-bacnetio-sync-2.md, F.4); each address logged as a write of its own.
pub async fn write_many(
    State(state): State<Shared>,
    Json(request): Json<WriteManyRequest>,
) -> Result<Json<Value>, ApiError> {
    require_unlocked(&state)?;
    let prepared = prepare_write_many(&state, &request)?;
    if request.check {
        let texts: Vec<&str> = prepared
            .plans
            .iter()
            .map(|plan| plan.text.as_str())
            .collect();
        let registers: Vec<u16> = prepared
            .plans
            .iter()
            .flat_map(|plan| plan.values.iter().copied())
            .collect();
        return Ok(Json(
            json!({ "checked": true, "texts": texts, "registers": registers }),
        ));
    }
    let entries = carry_out(&state, prepared, |_| Ok(())).await?;
    Ok(Json(json!({ "entries": entries })))
}

/// Does a prepared write: the old values read and logged first, the write, the reading back.
/// `go_on` is asked with the old values right before the write (see [`write::journaled_many`]).
/// Refused while a set of several points runs.
pub(super) async fn carry_out(
    state: &Shared,
    prepared: Prepared,
    go_on: impl FnOnce(&[u16]) -> Result<(), String> + Send + 'static,
) -> Result<Vec<write::Entry>, ApiError> {
    super::write_points::require_no_set(state)?;
    carry_out_in_set(state, prepared, go_on).await
}

/// [`carry_out`] for a point of the set that runs (write_points.rs).
pub(super) async fn carry_out_in_set(
    state: &Shared,
    prepared: Prepared,
    go_on: impl FnOnce(&[u16]) -> Result<(), String> + Send + 'static,
) -> Result<Vec<write::Entry>, ApiError> {
    journaled_many(
        state,
        prepared.plans,
        prepared.limits,
        &prepared.key,
        prepared.describe,
        go_on,
    )
    .await
}

/// Does a planned write, logs it, keeps what was learnt about the device.
async fn journaled(
    state: &Shared,
    planned: Planned,
    before: crate::access::Limits,
    key: &str,
    describe: impl Fn(&[u16]) -> String + Send + 'static,
) -> Result<write::Entry, ApiError> {
    let mut entries =
        journaled_many(state, vec![planned], before, key, describe, |_| Ok(())).await?;
    Ok(entries.remove(0))
}

/// Does planned writes next to one another as one request, logs each, keeps what was learnt.
/// Runs as a task of its own: a page closed or a connection lost drops the request, and the write
/// must still be completed in the log.
async fn journaled_many(
    state: &Shared,
    plans: Vec<Planned>,
    before: crate::access::Limits,
    key: &str,
    describe: impl Fn(&[u16]) -> String + Send + 'static,
    go_on: impl FnOnce(&[u16]) -> Result<(), String> + Send + 'static,
) -> Result<Vec<write::Entry>, ApiError> {
    let state = state.clone();
    let key = key.to_string();
    // locked while earlier writes of the same request were under way: nothing more is sent
    let still = state.clone();
    let go_on = move |held: &[u16]| {
        go_on(held)?;
        if !still.unlocked() {
            return Err(LOCKED.to_string());
        }
        Ok(())
    };
    tokio::spawn(async move {
        let mut limits = before;
        let path = state.journal_path();
        let entries = write::journaled_many(
            &state.links,
            plans,
            &mut limits,
            ANSWER_TIMEOUT,
            &state.journal,
            path.as_deref(),
            describe,
            go_on,
            SystemTime::now(),
        )
        .await
        .map_err(ApiError::internal)?;
        state.keep_limits(&key, before, limits)?;
        Ok(entries)
    })
    .await
    .map_err(ApiError::internal)?
}

pub async fn journal(State(state): State<Shared>) -> Json<Value> {
    let journal = state.journal();
    let entries = EntryView::all(&journal);
    let standing = entries.iter().filter(|entry| entry.standing).count();
    Json(json!({ "entries": entries, "standing": standing }))
}

#[derive(Deserialize)]
pub struct Restore {
    /// Entries to put back; every standing one when left out and `all` is set.
    #[serde(default)]
    ids: Vec<u64>,
    #[serde(default)]
    all: bool,
}

/// Puts back the old values of standing writes, each logged as a write of its own.
pub async fn restore(
    State(state): State<Shared>,
    Json(request): Json<Restore>,
) -> Result<Json<Value>, ApiError> {
    require_unlocked(&state)?;
    super::write_points::require_no_set(&state)?;
    let plans = restoring(&state, &request)?;
    Ok(Json(json!({ "results": put_back(&state, plans).await })))
}

/// What putting back the chosen standing writes writes, newest first; `None` where the old value
/// is not known.
pub(super) fn restoring(
    state: &Shared,
    request: &Restore,
) -> Result<Vec<(u64, Option<Planned>)>, ApiError> {
    let journal = state.journal();
    let standing = journal.changed();
    if !request.all {
        if request.ids.is_empty() {
            return Err(ApiError::bad_request("name the writes to put back, or all"));
        }
        if let Some(id) = request
            .ids
            .iter()
            .find(|id| !standing.iter().any(|entry| entry.id == **id))
        {
            return Err(ApiError::not_found(format!(
                "write {id} is not among those still standing"
            )));
        }
    }
    let chosen = standing
        .into_iter()
        .filter(|entry| request.all || request.ids.contains(&entry.id))
        .collect();
    journal
        .restore_order(chosen)
        .into_iter()
        .map(|entry| Ok((entry.id, journal.restoring(entry)?)))
        .collect::<Result<_, String>>()
        .map_err(ApiError::internal)
}

const NOT_TRIED: &str = "not tried: an earlier put back failed";

/// Writes the old values back, each as a write of its own, until one fails; the result of each.
pub(super) async fn put_back(state: &Shared, plans: Vec<(u64, Option<Planned>)>) -> Vec<Value> {
    let mut results = Vec::new();
    let mut failed = false;
    for (id, planned) in plans {
        // stops where something went wrong, as the AI's restore does: the user sees where it ended
        // and decides, instead of a plant half put back without a pause
        if failed {
            results.push(json!({ "id": id, "error": NOT_TRIED }));
            continue;
        }
        let Some(planned) = planned else {
            results.push(json!({ "id": id, "error": "the old value is not known" }));
            failed = true;
            continue;
        };
        let key = planned.target.key();
        let limits = state
            .device(&key)
            .map(|(device, _)| device.limits)
            .unwrap_or_default();
        let restored = journaled(state, planned, limits, &key, registers_text).await;
        match restored {
            Ok(done) => {
                failed = done.error.is_some();
                results.push(json!({ "id": id, "entry": done }));
            }
            Err(error) => {
                failed = true;
                results.push(json!({ "id": id, "error": error.message() }));
            }
        }
    }
    results
}

pub async fn journal_csv(State(state): State<Shared>, Query(zone): Query<Zone>) -> Response {
    let table = journal_table(&state.journal().entries, zone.offset);
    csv_file("modbusio-writes.csv", &table)
}

pub async fn journal_xlsx(
    State(state): State<Shared>,
    Query(zone): Query<Zone>,
    Query(wording): Query<Wording>,
) -> Result<Response, ApiError> {
    let table = journal_table(&state.journal().entries, zone.offset);
    xlsx_file("modbusio-writes.xlsx", vec![table], &wording)
}
