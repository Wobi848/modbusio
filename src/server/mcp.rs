//! The MCP endpoint `POST /mcp` (docs/concept-ai.md): JSON-RPC 2.0 over the Model Context
//! Protocol's Streamable HTTP transport, every answer as one `application/json` body. An AI program
//! lists modbusio's tools and calls them (mcp_tools.rs); a write only asks the user
//! (mcp_writes.rs).
//!
//! Copied from bacnetio (`src/server/mcp.rs`), adapted: modbusio's names, the key of a device,
//! the result of each call in the list, and the instructions, since modbusio's AI may ask to write.

use axum::Json;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};

use super::Shared;
use super::mcp_tools::{self, Failure};

/// The protocol versions modbusio speaks; the first one where the client asks for another.
const VERSIONS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];

/// What every call answers while the switch is off.
pub const SWITCHED_OFF: &str =
    "AI access is off; switch it on in modbusio under Settings → AI access.";

const INSTRUCTIONS: &str = "modbusio reads Modbus devices (TCP, RTU, RTU over TCP). Devices are named by their key, as the tool devices lists them. The writing tools (write_point, write_raw, restore) only ask: the user must have switched on \"AI may write\", writing must be unlocked, and the user must press Allow for each write in modbusio's page within 60 seconds. Give a short honest reason with each write.";

const PARSE_ERROR: i64 = -32700;
const INVALID_REQUEST: i64 = -32600;
const METHOD_NOT_FOUND: i64 = -32601;
const INVALID_PARAMS: i64 = -32602;

/// A JSON-RPC error: its code and the words for it.
struct RpcError {
    code: i64,
    message: String,
}

pub async fn endpoint(State(state): State<Shared>, body: Bytes) -> Response {
    let Ok(message) = serde_json::from_slice::<Value>(&body) else {
        return failure(Value::Null, PARSE_ERROR, "the body is not JSON");
    };
    // a batch is an array: refused like any other message that is no single request
    if !message.is_object() || message.get("jsonrpc") != Some(&json!("2.0")) {
        return failure(Value::Null, INVALID_REQUEST, "not a JSON-RPC 2.0 message");
    }
    let id = message.get("id").cloned();
    if id
        .as_ref()
        .is_some_and(|id| !(id.is_string() || id.is_number() || id.is_null()))
    {
        return failure(
            Value::Null,
            INVALID_REQUEST,
            "the id is a string, a number or null",
        );
    }
    let method = message.get("method").and_then(Value::as_str);
    let (Some(id), Some(method)) = (id, method) else {
        // a notification (no id) gets no answer, whatever it says; modbusio sends no requests, so
        // a message with an id but no method is no answer to one of ours
        return match message.get("id") {
            None => StatusCode::ACCEPTED.into_response(),
            Some(id) => failure(id.clone(), INVALID_REQUEST, "the method is missing"),
        };
    };
    let params = message.get("params").cloned().unwrap_or(json!({}));
    match answer(&state, method, &params).await {
        Ok(result) => Json(json!({ "jsonrpc": "2.0", "id": id, "result": result })).into_response(),
        Err(error) => failure(id, error.code, &error.message),
    }
}

async fn answer(state: &Shared, method: &str, params: &Value) -> Result<Value, RpcError> {
    match method {
        "initialize" => Ok(initialize(params)),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": mcp_tools::list() })),
        "tools/call" => call(state, params).await,
        _ => Err(RpcError {
            code: METHOD_NOT_FOUND,
            message: format!("no method {method}"),
        }),
    }
}

fn initialize(params: &Value) -> Value {
    let asked = params.get("protocolVersion").and_then(Value::as_str);
    let version = asked
        .filter(|asked| VERSIONS.contains(asked))
        .unwrap_or(VERSIONS[0]);
    json!({
        "protocolVersion": version,
        "capabilities": { "tools": {} },
        "serverInfo": { "name": "modbusio", "version": env!("CARGO_PKG_VERSION") },
        "instructions": INSTRUCTIONS,
    })
}

async fn call(state: &Shared, params: &Value) -> Result<Value, RpcError> {
    let name = params
        .get("name")
        .and_then(Value::as_str)
        .ok_or_else(|| invalid_params("name the tool to call"))?;
    let arguments = params.get("arguments").cloned().unwrap_or(json!({}));
    if !arguments.is_object() {
        return Err(invalid_params("arguments is an object"));
    }
    let tool =
        mcp_tools::Tool::named(name).ok_or_else(|| invalid_params(format!("no tool {name}")))?;
    if !state.ai.is_on() {
        return Ok(tool_result(SWITCHED_OFF.to_string(), true));
    }
    let device = arguments
        .get("device")
        .and_then(Value::as_str)
        .map(str::to_string);
    let mut call = state.ai.begin(name, device);
    // arguments that do not fit come back as a result too (MCP 2025-06-18), so the AI corrects them
    Ok(match mcp_tools::call(state, tool, &arguments).await {
        Ok(result) => {
            call.result = if tool.writes() { "written" } else { "answered" };
            tool_result(result.to_string(), false)
        }
        Err(Failure { reason, result }) => {
            call.result = result;
            tool_result(reason, true)
        }
    })
}

fn invalid_params(message: impl ToString) -> RpcError {
    RpcError {
        code: INVALID_PARAMS,
        message: message.to_string(),
    }
}

/// A tool's answer as MCP content: one text, the compact JSON or the reason it failed.
fn tool_result(text: String, is_error: bool) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "isError": is_error })
}

fn failure(id: Value, code: i64, message: &str) -> Response {
    Json(json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": { "code": code, "message": message },
    }))
    .into_response()
}
