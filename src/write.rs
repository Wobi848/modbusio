//! Writing to a device (concept section 7). Modbus has no priorities and no release, so every
//! write reads the old value first and logs it, reads back afterwards, and can be undone by
//! writing the old value again. *Changed by you* is derived from the log, not kept apart.

use std::collections::HashMap;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::access::{self, Limits};
use crate::endpoint::Target;
use crate::link::LinkError;
use crate::links::Links;
use crate::protocol::{Area, Exception};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Entry {
    /// Unique and rising from 1: the number the user names to put a write back.
    pub id: u64,
    /// Seconds since 1970-01-01 UTC.
    pub time: u64,
    /// The device's key (`tcp:10.0.0.5:502/1`).
    pub device: String,
    /// The point's name, where the write came from a profile.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub point: Option<String>,
    pub area: Area,
    pub address: u16,
    /// What the device held before, as read; `None` when the write was refused before sending.
    pub before: Option<Vec<u16>>,
    pub written: Vec<u16>,
    /// What the device held after, as read back.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<Vec<u16>>,
    /// The new value in words (`25 Hz`), and the old one where known.
    #[serde(default)]
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before_text: Option<String>,
    /// This write put back the old value of that entry.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub restores: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// Logged with the old value before the write was sent, not completed yet: a line left so
    /// in the file means modbusio stopped while the write was under way.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub pending: bool,
    /// Left pending by a modbusio that stopped while sending, and not readable since, or only
    /// acknowledged by the device (exception 05) without the value held when read back: whether
    /// the device took the write is not known. It stands, so that the old value can be put back.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub uncertain: bool,
    /// Who asked for the write: `ai` when an AI program asked and the user allowed it
    /// (docs/concept-ai.md); none for the user's own writes and old lines.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<String>,
    /// The AI's reason for the write in its own words, not checked by modbusio.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// The set of points changed at once this write was part of (docs/concept-change-many.md):
    /// the time the set started, in milliseconds; none for writes of their own and old lines.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<u64>,
}

impl Entry {
    pub fn succeeded(&self) -> bool {
        self.error.is_none() && !self.pending
    }

    /// The device confirmed but holds another value than written.
    pub fn kept_other(&self) -> bool {
        self.succeeded()
            && self
                .after
                .as_ref()
                .is_some_and(|after| *after != self.written)
    }

    fn place(&self) -> (String, Area, u16) {
        (self.device.clone(), self.area, self.address)
    }

    /// `later` is the completed line of this pending one: the same number for the same write. The
    /// command line and the server can give the same number to writes of their own.
    pub fn completed_by(&self, later: &Entry) -> bool {
        self.pending && !later.pending && self.same_write(later)
    }

    /// Lines of the same write, pending or completed.
    fn same_write(&self, other: &Entry) -> bool {
        self.id == other.id
            && self.time == other.time
            && self.place() == other.place()
            && self.written == other.written
    }
}

/// Why nothing is written to unit 0.
pub const BROADCAST: &str =
    "unit 0 is the broadcast: every device on the line would take the write";

/// What one write did on the device.
#[derive(Debug, PartialEq)]
pub struct Outcome {
    pub before: Option<Vec<u16>>,
    pub after: Option<Vec<u16>>,
    pub error: Option<LinkError>,
    /// The device answered exception 05 (acknowledge) and did not hold the values yet when read
    /// back: it may take them later.
    pub acknowledged: bool,
}

/// Reads the old value, writes `values` at `address` of `area`, reads back. Refuses to write when
/// the old value cannot be read: without it, nothing could be put back.
pub async fn write(
    links: &Links,
    target: &Target,
    area: Area,
    address: u16,
    values: &[u16],
    limits: &mut Limits,
    timeout: Duration,
) -> Outcome {
    let count = values.len() as u16;
    match read_old(links, target, area, address, count, timeout).await {
        Ok(before) => {
            send(
                links, target, area, address, values, before, limits, timeout,
            )
            .await
        }
        Err(error) => Outcome {
            before: None,
            after: None,
            error: Some(error),
            acknowledged: false,
        },
    }
}

/// The values a write would replace, read before anything is sent; nothing is read from unit 0.
pub async fn read_old(
    links: &Links,
    target: &Target,
    area: Area,
    address: u16,
    count: u16,
    timeout: Duration,
) -> Result<Vec<u16>, LinkError> {
    if target.unit == 0 {
        // unit 0 is the broadcast: every device on the line would take the write, none answers
        return Err(LinkError::NotSent(BROADCAST.into()));
    }
    access::read(links, target, area, address, count, timeout).await
}

/// Writes `values` over `before`, read just now, and reads back.
#[allow(clippy::too_many_arguments)]
async fn send(
    links: &Links,
    target: &Target,
    area: Area,
    address: u16,
    values: &[u16],
    before: Vec<u16>,
    limits: &mut Limits,
    timeout: Duration,
) -> Outcome {
    let count = values.len() as u16;
    if let Err(error) = access::write(links, target, area, address, values, limits, timeout).await {
        // only an exception is a refusal: without any answer the device may hold the new value.
        // Exception 05 (acknowledge) is none: the device took the write and works on it
        let after = match error {
            LinkError::Exception(exception) if exception != Exception::ACKNOWLEDGE => None,
            _ => access::read(links, target, area, address, count, timeout)
                .await
                .ok(),
        };
        let taken = before != values && after.as_deref() == Some(values);
        let acknowledged = !taken
            && matches!(error, LinkError::Exception(exception) if exception == Exception::ACKNOWLEDGE);
        return Outcome {
            before: Some(before),
            after,
            error: (!taken && !acknowledged).then_some(error),
            acknowledged,
        };
    }
    let after = access::read(links, target, area, address, count, timeout)
        .await
        .ok();
    Outcome {
        before: Some(before),
        after,
        error: None,
        acknowledged: false,
    }
}

/// A write as the user asked for it, before it is done.
pub struct Planned {
    pub target: Target,
    pub point: Option<String>,
    pub area: Area,
    pub address: u16,
    pub values: Vec<u16>,
    /// The new value in words.
    pub text: String,
    pub restores: Option<u64>,
    /// Asked for by an AI program, with its reason (docs/concept-ai.md).
    pub ai_reason: Option<String>,
    /// The set of points changed at once it belongs to ([`Entry::group`]).
    pub group: Option<u64>,
}

/// The mark of a write an AI program asked for, in [`Entry::by`].
pub const BY_AI: &str = "ai";

/// Does `planned` and logs it, refused or not: in `journal`, and in the file at `path` where
/// there is a data folder. `describe` puts the old registers in words.
#[allow(clippy::too_many_arguments)]
pub async fn journaled(
    links: &Links,
    planned: Planned,
    limits: &mut Limits,
    timeout: Duration,
    journal: &std::sync::Mutex<Journal>,
    path: Option<&std::path::Path>,
    describe: impl Fn(&[u16]) -> String,
    now: std::time::SystemTime,
) -> Result<Entry, String> {
    let mut entries = journaled_many(
        links,
        vec![planned],
        limits,
        timeout,
        journal,
        path,
        describe,
        |_| Ok(()),
        now,
    )
    .await?;
    Ok(entries.remove(0))
}

/// Does `plans`, next to one another in one area of one device and in this order, as one request
/// (15 or 16 for more than one item), and logs each as an entry of its own: each can be put back
/// alone. The old values of all are read in one request and logged, marked pending, before
/// anything is sent; without them nothing is written. `go_on` is asked with the old values just
/// before the write: a refusal is logged as the entries' error and nothing is sent.
#[allow(clippy::too_many_arguments)]
pub async fn journaled_many(
    links: &Links,
    plans: Vec<Planned>,
    limits: &mut Limits,
    timeout: Duration,
    journal: &std::sync::Mutex<Journal>,
    path: Option<&std::path::Path>,
    describe: impl Fn(&[u16]) -> String,
    go_on: impl FnOnce(&[u16]) -> Result<(), String>,
    now: std::time::SystemTime,
) -> Result<Vec<Entry>, String> {
    let Some(first) = plans.first() else {
        return Ok(Vec::new());
    };
    let (target, area, address) = (first.target.clone(), first.area, first.address);
    let values: Vec<u16> = plans
        .iter()
        .flat_map(|planned| planned.values.iter().copied())
        .collect();
    let time = now
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let read = read_old(links, &target, area, address, values.len() as u16, timeout).await;
    let mut entries = entries_of(plans, read.as_ref().ok(), &describe, time);
    let before = match read.map_err(|error| error.to_string()).and_then(|before| {
        go_on(&before)?;
        Ok(before)
    }) {
        Ok(before) => before,
        Err(error) => {
            for entry in &mut entries {
                entry.error = Some(error.clone());
            }
            log_new(journal, path, &mut entries)
                .map_err(|error| format!("the log file could not be saved: {error}"))?;
            return Ok(entries);
        }
    };
    for entry in &mut entries {
        entry.pending = true;
    }
    log_new(journal, path, &mut entries)
        .map_err(|error| format!("nothing written: the log file could not be saved: {error}"))?;
    let outcome = send(
        links, &target, area, address, &values, before, limits, timeout,
    )
    .await;
    complete(&mut entries, &outcome);
    log_done(journal, path, &entries)
        .map_err(|error| format!("done, but the log file could not be saved: {error}"))?;
    Ok(entries)
}

/// The entries of `plans`, each with its part of the old registers, numbered when logged.
fn entries_of(
    plans: Vec<Planned>,
    before: Option<&Vec<u16>>,
    describe: impl Fn(&[u16]) -> String,
    time: u64,
) -> Vec<Entry> {
    let mut offset = 0;
    plans
        .into_iter()
        .map(|planned| {
            let span = offset..offset + planned.values.len();
            offset = span.end;
            let before = before
                .and_then(|before| before.get(span))
                .map(<[u16]>::to_vec);
            Entry {
                id: 0,
                time,
                device: planned.target.key(),
                point: planned.point,
                area: planned.area,
                address: planned.address,
                before_text: before.as_deref().map(&describe),
                before,
                written: planned.values,
                after: None,
                text: planned.text,
                restores: planned.restores,
                error: None,
                pending: false,
                uncertain: false,
                by: planned.ai_reason.as_ref().map(|_| BY_AI.to_string()),
                reason: planned.ai_reason,
                group: planned.group,
            }
        })
        .collect()
}

/// What the write did, for each entry. Where the request failed without an exception, an entry
/// whose registers read back other than before was taken (at least in part): it stands and can be
/// put back, though the request as a whole failed.
fn complete(entries: &mut [Entry], outcome: &Outcome) {
    let mut offset = 0;
    for entry in entries {
        let span = offset..offset + entry.written.len();
        offset = span.end;
        entry.after = outcome
            .after
            .as_ref()
            .and_then(|after| after.get(span))
            .map(<[u16]>::to_vec);
        let changed = entry.after.is_some() && entry.after != entry.before;
        entry.error = match &outcome.error {
            Some(error) if !changed => Some(error.to_string()),
            _ => None,
        };
        // acknowledged, not taken yet: maybe written, so it stands and can be put back
        entry.uncertain = outcome.acknowledged && !changed;
        entry.pending = false;
    }
}

/// Why a write left pending by a modbusio that stopped counts as not taken.
pub const STOPPED_NOT_TAKEN: &str =
    "modbusio stopped while the write was under way; the device holds the old value";

/// Settles the writes a modbusio that stopped while sending left pending in the log (a crash, the
/// window closed): each is read back. One that cannot be read counts as maybe written: it stands,
/// marked uncertain, so that its old value can be put back. A second modbusio sending on the same
/// data folder at that moment would have its write settled here too; only its log line is
/// affected, never the device.
pub async fn settle_left_over(
    links: &Links,
    journal: &std::sync::Mutex<Journal>,
    path: Option<&std::path::Path>,
    timeout: Duration,
) -> std::io::Result<()> {
    let left: Vec<Entry> = up_to_date(journal, path)
        .entries
        .iter()
        .filter(|entry| entry.pending)
        .cloned()
        .collect();
    let mut settled = Vec::new();
    for mut entry in left {
        let held = match Target::parse_key(&entry.device) {
            Ok(target) => {
                let count = entry.written.len() as u16;
                access::read(links, &target, entry.area, entry.address, count, timeout)
                    .await
                    .ok()
            }
            Err(_) => None,
        };
        settle(&mut entry, held);
        settled.push(entry);
    }
    if settled.is_empty() {
        return Ok(());
    }
    log_done(journal, path, &settled)
}

/// A pending write settled by what the device holds now, where it could be read.
fn settle(entry: &mut Entry, held: Option<Vec<u16>>) {
    entry.pending = false;
    let Some(held) = held else {
        entry.uncertain = true;
        return;
    };
    if entry.before.as_ref() == Some(&held) && held != entry.written {
        entry.error = Some(STOPPED_NOT_TAKEN.into());
    }
    entry.after = Some(held);
}

/// Numbers `entries` and logs them: in the file at `path` first, so that a log that cannot be
/// saved leaves the journal as it was.
fn log_new(
    journal: &std::sync::Mutex<Journal>,
    path: Option<&std::path::Path>,
    entries: &mut [Entry],
) -> std::io::Result<()> {
    let mut journal = up_to_date(journal, path);
    let first = journal.next_id();
    for (id, entry) in (first..).zip(entries.iter_mut()) {
        entry.id = id;
    }
    append(path, entries)?;
    journal.entries.extend(entries.iter().cloned());
    Ok(())
}

/// Logs the completed `entries` over their pending lines; the file keeps both, the later counts.
fn log_done(
    journal: &std::sync::Mutex<Journal>,
    path: Option<&std::path::Path>,
    entries: &[Entry],
) -> std::io::Result<()> {
    let mut journal = up_to_date(journal, path);
    for entry in entries {
        if let Some(known) = journal
            .entries
            .iter_mut()
            .find(|known| known.completed_by(entry))
        {
            *known = entry.clone();
        }
    }
    append(path, entries)
}

fn append(path: Option<&std::path::Path>, entries: &[Entry]) -> std::io::Result<()> {
    let Some(path) = path else {
        return Ok(());
    };
    entries
        .iter()
        .try_for_each(|entry| crate::storage::append_entry(path, entry))
}

/// The log of every write, in the order written.
#[derive(Default)]
pub struct Journal {
    pub entries: Vec<Entry>,
}

/// The journal with what the log file at `path` holds beyond it: the command line beside a
/// running server writes into the same data folder, and a number must not be given twice.
pub fn up_to_date<'journal>(
    journal: &'journal std::sync::Mutex<Journal>,
    path: Option<&std::path::Path>,
) -> std::sync::MutexGuard<'journal, Journal> {
    let mut journal = journal.lock().expect("journal lock");
    // a file that cannot be read leaves the log as it is known; saving to it says what is wrong
    if let Some((stored, _)) = path.and_then(|path| crate::storage::load_entries(path).ok()) {
        journal.take_up(stored);
    }
    journal
}

impl Journal {
    /// Adds the entries of `stored` this journal does not hold yet, and takes the completed
    /// state of those it holds as pending.
    fn take_up(&mut self, stored: Vec<Entry>) {
        // the log is read on every access to it: a lookup by number keeps that linear
        let mut by_id: std::collections::HashMap<u64, Vec<usize>> =
            std::collections::HashMap::new();
        for (index, known) in self.entries.iter().enumerate() {
            by_id.entry(known.id).or_default().push(index);
        }
        for entry in stored {
            let found = by_id.get(&entry.id).and_then(|indexes| {
                indexes
                    .iter()
                    .copied()
                    .find(|&index| self.entries[index].same_write(&entry))
            });
            match found {
                Some(index) if self.entries[index].completed_by(&entry) => {
                    self.entries[index] = entry
                }
                Some(_) => {}
                None => self.entries.push(entry),
            }
        }
    }

    /// The number after the highest one in the log.
    pub fn next_id(&self) -> u64 {
        self.entries.iter().map(|entry| entry.id).max().unwrap_or(0) + 1
    }

    pub fn find(&self, id: u64) -> Option<&Entry> {
        self.entries.iter().find(|entry| entry.id == id)
    }

    /// Writes still standing: per place the last successful write, unless it put the old value
    /// back, by restoring or by writing it once more. Oldest first.
    pub fn changed(&self) -> Vec<&Entry> {
        let mut last: HashMap<(String, Area, u16), &Entry> = HashMap::new();
        for entry in self.entries.iter().filter(|entry| entry.succeeded()) {
            last.insert(entry.place(), entry);
        }
        let mut standing: Vec<&Entry> = last
            .into_values()
            .filter(|entry| entry.restores.is_none())
            .filter(|entry| self.original(entry).as_ref() != Some(&entry.written))
            .collect();
        standing.sort_by_key(|entry| entry.id);
        standing
    }

    /// The standing writes `chosen` in the order to put them back: the run begun last first, as
    /// an undo. A run begun earlier holds the older value of a register written over by several,
    /// so it has to be written last (a u32 at 2–3, a u16 at 3, the u32 again: 3 ends as before
    /// the first).
    pub fn restore_order<'journal>(
        &'journal self,
        mut chosen: Vec<&'journal Entry>,
    ) -> Vec<&'journal Entry> {
        chosen.sort_by_cached_key(|entry| std::cmp::Reverse(self.first_of_run(entry).id));
        chosen
    }

    /// The first write of the run that led to `entry`: what the device held before it is what
    /// putting back restores, so restoring after two writes gives the value before the first.
    fn first_of_run<'journal>(&'journal self, entry: &'journal Entry) -> &'journal Entry {
        let place = entry.place();
        self.entries
            .iter()
            .rev()
            .filter(|earlier| {
                earlier.id < entry.id && earlier.succeeded() && earlier.place() == place
            })
            .take_while(|earlier| earlier.restores.is_none())
            .last()
            .unwrap_or(entry)
    }

    /// The value to put back for a standing write.
    pub fn original(&self, entry: &Entry) -> Option<Vec<u16>> {
        self.first_of_run(entry).before.clone()
    }

    /// The write that puts back the standing write `entry`, with the old value and its words
    /// from the same log entry. `None` where the old value is not known.
    pub fn restoring(&self, entry: &Entry) -> Result<Option<Planned>, String> {
        let first = self.first_of_run(entry);
        let Some(original) = first.before.clone() else {
            return Ok(None);
        };
        Ok(Some(Planned {
            target: Target::parse_key(&entry.device)?,
            point: entry.point.clone(),
            area: entry.area,
            address: entry.address,
            text: first.before_text.clone().unwrap_or_else(|| {
                let registers: Vec<String> = original.iter().map(u16::to_string).collect();
                registers.join(" ")
            }),
            values: original,
            restores: Some(entry.id),
            ai_reason: None,
            group: None,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: u64, before: u16, written: u16, restores: Option<u64>) -> Entry {
        Entry {
            id,
            time: id,
            device: "tcp:10.0.0.5:502/2".into(),
            point: None,
            area: Area::HoldingRegister,
            address: 1,
            before: Some(vec![before]),
            written: vec![written],
            after: Some(vec![written]),
            text: written.to_string(),
            before_text: None,
            restores,
            error: None,
            pending: false,
            uncertain: false,
            by: None,
            reason: None,
            group: None,
        }
    }

    #[test]
    fn a_write_stands_until_restored() {
        let mut journal = Journal::default();
        journal.entries.push(entry(1, 2500, 3000, None));
        assert_eq!(journal.changed().len(), 1);
        journal.entries.push(entry(2, 3000, 2500, Some(1)));
        assert!(journal.changed().is_empty());
    }

    #[test]
    fn restoring_after_two_writes_gives_the_first_old_value() {
        let mut journal = Journal::default();
        journal.entries.push(entry(1, 2500, 3000, None));
        journal.entries.push(entry(2, 3000, 3500, None));
        let standing = journal.changed();
        assert_eq!(standing.len(), 1);
        assert_eq!(journal.original(standing[0]), Some(vec![2500]));
    }

    #[test]
    fn putting_back_names_the_value_it_writes() {
        let mut journal = Journal::default();
        let mut first = entry(1, 2500, 3000, None);
        first.before_text = Some("25 Hz".into());
        let mut second = entry(2, 3000, 3500, None);
        second.before_text = Some("30 Hz".into());
        journal.entries.extend([first, second]);
        let standing = journal.changed()[0];
        let planned = journal
            .restoring(standing)
            .expect("a device key")
            .expect("the old value");
        assert_eq!((planned.values, planned.text), (vec![2500], "25 Hz".into()));
        assert_eq!(planned.restores, Some(2));
    }

    #[test]
    fn a_value_written_back_by_hand_stands_for_nothing() {
        let mut journal = Journal::default();
        journal.entries.push(entry(1, 2500, 3000, None));
        journal.entries.push(entry(2, 3000, 2500, None));
        assert!(journal.changed().is_empty());
        // a new run after it starts from the value the device holds then
        journal.entries.push(entry(3, 2500, 4000, None));
        let standing = journal.changed();
        assert_eq!(standing.len(), 1);
        assert_eq!(journal.original(standing[0]), Some(vec![2500]));
    }

    #[test]
    fn a_failed_write_changes_nothing_and_writing_the_same_value_stands_for_nothing() {
        let mut journal = Journal::default();
        let mut failed = entry(1, 2500, 3000, None);
        failed.error = Some("exception_03".into());
        journal.entries.push(failed);
        journal.entries.push(entry(2, 2500, 2500, None));
        assert!(journal.changed().is_empty());
    }

    #[tokio::test]
    async fn nothing_is_sent_to_unit_0() {
        let links = Links::default();
        let target = Target {
            endpoint: "tcp:127.0.0.1:9".parse().expect("endpoint"),
            unit: 0,
        };
        let outcome = write(
            &links,
            &target,
            Area::HoldingRegister,
            0,
            &[1],
            &mut Limits::default(),
            Duration::from_millis(10),
        )
        .await;
        assert_eq!(outcome.error, Some(LinkError::NotSent(BROADCAST.into())));
        assert_eq!(outcome.before, None);
    }

    #[test]
    fn numbers_rise_from_one() {
        let mut journal = Journal::default();
        assert_eq!(journal.next_id(), 1);
        journal.entries.push(entry(7, 0, 1, None));
        assert_eq!(journal.next_id(), 8);
    }

    #[test]
    fn putting_all_back_after_overlapping_writes_leaves_the_values_before_the_first() {
        let at = |id: u64, address: u16, before: Vec<u16>, written: Vec<u16>| Entry {
            address,
            before: Some(before),
            after: Some(written.clone()),
            written,
            ..entry(id, 0, 0, None)
        };
        let mut journal = Journal::default();
        // a u32 at 2–3, a u16 at 3, the u32 again
        journal.entries.push(at(1, 2, vec![10, 11], vec![20, 21]));
        journal.entries.push(at(2, 3, vec![21], vec![31]));
        journal.entries.push(at(3, 2, vec![20, 31], vec![40, 41]));
        let mut held = [0, 0, 40, 41];
        for standing in journal.restore_order(journal.changed()) {
            let planned = journal.restoring(standing).expect("a key").expect("known");
            let start = usize::from(planned.address);
            held[start..start + planned.values.len()].copy_from_slice(&planned.values);
        }
        assert_eq!(held[2..], [10, 11]);
    }

    #[test]
    fn a_pending_write_does_not_stand_and_takes_its_completed_state_from_the_file() {
        let mut journal = Journal::default();
        let mut pending = entry(1, 2500, 3000, None);
        pending.pending = true;
        pending.after = None;
        journal.entries.push(pending);
        assert!(journal.changed().is_empty());
        journal.take_up(vec![entry(1, 2500, 3000, None)]);
        assert_eq!(journal.changed().len(), 1);
    }

    #[test]
    fn a_write_only_acknowledged_stands_as_maybe_written() {
        let mut entries = [Entry {
            pending: true,
            after: None,
            ..entry(1, 2500, 3000, None)
        }];
        // exception 05, and the device still held the old value when read back
        let acknowledged = Outcome {
            before: Some(vec![2500]),
            after: Some(vec![2500]),
            error: None,
            acknowledged: true,
        };
        complete(&mut entries, &acknowledged);
        assert!(entries[0].uncertain && entries[0].succeeded());
        let mut journal = Journal::default();
        journal.entries.extend(entries);
        assert_eq!(journal.changed().len(), 1, "it can be put back");
        // read back with the new value: written, nothing uncertain
        let mut taken = [Entry {
            pending: true,
            ..entry(2, 2500, 3000, None)
        }];
        complete(
            &mut taken,
            &Outcome {
                after: Some(vec![3000]),
                ..acknowledged
            },
        );
        assert!(!taken[0].uncertain && taken[0].succeeded());
    }

    #[test]
    fn a_write_left_pending_is_settled_by_what_the_device_holds() {
        let pending = || Entry {
            pending: true,
            after: None,
            ..entry(1, 2500, 3000, None)
        };
        let mut taken = pending();
        settle(&mut taken, Some(vec![3000]));
        assert!(taken.succeeded() && !taken.uncertain);
        let mut not_taken = pending();
        settle(&mut not_taken, Some(vec![2500]));
        assert_eq!(not_taken.error.as_deref(), Some(STOPPED_NOT_TAKEN));
        // not readable: maybe written, so it stands and its old value can be put back
        let mut unknown = pending();
        settle(&mut unknown, None);
        assert!(unknown.uncertain && unknown.succeeded());
        let mut journal = Journal::default();
        journal.entries.push(unknown);
        let standing = journal.changed();
        assert_eq!(standing.len(), 1);
        let planned = journal
            .restoring(standing[0])
            .expect("a key")
            .expect("known");
        assert_eq!(planned.values, [2500]);
    }

    #[test]
    fn a_device_holding_another_value_than_written_is_seen() {
        let mut kept = entry(1, 2500, 3000, None);
        kept.after = Some(vec![2500]);
        assert!(kept.kept_other());
    }
}
