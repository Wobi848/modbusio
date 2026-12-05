//! The command line as a script sees it: its output and its exit code, against a simulator.

mod common;

use std::process::{Command, Output};

/// Runs modbusio with `args` and a data folder of its own, off the test's runtime.
async fn modbusio(args: Vec<String>) -> Output {
    tokio::task::spawn_blocking(move || {
        let data = std::env::temp_dir().join(format!("modbusio-cli-test-{}", std::process::id()));
        Command::new(env!("CARGO_BIN_EXE_modbusio"))
            .arg("--data-dir")
            .arg(data)
            .args(args)
            .output()
            .expect("run modbusio")
    })
    .await
    .expect("join")
}

fn words(line: &str) -> Vec<String> {
    line.split(' ').map(String::from).collect()
}

#[tokio::test]
async fn reading_nothing_ends_with_an_error() {
    let gateway = common::gateway().await;
    let read = modbusio(words(&format!("read tcp:{gateway}/2 hr 1"))).await;
    assert!(read.status.success(), "{read:?}");
    assert!(String::from_utf8_lossy(&read.stdout).contains("2500"));

    // the device behind the gateway is not there: the table says why, the exit code that it failed
    let silent = modbusio(words(&format!("read tcp:{gateway}/9 hr 0"))).await;
    assert!(!silent.status.success());
    assert!(
        String::from_utf8_lossy(&silent.stdout)
            .contains("the device behind the gateway does not answer")
    );
    assert!(String::from_utf8_lossy(&silent.stderr).contains("no value could be read"));

    let empty = modbusio(words(&format!("explore tcp:{gateway}/2 hr 50 10"))).await;
    assert!(!empty.status.success());
    assert!(String::from_utf8_lossy(&empty.stderr).contains("no address answered with data"));

    let refused = modbusio(words("read tcp:127.0.0.1:1/1 hr 0")).await;
    assert!(!refused.status.success());
    assert!(String::from_utf8_lossy(&refused.stdout).contains("cannot connect"));
}

#[tokio::test]
async fn scanning_only_the_given_addresses() {
    let gateway = common::gateway().await;
    let port = gateway.port();
    let found = modbusio(words(&format!(
        "scan --addresses 127.0.0.1,127.0.0.3-4 --port {port}"
    )))
    .await;
    assert!(found.status.success(), "{found:?}");
    let out = String::from_utf8_lossy(&found.stdout);
    assert!(out.contains("Asking 3 addresses"), "{out}");
    assert!(out.contains("127.0.0.1"), "{out}");
    // the columns of version 0.1.0 first, in their order: scripts may read them by position
    let head = out
        .lines()
        .find(|line| line.trim_start().starts_with("Device"))
        .unwrap_or_else(|| panic!("the table's head: {out}"));
    let columns: Vec<&str> = head
        .split("  ")
        .map(str::trim)
        .filter(|c| !c.is_empty())
        .collect();
    assert_eq!(
        columns,
        [
            "Device",
            "Vendor",
            "Product",
            "Version",
            "Key for read/write",
            "Server ID"
        ],
        "{head}"
    );

    let silent = modbusio(words(&format!(
        "scan --addresses 127.0.0.3-4 --port {port}"
    )))
    .await;
    let out = String::from_utf8_lossy(&silent.stdout);
    assert!(out.contains("No address in 127.0.0.3-4 has port"), "{out}");
}

#[tokio::test]
async fn scanning_refuses_bad_addresses_with_the_pages_texts() {
    let cases = [
        (
            "--addresses 10.0.0.x",
            "is not an address like 10.0.0.21 or a range like 10.0.0.20-40",
        ),
        (
            "--addresses 10.0.0.40-20",
            "the first address is above the last",
        ),
        (
            "--addresses 10.0.0.0/8",
            "is too large to ask address by address (up to /22)",
        ),
        (
            "--addresses 10.0.0.0-10.0.16.0",
            "at most 4096 addresses in one search",
        ),
        (
            "--addresses 10.0.0.1 --subnet 10.0.0.0/24",
            "cannot be used with",
        ),
    ];
    for (args, text) in cases {
        let run = modbusio(words(&format!("scan {args}"))).await;
        assert!(!run.status.success(), "{args}");
        let err = String::from_utf8_lossy(&run.stderr);
        assert!(err.contains(text), "{args}: {err}");
    }
}
