//! *AI access* (docs/concept-ai.md): the switch that lets an AI program work through `/mcp`, off
//! by default and kept in the data folder; the second switch *AI may write*, never kept; the calls
//! the AI made in this session and the one under way, for the settings page and the status bar.
//!
//! Copied from bacnetio (`src/server/ai_access.rs`), adapted: modbusio's AI may also ask to write
//! (the second switch and the requests of ai_requests.rs), and each call keeps its result.

use std::collections::VecDeque;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use axum::Json;
use axum::extract::State;
use serde::{Deserialize, Serialize};

use super::ai_requests::{AiRequests, RequestView};
use super::{ApiError, Shared};
use crate::storage;

/// Where the first switch is kept in the data folder.
const FILE: &str = "ai-access.json";
/// Calls kept for the session, the latest ones: an AI that loops must not fill the memory.
const KEPT_CALLS: usize = 500;

#[derive(Default)]
pub struct AiAccess {
    on: AtomicBool,
    /// *AI may write*: ends with the session, so it is never kept.
    may_write: AtomicBool,
    calls: Mutex<VecDeque<CallView>>,
    /// The calls under way, each with its number, the latest last.
    under_way: Mutex<Vec<(u64, CallView)>>,
    next_call: AtomicU64,
    /// The writes the AI asks for, waiting for the user's answer.
    pub requests: AiRequests,
}

/// One call of a tool by the AI.
#[derive(Serialize, Clone)]
pub struct CallView {
    /// Seconds since 1970-01-01 UTC, when the call came.
    time: u64,
    tool: String,
    /// The device's key, if the call named one.
    device: Option<String>,
    /// `answered`, `error`, `refused`, `expired` or `written`; none while under way.
    result: Option<&'static str>,
}

#[derive(Serialize, Deserialize, Default)]
struct Stored {
    on: bool,
}

impl AiAccess {
    /// The switch as kept in the data folder; off when nothing or nothing readable is kept there,
    /// since off is the side that gives nothing away.
    pub fn load(dir: Option<&std::path::Path>) -> Self {
        let stored: Stored = dir
            .and_then(|dir| storage::load_json(&dir.join(FILE)).ok().flatten())
            .unwrap_or_default();
        AiAccess {
            on: AtomicBool::new(stored.on),
            ..AiAccess::default()
        }
    }

    pub fn is_on(&self) -> bool {
        self.on.load(Ordering::SeqCst)
    }

    pub fn may_write(&self) -> bool {
        self.is_on() && self.may_write.load(Ordering::SeqCst)
    }

    /// Ends the permission to write, and refuses every request still waiting with `why`.
    pub fn end_writing(&self, why: &str) {
        self.may_write.store(false, Ordering::SeqCst);
        self.requests.refuse_all(why);
    }

    /// Notes the call as under way; it enters the session's list with its result when the
    /// returned guard is dropped.
    pub(super) fn begin(&self, tool: &str, device: Option<String>) -> Call<'_> {
        let call = CallView {
            time: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs(),
            tool: tool.to_string(),
            device,
            result: None,
        };
        let number = self.next_call.fetch_add(1, Ordering::SeqCst);
        self.under_way
            .lock()
            .expect("AI calls lock")
            .push((number, call));
        Call {
            access: self,
            number,
            result: "error",
        }
    }

    fn view(&self) -> AiAccessView {
        AiAccessView {
            on: self.is_on(),
            may_write: self.may_write(),
            reading: self
                .under_way
                .lock()
                .expect("AI calls lock")
                .last()
                .map(|(_, call)| call.clone()),
            calls: self
                .calls
                .lock()
                .expect("AI calls lock")
                .iter()
                .cloned()
                .collect(),
            requests: self.requests.views(),
        }
    }
}

/// A call under way; it ends when this is dropped, also when the call fails.
pub(super) struct Call<'a> {
    access: &'a AiAccess,
    number: u64,
    /// What the list shows for it; `error` unless the call says otherwise.
    pub result: &'static str,
}

impl Drop for Call<'_> {
    fn drop(&mut self) {
        let mut under_way = self.access.under_way.lock().expect("AI calls lock");
        let Some(at) = under_way
            .iter()
            .position(|(number, _)| *number == self.number)
        else {
            return;
        };
        let (_, mut call) = under_way.remove(at);
        drop(under_way);
        call.result = Some(self.result);
        let mut calls = self.access.calls.lock().expect("AI calls lock");
        if calls.len() == KEPT_CALLS {
            calls.pop_front();
        }
        calls.push_back(call);
    }
}

#[derive(Serialize)]
pub struct AiAccessView {
    on: bool,
    may_write: bool,
    /// The call under way, the latest if several are; none while the AI does nothing.
    reading: Option<CallView>,
    /// Every call of this session, oldest first.
    calls: Vec<CallView>,
    /// The writes the AI asks for, waiting for *Allow* or *Refuse*.
    requests: Vec<RequestView>,
}

#[derive(Deserialize)]
pub struct Switch {
    on: Option<bool>,
    may_write: Option<bool>,
}

pub async fn state(State(state): State<Shared>) -> Json<AiAccessView> {
    Json(state.ai.view())
}

/// Switches AI access on or off, kept over restarts where modbusio has a data folder, and *AI
/// may write*, which needs AI access and the session unlocked and is never kept.
pub async fn switch(
    State(state): State<Shared>,
    Json(request): Json<Switch>,
) -> Result<Json<AiAccessView>, ApiError> {
    let on = request.on.unwrap_or_else(|| state.ai.is_on());
    if request.may_write == Some(true) {
        if !on {
            return Err(ApiError::conflict(
                "the AI may write only while AI access is on",
            ));
        }
        super::writing::require_unlocked(&state)?;
    }
    if let (Some(on), Some(dir)) = (request.on, &state.data_dir) {
        storage::save_json(&dir.join(FILE), &Stored { on })
            .map_err(|error| ApiError::internal(format!("cannot keep AI access: {error}")))?;
    }
    state.ai.on.store(on, Ordering::SeqCst);
    if !on {
        state.ai.end_writing("the user switched off AI access");
    } else if request.may_write == Some(false) {
        state
            .ai
            .end_writing("the user switched off \"AI may write\"");
    } else if request.may_write == Some(true) {
        state.ai.may_write.store(true, Ordering::SeqCst);
        // writing locked since the check above: the lock may have ended the permission before it
        // was stored, so it is ended again here
        if !state.unlocked() {
            state.ai.end_writing("writing was locked");
            super::writing::require_unlocked(&state)?;
        }
    }
    Ok(Json(state.ai.view()))
}
