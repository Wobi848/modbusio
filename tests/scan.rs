//! Finding devices (concept section 5): a TCP subnet, units on a serial line, the line's settings,
//! and listening to a line without sending.

mod common;

use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use common::sim;
use modbusio::diagnosis::Note;
use modbusio::endpoint::Endpoint;
use modbusio::scan::{self, Search};

#[tokio::test]
async fn a_subnet_search_finds_a_direct_device_once_and_names_a_gateway() {
    let meter = tokio::net::TcpListener::bind("127.0.0.2:0")
        .await
        .expect("a free port");
    let port = meter.local_addr().expect("bound").port();
    let Ok(gateway) = tokio::net::TcpListener::bind(SocketAddr::from(([127, 0, 0, 3], port))).await
    else {
        eprintln!("port {port} is taken on 127.0.0.3; skipped");
        return;
    };
    tokio::spawn(sim::serve_tcp(
        meter,
        sim::Units::new(vec![(1, sim::energy_meter())]).answering_any_unit(),
        false,
    ));
    tokio::spawn(sim::serve_tcp(
        gateway,
        common::gateway_units().behind_gateway(Duration::from_millis(30)),
        false,
    ));
    let search = Arc::new(Search::default());
    let hosts = (2..=5).map(|last| Ipv4Addr::new(127, 0, 0, last)).collect();
    scan::scan_tcp(
        Arc::new(common::links()),
        hosts,
        port,
        Duration::from_millis(300),
        Duration::from_millis(500),
        search.clone(),
    )
    .await;
    let report = search.report.lock().expect("report");
    let keys: Vec<&str> = report
        .devices
        .iter()
        .map(|device| device.key.as_str())
        .collect();
    assert_eq!(
        keys,
        [
            format!("tcp:127.0.0.2:{port}/1"),
            format!("tcp:127.0.0.3:{port}/1")
        ],
        "{report:?}"
    );
    assert_eq!(report.devices[0].product.as_deref(), Some("EM-340"));
    let notes: Vec<&Note> = report.notes.iter().map(|note| &note.note).collect();
    assert!(notes.contains(&&Note::AnswersEveryUnit {
        address: format!("127.0.0.2:{port}")
    }));
    assert!(notes.contains(&&Note::Gateway {
        address: format!("127.0.0.3:{port}")
    }));
    assert_eq!(report.hosts.len(), 2);
}

#[cfg(unix)]
#[tokio::test]
async fn units_and_settings_are_found_on_a_serial_line() {
    let port = common::trunk();
    let links = Arc::new(common::links());
    let search = Arc::new(Search::default());
    let found = scan::find_settings(
        links.clone(),
        port.clone(),
        vec![1, 2],
        Duration::from_millis(200),
        None,
        search.clone(),
    )
    .await;
    let settings = found.expect("a pseudo-terminal answers at the first setting tried");
    assert_eq!(
        (settings.baud, settings.frame_text()),
        (9600, "8E1".to_string())
    );
    let search = Arc::new(Search::default());
    let endpoint = modbusio::endpoint::Endpoint::Serial(settings);
    scan::search_units(
        links,
        endpoint,
        1,
        8,
        Duration::from_millis(150),
        0,
        search.clone(),
    )
    .await;
    let units: Vec<u8> = search
        .report
        .lock()
        .expect("report")
        .devices
        .iter()
        .map(|device| device.target.unit)
        .collect();
    assert_eq!(units, [1, 2, 5]);
}

#[tokio::test]
async fn a_device_that_refuses_43_14_is_asked_report_server_id() {
    let address = common::gateway().await;
    let search = Arc::new(Search::default());
    scan::search_units(
        Arc::new(common::links()),
        modbusio::endpoint::Endpoint::Tcp(address),
        1,
        5,
        Duration::from_millis(300),
        0,
        search.clone(),
    )
    .await;
    let report = search.report.lock().expect("report");
    let server_id = |unit: u8| {
        report
            .devices
            .iter()
            .find(|device| device.target.unit == unit)
            .unwrap_or_else(|| panic!("unit {unit} found: {report:?}"))
            .server_id
            .clone()
    };
    // the drive refuses 43/14 with exception 01 and answers 0x11
    assert_eq!(server_id(2), Some("07 · FU-7 3.04".to_string()));
    // the room controller refuses both: nothing is made up
    assert_eq!(server_id(5), None);
}

#[tokio::test]
async fn a_device_answering_43_14_is_not_asked_report_server_id() {
    let address = common::meter(false).await;
    let search = Arc::new(Search::default());
    scan::search_units(
        Arc::new(common::links()),
        modbusio::endpoint::Endpoint::Tcp(address),
        1,
        1,
        Duration::from_millis(300),
        0,
        search.clone(),
    )
    .await;
    let report = search.report.lock().expect("report");
    assert_eq!(report.devices[0].product.as_deref(), Some("EM-340"));
    assert_eq!(report.devices[0].server_id, None);
}

#[cfg(unix)]
#[tokio::test]
async fn listening_hears_another_master_without_sending() {
    use tokio::io::AsyncWriteExt;
    use tokio_serial::SerialPort;
    let (mut master, line) = tokio_serial::SerialStream::pair().expect("a pseudo-terminal");
    let name = line.name().expect("a name");
    std::mem::forget(line);
    let request = modbusio::protocol::rtu::frame(5, &[0x03, 0x00, 0x00, 0x00, 0x02]);
    let answer = modbusio::protocol::rtu::frame(5, &[0x03, 0x04, 0x00, 0x01, 0x00, 0x02]);
    tokio::spawn(async move {
        for _ in 0..40 {
            let _ = master.write_all(&request).await;
            let _ = master.write_all(&answer).await;
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    });
    let listened = modbusio::listen::listen(&name, Duration::from_millis(300))
        .await
        .expect("listened");
    assert_eq!(listened.active.as_deref(), Some("9600 8E1"));
    assert!(listened.trials[0].heard.units.contains(&5));
    assert!(!listened.quiet);
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn devices_at_other_settings_are_named_and_joined_at_theirs() {
    use modbusio::endpoint::{Parity, SerialSettings};
    use modbusio::other_settings::{self, Asking};
    let port = common::trunk_with_own_settings();
    let search = Arc::new(Search::default());
    let asking = Asking {
        trunk: SerialSettings {
            port: port.clone(),
            baud: 19200,
            parity: Parity::Even,
            stop_bits: 1,
            rts: None,
        },
        units: (1..=5).collect(),
        all_speeds: false,
        // the simulated devices answer at once
        wait: Some(Duration::from_millis(60)),
        master_asks: Default::default(),
        master_silent: Default::default(),
        listen_each: Duration::from_millis(50),
    };
    other_settings::search(Arc::new(common::links()), asking, search.clone()).await;
    let report = search.report.lock().expect("report").clone();
    let notes: Vec<Note> = report.notes.iter().map(|view| view.note.clone()).collect();
    // a pseudo-terminal carries no parity: every frame with one stop bit reaches the drive
    assert!(
        notes.contains(&Note::AtOtherSettings {
            unit: 2,
            found: "9600 8E1, 9600 8N1, 9600 8O1".into(),
            trunk: "19200 8E1".into()
        }),
        "{notes:?}"
    );
    assert!(
        notes.contains(&Note::AtOtherSettings {
            unit: 5,
            found: "19200 8N2".into(),
            trunk: "19200 8E1".into()
        }),
        "{notes:?}"
    );
    assert_eq!(notes.len(), 2, "{notes:?}");
    let keys: Vec<&str> = report
        .devices
        .iter()
        .map(|device| device.key.as_str())
        .collect();
    assert_eq!(
        keys,
        [
            format!("serial:{port}:19200:8E1/1"),
            format!("serial:{port}:9600:8E1/2"),
            format!("serial:{port}:19200:8N2/5"),
        ]
    );
    assert_eq!(report.other_settings.len(), 3);
}

#[tokio::test]
async fn a_line_that_cannot_be_opened_is_said_once_with_why() {
    use modbusio::endpoint::{Endpoint, Parity, SerialSettings};
    let endpoint = Endpoint::Serial(SerialSettings {
        port: "modbusio-no-such-port".into(),
        baud: 9600,
        parity: Parity::Even,
        stop_bits: 1,
        rts: None,
    });
    let search = Arc::new(Search::default());
    scan::search_units(
        Arc::new(common::links()),
        endpoint,
        1,
        3,
        Duration::from_millis(50),
        0,
        search.clone(),
    )
    .await;
    let notes: Vec<Note> = search
        .report
        .lock()
        .expect("report")
        .notes
        .iter()
        .map(|view| view.note.clone())
        .collect();
    assert!(
        matches!(&notes[..], [Note::LineFailed { line, reason }] if line.starts_with("modbusio-no-such-port") && reason.starts_with("cannot open")),
        "{notes:?}"
    );
}

#[tokio::test]
async fn the_units_behind_gateways_are_a_second_step_and_a_stop_keeps_what_was_found() {
    let first = common::gateway_answering_after(Duration::from_millis(2)).await;
    let second = common::gateway_answering_after(Duration::from_millis(2)).await;
    let search = Arc::new(Search::default());
    scan::search_gateways(
        Arc::new(common::links()),
        vec![first, second],
        Duration::from_millis(300),
        0,
        search.clone(),
    )
    .await;
    {
        let report = search.report.lock().expect("report");
        let found = |gateway: SocketAddr| -> Vec<u8> {
            report
                .devices
                .iter()
                .filter(|device| device.target.endpoint == Endpoint::Tcp(gateway))
                .map(|device| device.target.unit)
                .collect()
        };
        assert_eq!(found(first), [1, 2, 5], "{report:?}");
        assert_eq!(found(second), [1, 2, 5]);
        assert_eq!(
            report.lines_searched.len(),
            2,
            "both asked to the end: {report:?}"
        );
    }

    // a stop part way keeps the units found so far, and the gateway does not count as searched
    let search = Arc::new(Search::default());
    let stopping = search.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(5)).await;
            if stopping.report.lock().expect("report").devices.len() >= 2 {
                stopping
                    .stop
                    .store(true, std::sync::atomic::Ordering::SeqCst);
                return;
            }
        }
    });
    scan::search_gateways(
        Arc::new(common::links()),
        vec![first],
        Duration::from_millis(300),
        0,
        search.clone(),
    )
    .await;
    let report = search.report.lock().expect("report");
    assert!(report.devices.len() >= 2, "{report:?}");
    assert!(report.lines_searched.is_empty());
}

#[tokio::test]
async fn a_gateway_asked_for_part_of_its_units_still_counts_as_not_searched() {
    let gateway = common::gateway_answering_after(Duration::from_millis(2)).await;
    let search = Arc::new(Search::default());
    scan::search_units(
        Arc::new(common::links()),
        Endpoint::Tcp(gateway),
        1,
        8,
        Duration::from_millis(300),
        0,
        search.clone(),
    )
    .await;
    let report = search.report.lock().expect("report");
    assert!(!report.devices.is_empty(), "{report:?}");
    assert!(
        report.lines_searched.is_empty(),
        "units 9 to 247 were never asked: {report:?}"
    );
}
