//! Map the device (docs/concept-bacnetio-sync-2.md, B, step 9; section 7, decision 3: ranges only):
//! which ranges of the four areas exist over 0–65535. Read requests only.
//!
//! Each area is read in coarse blocks of `BLOCK` addresses, in fewer per request where the device
//! takes fewer. A block that answers exists whole. A refused block is asked once more for its first
//! address alone, as ranges mostly start at round addresses. Only where an address answers is the
//! block halved until every address is known, and a range reaching down from it into the block
//! before is followed there by halving. A range inside a block that neither starts on the block's
//! first address nor touches a range found is not found: the price of not asking every address
//! over a slow line.

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::access::{self, Limits};
use crate::endpoint::Target;
use crate::explore;
use crate::link::LinkError;
use crate::links::Links;
use crate::protocol::{Area, Exception};

/// Addresses of one coarse block. Round, so blocks start where ranges usually do (0, 100, 1000).
pub const BLOCK: u32 = 100;
/// The areas in the order they are mapped, as the explorer lists them.
pub const AREAS: [Area; 4] = [
    Area::HoldingRegister,
    Area::InputRegister,
    Area::Coil,
    Area::DiscreteInput,
];
/// Addresses of one area.
const SPACE: u32 = 0x1_0000;
/// Timeouts in a row, before the device answered anything, that end the map: it is not there.
const SILENT_START: u32 = 3;

/// Addresses `start` to `end` (both included) of `area` exist.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Range {
    pub area: Area,
    pub start: u16,
    pub end: u16,
}

/// Why something failed: a code for the interface and words (`LinkError`).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Failure {
    pub code: String,
    pub text: String,
}

impl From<&LinkError> for Failure {
    fn from(error: &LinkError) -> Self {
        Failure {
            code: error.code(),
            text: error.to_string(),
        }
    }
}

/// An area the device refused as a whole: it does not offer its read function.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct RefusedArea {
    pub area: Area,
    pub code: String,
}

/// What a map found so far, for the page to show while it runs.
#[derive(Clone, Debug, Default, Serialize)]
pub struct Report {
    pub key: String,
    pub finished: bool,
    pub ranges: Vec<Range>,
    pub refused: Vec<RefusedArea>,
    /// Areas asked to their end: one without ranges here has none.
    pub mapped: Vec<Area>,
    /// The area being mapped.
    pub area: Option<Area>,
    /// Addresses of all four areas covered, of `total`.
    pub done: u32,
    pub total: u32,
    pub requests: u32,
    /// The line or the device failed: the map ended early.
    pub stopped: Option<Failure>,
    /// The user stopped it; what was found stays.
    pub stopped_by_user: bool,
}

/// A running or ended map: its report, and the request to stop.
#[derive(Default)]
pub struct Mapping {
    pub report: Mutex<Report>,
    pub stop: AtomicBool,
}

impl Mapping {
    pub fn new(key: &str) -> Mapping {
        Mapping {
            report: Mutex::new(Report {
                key: key.to_string(),
                total: SPACE * AREAS.len() as u32,
                ..Report::default()
            }),
            stop: AtomicBool::new(false),
        }
    }

    pub fn stopped(&self) -> bool {
        self.stop.load(Ordering::SeqCst)
    }

    pub fn report(&self) -> Report {
        self.report.lock().expect("map lock").clone()
    }

    fn update(&self, change: impl FnOnce(&mut Report)) {
        change(&mut self.report.lock().expect("map lock"));
    }

    pub fn finish(&self) {
        self.update(|report| report.finished = true);
    }
}

/// Requests a map takes about: every coarse block of every area in pieces the device takes, and
/// its first address once more, as a device refusing reads across gaps needs. More where ranges are
/// found.
pub fn planned_requests(limits: &Limits) -> u32 {
    let blocks = SPACE.div_ceil(BLOCK);
    AREAS
        .iter()
        .map(|area| blocks * (BLOCK.div_ceil(u32::from(limits.most(*area).max(1))) + 1))
        .sum()
}

/// How long the device takes to answer one request of a map: its first, timed. No answer in time
/// counts as the whole `timeout`; a line that fails comes back as `Err`.
pub async fn answer_time(
    links: &Links,
    target: &Target,
    limits: &Limits,
    timeout: Duration,
) -> Result<Duration, LinkError> {
    let area = AREAS[0];
    let count = BLOCK.min(u32::from(limits.most(area).max(1))) as u16;
    let started = Instant::now();
    match access::read(links, target, area, 0, count, timeout).await {
        Err(error) if error.drops_connection() => Err(error),
        Err(LinkError::Timeout) => Ok(timeout),
        _ => Ok(started.elapsed()),
    }
}

/// Maps all four areas into `mapping`'s report, learning the device's limits on the way. Stops at
/// the request to stop, or where the line or a gateway fails.
pub async fn map(
    links: &Links,
    target: &Target,
    limits: &mut Limits,
    timeout: Duration,
    mapping: &Mapping,
) {
    let mut mapper = Mapper {
        links,
        target,
        timeout,
        limits,
        mapping,
        answered: false,
        silent: 0,
    };
    for (index, area) in AREAS.into_iter().enumerate() {
        if mapping.stopped() {
            break;
        }
        mapping.update(|report| {
            report.area = Some(area);
            report.done = index as u32 * SPACE;
        });
        match mapper.area(area, index as u32 * SPACE).await {
            Ok(()) if mapping.stopped() => {}
            Ok(()) => mapping.update(|report| report.mapped.push(area)),
            Err(LinkError::Exception(Exception::ILLEGAL_FUNCTION)) => {
                mapping.update(|report| {
                    report.refused.push(RefusedArea {
                        area,
                        code: LinkError::Exception(Exception::ILLEGAL_FUNCTION).code(),
                    })
                });
            }
            Err(error) => {
                mapping.update(|report| report.stopped = Some(Failure::from(&error)));
                break;
            }
        }
    }
    let by_user = mapping.stopped();
    mapping.update(|report| {
        report.area = None;
        report.stopped_by_user = by_user;
        if !by_user && report.stopped.is_none() {
            report.done = report.total;
        }
    });
}

/// What one span of addresses gave.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Outcome {
    /// Every address answered.
    Data,
    /// Refused: at least one address does not exist.
    Refused,
    /// No answer or a damaged one: nothing learnt.
    Silent,
}

struct Mapper<'a> {
    links: &'a Links,
    target: &'a Target,
    timeout: Duration,
    limits: &'a mut Limits,
    mapping: &'a Mapping,
    /// The device answered something once: silence after that means nothing is there.
    answered: bool,
    /// Timeouts in a row before the first answer.
    silent: u32,
}

impl Mapper<'_> {
    /// Maps one area; `offset` is where its addresses start in the report's progress.
    async fn area(&mut self, area: Area, offset: u32) -> Result<(), LinkError> {
        // the start of a range that reached the end of the last block
        let mut open: Option<u16> = None;
        // every address of the last block is known: no range reaches down into it unseen
        let mut previous_known = true;
        let mut at: u32 = 0;
        while at < SPACE && !self.mapping.stopped() {
            let start = at as u16;
            let last = (at + BLOCK.min(SPACE - at) - 1) as u16;
            let outcome = self.span(area, start, last).await?;
            let resolve = outcome != Outcome::Data
                && (open.is_some()
                    || (outcome == Outcome::Refused
                        && self.span(area, start, start).await? == Outcome::Data));
            let mut runs = match outcome {
                Outcome::Data => vec![(start, last)],
                _ if resolve => self.resolve(area, start, last).await?,
                _ => Vec::new(),
            };
            let starts_here = runs.first().is_some_and(|run| run.0 == start);
            if let Some(begin) = open.take() {
                if starts_here {
                    runs[0].0 = begin;
                } else {
                    self.found(area, begin, start - 1);
                }
            } else if starts_here && at > 0 && !previous_known {
                runs[0].0 = self.left_edge(area, at - BLOCK, start).await?;
            }
            if runs.last().is_some_and(|run| run.1 == last) {
                open = runs.pop().map(|run| run.0);
            }
            for (begin, end) in runs {
                self.found(area, begin, end);
            }
            previous_known = outcome == Outcome::Data || resolve;
            at += BLOCK.min(SPACE - at);
            self.mapping.update(|report| report.done = offset + at);
        }
        if let Some(begin) = open {
            self.found(area, begin, (at - 1) as u16);
        }
        Ok(())
    }

    fn found(&self, area: Area, start: u16, end: u16) {
        self.mapping
            .update(|report| report.ranges.push(Range { area, start, end }));
    }

    /// The runs of addresses that exist from `first` to `last`, a span the device refused as a
    /// whole: halved until each part answers or is one address.
    async fn resolve(
        &mut self,
        area: Area,
        first: u16,
        last: u16,
    ) -> Result<Vec<(u16, u16)>, LinkError> {
        let mut runs: Vec<(u16, u16)> = Vec::new();
        let mut pending = halves(first, last);
        while let Some((low, high)) = pending.pop() {
            if self.mapping.stopped() {
                break;
            }
            if self.span(area, low, high).await? != Outcome::Data {
                pending.extend(halves(low, high));
                continue;
            }
            match runs.last_mut() {
                Some(run) if u32::from(run.1) + 1 == u32::from(low) => run.1 = high,
                _ => runs.push((low, high)),
            }
        }
        Ok(runs)
    }

    /// The first address of a range known to exist from `first` on, at least `floor`: halving,
    /// each step reading only the part not known yet.
    async fn left_edge(&mut self, area: Area, floor: u32, first: u16) -> Result<u16, LinkError> {
        let (mut low, mut high) = (floor, u32::from(first));
        while low < high {
            let middle = low + (high - low) / 2;
            if self.span(area, middle as u16, (high - 1) as u16).await? == Outcome::Data {
                high = middle;
            } else {
                low = middle + 1;
            }
        }
        Ok(high as u16)
    }

    /// Reads `first` to `last` in pieces the device takes; a piece refused as too large lowers the
    /// limit and is asked again smaller. An error that ends the area or the map is `Err`.
    async fn span(&mut self, area: Area, first: u16, last: u16) -> Result<Outcome, LinkError> {
        let end = u32::from(last) + 1;
        let mut at = u32::from(first);
        while at < end {
            let count = (end - at).min(u32::from(self.limits.most(area).max(1))) as u16;
            match self.read(area, at as u16, count).await {
                Ok(()) => at += u32::from(count),
                Err(LinkError::Exception(Exception::ILLEGAL_VALUE)) if count > 1 => {
                    self.limits.lower(area, count)
                }
                Err(LinkError::Exception(
                    Exception::ILLEGAL_ADDRESS | Exception::ILLEGAL_VALUE,
                )) => {
                    return Ok(Outcome::Refused);
                }
                Err(error) if explore::ends_exploration(&error) => return Err(error),
                Err(LinkError::Timeout) if !self.answered => {
                    self.silent += 1;
                    if self.silent >= SILENT_START {
                        return Err(LinkError::Timeout);
                    }
                    return Ok(Outcome::Silent);
                }
                Err(error) if error.device_answered() => return Ok(Outcome::Refused),
                Err(_) => return Ok(Outcome::Silent),
            }
        }
        Ok(Outcome::Data)
    }

    async fn read(&mut self, area: Area, address: u16, count: u16) -> Result<(), LinkError> {
        let result =
            access::read(self.links, self.target, area, address, count, self.timeout).await;
        self.mapping.update(|report| report.requests += 1);
        if result.is_ok() || result.as_ref().is_err_and(LinkError::device_answered) {
            self.answered = true;
            self.silent = 0;
        }
        result.map(drop)
    }
}

/// The two halves of `first` to `last`, the first half taken first from a stack; none for one
/// address.
fn halves(first: u16, last: u16) -> Vec<(u16, u16)> {
    if first >= last {
        return Vec::new();
    }
    let middle = first + (last - first) / 2;
    vec![(middle + 1, last), (first, middle)]
}
