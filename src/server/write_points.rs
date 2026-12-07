//! Several profile points changed at once (docs/concept-change-many.md): checked whole, then
//! written one after the other at the server, each as a write of its own with its old value read
//! and logged first and read back after. A set runs while the page is closed, and *Stop* ends it
//! after the point being written.

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use axum::Json;
use axum::extract::State;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::writing::{self, LOCKED, Prepared, WriteRequest};
use super::{ApiError, Shared};
use crate::link::LinkError;
use crate::links::ANSWER_TIMEOUT;
use crate::write::{self, Entry};

/// The most points of one set (decision 2).
pub const MOST_POINTS: usize = 100;

/// Why other writes wait while a set runs (decision 7).
pub const BUSY: &str = "a change of several points is under way";
const ALREADY: &str = "not sent: it already holds the new value";
const CHANGED: &str = "not sent: the value changed since the confirmation";
const STOPPED: &str = "not sent: stopped";
const SILENT: &str = "not tried: the device did not answer";

#[derive(Deserialize)]
pub struct Item {
    key: String,
    point: String,
    /// The new value as the user typed it.
    value: String,
    /// The old registers the confirmation showed, as the check gave them; needed to write.
    #[serde(default)]
    before: Option<Vec<u16>>,
}

#[derive(Deserialize)]
pub struct Request {
    writes: Vec<Item>,
    /// Only check the set and read each old value now; nothing is written.
    #[serde(default)]
    check: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RowState {
    Waiting,
    Writing,
    Written,
    /// The device answered and holds another value than written.
    Kept,
    Refused,
    NotSent,
    NotTried,
}

#[derive(Clone, Debug, Serialize)]
pub struct Row {
    key: String,
    point: String,
    /// The new value in words.
    text: String,
    state: RowState,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    entry: Option<Entry>,
}

/// What the page shows of the running or last set.
#[derive(Clone, Debug, Default, Serialize)]
pub struct RunView {
    /// The set's number in the log (`Entry::group`); 0 before any set.
    group: u64,
    running: bool,
    stopping: bool,
    rows: Vec<Row>,
}

/// The running or last set, and the request to stop it.
#[derive(Default)]
pub struct Run {
    view: Mutex<RunView>,
    stop: AtomicBool,
}

impl Run {
    pub fn running(&self) -> bool {
        self.view.lock().expect("set lock").running
    }

    fn view(&self) -> RunView {
        self.view.lock().expect("set lock").clone()
    }

    fn update(&self, change: impl FnOnce(&mut RunView)) {
        change(&mut self.view.lock().expect("set lock"));
    }

    fn set_row(&self, index: usize, state: RowState, error: Option<String>, entry: Option<Entry>) {
        self.update(|view| {
            let row = &mut view.rows[index];
            row.state = state;
            row.error = error;
            row.entry = entry;
        });
    }
}

/// Refuses a write while a set runs, so that the log of a set is not interleaved.
pub(super) fn require_no_set(state: &Shared) -> Result<(), ApiError> {
    let running = state
        .change
        .lock()
        .expect("set lock")
        .as_ref()
        .is_some_and(|run| run.running());
    if running {
        Err(ApiError::conflict(BUSY))
    } else {
        Ok(())
    }
}

/// Each write of the set checked and planned, nothing read or written; the first refused names
/// its row, and the whole set is refused.
fn prepare(state: &Shared, writes: &[Item]) -> Result<Vec<Prepared>, ApiError> {
    if writes.is_empty() {
        return Err(ApiError::bad_request("name the points to change"));
    }
    if writes.len() > MOST_POINTS {
        return Err(ApiError::bad_request(format!(
            "at most {MOST_POINTS} points in one change"
        )));
    }
    let mut seen = HashSet::new();
    writes
        .iter()
        .map(|item| {
            if !seen.insert((item.key.as_str(), item.point.as_str())) {
                return Err(ApiError::bad_request(format!(
                    "{} {} is named twice",
                    item.key, item.point
                )));
            }
            let request = WriteRequest::point(&item.key, &item.point, &item.value);
            writing::prepare_write(state, &request)
                .map_err(|error| error.within(&format!("{} {}", item.key, item.point)))
        })
        .collect()
}

pub async fn change(
    State(state): State<Shared>,
    Json(request): Json<Request>,
) -> Result<Json<Value>, ApiError> {
    writing::require_unlocked(&state)?;
    require_no_set(&state)?;
    let prepared = prepare(&state, &request.writes)?;
    if request.check {
        return Ok(Json(
            json!({ "rows": check(&state, &request.writes, &prepared).await }),
        ));
    }
    let confirmed = request
        .writes
        .iter()
        .map(|item| {
            item.before.clone().ok_or_else(|| {
                ApiError::bad_request(format!(
                    "{} {}: check the set first; the old value confirmed is missing",
                    item.key, item.point
                ))
            })
        })
        .collect::<Result<Vec<_>, _>>()?;
    let run = start(&state, &request.writes, &prepared)?;
    tokio::spawn(go(state.clone(), run.clone(), prepared, confirmed));
    Ok(Json(json!(run.view())))
}

/// Each row with its old value read now, in registers and in words, and whether it holds the
/// new value already; a row that cannot be read says why.
async fn check(state: &Shared, writes: &[Item], prepared: &[Prepared]) -> Vec<Value> {
    let mut rows = Vec::new();
    for (item, prepared) in writes.iter().zip(prepared) {
        let plan = &prepared.plans[0];
        let read = write::read_old(
            &state.links,
            &plan.target,
            plan.area,
            plan.address,
            plan.values.len() as u16,
            ANSWER_TIMEOUT,
        )
        .await;
        rows.push(match read {
            Ok(before) => json!({
                "key": item.key,
                "point": item.point,
                "text": plan.text,
                "before": before,
                "before_text": (prepared.describe)(&before),
                "holds": before == plan.values,
            }),
            Err(error) => json!({
                "key": item.key,
                "point": item.point,
                "text": plan.text,
                "error": error.to_string(),
            }),
        });
    }
    rows
}

/// Takes the place of the last set, unless one runs (checked and set under one lock).
fn start(state: &Shared, writes: &[Item], prepared: &[Prepared]) -> Result<Arc<Run>, ApiError> {
    let mut held = state.change.lock().expect("set lock");
    if held.as_ref().is_some_and(|run| run.running()) {
        return Err(ApiError::conflict(BUSY));
    }
    let group = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let rows = writes
        .iter()
        .zip(prepared)
        .map(|(item, prepared)| Row {
            key: item.key.clone(),
            point: item.point.clone(),
            text: prepared.plans[0].text.clone(),
            state: RowState::Waiting,
            error: None,
            entry: None,
        })
        .collect();
    let run = Arc::new(Run {
        view: Mutex::new(RunView {
            group,
            running: true,
            stopping: false,
            rows,
        }),
        stop: AtomicBool::new(false),
    });
    *held = Some(run.clone());
    Ok(run)
}

/// Writes the set one point after the other (decision 1: a refused point does not end the set;
/// the rest of a device that did not answer is not tried).
async fn go(state: Shared, run: Arc<Run>, prepared: Vec<Prepared>, confirmed: Vec<Vec<u16>>) {
    let group = run.view().group;
    let mut silent: HashSet<String> = HashSet::new();
    for (index, (mut prepared, confirmed)) in prepared.into_iter().zip(confirmed).enumerate() {
        if run.stop.load(Ordering::SeqCst) {
            run.set_row(index, RowState::NotSent, Some(STOPPED.into()), None);
            continue;
        }
        if !state.unlocked() {
            run.set_row(
                index,
                RowState::NotSent,
                Some(format!("not sent: {LOCKED}")),
                None,
            );
            continue;
        }
        if silent.contains(&prepared.key) {
            run.set_row(index, RowState::NotTried, Some(SILENT.into()), None);
            continue;
        }
        run.set_row(index, RowState::Writing, None, None);
        for plan in &mut prepared.plans {
            plan.group = Some(group);
        }
        let values = prepared.plans[0].values.clone();
        let key = prepared.key.clone();
        let go_on = move |held: &[u16]| {
            if held == values.as_slice() {
                return Err(ALREADY.to_string());
            }
            if held != confirmed.as_slice() {
                return Err(CHANGED.to_string());
            }
            Ok(())
        };
        match writing::carry_out_in_set(&state, prepared, go_on).await {
            Ok(mut entries) => {
                let entry = entries.remove(0);
                let state_of = row_state(&entry);
                if did_not_answer(&entry) {
                    silent.insert(key);
                }
                run.set_row(index, state_of, entry.error.clone(), Some(entry));
            }
            Err(error) => run.set_row(index, RowState::Refused, Some(error.message().into()), None),
        }
    }
    run.update(|view| {
        view.running = false;
        view.stopping = false;
    });
}

/// The device was not reached for the old value: no answer, or no connection. Its other points of
/// the set are not tried, so that a dead unit on a serial line costs one wait, not one per point.
fn did_not_answer(entry: &Entry) -> bool {
    let Some(error) = entry.error.as_deref() else {
        return false;
    };
    entry.before.is_none()
        && (error == LinkError::Timeout.to_string()
            || error == LinkError::Closed.to_string()
            || error.starts_with("cannot open the connection")
            || error.starts_with("connection failed"))
}

/// What a logged write of the set came to.
fn row_state(entry: &Entry) -> RowState {
    match entry.error.as_deref() {
        Some(ALREADY | CHANGED) => RowState::NotSent,
        Some(error) if error.ends_with(LOCKED) => RowState::NotSent,
        Some(_) => RowState::Refused,
        None if entry.kept_other() => RowState::Kept,
        None => RowState::Written,
    }
}

/// The running or last set.
pub async fn view(State(state): State<Shared>) -> Json<Value> {
    let run = state.change.lock().expect("set lock").clone();
    Json(json!(run.map(|run| run.view()).unwrap_or_default()))
}

/// Ends the set after the point being written.
pub async fn stop(State(state): State<Shared>) -> Json<Value> {
    let run = state.change.lock().expect("set lock").clone();
    if let Some(run) = &run
        && run.running()
    {
        run.stop.store(true, Ordering::SeqCst);
        run.update(|view| view.stopping = true);
    }
    Json(json!(run.map(|run| run.view()).unwrap_or_default()))
}
