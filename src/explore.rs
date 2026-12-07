//! The register explorer (concept section 5.3): which addresses of an area exist, read in blocks
//! that are halved where the device refuses, and what each register could mean.

use std::time::Duration;

use serde::Serialize;

use crate::access::{self, Limits};
use crate::endpoint::Target;
use crate::link::LinkError;
use crate::links::Links;
use crate::protocol::{Area, Exception};
use crate::values::{self, DataType, WordOrder};

/// Most addresses one exploration covers, so a slow line is not busy for minutes.
pub const MOST_ADDRESSES: u32 = 2000;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Cell {
    pub address: u16,
    /// `None` where the device has nothing at this address or did not answer.
    pub value: Option<u16>,
    /// Why there is no value: `exception_02`, `timeout` … (`LinkError::code`).
    pub error: Option<String>,
}

#[derive(Debug, PartialEq)]
pub struct Explored {
    pub cells: Vec<Cell>,
    /// The exploration stopped early: the line or the gateway failed.
    pub stopped: Option<LinkError>,
}

/// Reads `count` addresses of `area` from `start`, learning the device's limits on the way.
pub async fn explore(
    links: &Links,
    target: &Target,
    area: Area,
    start: u16,
    count: u32,
    limits: &mut Limits,
    timeout: Duration,
) -> Explored {
    let end = (u32::from(start) + count.min(MOST_ADDRESSES)).min(0x1_0000);
    let mut cells = Vec::new();
    let mut at = u32::from(start);
    while at < end {
        // a hand-edited site file may hold a limit of 0
        let size = (end - at).min(u32::from(limits.most(area).max(1))) as u16;
        if let Err(error) = block(
            links, target, area, at as u16, size, limits, timeout, &mut cells,
        )
        .await
        {
            return Explored {
                cells,
                stopped: Some(error),
            };
        }
        at += u32::from(size);
    }
    Explored {
        cells,
        stopped: None,
    }
}

/// Reads again the `addresses` an exploration found with data (concept-bacnetio-sync-2.md, F.1):
/// consecutive addresses in blocks of at most what the device takes, never across an address
/// left out. Nothing is halved and nothing retried, so one round costs at most one timeout: the
/// first error that says the device is gone (no answer, line closed, gateway without path) ends
/// the round and marks the rest with it. A block refused for its size lowers `limits`, so the next
/// round asks for less.
pub async fn read_again(
    links: &Links,
    target: &Target,
    area: Area,
    addresses: &[u16],
    limits: &mut Limits,
    timeout: Duration,
) -> Explored {
    let blocks = runs(addresses, limits.most(area));
    let mut cells = Vec::new();
    let mut stopped = None;
    for (address, count) in blocks {
        if let Some(error) = &stopped {
            cells.extend(failed(address, count, error));
            continue;
        }
        match access::read(links, target, area, address, count, timeout).await {
            Ok(values) => cells.extend(addresses_of(address, count).zip(values).map(
                |(address, value)| Cell {
                    address,
                    value: Some(value),
                    error: None,
                },
            )),
            Err(error) => {
                if count > 1 && matches!(error, LinkError::Exception(Exception::ILLEGAL_VALUE)) {
                    limits.lower(area, count);
                }
                cells.extend(failed(address, count, &error));
                if error == LinkError::Timeout || ends_exploration(&error) {
                    stopped = Some(error);
                }
            }
        }
    }
    Explored { cells, stopped }
}

/// Runs of consecutive addresses, each at most `most` long, in address order.
fn runs(addresses: &[u16], most: u16) -> Vec<(u16, u16)> {
    let mut sorted = addresses.to_vec();
    sorted.sort_unstable();
    sorted.dedup();
    let most = most.max(1);
    let mut runs: Vec<(u16, u16)> = Vec::new();
    for address in sorted {
        match runs.last_mut() {
            Some((start, count))
                if u32::from(*start) + u32::from(*count) == u32::from(address) && *count < most =>
            {
                *count += 1
            }
            _ => runs.push((address, 1)),
        }
    }
    runs
}

fn failed(address: u16, count: u16, error: &LinkError) -> impl Iterator<Item = Cell> {
    let code = error.code();
    addresses_of(address, count).map(move |address| Cell {
        address,
        value: None,
        error: Some(code.clone()),
    })
}

/// Reads one block into `cells`, halving it where the device refuses. An error that ends the whole
/// exploration (line closed, gateway without path) comes back as `Err`.
#[allow(clippy::too_many_arguments)]
async fn block(
    links: &Links,
    target: &Target,
    area: Area,
    address: u16,
    count: u16,
    limits: &mut Limits,
    timeout: Duration,
    cells: &mut Vec<Cell>,
) -> Result<(), LinkError> {
    let mut pending = vec![(address, count)];
    while let Some((address, count)) = pending.pop() {
        match access::read(links, target, area, address, count, timeout).await {
            Ok(values) => cells.extend(addresses_of(address, count).zip(values).map(
                |(address, value)| Cell {
                    address,
                    value: Some(value),
                    error: None,
                },
            )),
            Err(error) if count > 1 && splits(&error) => {
                if !matches!(error, LinkError::Exception(Exception::ILLEGAL_ADDRESS)) {
                    limits.lower(area, count);
                }
                let first = count / 2;
                // the stack takes the second half last, so cells stay in address order
                pending.push((address + first, count - first));
                pending.push((address, first));
            }
            Err(error) if ends_exploration(&error) => return Err(error),
            Err(error) => cells.extend(addresses_of(address, count).map(|address| Cell {
                address,
                value: None,
                error: Some(error.code()),
            })),
        }
    }
    Ok(())
}

/// The addresses of a block. Counted from its first one: a block may end at 65535, and the address
/// after that does not exist.
fn addresses_of(address: u16, count: u16) -> impl Iterator<Item = u16> {
    (0..count).map(move |offset| address + offset)
}

/// A smaller block may succeed: a gap in the map, too many items, or silence instead of refusal.
fn splits(error: &LinkError) -> bool {
    matches!(
        error,
        LinkError::Exception(Exception::ILLEGAL_ADDRESS | Exception::ILLEGAL_VALUE)
            | LinkError::Timeout
            | LinkError::Damaged { .. }
            | LinkError::Crc
    )
}

pub(crate) fn ends_exploration(error: &LinkError) -> bool {
    error.drops_connection()
        || matches!(error, LinkError::Exception(exception) if exception.from_gateway())
        || matches!(error, LinkError::Exception(Exception::ILLEGAL_FUNCTION))
}

/// One register and what it could mean, with the next one for 32-bit readings.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Row {
    pub address: u16,
    pub value: Option<u16>,
    pub error: Option<String>,
    pub hex: Option<String>,
    pub signed: Option<i16>,
    /// Two characters, where both are printable.
    pub text: Option<String>,
    /// This register and the next as u32, s32 and float32, in each word order.
    pub pairs: Vec<PairReading>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct PairReading {
    pub order: WordOrder,
    pub u32: u32,
    pub s32: i32,
    pub float: String,
    pub plausible: bool,
}

/// The readings of every cell, and the word order that makes floats plausible, where one does.
/// A coil or discrete input is on or off: it has no hex, text or 32-bit readings.
pub fn interpret(cells: &[Cell], area: Area) -> (Vec<Row>, Option<WordOrder>) {
    if area.is_bits() {
        return (cells.iter().map(bit).collect(), None);
    }
    let rows: Vec<Row> = cells
        .iter()
        .enumerate()
        .map(|(index, cell)| {
            let next = cells
                .get(index + 1)
                .filter(|next| u32::from(next.address) == u32::from(cell.address) + 1)
                .and_then(|next| next.value);
            row(cell, next)
        })
        .collect();
    let pairs: Vec<[u16; 2]> = cells
        .windows(2)
        .step_by(2)
        .filter_map(|pair| Some([pair[0].value?, pair[1].value?]))
        .collect();
    let order = values::likely_order(&pairs).map(|(order, _)| order);
    (rows, order)
}

fn bit(cell: &Cell) -> Row {
    Row {
        address: cell.address,
        value: cell.value,
        error: cell.error.clone(),
        hex: None,
        signed: None,
        text: None,
        pairs: Vec::new(),
    }
}

fn row(cell: &Cell, next: Option<u16>) -> Row {
    let Some(value) = cell.value else {
        return Row {
            address: cell.address,
            value: None,
            error: cell.error.clone(),
            hex: None,
            signed: None,
            text: None,
            pairs: Vec::new(),
        };
    };
    let [high, low] = value.to_be_bytes();
    let printable = |byte: u8| byte.is_ascii_graphic() || byte == b' ';
    let pairs = next
        .map(|next| {
            WordOrder::ALL
                .into_iter()
                .map(|order| {
                    let registers = [value, next];
                    let number = |kind| values::decode(&registers, kind, order);
                    let float = number(DataType::F32).as_f64().unwrap_or(f64::NAN);
                    PairReading {
                        order,
                        u32: number(DataType::U32).as_f64().unwrap_or_default() as u32,
                        s32: number(DataType::S32).as_f64().unwrap_or_default() as i32,
                        float: values::number_text(float),
                        plausible: values::plausible(float),
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    Row {
        address: cell.address,
        value: Some(value),
        error: None,
        hex: Some(format!("{value:04X}")),
        signed: Some(value as i16),
        text: (printable(high) && printable(low))
            .then(|| String::from_utf8_lossy(&[high, low]).into_owned()),
        pairs,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cell(address: u16, value: Option<u16>) -> Cell {
        Cell {
            address,
            value,
            error: value.is_none().then(|| "exception_02".into()),
        }
    }

    #[test]
    fn read_again_in_runs_never_across_a_gap_nor_above_the_limit() {
        assert_eq!(
            runs(&[103, 0, 1, 2, 3, 100, 101, 102, 2], 3),
            [(0, 3), (3, 1), (100, 3), (103, 1)]
        );
        assert_eq!(runs(&[65534, 65535], 125), [(65534, 2)]);
        assert!(runs(&[], 125).is_empty());
    }

    #[test]
    fn a_register_reads_as_number_hex_and_text() {
        let (rows, _) = interpret(
            &[cell(0, Some(0x4142)), cell(1, Some(0xFFFF))],
            Area::HoldingRegister,
        );
        assert_eq!(rows[0].hex.as_deref(), Some("4142"));
        assert_eq!(rows[0].text.as_deref(), Some("AB"));
        assert_eq!(rows[1].signed, Some(-1));
        assert_eq!(rows[1].pairs.len(), 0, "no next register, no pair");
        assert_eq!(rows[0].pairs.len(), 4);
    }

    #[test]
    fn a_missing_neighbour_gives_no_pair() {
        let (rows, _) = interpret(&[cell(0, Some(1)), cell(1, None)], Area::InputRegister);
        assert!(rows[0].pairs.is_empty());
        assert_eq!(rows[1].error.as_deref(), Some("exception_02"));
    }

    #[test]
    fn swapped_floats_suggest_cdab() {
        let mut cells = Vec::new();
        for (index, value) in [63.2f32, 41.0, 1234.5, 0.85].into_iter().enumerate() {
            let bits = value.to_bits();
            let address = index as u16 * 2;
            cells.push(cell(address, Some((bits & 0xFFFF) as u16)));
            cells.push(cell(address + 1, Some((bits >> 16) as u16)));
        }
        let (_, order) = interpret(&cells, Area::HoldingRegister);
        assert_eq!(order, Some(WordOrder::Cdab));
    }

    #[test]
    fn a_bit_is_on_or_off_without_word_readings() {
        let (rows, order) = interpret(
            &[cell(0, Some(1)), cell(1, Some(0)), cell(2, None)],
            Area::Coil,
        );
        assert_eq!(order, None);
        assert_eq!(rows[0].value, Some(1));
        assert_eq!(rows[2].error.as_deref(), Some("exception_02"));
        assert!(
            rows.iter()
                .all(|row| row.hex.is_none() && row.pairs.is_empty())
        );
    }
}
