//! Writing against a device that behaves badly: the log says what the device holds, not what
//! modbusio hoped for.

mod common;

use std::net::SocketAddr;
use std::sync::Arc;
use std::sync::atomic::{AtomicU16, Ordering};
use std::time::Duration;

use modbusio::access::Limits;
use modbusio::endpoint::Endpoint;
use modbusio::link::LinkError;
use modbusio::protocol::Area;
use modbusio::storage;
use modbusio::write::{Journal, Planned, journaled_many, write};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// A TCP device with one holding register, answering reads. It takes a write (16) of
/// `taken_silently` without confirming it and stays silent for any other.
async fn device_confirming_no_write(register: Arc<AtomicU16>, taken_silently: u16) -> SocketAddr {
    let (listener, address) = common::listener().await;
    tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.expect("the master");
        let mut request = [0u8; 260];
        while let Ok(length @ 1..) = stream.read(&mut request).await {
            let request = &request[..length];
            if request[7] == 0x03 {
                let mut answer = request[..4].to_vec();
                answer.extend([0, 5, request[6], 0x03, 2]);
                answer.extend(register.load(Ordering::SeqCst).to_be_bytes());
                stream.write_all(&answer).await.expect("the answer");
                continue;
            }
            let value = u16::from_be_bytes([request[13], request[14]]);
            if value == taken_silently {
                register.store(value, Ordering::SeqCst);
            }
        }
    });
    address
}

#[tokio::test]
async fn a_write_without_confirmation_is_read_back() {
    let register = Arc::new(AtomicU16::new(2500));
    let address = device_confirming_no_write(register.clone(), 3000).await;
    let links = common::links();
    let target = common::target(Endpoint::Tcp(address), 1);
    let wait = Duration::from_millis(150);
    let area = Area::HoldingRegister;
    let mut limits = Limits::default();

    // the device took the value and the confirmation was lost: the write stands
    let taken = write(&links, &target, area, 0, &[3000], &mut limits, wait).await;
    assert_eq!(taken.before, Some(vec![2500]));
    assert_eq!(taken.after, Some(vec![3000]));
    assert_eq!(taken.error, None);

    // the device did not take it: the write failed, and the log shows what the device holds
    let lost = write(&links, &target, area, 0, &[4000], &mut limits, wait).await;
    assert_eq!(lost.before, Some(vec![3000]));
    assert_eq!(lost.after, Some(vec![3000]));
    assert_eq!(lost.error, Some(LinkError::Timeout));

    // writing the value the device holds already proves nothing without a confirmation
    let same = write(&links, &target, area, 0, &[3000], &mut limits, wait).await;
    assert_eq!(same.error, Some(LinkError::Timeout));
    assert_eq!(register.load(Ordering::SeqCst), 3000);
}

/// A TCP device with holding registers from 0, answering reads (3). Of a write of several (16) it
/// takes the first value only and stays silent, as a unit cut off in the middle; before that it
/// notes what the log file at `journal` holds.
async fn device_taking_part_of_a_write(
    registers: Arc<std::sync::Mutex<Vec<u16>>>,
    journal: std::path::PathBuf,
    logged_when_sent: Arc<std::sync::Mutex<Option<Vec<modbusio::write::Entry>>>>,
) -> SocketAddr {
    let (listener, address) = common::listener().await;
    tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.expect("the master");
        let mut request = [0u8; 260];
        while let Ok(length @ 1..) = stream.read(&mut request).await {
            let request = &request[..length];
            let start = usize::from(u16::from_be_bytes([request[8], request[9]]));
            let count = usize::from(u16::from_be_bytes([request[10], request[11]]));
            if request[7] == 0x03 {
                let held = registers.lock().expect("registers")[start..start + count].to_vec();
                let mut answer = request[..4].to_vec();
                answer.extend(u16::try_from(3 + 2 * count).expect("short").to_be_bytes());
                answer.extend([request[6], 0x03, u8::try_from(2 * count).expect("short")]);
                answer.extend(held.iter().flat_map(|value| value.to_be_bytes()));
                stream.write_all(&answer).await.expect("the answer");
                continue;
            }
            *logged_when_sent.lock().expect("noted") = storage::load_entries(&journal)
                .ok()
                .map(|(entries, _)| entries);
            registers.lock().expect("registers")[start] =
                u16::from_be_bytes([request[13], request[14]]);
        }
    });
    address
}

#[tokio::test]
async fn the_old_values_are_logged_before_sending_and_a_part_taken_stands() {
    let folder = std::env::temp_dir().join(format!("modbusio-write-part-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&folder);
    let path = folder.join(storage::JOURNAL);
    let registers = Arc::new(std::sync::Mutex::new(vec![10, 11, 12]));
    let logged_when_sent = Arc::new(std::sync::Mutex::new(None));
    let address =
        device_taking_part_of_a_write(registers.clone(), path.clone(), logged_when_sent.clone())
            .await;
    let links = common::links();
    let target = common::target(Endpoint::Tcp(address), 1);
    let plans = (0..3)
        .map(|index| Planned {
            target: target.clone(),
            point: None,
            area: Area::HoldingRegister,
            address: index,
            values: vec![20 + index],
            text: (20 + index).to_string(),
            restores: None,
            ai_reason: None,
            group: None,
        })
        .collect();
    let journal = std::sync::Mutex::new(Journal::default());
    let entries = journaled_many(
        &links,
        plans,
        &mut Limits::default(),
        Duration::from_millis(150),
        &journal,
        Some(&path),
        |registers| format!("{registers:?}"),
        |_| Ok(()),
        std::time::SystemTime::now(),
    )
    .await
    .expect("logged");

    // when the write went out, the log held each address with its old value, pending
    let logged = logged_when_sent
        .lock()
        .expect("noted")
        .clone()
        .expect("a log file");
    let logged: Vec<(u16, Option<Vec<u16>>, bool)> = logged
        .into_iter()
        .map(|entry| (entry.address, entry.before, entry.pending))
        .collect();
    assert_eq!(
        logged,
        [
            (0, Some(vec![10]), true),
            (1, Some(vec![11]), true),
            (2, Some(vec![12]), true)
        ]
    );
    // no answer: the address read back changed stands and can be put back, the others failed
    let done: Vec<(Option<Vec<u16>>, Option<String>, bool)> = entries
        .iter()
        .map(|entry| (entry.after.clone(), entry.error.clone(), entry.pending))
        .collect();
    let timeout = Some(LinkError::Timeout.to_string());
    assert_eq!(
        done,
        [
            (Some(vec![20]), None, false),
            (Some(vec![11]), timeout.clone(), false),
            (Some(vec![12]), timeout, false)
        ]
    );
    let journal = journal.lock().expect("journal");
    let standing: Vec<u16> = journal
        .changed()
        .iter()
        .map(|entry| entry.address)
        .collect();
    assert_eq!(standing, [0]);
    // the file holds the completed state over the pending lines
    let (stored, _) = storage::load_entries(&path).expect("read");
    assert_eq!(stored, journal.entries);
    let _ = std::fs::remove_dir_all(folder);
}
