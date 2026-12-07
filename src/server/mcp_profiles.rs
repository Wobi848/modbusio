//! The tools by which an AI program makes a profile and gives it to a device (docs/concept-ai.md).
//! Neither sends anything to the plant. They go through the web API's handlers, so a profile is
//! checked as one saved in the page. The AI changes only profiles it made itself: a profile the
//! user made or imported is never overwritten from here.

use std::sync::Arc;

use axum::Json;
use axum::extract::State;
use serde_json::{Value, json};

use super::mcp_tools::{Failure, parsed};
use super::{Shared, profiles, sites};
use crate::profile::Profile;

/// What `origin` says of a profile the AI saved.
pub const BY_AI: &str = "ai";

/// Saves `profile`: a new one when its id is empty or unknown, else the AI's own of that id.
pub async fn save(shared: &Shared, arguments: &Value) -> Result<Value, Failure> {
    let mut profile: Profile = parsed(arguments["profile"].clone())?;
    if let Some(known) = shared.profile(profile.id.trim())
        && known.origin != BY_AI
    {
        return Err(Failure::error(format!(
            "profile {} was made by the user, not by you: save yours with an empty id",
            known.id
        )));
    }
    profile.origin = BY_AI.into();
    let saved = profiles::save(State(Arc::clone(shared)), Json(profile)).await?;
    Ok(saved.0)
}

/// Gives a device a profile (`""` takes it away) and, if asked, a name.
pub async fn give(shared: &Shared, arguments: &Value) -> Result<Value, Failure> {
    let request = json!({
        "key": arguments["device"],
        "profile": arguments["profile"],
        "name": arguments.get("name"),
    });
    Ok(
        sites::update_device(State(Arc::clone(shared)), Json(parsed(request)?))
            .await?
            .0,
    )
}
