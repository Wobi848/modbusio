//! Searching: network adapters and serial ports to choose from, the searches themselves, and
//! listening to a serial line. A search runs in the background; the page asks for its report.

use std::net::Ipv4Addr;
use std::sync::Arc;
use std::time::Duration;

use axum::Json;
use axum::extract::State;
use serde::Deserialize;
use serde_json::{Value, json};

use super::{ApiError, Shared};
use crate::diagnosis::{Note, NoteView};
use crate::endpoint::{Endpoint, RTS_DELAY_MAX_MS, RtsDirection};
use crate::interfaces::{self, Subnet};
use crate::scan::{self, Report, Search};
use crate::site::SiteDevice;

/// Timeouts the page may ask for, in milliseconds.
const TIMEOUTS: std::ops::RangeInclusive<u64> = 50..=10_000;

pub async fn adapters(State(state): State<Shared>) -> Result<Json<Value>, ApiError> {
    let adapters = interfaces::list(state.loopback)
        .map_err(|error| ApiError::internal(format!("cannot list network adapters: {error}")))?;
    let default = interfaces::pick_default(&adapters).map(|adapter| adapter.ip);
    let list: Vec<Value> = adapters
        .iter()
        .map(|adapter| {
            let subnet = adapter.subnet();
            json!({
                "name": adapter.name,
                "ip": adapter.ip.to_string(),
                "prefix_len": adapter.prefix_len,
                "subnet": format!("{}/{}", Ipv4Addr::from(u32::from(subnet.address) & mask(subnet.prefix_len)), subnet.prefix_len),
                "description": adapter.description,
                "kind": match adapter.kind() {
                    interfaces::AdapterKind::Cable => "cable",
                    interfaces::AdapterKind::Wireless => "wireless",
                    interfaces::AdapterKind::Virtual => "virtual",
                },
                "default": Some(adapter.ip) == default,
            })
        })
        .collect();
    Ok(Json(json!(list)))
}

fn mask(prefix_len: u8) -> u32 {
    u32::MAX
        .checked_shl(32 - u32::from(prefix_len))
        .unwrap_or(0)
}

pub async fn serial_ports(State(state): State<Shared>) -> Result<Json<Value>, ApiError> {
    let mut ports = crate::serial::ports().map_err(ApiError::internal)?;
    // the browser tests' simulated lines are pseudo-terminals, which no system lists as ports;
    // several are named with commas between them
    if state.loopback
        && let Some(names) = std::env::var_os("MODBUSIO_TEST_SERIAL")
    {
        for name in names.to_string_lossy().split(',') {
            ports.push(crate::serial::PortChoice {
                name: name.to_string(),
                description: Some("simulated line".into()),
                usb: false,
            });
        }
    }
    Ok(Json(json!(ports)))
}

pub async fn state(State(state): State<Shared>) -> Json<Value> {
    let search = state.search.lock().expect("search lock").clone();
    match search {
        Some(search) => Json(json!(*search.report.lock().expect("report lock"))),
        None => Json(json!(Report {
            finished: true,
            ..Report::default()
        })),
    }
}

pub async fn stop(State(state): State<Shared>) -> Json<Value> {
    if let Some(search) = state.search.lock().expect("search lock").as_ref() {
        search.stop.store(true, std::sync::atomic::Ordering::SeqCst);
    }
    Json(json!({}))
}

const RUNNING: &str = "a search is running; stop it first";

fn running(search: &Option<Arc<Search>>) -> bool {
    search
        .as_ref()
        .is_some_and(|search| !search.report.lock().expect("report lock").finished)
}

/// Whether a search runs now.
pub(super) fn running_now(state: &Shared) -> bool {
    running(&state.search.lock().expect("search lock"))
}

/// A new search, unless one runs; refused while one does.
pub(super) fn begin(state: &Shared) -> Result<Arc<Search>, ApiError> {
    let mut current = state.search.lock().expect("search lock");
    if running(&current) {
        return Err(ApiError::conflict(RUNNING));
    }
    let search = Arc::new(Search::default());
    *current = Some(search.clone());
    Ok(search)
}

/// Refuses to open another site while a search runs: what it finds joins the open site, and
/// that has to be the one searched on.
pub(super) fn refuse_while_searching(state: &Shared) -> Result<(), ApiError> {
    if running(&state.search.lock().expect("search lock")) {
        return Err(ApiError::conflict(RUNNING));
    }
    Ok(())
}

/// Refuses to send on a line the bus analyser listens to: modbusio would be a second master there.
pub(super) fn refuse_held(state: &Shared, endpoint: &Endpoint) -> Result<(), ApiError> {
    if state.links.is_held(endpoint) {
        return Err(ApiError::conflict(crate::links::held_text(endpoint)));
    }
    Ok(())
}

/// What a request says about the adapter of its serial port: left out keeps what the site has,
/// `null` turns direction by RTS off, `{before_ms, after_ms}` turns it on.
pub(super) type RtsChange = Option<Option<RtsDirection>>;

/// Tells `rts: null` (off) from a left-out `rts` (unchanged), which `Option` alone does not.
pub(super) fn rts_change<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<RtsChange, D::Error> {
    Option::deserialize(deserializer).map(Some)
}

/// The delays of a direction by RTS stay within what the page offers.
pub(super) fn check_rts(change: RtsChange) -> Result<(), ApiError> {
    match change {
        Some(Some(rts)) if !rts.is_valid() => Err(ApiError::bad_request(format!(
            "the RTS delays are at most {RTS_DELAY_MAX_MS} ms"
        ))),
        _ => Ok(()),
    }
}

/// Keeps what a search says about the adapter of its port on the site, where every later request
/// to that port finds it.
/// Keeps the search's RTS setting for `port`, after `begin`: when it cannot be kept, the search
/// that was begun ends, or every later search would be refused as running.
pub(super) async fn keep_rts(
    state: &Shared,
    search: &Search,
    port: &str,
    change: RtsChange,
) -> Result<(), ApiError> {
    let Some(rts) = change else {
        return Ok(());
    };
    let kept = state.set_rts(port, rts).await;
    if kept.is_err() {
        search.finish();
    }
    kept
}

pub(super) fn serial_line(port: &str) -> Endpoint {
    Endpoint::Serial(crate::endpoint::SerialSettings {
        port: port.to_string(),
        baud: 9600,
        parity: crate::endpoint::Parity::Even,
        stop_bits: 1,
    })
}

/// When a search ends, its devices join the open site with what was learnt about them.
fn keep_found(state: &Shared, search: &Search) {
    let report = search.report.lock().expect("report lock").clone();
    let found = report.devices;
    {
        let mut site = state.site.lock().expect("site lock");
        for host in report.hosts.iter().filter(|host| host.gateway) {
            site.add_gateway(&host.address);
        }
        for line in &report.lines_searched {
            if let Endpoint::Tcp(address) = line {
                site.gateway_searched(&address.to_string());
            }
        }
        for device in found {
            let mut kept = SiteDevice::new(device.key.clone());
            kept.vendor = device.vendor.clone();
            kept.product = device.product.clone();
            kept.revision = device.revision.clone();
            kept.server_id = device.server_id.clone();
            if !site.add(kept)
                && let Some(known) = site.device_mut(&device.key)
            {
                known.vendor = device.vendor.or(known.vendor.take());
                known.product = device.product.or(known.product.take());
                known.revision = device.revision.or(known.revision.take());
                known.server_id = device.server_id.or(known.server_id.take());
            }
        }
    }
    if let Err(error) = state.save_site() {
        // the devices stay on the site in memory; the console window says why the file did not
        eprintln!("{}", error.message());
    }
}

pub(super) fn run(
    state: &Shared,
    search: Arc<Search>,
    work: impl Future<Output = ()> + Send + 'static,
) {
    let state = state.clone();
    tokio::spawn(async move {
        work.await;
        keep_found(&state, &search);
        search.finish();
    });
}

pub(super) fn timeout(milliseconds: Option<u64>, default: u64) -> Result<Duration, ApiError> {
    let milliseconds = milliseconds.unwrap_or(default);
    if !TIMEOUTS.contains(&milliseconds) {
        return Err(ApiError::bad_request(format!(
            "the timeout must be {} to {} ms",
            TIMEOUTS.start(),
            TIMEOUTS.end()
        )));
    }
    Ok(Duration::from_millis(milliseconds))
}

#[derive(Deserialize)]
pub struct TcpScan {
    /// The plant's subnet; the adapter's when left out.
    subnet: Option<String>,
    /// Only these addresses, instead of a subnet: `10.0.0.21, 10.0.0.20-40, 10.0.1.0/24`.
    addresses: Option<String>,
    /// The adapter whose subnet to ask.
    interface: Option<Ipv4Addr>,
    port: Option<u16>,
    timeout_ms: Option<u64>,
}

pub async fn scan_tcp(
    State(state): State<Shared>,
    Json(request): Json<TcpScan>,
) -> Result<Json<Value>, ApiError> {
    let port = request.port.unwrap_or(crate::protocol::tcp::MODBUS_PORT);
    if port == 0 {
        return Err(ApiError::bad_request("the port must be 1 to 65535"));
    }
    let timeout = timeout(request.timeout_ms, 500)?;
    let (hosts, asked) = tcp_hosts(&state, &request)?;
    let search = begin(&state)?;
    let links = state.links.clone();
    let task_search = search.clone();
    run(&state, search.clone(), async move {
        scan::scan_tcp(
            links,
            hosts,
            port,
            timeout,
            timeout.max(Duration::from_millis(800)),
            task_search.clone(),
        )
        .await;
        let report = &mut task_search.report.lock().expect("report lock");
        // a stop before the hosts were asked says nothing about them
        if report.hosts.is_empty() && !task_search.stopped() {
            report.notes.push(
                Note::NoHostOpen {
                    subnet: asked,
                    port,
                }
                .into(),
            );
        }
    });
    Ok(Json(json!({ "started": true })))
}

/// The addresses a TCP search asks, and how to name them: the addresses given, the subnet given,
/// or the adapter's subnet without the adapter itself.
fn tcp_hosts(state: &Shared, request: &TcpScan) -> Result<(Vec<Ipv4Addr>, String), ApiError> {
    let given = |text: &Option<String>| {
        text.as_deref()
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_string)
    };
    let (subnet, addresses) = (given(&request.subnet), given(&request.addresses));
    if let Some(addresses) = addresses {
        if subnet.is_some() {
            return Err(ApiError::bad_request(
                "give a subnet or addresses, not both",
            ));
        }
        let hosts = interfaces::parse_addresses(&addresses).map_err(ApiError::bad_request)?;
        return Ok((hosts, addresses));
    }
    let (subnet, own) = match subnet {
        Some(text) => (Subnet::parse(&text).map_err(ApiError::bad_request)?, None),
        None => {
            let adapter = interfaces::choose(request.interface, state.loopback)
                .map_err(|error| ApiError::conflict(format!("{error:#}")))?;
            (adapter.subnet(), Some(adapter.ip))
        }
    };
    let subnet_text = format!("{}/{}", subnet.address, subnet.prefix_len);
    let hosts = subnet.hosts(own).ok_or_else(|| {
        ApiError::bad_request(
            Note::SubnetTooLarge {
                subnet: subnet_text.clone(),
            }
            .to_string(),
        )
    })?;
    Ok((hosts, subnet_text))
}

/// Retries the page may ask for on each silent unit.
fn retries(retries: Option<u8>) -> Result<u8, ApiError> {
    let retries = retries.unwrap_or(0);
    if retries > 5 {
        return Err(ApiError::bad_request("at most 5 retries"));
    }
    Ok(retries)
}

#[derive(Deserialize)]
pub struct UnitScan {
    /// The line: `tcp:10.0.0.9:502`, `rtu-tcp:10.0.0.9:4001`, `serial:COM3:9600:8E1`.
    endpoint: String,
    from: Option<u8>,
    to: Option<u8>,
    timeout_ms: Option<u64>,
    retries: Option<u8>,
    /// The adapter of a serial line, see [`RtsChange`].
    #[serde(default, deserialize_with = "rts_change")]
    rts: RtsChange,
}

pub async fn scan_units(
    State(state): State<Shared>,
    Json(request): Json<UnitScan>,
) -> Result<Json<Value>, ApiError> {
    let endpoint: Endpoint = request.endpoint.parse().map_err(ApiError::bad_request)?;
    let (from, to) = (request.from.unwrap_or(1), request.to.unwrap_or(247));
    if from == 0 || from > to || to > 247 {
        return Err(ApiError::bad_request(
            "units must run from 1 to 247, the first not above the last",
        ));
    }
    let retries = retries(request.retries)?;
    let timeout = timeout(
        request.timeout_ms,
        if endpoint.is_serial_line() { 300 } else { 500 },
    )?;
    check_rts(request.rts)?;
    refuse_held(&state, &endpoint)?;
    let search = begin(&state)?;
    if let Endpoint::Serial(settings) = &endpoint {
        keep_rts(&state, &search, &settings.port, request.rts).await?;
    }
    let links = state.links.clone();
    run(
        &state,
        search.clone(),
        scan::search_units(links, endpoint, from, to, timeout, retries, search),
    );
    Ok(Json(json!({ "started": true })))
}

#[derive(Deserialize)]
pub struct GatewayScan {
    /// The gateways (`10.0.0.9:502`) whose units are searched; all of the site's when left out.
    gateways: Option<Vec<String>>,
    timeout_ms: Option<u64>,
    retries: Option<u8>,
}

/// The second step of a search: units 1 to 247 behind the site's gateways, or behind some of them.
pub async fn scan_gateways(
    State(state): State<Shared>,
    Json(request): Json<GatewayScan>,
) -> Result<Json<Value>, ApiError> {
    let retries = retries(request.retries)?;
    let timeout = timeout(request.timeout_ms, 500)?;
    let known: Vec<String> = state
        .site
        .lock()
        .expect("site lock")
        .gateways
        .iter()
        .map(|gateway| gateway.address.clone())
        .collect();
    let chosen = match request.gateways {
        None if known.is_empty() => {
            return Err(ApiError::conflict("the site has no gateways"));
        }
        None => known,
        Some(chosen) if chosen.is_empty() => {
            return Err(ApiError::bad_request("no gateway chosen"));
        }
        Some(chosen) => {
            if let Some(missing) = chosen.iter().find(|address| !known.contains(address)) {
                return Err(ApiError::not_found(format!(
                    "{missing} is not a gateway of this site"
                )));
            }
            chosen
        }
    };
    let mut gateways: Vec<std::net::SocketAddr> = Vec::new();
    for address in chosen {
        let address = address.parse().map_err(|_| {
            ApiError::bad_request(format!("{address} is not an address with a port"))
        })?;
        refuse_held(&state, &Endpoint::Tcp(address))?;
        if !gateways.contains(&address) {
            gateways.push(address);
        }
    }
    let search = begin(&state)?;
    let links = state.links.clone();
    run(
        &state,
        search.clone(),
        scan::search_gateways(links, gateways, timeout, retries, search),
    );
    Ok(Json(json!({ "started": true })))
}

#[derive(Deserialize)]
pub struct SettingsSearch {
    port: String,
    /// Units to try at each setting; 1 to 10 when left out.
    units: Option<Vec<u8>>,
    timeout_ms: Option<u64>,
    /// The adapter of the port, see [`RtsChange`].
    #[serde(default, deserialize_with = "rts_change")]
    rts: RtsChange,
}

pub async fn find_settings(
    State(state): State<Shared>,
    Json(request): Json<SettingsSearch>,
) -> Result<Json<Value>, ApiError> {
    if request.port.trim().is_empty() {
        return Err(ApiError::bad_request("choose a serial port"));
    }
    let units = request
        .units
        .unwrap_or_else(|| scan::SETTINGS_UNITS.to_vec());
    if units.is_empty() || units.len() > 20 || units.iter().any(|unit| !(1..=247).contains(unit)) {
        return Err(ApiError::bad_request("give 1 to 20 units from 1 to 247"));
    }
    let timeout = timeout(request.timeout_ms, 200)?;
    check_rts(request.rts)?;
    refuse_held(&state, &serial_line(&request.port))?;
    let search = begin(&state)?;
    keep_rts(&state, &search, &request.port, request.rts).await?;
    let links = state.links.clone();
    let task_search = search.clone();
    run(&state, search.clone(), async move {
        scan::find_settings(links, request.port, units, timeout, task_search).await;
    });
    Ok(Json(json!({ "started": true })))
}

#[derive(Deserialize)]
pub struct Listen {
    port: String,
    seconds: Option<f64>,
}

pub async fn listen(
    State(state): State<Shared>,
    Json(request): Json<Listen>,
) -> Result<Json<Value>, ApiError> {
    let seconds = request.seconds.unwrap_or(1.5);
    if !(0.2..=30.0).contains(&seconds) {
        return Err(ApiError::bad_request(
            "listen 0.2 to 30 seconds per setting",
        ));
    }
    if state
        .search
        .lock()
        .expect("search lock")
        .as_ref()
        .is_some_and(|search| !search.report.lock().expect("report lock").finished)
    {
        return Err(ApiError::conflict("a search is running; stop it first"));
    }
    let line = serial_line(&request.port);
    refuse_held(&state, &line)?;
    // modbusio's own connection would hold the port; held, nothing else of modbusio sends there
    // while it listens (a search would make it a second master)
    state.links.hold(&line).await;
    let listened = crate::listen::listen(&request.port, Duration::from_secs_f64(seconds)).await;
    state.links.release(&line);
    let listened = listened.map_err(|error| ApiError::device(error.to_string()))?;
    let note: NoteView = match &listened.active {
        Some(settings) => Note::OtherMaster {
            port: request.port.clone(),
            settings: settings.clone(),
        },
        None if listened.quiet => Note::Quiet {
            port: request.port.clone(),
        },
        None => Note::Damaged {
            line: request.port.clone(),
            count: listened
                .trials
                .iter()
                .map(|trial| trial.heard.stray_bytes)
                .sum(),
        },
    }
    .into();
    state
        .listened
        .lock()
        .expect("listened lock")
        .insert(request.port.clone(), listened.clone());
    Ok(Json(json!({ "listened": listened, "note": note })))
}
