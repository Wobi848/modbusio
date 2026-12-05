//! The open connections, one per line, shared by everything that talks to devices. A TCP device
//! often takes only one connection, and a serial line only one request at a time, so all requests
//! to a line wait for each other here.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tokio::time::Instant;

use crate::capture::Capture;
use crate::endpoint::{Endpoint, RtsDirection, Target};
use crate::link::{Link, LinkError};
use crate::protocol::{Request, Response};

/// How long a connection may take to open.
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
/// How long an answer may take, by default: TCP and RTU both, slow devices included.
pub const ANSWER_TIMEOUT: Duration = Duration::from_millis(1500);

/// How long a TCP connection stays open without a request. Many devices take only one or a few
/// connections: after a search or a look at the values, the plant's own master must get in again.
pub const IDLE_CLOSE: Duration = Duration::from_secs(10);

/// What [`Links::test`] found.
pub struct Tested {
    /// How long opening the connection took; `None` where there is no connecting (serial port).
    pub connect: Option<Result<Duration, LinkError>>,
    /// How long the answer took, or why there was none; `None` when no connection could be made.
    pub answer: Option<Result<Duration, LinkError>>,
    /// A connection was open already and was used as it is, so there is no connect time.
    pub already_open: bool,
}

impl Tested {
    fn not_connected(error: LinkError) -> Tested {
        Tested {
            connect: Some(Err(error)),
            answer: None,
            already_open: false,
        }
    }
}

type Slot = Arc<tokio::sync::Mutex<Option<Link>>>;

pub struct Links {
    slots: Mutex<HashMap<String, Slot>>,
    /// Serial lines the bus analyser listens to: modbusio sends nothing there meanwhile.
    held: Mutex<HashSet<String>>,
    /// The serial ports driven by RTS, by port name; set from the open site (`use_rts`).
    rts: Mutex<BTreeMap<String, RtsDirection>>,
    pub capture: Arc<Capture>,
    idle_close: Duration,
}

impl Default for Links {
    fn default() -> Links {
        Links::new(Arc::default())
    }
}

impl Links {
    pub fn new(capture: Arc<Capture>) -> Links {
        Links {
            slots: Mutex::default(),
            held: Mutex::default(),
            rts: Mutex::default(),
            capture,
            idle_close: IDLE_CLOSE,
        }
    }

    /// Closes idle TCP connections after `idle` instead of [`IDLE_CLOSE`].
    pub fn closing_idle_after(mut self, idle: Duration) -> Links {
        self.idle_close = idle;
        self
    }

    fn slot(&self, endpoint: &Endpoint) -> Slot {
        self.slot_of(&endpoint.line_key())
    }

    fn slot_of(&self, line_key: &str) -> Slot {
        self.slots
            .lock()
            .expect("links lock")
            .entry(line_key.to_string())
            .or_default()
            .clone()
    }

    /// Sends `request` to `target` and waits up to `timeout` for the answer. Opens the line first
    /// when needed, or again at other settings (a serial port at another speed).
    pub async fn exchange(
        &self,
        target: &Target,
        request: &Request,
        timeout: Duration,
    ) -> Result<Response, LinkError> {
        if self.is_held(&target.endpoint) {
            return Err(LinkError::NotSent(held_text(&target.endpoint)));
        }
        let slot = self.slot(&target.endpoint);
        let mut open = slot.lock().await;
        // a connection the device has closed meanwhile is opened anew before anything is sent:
        // a write would be lost on it
        let reused = open
            .as_mut()
            .is_some_and(|link| link.endpoint == target.endpoint && !link.closed_by_peer());
        if !reused {
            self.open(&slot, &mut open, &target.endpoint).await?;
        }
        let link = open.as_mut().expect("opened above");
        let mut result = link.exchange(target.unit, request, timeout).await;
        // the device closed the connection while it was idle: once more on a new one, where
        // asking twice changes nothing
        if reused && result == Err(LinkError::Closed) && request.only_reads() {
            let link = self.open(&slot, &mut open, &target.endpoint).await?;
            result = link.exchange(target.unit, request, timeout).await;
        }
        if result.as_ref().is_err_and(LinkError::drops_connection) {
            *open = None;
        }
        result
    }

    /// Opens the line and times it (`connect`, `None` on a serial port, where opening is no
    /// connecting, and `None` when a connection is open already: tearing it down would cut live
    /// reading or a recording on a device that takes one connection only), then sends `request`
    /// and times the answer. Read requests only: the caller passes one.
    pub async fn test(&self, target: &Target, request: &Request, timeout: Duration) -> Tested {
        let mut connect = None;
        let mut already_open = false;
        if !matches!(target.endpoint, Endpoint::Serial(_)) {
            if self.is_held(&target.endpoint) {
                return Tested::not_connected(LinkError::NotSent(held_text(&target.endpoint)));
            }
            let slot = self.slot(&target.endpoint);
            let mut open = slot.lock().await;
            if open.is_none() {
                let started = Instant::now();
                if let Err(error) = self.open(&slot, &mut open, &target.endpoint).await {
                    return Tested::not_connected(error);
                }
                connect = Some(started.elapsed());
            } else {
                already_open = true;
            }
        }
        let started = Instant::now();
        let answer = self.exchange(target, request, timeout).await;
        Tested {
            connect: connect.map(Ok),
            answer: Some(answer.map(|_| started.elapsed())),
            already_open,
        }
    }

    fn rts_of(&self, endpoint: &Endpoint) -> Option<RtsDirection> {
        let Endpoint::Serial(settings) = endpoint else {
            return None;
        };
        self.rts
            .lock()
            .expect("rts lock")
            .get(&settings.port)
            .copied()
    }

    /// Takes the ports driven by RTS as they are (the site's), without closing anything: for the
    /// start, when no line is open. Returns the ports whose setting changed.
    pub fn replace_rts(&self, ports: &BTreeMap<String, RtsDirection>) -> Vec<String> {
        let mut now = self.rts.lock().expect("rts lock");
        let changed = now
            .keys()
            .chain(ports.keys())
            .filter(|port| now.get(*port) != ports.get(*port))
            .cloned()
            .collect::<std::collections::BTreeSet<_>>();
        *now = ports.clone();
        changed.into_iter().collect()
    }

    /// Takes the ports driven by RTS and closes the lines whose setting changed: they open again
    /// with it at the next request.
    pub async fn use_rts(&self, ports: &BTreeMap<String, RtsDirection>) {
        for port in self.replace_rts(ports) {
            *self.slot_of(&format!("serial:{port}")).lock().await = None;
        }
    }

    /// Opens the line into `open`, closing what was open there.
    async fn open<'slot>(
        &self,
        slot: &Slot,
        open: &'slot mut Option<Link>,
        endpoint: &Endpoint,
    ) -> Result<&'slot mut Link, LinkError> {
        // close first: a serial port cannot be opened twice
        *open = None;
        let rts = self.rts_of(endpoint);
        let link =
            open.insert(Link::open(endpoint, CONNECT_TIMEOUT, self.capture.clone(), rts).await?);
        // a serial port stays open: it is modbusio's alone, and opening it can reset an adapter
        if !matches!(endpoint, Endpoint::Serial(_)) {
            tokio::spawn(close_when_idle(
                slot.clone(),
                link.opened(),
                self.idle_close,
            ));
        }
        Ok(link)
    }

    /// Closes modbusio's connection to `endpoint`'s line and sends nothing there until
    /// [`Links::release`], so the bus analyser can open it and modbusio never becomes a second master.
    pub async fn hold(&self, endpoint: &Endpoint) {
        self.held
            .lock()
            .expect("held lock")
            .insert(endpoint.line_key());
        self.close(endpoint).await;
    }

    pub fn release(&self, endpoint: &Endpoint) {
        self.held
            .lock()
            .expect("held lock")
            .remove(&endpoint.line_key());
    }

    pub fn is_held(&self, endpoint: &Endpoint) -> bool {
        self.held
            .lock()
            .expect("held lock")
            .contains(&endpoint.line_key())
    }

    /// Closes the connection to a line, so another program can use it.
    pub async fn close(&self, endpoint: &Endpoint) {
        let slot = self.slot(endpoint);
        *slot.lock().await = None;
    }
}

/// Closes the connection opened at `opened` once no request has used it for `idle`.
/// Why nothing is sent on a line the bus analyser listens to.
pub fn held_text(endpoint: &Endpoint) -> String {
    let line = match endpoint {
        Endpoint::Serial(settings) => settings.port.clone(),
        other => other.to_string(),
    };
    format!("the bus analyser listens on {line}; stop it first")
}

async fn close_when_idle(slot: Slot, opened: Instant, idle: Duration) {
    loop {
        let mut open = slot.lock().await;
        let Some(link) = open.as_ref().filter(|link| link.opened() == opened) else {
            // closed or opened anew in the meantime
            return;
        };
        let close_at = link.last_activity() + idle;
        if Instant::now() >= close_at {
            *open = None;
            return;
        }
        drop(open);
        tokio::time::sleep_until(close_at).await;
    }
}
