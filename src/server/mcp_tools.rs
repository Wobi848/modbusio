//! The tools an AI program calls through `/mcp` (docs/concept-ai.md). Each goes through the same
//! handler as the web API, so the same checks, limits, block sizes and one-at-a-time rules apply.
//! The reading tools are here; the writing tools only ask the user (mcp_writes.rs).
//!
//! Copied from bacnetio (`src/server/mcp_tools.rs`), adapted: Modbus tools instead of BACnet
//! ones, devices named by their key, the handlers' answers passed on as they are instead of
//! bacnetio's shortened ones, and the writing tools, which bacnetio does not have.

use std::sync::Arc;
use std::time::Duration;

use axum::Json;
use axum::extract::{Query, State};
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};

use super::{
    ApiError, Shared, analyser_details, analysing, devices, mapping, mcp_profiles, mcp_writes,
    profiles, scanning, sites, writing,
};

/// How long a call waits for a search or a map to end before it answers with how far it got.
const LONGEST_WAIT: Duration = Duration::from_secs(120);
const WAIT_STEP: Duration = Duration::from_millis(200);
/// Entries of *Changed by you* a call answers, the latest.
const MOST_LOG_ENTRIES: usize = 100;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Tool {
    Status,
    Search,
    Devices,
    ReadDevice,
    ExploreRegisters,
    MapDevice,
    AnalyserUnits,
    AnalyserRegister,
    Notes,
    Profiles,
    SaveProfile,
    UseProfile,
    Journal,
    WritePoint,
    WriteRaw,
    Restore,
}

const TOOLS: [Tool; 16] = [
    Tool::Status,
    Tool::Search,
    Tool::Devices,
    Tool::ReadDevice,
    Tool::ExploreRegisters,
    Tool::MapDevice,
    Tool::AnalyserUnits,
    Tool::AnalyserRegister,
    Tool::Notes,
    Tool::Profiles,
    Tool::SaveProfile,
    Tool::UseProfile,
    Tool::Journal,
    Tool::WritePoint,
    Tool::WriteRaw,
    Tool::Restore,
];

impl Tool {
    pub fn named(name: &str) -> Option<Self> {
        TOOLS.into_iter().find(|tool| tool.name() == name)
    }

    pub fn name(self) -> &'static str {
        match self {
            Tool::Status => "status",
            Tool::Search => "search",
            Tool::Devices => "devices",
            Tool::ReadDevice => "read_device",
            Tool::ExploreRegisters => "explore_registers",
            Tool::MapDevice => "map_device",
            Tool::AnalyserUnits => "analyser_units",
            Tool::AnalyserRegister => "analyser_register",
            Tool::Notes => "notes",
            Tool::Profiles => "profiles",
            Tool::SaveProfile => "save_profile",
            Tool::UseProfile => "use_profile",
            Tool::Journal => "journal",
            Tool::WritePoint => "write_point",
            Tool::WriteRaw => "write_raw",
            Tool::Restore => "restore",
        }
    }

    /// Whether the tool asks to change the plant.
    pub fn writes(self) -> bool {
        matches!(self, Tool::WritePoint | Tool::WriteRaw | Tool::Restore)
    }

    /// Whether the tool only reads: neither the plant nor the site or profiles change.
    fn reads_only(self) -> bool {
        !self.writes() && !matches!(self, Tool::SaveProfile | Tool::UseProfile)
    }

    fn description(self) -> &'static str {
        match self {
            Tool::Status => {
                "modbusio's version, the open site, what runs (search, map, bus analyser and its port), whether writing is unlocked and whether the AI may write."
            }
            Tool::Search => {
                "Searches for Modbus devices and adds those found to the site; returns the devices and notes. kind tcp: every address of a subnet or the addresses given; kind units: units on one line (tcp:IP:PORT, rtu-tcp:IP:PORT or serial:PORT:BAUD:FRAME); kind gateways: units 1 to 247 behind the site's gateways. Sends requests to the plant; refused while a search runs or while the bus analyser listens on that serial port."
            }
            Tool::Devices => {
                "The devices of the open site: key (the name every other tool takes), name, line, unit, identification, limits learnt, profile."
            }
            Tool::ReadDevice => {
                "Reads a device by its profile: each point with value, unit and state. Sends requests to the device."
            }
            Tool::ExploreRegisters => {
                "Reads one area of a device from an address on, as the explorer does: the values side by side as types, gaps, the limit learnt, the plausible word order. Addresses that read 0, with the next one 0 too, come as ranges in zeros instead of rows. At most 2000 addresses. Sends requests to the device."
            }
            Tool::MapDevice => {
                "Maps a device: the address ranges that answer in all four areas. Sends many requests; may take minutes on a serial line."
            }
            Tool::AnalyserUnits => {
                "What the bus analyser heard: the units, the load and notes; with unit, the registers the master reads and writes of that unit with their values. Only listens."
            }
            Tool::AnalyserRegister => {
                "One register as the bus analyser heard it: the first value and its changes with their times. Only listens."
            }
            Tool::Notes => {
                "The notes of the last search, of the last map and of the bus analyser, with their technical text."
            }
            Tool::Profiles => {
                "The profiles saved (name, points, devices using it); with id, one profile with every point."
            }
            Tool::SaveProfile => {
                "Saves a profile: what the registers of a kind of device mean, as profiles shows one (name, vendor, model, order, points). An empty id makes a new one; an id changes a profile you saved before, never one the user made. Each point: name, group, area, address (0-based), type (bool for coils and discrete inputs; u16, s16, u32, s32, f32, u64, s64, f64, bit0 to bit15, text2 to text240), factor, offset, unit, writable, states as [[number, text]]. Sends nothing to the plant."
            }
            Tool::UseProfile => {
                "Gives a device of the site a profile by its id (\"\" takes it away) and, if given, a name; read_device then reads its points. Sends nothing to the plant."
            }
            Tool::Journal => {
                "Changed by you: the latest writes with old and new value, who asked (by ai), and whether each still stands or was put back."
            }
            Tool::WritePoint => {
                "Asks to write one point of the device's profile that the profile marks writable. Needs \"AI may write\" and writing unlocked; the user sees the old value read now, the new value and your reason and must press Allow within 60 seconds. Written, read back and logged as by AI."
            }
            Tool::WriteRaw => {
                "Asks to write raw registers or coils next to one another, without a profile: area, first address and one value per address (or per type's registers). At most 123 registers or 1968 coils. Needs \"AI may write\", writing unlocked and the user's Allow, as write_point."
            }
            Tool::Restore => {
                "Asks to put back old values from Changed by you: the writes named by id, or all still standing. Needs \"AI may write\", writing unlocked and the user's Allow."
            }
        }
    }

    fn input_schema(self) -> Value {
        match self {
            Tool::Status | Tool::Devices | Tool::Notes | Tool::Journal => schema(json!({}), &[]),
            Tool::Search => schema(
                json!({
                    "kind": { "type": "string", "enum": ["tcp", "units", "gateways"], "description": "What to search" },
                    "subnet": { "type": "string", "description": "kind tcp: the subnet, e.g. 192.168.10.0/24; the adapter's when left out" },
                    "addresses": { "type": "string", "description": "kind tcp: only these, e.g. 10.0.0.21, 10.0.0.20-40" },
                    "port": { "type": "integer", "minimum": 1, "maximum": 65535, "description": "kind tcp: the TCP port, 502 when left out" },
                    "line": { "type": "string", "description": "kind units: tcp:IP:PORT, rtu-tcp:IP:PORT or serial:PORT:BAUD:FRAME" },
                    "from": unit("kind units: first unit, 1 when left out"),
                    "to": unit("kind units: last unit, 247 when left out"),
                    "gateways": { "type": "array", "items": { "type": "string" }, "description": "kind gateways: only these (IP:PORT); all of the site's when left out" },
                    "timeout_ms": { "type": "integer", "minimum": 50, "maximum": 10000, "description": "Wait for each answer" },
                    "retries": { "type": "integer", "minimum": 0, "maximum": 5, "description": "kind units and gateways: tries more for a silent unit" },
                }),
                &["kind"],
            ),
            Tool::ReadDevice => schema(
                json!({
                    "device": device(),
                    "points": { "type": "array", "items": { "type": "string" }, "description": "Only these points, by name; all when left out" },
                }),
                &["device"],
            ),
            Tool::ExploreRegisters => schema(
                json!({
                    "device": device(),
                    "area": area(),
                    "start": address("First address, 0-based as on the wire"),
                    "count": { "type": "integer", "minimum": 1, "maximum": crate::explore::MOST_ADDRESSES, "description": "How many addresses" },
                }),
                &["device", "area", "start", "count"],
            ),
            Tool::MapDevice => schema(json!({ "device": device() }), &["device"]),
            Tool::AnalyserUnits => schema(
                json!({ "unit": unit("Only this unit, with its registers") }),
                &[],
            ),
            Tool::AnalyserRegister => schema(
                json!({ "unit": unit("The unit"), "area": area(), "address": address("The address, 0-based") }),
                &["unit", "area", "address"],
            ),
            Tool::Profiles => schema(
                json!({ "id": { "type": "string", "description": "One profile, by its id" } }),
                &[],
            ),
            Tool::SaveProfile => schema(
                json!({ "profile": { "type": "object", "description": "The whole profile: id, name, vendor, model, order, points" } }),
                &["profile"],
            ),
            Tool::UseProfile => schema(
                json!({
                    "device": device(),
                    "profile": { "type": "string", "description": "The profile's id; \"\" takes the profile away" },
                    "name": { "type": "string", "maxLength": 80, "description": "A name for the device" },
                }),
                &["device", "profile"],
            ),
            Tool::WritePoint => schema(
                json!({
                    "device": device(),
                    "point": { "type": "string", "description": "The point's name in the device's profile" },
                    "value": { "type": "string", "description": "The new value as a user types it: 21.5, on, off, or a state's word" },
                    "reason": reason(),
                }),
                &["device", "point", "value", "reason"],
            ),
            Tool::WriteRaw => schema(
                json!({
                    "device": device(),
                    "area": { "type": "string", "enum": ["holding_register", "coil"], "description": "The area to write" },
                    "address": address("Where the first value goes, 0-based"),
                    "values": { "type": "array", "items": { "type": "string" }, "minItems": 1, "description": "One value per address: numbers for registers, on or off for coils" },
                    "type": { "type": "string", "description": "Registers: u16 (left out), s16, u32, s32, f32, u64, s64, f64; each value then takes that many registers" },
                    "order": { "type": "string", "enum": ["ABCD", "CDAB", "BADC", "DCBA"], "description": "Word order of values over several registers; ABCD when left out" },
                    "reason": reason(),
                }),
                &["device", "area", "address", "values", "reason"],
            ),
            Tool::Restore => schema(
                json!({
                    "ids": { "type": "array", "items": { "type": "integer", "minimum": 1 }, "description": "The numbers of the writes to put back, from journal" },
                    "all": { "type": "boolean", "description": "Put back every write still standing" },
                    "reason": reason(),
                }),
                &["reason"],
            ),
        }
    }
}

fn schema(properties: Value, required: &[&str]) -> Value {
    json!({ "type": "object", "properties": properties, "required": required })
}

fn device() -> Value {
    json!({ "type": "string", "description": "The device's key as devices lists it, e.g. tcp:10.0.0.5:502/1" })
}

fn unit(description: &str) -> Value {
    json!({ "type": "integer", "minimum": 1, "maximum": 247, "description": description })
}

fn area() -> Value {
    json!({ "type": "string", "enum": ["holding_register", "input_register", "coil", "discrete_input"] })
}

fn address(description: &str) -> Value {
    json!({ "type": "integer", "minimum": 0, "maximum": 65535, "description": description })
}

fn reason() -> Value {
    json!({ "type": "string", "maxLength": mcp_writes::MOST_REASON, "description": "Why, in a sentence the user reads before allowing" })
}

/// Every tool with its input schema, as `tools/list` answers. The writing tools are listed also
/// without the permission, so that the AI can say why it cannot write.
pub fn list() -> Vec<Value> {
    TOOLS
        .into_iter()
        .map(|tool| {
            json!({
                "name": tool.name(),
                "description": tool.description(),
                "inputSchema": tool.input_schema(),
                "annotations": { "readOnlyHint": tool.reads_only(), "destructiveHint": tool.writes() },
            })
        })
        .collect()
}

/// Why a call gives no result, and how the list of the AI's calls shows it: `error` for
/// arguments that do not fit or a refusal by modbusio or the device, `refused` and `expired` for
/// a write the user did not allow. Either is a tool result marked as error, so that the AI reads
/// why and can correct itself.
pub struct Failure {
    pub reason: String,
    pub result: &'static str,
}

impl Failure {
    pub fn error(reason: impl ToString) -> Self {
        Failure {
            reason: reason.to_string(),
            result: "error",
        }
    }
}

impl From<ApiError> for Failure {
    fn from(error: ApiError) -> Self {
        Failure::error(error.message())
    }
}

pub async fn call(shared: &Shared, tool: Tool, arguments: &Value) -> Result<Value, Failure> {
    let state = || State(Arc::clone(shared));
    only_known(tool, arguments)?;
    match tool {
        Tool::Status => Ok(status(shared).await),
        Tool::Search => search(shared, arguments).await,
        Tool::Devices => Ok(sites::site(state()).await.0),
        Tool::ReadDevice => {
            let request = as_handler(arguments, &[("device", "key"), ("points", "points")]);
            Ok(devices::read(state(), Json(parsed(request)?)).await?.0)
        }
        Tool::ExploreRegisters => {
            on_site(shared, arguments)?;
            let request = as_handler(
                arguments,
                &[
                    ("device", "key"),
                    ("area", "area"),
                    ("start", "start"),
                    ("count", "count"),
                ],
            );
            let explored = devices::explore(state(), Json(parsed(request)?)).await?.0;
            Ok(zeros_as_ranges(explored))
        }
        Tool::MapDevice => {
            on_site(shared, arguments)?;
            let request = as_handler(arguments, &[("device", "key")]);
            let _started = mapping::start(state(), Json(parsed(request)?)).await?;
            wait_while(|| !mapping::report_now(shared).finished).await;
            Ok(to_json(mapping::report_now(shared)))
        }
        Tool::AnalyserUnits => analyser_units(shared, arguments).await,
        Tool::AnalyserRegister => {
            let query = parsed(arguments.clone())?;
            Ok(analyser_details::register(state(), Query(query)).await?.0)
        }
        Tool::Notes => Ok(notes(shared).await),
        Tool::Profiles => match arguments.get("id") {
            Some(_) => Ok(profiles::get(state(), Query(parsed(arguments.clone())?))
                .await?
                .0),
            None => Ok(profiles::list(state()).await.0),
        },
        Tool::SaveProfile => mcp_profiles::save(shared, arguments).await,
        Tool::UseProfile => {
            on_site(shared, arguments)?;
            mcp_profiles::give(shared, arguments).await
        }
        Tool::Journal => {
            let mut journal = writing::journal(state()).await.0;
            if let Some(entries) = journal["entries"].as_array_mut() {
                let skipped = entries.len().saturating_sub(MOST_LOG_ENTRIES);
                entries.drain(..skipped);
            }
            Ok(journal)
        }
        Tool::WritePoint | Tool::WriteRaw | Tool::Restore => {
            mcp_writes::call(shared, tool, arguments).await
        }
    }
}

async fn status(state: &Shared) -> Value {
    let analyser = analysing::state(State(Arc::clone(state)), Query(Default::default()))
        .await
        .0;
    let site = state.site.lock().expect("site lock").clone();
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "site": site.name,
        "devices": site.devices.len(),
        "search_running": !scan(state).await["finished"].as_bool().unwrap_or(true),
        "map_running": !mapping::report_now(state).finished,
        "analyser_listening": analyser["running"].as_bool().unwrap_or(false),
        "analyser_port": analyser["port"],
        "writing_unlocked": state.unlocked(),
        "ai_may_write": state.ai.may_write(),
        "requests_waiting": state.ai.requests.views().len(),
    })
}

/// The handler's request for the kind of search, from the arguments meant for it.
async fn search(shared: &Shared, arguments: &Value) -> Result<Value, Failure> {
    let state = || State(Arc::clone(shared));
    let kind = arguments.get("kind").and_then(Value::as_str).unwrap_or("");
    let common = [("timeout_ms", "timeout_ms")];
    let fields: &[(&str, &str)] = match kind {
        "tcp" => &[
            ("subnet", "subnet"),
            ("addresses", "addresses"),
            ("port", "port"),
        ],
        "units" => &[
            ("line", "endpoint"),
            ("from", "from"),
            ("to", "to"),
            ("retries", "retries"),
        ],
        "gateways" => &[("gateways", "gateways"), ("retries", "retries")],
        _ => return Err(Failure::error("kind is tcp, units or gateways")),
    };
    let taken: Vec<(&str, &str)> = fields.iter().chain(&common).copied().collect();
    if let Some(other) = arguments
        .as_object()
        .into_iter()
        .flatten()
        .map(|(name, _)| name.as_str())
        .find(|name| *name != "kind" && !taken.iter().any(|(given, _)| given == name))
    {
        return Err(Failure::error(format!(
            "a search of kind {kind} takes no {other}"
        )));
    }
    let request = as_handler(arguments, &taken);
    let _started = match kind {
        "tcp" => scanning::scan_tcp(state(), Json(parsed(request)?)).await?,
        "units" => scanning::scan_units(state(), Json(parsed(request)?)).await?,
        _ => scanning::scan_gateways(state(), Json(parsed(request)?)).await?,
    };
    wait_while(|| scanning::running_now(shared)).await;
    let mut report = scan(shared).await;
    if kind == "units"
        && let Some(line) = arguments["line"].as_str()
    {
        report["sent_on"] = json!(line);
    }
    Ok(report)
}

async fn analyser_units(shared: &Shared, arguments: &Value) -> Result<Value, Failure> {
    let state = State(Arc::clone(shared));
    if arguments.get("unit").is_some() {
        let query = parsed(arguments.clone())?;
        return Ok(analyser_details::unit(state, Query(query)).await?.0);
    }
    let heard = analysing::state(state, Query(Default::default())).await.0;
    let mut answer = json!({});
    for field in [
        "running", "ended", "port", "file", "settings", "bus", "load", "notes", "units",
    ] {
        answer[field] = heard[field].clone();
    }
    Ok(answer)
}

async fn notes(state: &Shared) -> Value {
    let analyser = analysing::state(State(Arc::clone(state)), Query(Default::default()))
        .await
        .0;
    let map = to_json(mapping::report_now(state));
    json!({
        "search": scan(state).await["notes"],
        "map": { "device": map["key"], "stopped": map["stopped"], "refused": map["refused"] },
        "analyser": analyser["notes"],
    })
}

async fn scan(state: &Shared) -> Value {
    scanning::state(State(Arc::clone(state))).await.0
}

/// The explorer's answer for an AI, shorter: a row that reads 0, together with the register after
/// it, says nothing its address does not, so such rows go into `zeros` as ranges `[first, last]`.
/// A 0 followed by another value stays a row: its 32-bit readings may mean something.
fn zeros_as_ranges(mut explored: Value) -> Value {
    let Some(rows) = explored["rows"].as_array_mut() else {
        return explored;
    };
    let empty = |row: &Value| {
        row["value"] == 0
            && row["pairs"]
                .as_array()
                .is_none_or(|pairs| pairs.iter().all(|pair| pair["u32"] == 0))
    };
    let mut zeros: Vec<[u64; 2]> = Vec::new();
    rows.retain(|row| {
        if !empty(row) {
            return true;
        }
        let address = row["address"].as_u64().unwrap_or_default();
        match zeros.last_mut() {
            Some(range) if range[1] + 1 == address => range[1] = address,
            _ => zeros.push([address, address]),
        }
        false
    });
    explored["zeros"] = json!(zeros);
    explored
}

/// Refuses a device that is not on the open site: the AI works on the site's devices only.
fn on_site(state: &Shared, arguments: &Value) -> Result<(), Failure> {
    let key = arguments["device"]
        .as_str()
        .ok_or_else(|| Failure::error("device is missing"))?;
    state.device(key)?;
    Ok(())
}

/// The arguments under the names the web API's handler takes.
fn as_handler(arguments: &Value, names: &[(&str, &str)]) -> Value {
    let mut request = Map::new();
    for (given, taken) in names {
        if let Some(value) = arguments.get(*given) {
            request.insert((*taken).to_string(), value.clone());
        }
    }
    Value::Object(request)
}

/// Waits while `running` says so, at most [`LONGEST_WAIT`]; the answer then tells how far it got.
async fn wait_while(running: impl Fn() -> bool) {
    let deadline = tokio::time::Instant::now() + LONGEST_WAIT;
    while running() && tokio::time::Instant::now() < deadline {
        tokio::time::sleep(WAIT_STEP).await;
    }
}

pub(super) fn to_json(view: impl serde::Serialize) -> Value {
    serde_json::to_value(view).expect("the API's answers are JSON")
}

pub(super) fn parsed<T: DeserializeOwned>(arguments: Value) -> Result<T, Failure> {
    serde_json::from_value(arguments).map_err(|error| Failure::error(error.to_string()))
}

/// Refuses an argument the tool's input schema does not name, so that nothing reaches the web
/// API's handler that the tool does not offer (a write's check, an adapter, a confirmation).
fn only_known(tool: Tool, arguments: &Value) -> Result<(), Failure> {
    let schema = tool.input_schema();
    let known = &schema["properties"];
    let unknown: Vec<&str> = arguments
        .as_object()
        .into_iter()
        .flatten()
        .map(|(name, _)| name.as_str())
        .filter(|name| known.get(name).is_none())
        .collect();
    if unknown.is_empty() {
        return Ok(());
    }
    Err(Failure::error(format!(
        "{} takes no argument {}",
        tool.name(),
        unknown.join(", ")
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rows_of_zero_become_ranges_and_a_zero_before_a_value_stays() {
        let row = |address: u16, value: u16, next: u32| json!({ "address": address, "value": value, "pairs": [{ "order": "ABCD", "u32": next }] });
        let explored = json!({ "found": 6, "rows": [
            row(0, 0, 0), row(1, 0, 0), row(2, 0, 7), row(3, 7, 0), row(4, 0, 0),
            { "address": 5, "value": 0, "pairs": [] },
            { "address": 9, "value": null, "error": "exception_02", "pairs": [] },
        ] });
        let short = zeros_as_ranges(explored);
        assert_eq!(short["zeros"], json!([[0, 1], [4, 5]]));
        let kept: Vec<_> = short["rows"]
            .as_array()
            .expect("rows")
            .iter()
            .map(|row| row["address"].clone())
            .collect();
        assert_eq!(kept, [json!(2), json!(3), json!(9)]);
        assert_eq!(
            short["found"], 6,
            "found still counts every address that answered"
        );
    }
}
