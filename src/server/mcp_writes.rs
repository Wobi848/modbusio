//! The writing tools of `/mcp` (docs/concept-ai.md, *Writing to plants*): `write_point`,
//! `write_raw` and `restore`. Nothing is written by the AI's call alone: the server checks the
//! write as for the page, reads the old values, shows the request in the page and waits for the
//! user's *Allow*; then it checks everything again, and the write is logged *by AI* with the
//! reason. modbusio's own; bacnetio's AI cannot write.

use serde_json::{Value, json};

use super::ai_requests::{Answer, EXPIRED, PlaceView};
use super::mcp_tools::{Failure, Tool, parsed};
use super::writing::{self, Prepared};
use super::{Shared, views::registers_text, write_points};
use crate::links::ANSWER_TIMEOUT;
use crate::write;

/// The longest reason taken (decision 7).
pub const MOST_REASON: usize = 200;

const CHANGED: &str =
    "the value changed on the device since the request was shown; nothing written. Ask again.";

pub async fn call(state: &Shared, tool: Tool, arguments: &Value) -> Result<Value, Failure> {
    let reason = reason(arguments)?;
    permitted(state)?;
    // refused before the user is asked: a request allowed during a set would wait for nothing
    write_points::require_no_set(state)?;
    let mut prepared = prepare(state, tool, arguments)?;
    if prepared.is_empty() {
        // only a restore prepares nothing: no request to allow nothing
        return Err(Failure::error("nothing to put back: no write stands"));
    }
    let before = read_old(state, &prepared).await?;
    let places = places(&prepared, &before);
    match state.ai.requests.ask(tool.name(), places, &reason).await {
        Answer::Allow => {}
        Answer::Refuse(why) => {
            let result = if why == EXPIRED { "expired" } else { "refused" };
            return Err(Failure {
                reason: why,
                result,
            });
        }
    }
    if read_old(state, &prepared).await? != before {
        return Err(Failure::error(CHANGED));
    }
    for group in &mut prepared {
        for plan in &mut group.plans {
            plan.ai_reason = Some(reason.clone());
        }
    }
    let mut entries = Vec::new();
    for (group, shown) in prepared.into_iter().zip(before) {
        // the session may have been locked, or a switch turned off, while the user answered or
        // the old values were read again: checked before the write is logged, and once more with
        // the old values read last, right before it is sent
        permitted(state)?;
        let still = state.clone();
        let go_on = move |held: &[u16]| {
            if held != shown.as_slice() {
                return Err(CHANGED.to_string());
            }
            permitted(&still).map_err(|failure| failure.reason)
        };
        let done = writing::carry_out(state, group, go_on).await?;
        let failed = done.iter().any(|entry| entry.error.is_some());
        entries.extend(done);
        if failed {
            // later groups put back older writes: not without the one before them
            return Err(not_written(&entries));
        }
    }
    Ok(json!({ "entries": entries }))
}

/// A write the device refused, or whose old value could not be read, is a failure to the AI, with
/// what was logged.
fn not_written(entries: &[crate::write::Entry]) -> Failure {
    let errors: Vec<&str> = entries
        .iter()
        .filter_map(|entry| entry.error.as_deref())
        .collect();
    Failure::error(format!(
        "not written: {}. The log: {}",
        errors.join("; "),
        json!({ "entries": entries })
    ))
}

/// Refuses unless AI access and *AI may write* are on and writing is unlocked, in words the AI
/// can pass on.
fn permitted(state: &Shared) -> Result<(), Failure> {
    if !state.ai.may_write() {
        return Err(Failure::error(
            "writing is not allowed: the user has not switched on \"AI may write\" in modbusio under Settings → AI access",
        ));
    }
    if !state.unlocked() {
        return Err(Failure::error(
            "writing is locked: the user has to unlock writing for this session in modbusio",
        ));
    }
    Ok(())
}

fn reason(arguments: &Value) -> Result<String, Failure> {
    let reason = arguments["reason"].as_str().unwrap_or("").trim();
    if reason.is_empty() {
        return Err(Failure::error(
            "give a reason: the user reads it before allowing",
        ));
    }
    if reason.chars().count() > MOST_REASON {
        return Err(Failure::error(format!(
            "the reason is at most {MOST_REASON} characters"
        )));
    }
    Ok(reason.to_string())
}

/// The writes asked for, checked as the page's are: each group is one request to one device.
fn prepare(state: &Shared, tool: Tool, arguments: &Value) -> Result<Vec<Prepared>, Failure> {
    let key = &arguments["device"];
    Ok(match tool {
        Tool::WritePoint => {
            let request =
                json!({ "key": key, "point": arguments["point"], "value": arguments["value"] });
            vec![writing::prepare_write(state, &parsed(request)?)?]
        }
        Tool::WriteRaw => {
            let mut request = json!({
                "key": key,
                "area": arguments["area"],
                "address": arguments["address"],
                "values": arguments["values"],
                "confirm_raw": true,
            });
            for optional in ["type", "order"] {
                if let Some(value) = arguments.get(optional) {
                    request[optional] = value.clone();
                }
            }
            vec![writing::prepare_write_many(state, &parsed(request)?)?]
        }
        _ => {
            let request = json!({ "ids": arguments.get("ids").unwrap_or(&json!([])), "all": arguments.get("all").unwrap_or(&json!(false)) });
            writing::restoring(state, &parsed(request)?)?
                .into_iter()
                .map(|(id, planned)| {
                    let planned = planned.ok_or_else(|| {
                        Failure::error(format!(
                            "write {id} cannot be put back: its old value is not known"
                        ))
                    })?;
                    let key = planned.target.key();
                    let limits = state
                        .device(&key)
                        .map(|(device, _)| device.limits)
                        .unwrap_or_default();
                    Ok(Prepared {
                        key,
                        limits,
                        plans: vec![planned],
                        describe: Box::new(registers_text),
                    })
                })
                .collect::<Result<Vec<_>, Failure>>()
                .and_then(one_device)?
        }
    })
}

/// One request names one device (decision 4): a restore of writes on several devices is refused.
fn one_device(groups: Vec<Prepared>) -> Result<Vec<Prepared>, Failure> {
    let mut keys: Vec<&str> = groups.iter().map(|group| group.key.as_str()).collect();
    keys.sort_unstable();
    keys.dedup();
    if keys.len() > 1 {
        return Err(Failure::error(format!(
            "restore puts back the writes of one device per call; these are on {}: name the ids of one device",
            keys.join(", ")
        )));
    }
    Ok(groups)
}

/// The registers each group would replace, read now; a refusal of the device ends the request.
async fn read_old(state: &Shared, prepared: &[Prepared]) -> Result<Vec<Vec<u16>>, Failure> {
    let mut before = Vec::new();
    for group in prepared {
        let first = &group.plans[0];
        let count: usize = group.plans.iter().map(|plan| plan.values.len()).sum();
        let read = write::read_old(
            &state.links,
            &first.target,
            first.area,
            first.address,
            count as u16,
            ANSWER_TIMEOUT,
        )
        .await
        .map_err(|error| {
            Failure::error(format!(
                "the old value cannot be read ({error}); nothing written"
            ))
        })?;
        before.push(read);
    }
    Ok(before)
}

/// Each place with its old value and the new one, as the page's request lists them.
fn places(prepared: &[Prepared], before: &[Vec<u16>]) -> Vec<PlaceView> {
    let mut places = Vec::new();
    for (group, before) in prepared.iter().zip(before) {
        let mut offset = 0;
        for plan in &group.plans {
            let old = before[offset..offset + plan.values.len()].to_vec();
            offset += plan.values.len();
            places.push(PlaceView {
                device: plan.target.key(),
                point: plan.point.clone(),
                area: plan.area,
                address: plan.address,
                before_text: (group.describe)(&old),
                before: old,
                written: plan.values.clone(),
                text: plan.text.clone(),
            });
        }
    }
    places
}
