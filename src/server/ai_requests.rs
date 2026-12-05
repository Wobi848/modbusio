//! The writes an AI program asks for (docs/concept-ai.md, *Writing to plants*): each waits in the
//! page for the user's *Allow* or *Refuse*, and expires unanswered. Nothing here writes: the tool
//! that asked (mcp_writes.rs) writes only after the answer *Allow*, and checks everything again.
//! modbusio's own; bacnetio's AI cannot write.

use std::hash::BuildHasher;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::Json;
use axum::extract::State;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::sync::oneshot;

use super::{ApiError, Shared};
use crate::protocol::Area;

/// How long a request waits for the user (decision 3): longer risks allowing what the AI forgot.
pub const WAIT: Duration = Duration::from_secs(60);

#[derive(Default)]
pub struct AiRequests {
    waiting: Mutex<Vec<Waiting>>,
}

struct Waiting {
    view: RequestView,
    answer: oneshot::Sender<Answer>,
}

/// The user's answer, or why the request ended without one.
#[derive(Debug, PartialEq)]
pub enum Answer {
    Allow,
    Refuse(String),
}

/// A request as the page shows it.
#[derive(Serialize, Clone)]
pub struct RequestView {
    /// The one-time token the page sends with its answer.
    pub id: String,
    pub tool: String,
    /// Every place written, with the value read just now and the new one.
    pub places: Vec<PlaceView>,
    /// The AI's own words, not checked by modbusio.
    pub reason: String,
    /// Milliseconds since 1970-01-01 UTC: when the old values were read, and when it expires.
    pub read_ms: u64,
    pub expires_ms: u64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct PlaceView {
    pub device: String,
    pub point: Option<String>,
    pub area: Area,
    pub address: u16,
    pub before: Vec<u16>,
    pub before_text: String,
    pub written: Vec<u16>,
    pub text: String,
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

/// A token nobody can guess from the ones before.
fn token() -> String {
    format!(
        "{:016x}",
        std::collections::hash_map::RandomState::new().hash_one(now_ms())
    )
}

impl AiRequests {
    /// Shows a request in the page and waits for the user's answer, at most [`WAIT`]. A request
    /// whose call is dropped (the AI program went away) leaves the page with it.
    pub async fn ask(&self, tool: &str, places: Vec<PlaceView>, reason: &str) -> Answer {
        let (sender, receiver) = oneshot::channel();
        let read_ms = now_ms();
        let view = RequestView {
            id: token(),
            tool: tool.to_string(),
            places,
            reason: reason.to_string(),
            read_ms,
            expires_ms: read_ms + WAIT.as_millis() as u64,
        };
        let id = view.id.clone();
        self.waiting
            .lock()
            .expect("AI requests lock")
            .push(Waiting {
                view,
                answer: sender,
            });
        let _leaves = Leaves { requests: self, id };
        match tokio::time::timeout(WAIT, receiver).await {
            Ok(Ok(answer)) => answer,
            Ok(Err(_)) => Answer::Refuse("the request was withdrawn".into()),
            Err(_) => Answer::Refuse(EXPIRED.into()),
        }
    }

    pub fn views(&self) -> Vec<RequestView> {
        self.waiting
            .lock()
            .expect("AI requests lock")
            .iter()
            .map(|waiting| waiting.view.clone())
            .collect()
    }

    /// Answers the request `id`; false when it no longer waits.
    fn answer(&self, id: &str, answer: Answer) -> bool {
        let mut waiting = self.waiting.lock().expect("AI requests lock");
        let Some(at) = waiting.iter().position(|request| request.view.id == id) else {
            return false;
        };
        waiting.remove(at).answer.send(answer).is_ok()
    }

    /// Refuses every request still waiting, with `why`.
    pub fn refuse_all(&self, why: &str) {
        let waiting = std::mem::take(&mut *self.waiting.lock().expect("AI requests lock"));
        for request in waiting {
            // the call that asked may be gone already: nobody to tell then
            let _ = request.answer.send(Answer::Refuse(why.to_string()));
        }
    }
}

/// What the AI hears when the user did not answer in time.
pub const EXPIRED: &str = "expired: the user did not answer within 60 seconds; nothing written";

/// Takes a request off the page when its call ends, however it ends.
struct Leaves<'a> {
    requests: &'a AiRequests,
    id: String,
}

impl Drop for Leaves<'_> {
    fn drop(&mut self) {
        self.requests
            .waiting
            .lock()
            .expect("AI requests lock")
            .retain(|request| request.view.id != self.id);
    }
}

#[derive(Deserialize)]
pub struct AnswerRequest {
    id: String,
    allow: bool,
}

/// The user's *Allow* or *Refuse* from the page. *Allow* needs writing unlocked; the tool that
/// asked checks everything again before it writes.
pub async fn answer(
    State(state): State<Shared>,
    Json(request): Json<AnswerRequest>,
) -> Result<Json<Value>, ApiError> {
    let answer = if request.allow {
        super::writing::require_unlocked(&state)?;
        if !state.ai.may_write() {
            return Err(ApiError::conflict(
                "the AI may not write: switch on \"AI may write\" first",
            ));
        }
        Answer::Allow
    } else {
        Answer::Refuse("the user refused; nothing written".into())
    };
    if !state.ai.requests.answer(&request.id, answer) {
        return Err(ApiError::not_found(
            "this request no longer waits: it was answered, expired or withdrawn",
        ));
    }
    Ok(Json(json!({ "answered": true })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(start_paused = true)]
    async fn a_request_not_answered_expires_and_leaves_the_page() {
        let requests = AiRequests::default();
        let answer = requests.ask("write_point", Vec::new(), "test").await;
        assert_eq!(answer, Answer::Refuse(EXPIRED.into()));
        assert!(requests.views().is_empty());
    }

    #[tokio::test]
    async fn a_request_is_answered_once_by_its_token() {
        let requests = std::sync::Arc::new(AiRequests::default());
        let asking = tokio::spawn({
            let requests = requests.clone();
            async move { requests.ask("write_raw", Vec::new(), "test").await }
        });
        let id = loop {
            if let Some(request) = requests.views().first() {
                break request.id.clone();
            }
            tokio::task::yield_now().await;
        };
        assert!(!requests.answer("another", Answer::Allow));
        assert!(requests.answer(&id, Answer::Allow));
        assert!(!requests.answer(&id, Answer::Allow), "good once");
        assert_eq!(asking.await.expect("the call"), Answer::Allow);
    }
}
