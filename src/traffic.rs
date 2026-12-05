//! modbusio's own exchanges, request and answer together, for *Settings → Own traffic*
//! (docs/concept-bacnetio-sync-2.md, F.2). Always kept, unlike the capture for Wireshark: the last
//! [`KEPT`] in a ring, and counters since the last reset. Recording takes one short lock after an
//! exchange ended, so the reading path is not slowed.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant, SystemTime};

use crate::capture::{Capture, Direction, Frame};
use crate::endpoint::Target;

/// Exchanges kept at most; the oldest go first.
pub const KEPT: usize = 2000;

#[derive(Clone, Debug, PartialEq)]
pub enum Outcome {
    Answered,
    /// The device answered with this exception code.
    Exception(u8),
    Timeout,
    /// Bytes came back that are no valid answer (wrong speed, CRC).
    Damaged,
    /// Anything else, as the code of the link error (`LinkError::code`).
    Failed(String),
    /// The caller dropped the exchange after the request went out (page closed, search stopped,
    /// a timeout around the link). The bytes are on the line, so the exchange is kept.
    Cancelled,
}

#[derive(Clone, Debug)]
pub struct Exchange {
    pub number: u64,
    pub target: Target,
    pub function: u8,
    /// RTU frames (serial, or RTU over TCP) rather than Modbus TCP.
    pub rtu: bool,
    /// Local and remote address on TCP; `None` on a serial port.
    pub addresses: Option<(std::net::SocketAddr, std::net::SocketAddr)>,
    pub request: Vec<u8>,
    pub request_time: SystemTime,
    /// Empty when no answer came.
    pub answer: Vec<u8>,
    pub answer_time: Option<SystemTime>,
    pub answer_after: Option<Duration>,
    pub outcome: Outcome,
    /// When the exchange was dropped; only for [`Outcome::Cancelled`].
    pub cancelled_time: Option<SystemTime>,
}

impl Exchange {
    /// The request and the answer as frames for a capture file.
    fn frames(&self) -> Vec<Frame> {
        let frame = |time, direction, bytes: &[u8]| Frame {
            time,
            direction,
            addresses: self.addresses,
            bytes: bytes.to_vec(),
            rtu: self.rtu,
        };
        let mut frames = vec![frame(self.request_time, Direction::Sent, &self.request)];
        if let Some(time) = self.answer_time {
            frames.push(frame(time, Direction::Received, &self.answer));
        }
        frames
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Counters {
    pub requests: u64,
    /// Valid answers; an exception is counted as an exception only.
    pub answers: u64,
    pub exceptions: u64,
    pub timeouts: u64,
    pub damaged: u64,
}

#[derive(Default)]
struct Inner {
    exchanges: VecDeque<Exchange>,
    counters: Counters,
    next_number: u64,
}

pub struct Traffic {
    inner: Mutex<Inner>,
    /// When this server started, in milliseconds since the epoch: a page that sees it change
    /// knows the numbers began again.
    started_ms: u64,
}

impl Default for Traffic {
    fn default() -> Self {
        let started_ms = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .map_or(0, |since| since.as_millis() as u64);
        Self {
            inner: Mutex::default(),
            started_ms,
        }
    }
}

impl Traffic {
    pub fn started_ms(&self) -> u64 {
        self.started_ms
    }

    pub fn push(&self, mut exchange: Exchange) {
        // also called from a Drop: a poisoned lock must not panic there
        let mut inner = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        inner.next_number += 1;
        exchange.number = inner.next_number;
        let counters = &mut inner.counters;
        counters.requests += 1;
        match exchange.outcome {
            Outcome::Answered => counters.answers += 1,
            Outcome::Exception(_) => counters.exceptions += 1,
            Outcome::Timeout => counters.timeouts += 1,
            Outcome::Damaged => counters.damaged += 1,
            Outcome::Failed(_) | Outcome::Cancelled => {}
        }
        if inner.exchanges.len() >= KEPT {
            inner.exchanges.pop_front();
        }
        inner.exchanges.push_back(exchange);
    }

    pub fn counters(&self) -> Counters {
        self.inner.lock().expect("traffic lock").counters
    }

    /// Empties the list and the counters; numbers go on, so a page asking for what came after
    /// its last one still gets only what is new.
    pub fn reset(&self) {
        let mut inner = self.inner.lock().expect("traffic lock");
        inner.exchanges.clear();
        inner.counters = Counters::default();
    }

    /// The exchanges after number `after` (all when `None`), of one device when `device` is its
    /// key (`Target::key`), oldest first.
    pub fn exchanges(&self, device: Option<&str>, after: Option<u64>) -> Vec<Exchange> {
        let inner = self.inner.lock().expect("traffic lock");
        inner
            .exchanges
            .iter()
            .filter(|exchange| after.is_none_or(|after| exchange.number > after))
            .filter(|exchange| device.is_none_or(|key| exchange.target.key() == key))
            .cloned()
            .collect()
    }

    /// The frames of the exchanges kept, for a capture file; of one device when named.
    pub fn frames(&self, device: Option<&str>) -> Vec<Frame> {
        self.exchanges(device, None)
            .iter()
            .flat_map(Exchange::frames)
            .collect()
    }
}

/// What one exchange has seen so far; a [`Link`](crate::link::Link) holds one and hands the
/// finished exchange to [`Traffic::push`]. Clones share the state, so a [`Cancellation`] can
/// still find the exchange when its future is dropped.
#[derive(Clone, Default)]
pub struct Pending {
    state: Arc<Mutex<PendingState>>,
}

#[derive(Default)]
struct PendingState {
    request: Vec<u8>,
    sent: Option<(SystemTime, Instant)>,
    answer: Vec<u8>,
    answered: Option<(SystemTime, Duration)>,
}

impl Pending {
    fn state(&self) -> std::sync::MutexGuard<'_, PendingState> {
        // Drop calls this, possibly while unwinding: a poisoned lock must not panic again
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn begin(&self) {
        *self.state() = PendingState::default();
    }

    pub fn sent(&self, bytes: &[u8]) {
        let mut state = self.state();
        state.request = bytes.to_vec();
        state.sent = Some((SystemTime::now(), Instant::now()));
    }

    pub fn answered(&self, bytes: &[u8]) {
        let mut state = self.state();
        let Some((_, started)) = state.sent else {
            return;
        };
        state.answer = bytes.to_vec();
        state.answered = Some((SystemTime::now(), started.elapsed()));
    }

    /// The exchange, or `None` when nothing was sent or it was handed out before.
    pub fn finish(
        &self,
        target: Target,
        function: u8,
        addresses: Option<(std::net::SocketAddr, std::net::SocketAddr)>,
        outcome: Outcome,
    ) -> Option<Exchange> {
        let mut state = self.state();
        let (request_time, _) = state.sent.take()?;
        let rtu = target.endpoint.is_serial_line();
        let answered = state.answered;
        let cancelled_time = (outcome == Outcome::Cancelled).then(SystemTime::now);
        Some(Exchange {
            number: 0,
            target,
            function,
            rtu,
            addresses,
            request: std::mem::take(&mut state.request),
            request_time,
            answer: std::mem::take(&mut state.answer),
            answer_time: answered.map(|(time, _)| time),
            answer_after: answered.map(|(_, after)| after),
            outcome,
            cancelled_time,
        })
    }
}

/// Lives as long as an exchange under way. When its future is dropped before the exchange was
/// handed to the traffic, the request that went out is kept as [`Outcome::Cancelled`]; after a
/// normal end `finish` has already taken it and the drop does nothing.
pub struct Cancellation {
    pub pending: Pending,
    pub traffic: Arc<Capture>,
    pub target: Target,
    pub function: u8,
    pub addresses: Option<(std::net::SocketAddr, std::net::SocketAddr)>,
}

impl Drop for Cancellation {
    fn drop(&mut self) {
        let target = self.target.clone();
        let exchange =
            self.pending
                .finish(target, self.function, self.addresses, Outcome::Cancelled);
        if let Some(exchange) = exchange {
            self.traffic.traffic.push(exchange);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::endpoint::Endpoint;

    fn exchange(outcome: Outcome) -> Exchange {
        Exchange {
            number: 0,
            target: Target {
                endpoint: Endpoint::Tcp("127.0.0.1:502".parse().expect("address")),
                unit: 1,
            },
            function: 3,
            rtu: false,
            addresses: None,
            request: vec![1],
            request_time: SystemTime::now(),
            answer: Vec::new(),
            answer_time: None,
            answer_after: None,
            outcome,
            cancelled_time: None,
        }
    }

    #[test]
    fn only_the_last_exchanges_are_kept_but_the_counters_go_on() {
        let traffic = Traffic::default();
        for _ in 0..KEPT + 5 {
            traffic.push(exchange(Outcome::Timeout));
        }
        let kept = traffic.exchanges(None, None);
        assert_eq!(kept.len(), KEPT);
        assert_eq!(kept[0].number, 6);
        assert_eq!(traffic.counters().timeouts, (KEPT + 5) as u64);
        assert_eq!(traffic.counters().requests, (KEPT + 5) as u64);
    }

    #[test]
    fn every_kind_of_end_has_its_counter() {
        let traffic = Traffic::default();
        for outcome in [
            Outcome::Answered,
            Outcome::Exception(2),
            Outcome::Timeout,
            Outcome::Damaged,
            Outcome::Failed("io".into()),
        ] {
            traffic.push(exchange(outcome));
        }
        assert_eq!(
            traffic.counters(),
            Counters {
                requests: 5,
                answers: 1,
                exceptions: 1,
                timeouts: 1,
                damaged: 1
            }
        );
    }
}
