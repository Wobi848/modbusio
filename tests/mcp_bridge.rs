//! `modbusio mcp` (docs/concept-ai.md): the built program as an AI program starts it, with piped
//! stdin and stdout, against a modbusio it finds running and against none, which it starts.
//! Copied from bacnetio (`tests/mcp_bridge.rs`), unchanged apart from the program's name.

use std::net::{Ipv4Addr, SocketAddr, TcpListener};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use modbusio::mcp_bridge::post;
use modbusio::server::is_modbusio;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child as AsyncChild, ChildStdin, ChildStdout, Command as AsyncCommand};

const PROGRAM: &str = env!("CARGO_BIN_EXE_modbusio");

fn free_port() -> u16 {
    TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

fn data_dir(name: &str) -> PathBuf {
    let path = std::env::temp_dir().join(format!("modbusio-bridge-{name}-{}", std::process::id()));
    // left over from an aborted run
    let _ = std::fs::remove_dir_all(&path);
    std::fs::create_dir_all(&path).unwrap();
    path
}

/// A modbusio on `port`, ended with the test.
struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

async fn wait_until_answers(address: SocketAddr) {
    let deadline = Instant::now() + Duration::from_secs(20);
    while !is_modbusio(address).await {
        assert!(Instant::now() < deadline, "modbusio does not answer");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

async fn switch_ai_access_on(address: SocketAddr) {
    let (status, body) = post(address, "/api/ai-access", r#"{"on":true}"#)
        .await
        .unwrap();
    assert_eq!(status, 200, "{body}");
}

/// The bridge, with the lines it prints.
struct Bridge {
    child: AsyncChild,
    stdin: ChildStdin,
    lines: tokio::io::Lines<BufReader<ChildStdout>>,
}

impl Bridge {
    fn start(port: u16, dir: &PathBuf) -> Bridge {
        let mut child = AsyncCommand::new(PROGRAM)
            .args(["mcp", "--web-port", &port.to_string(), "--data-dir"])
            .arg(dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let stdin = child.stdin.take().unwrap();
        let lines = BufReader::new(child.stdout.take().unwrap()).lines();
        Bridge {
            child,
            stdin,
            lines,
        }
    }

    async fn send(&mut self, message: Value) {
        self.stdin
            .write_all(format!("{message}\n").as_bytes())
            .await
            .unwrap();
    }

    async fn line(&mut self) -> Value {
        let line = tokio::time::timeout(Duration::from_secs(30), self.lines.next_line())
            .await
            .expect("no answer")
            .unwrap()
            .expect("the bridge ended");
        serde_json::from_str(&line).unwrap_or_else(|_| panic!("not a protocol line: {line}"))
    }

    async fn ask(&mut self, id: u32, method: &str, params: Value) -> Value {
        self.send(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))
            .await;
        let answer = self.line().await;
        assert_eq!(answer["id"], id, "{answer}");
        answer
    }
}

/// The modbusio a bridge started, which belongs to no test process: ended by the process id it
/// noted in the data folder, and the folder removed, also when the test fails.
struct Started {
    dir: PathBuf,
    port: u16,
}

impl Started {
    fn process_id(&self) -> Option<String> {
        std::fs::read_to_string(self.dir.join("pid"))
            .ok()
            .map(|text| text.trim().to_string())
    }

    fn stop(&self) {
        let Some(pid) = self.process_id() else {
            return;
        };
        // the pid note outlives a hard stop: kill only while the started modbusio still listens,
        // so a number the system gave to another process since is never hit
        let address = SocketAddr::from((Ipv4Addr::LOCALHOST, self.port));
        if std::net::TcpStream::connect(address).is_err() {
            return;
        }
        let _ = if cfg!(windows) {
            Command::new("taskkill").args(["/PID", &pid, "/F"]).output()
        } else {
            Command::new("kill").arg(&pid).output()
        };
        // the folder is in use until the process is gone
        let deadline = Instant::now() + Duration::from_secs(10);
        while std::net::TcpStream::connect(address).is_ok() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(100));
        }
    }
}

impl Drop for Started {
    fn drop(&mut self) {
        self.stop();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

#[tokio::test]
async fn the_bridge_forwards_to_the_running_modbusio() {
    let port = free_port();
    let dir = data_dir("running");
    let server = Command::new(PROGRAM)
        .args([
            "--no-browser",
            "--web-port",
            &port.to_string(),
            "--data-dir",
        ])
        .arg(&dir)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let _server = Running(server);
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    wait_until_answers(address).await;
    switch_ai_access_on(address).await;

    let mut bridge = Bridge::start(port, &dir);
    let answer = bridge
        .ask(
            1,
            "initialize",
            json!({ "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "test", "version": "1" } }),
        )
        .await;
    assert_eq!(
        answer["result"]["protocolVersion"], "2025-06-18",
        "{answer}"
    );
    // a notification gets no line: the next line is the answer to the next request
    bridge
        .send(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }))
        .await;
    let answer = bridge.ask(2, "tools/list", json!({})).await;
    let names: Vec<&str> = answer["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|tool| tool["name"].as_str())
        .collect();
    assert!(
        names.contains(&"status") && names.contains(&"devices"),
        "{names:?}"
    );
    let answer = bridge
        .ask(
            3,
            "tools/call",
            json!({ "name": "status", "arguments": {} }),
        )
        .await;
    assert_eq!(answer["result"]["isError"], false, "{answer}");
    let status: Value =
        serde_json::from_str(answer["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(status["version"], env!("CARGO_PKG_VERSION"), "{status}");

    drop(bridge.stdin);
    assert!(bridge.child.wait().await.unwrap().success());
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn the_bridge_starts_a_modbusio_when_none_runs() {
    let port = free_port();
    let dir = data_dir("started");
    let _started = Started {
        dir: dir.clone(),
        port,
    };
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    assert!(!is_modbusio(address).await);

    let mut bridge = Bridge::start(port, &dir);
    let answer = bridge.ask(1, "tools/list", json!({})).await;
    // it answers, and as AI access is off, in words how to switch it on
    assert!(
        answer["error"].is_object() || answer["result"].is_object(),
        "{answer}"
    );
    assert!(is_modbusio(address).await, "the bridge started no modbusio");

    drop(bridge.stdin);
    assert!(bridge.child.wait().await.unwrap().success());
    // it keeps running after the bridge
    assert!(is_modbusio(address).await);
}

#[tokio::test]
async fn two_bridges_at_once_end_with_one_server() {
    let port = free_port();
    let dir = data_dir("two");
    let started = Started {
        dir: dir.clone(),
        port,
    };
    let mut first = Bridge::start(port, &dir);
    let mut second = Bridge::start(port, &dir);
    let (first_answer, second_answer) = tokio::join!(
        first.ask(1, "tools/list", json!({})),
        second.ask(1, "tools/list", json!({}))
    );
    assert!(first_answer["error"].is_object() || first_answer["result"].is_object());
    assert!(second_answer["error"].is_object() || second_answer["result"].is_object());
    // a second server would have taken another port and noted it
    tokio::time::sleep(Duration::from_secs(2)).await;
    let noted = std::fs::read_to_string(dir.join("web-port")).unwrap();
    assert_eq!(noted.trim(), port.to_string());
    assert!(started.process_id().is_some());
    drop((first.stdin, second.stdin));
}

/// A web server that answers `GET /api/info` like modbusio and every `POST /mcp` with the status
/// and no body that the method of the message names: `m404`, `m500`, `notify` (202), else 200.
async fn fake_modbusio() -> u16 {
    let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .await
        .unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let (mut stream, _) = listener.accept().await.unwrap();
            tokio::spawn(async move {
                let mut request = Vec::new();
                let mut chunk = [0u8; 4096];
                loop {
                    let read = stream.read(&mut chunk).await.unwrap_or(0);
                    request.extend_from_slice(&chunk[..read]);
                    let text = String::from_utf8_lossy(&request).to_string();
                    let complete = text.split_once("\r\n\r\n").is_some_and(|(head, body)| {
                        let wanted = head
                            .to_lowercase()
                            .split("content-length: ")
                            .nth(1)
                            .and_then(|rest| rest.split("\r\n").next()?.parse::<usize>().ok())
                            .unwrap_or(0);
                        body.len() >= wanted
                    });
                    if read == 0 || complete {
                        break;
                    }
                }
                let text = String::from_utf8_lossy(&request).to_string();
                let (status, body) = if text.starts_with("GET /api/info") {
                    ("200 OK", r#"{"program":"modbusio","version":"fake"}"#)
                } else if text.contains("\"m404\"") {
                    ("404 Not Found", "")
                } else if text.contains("\"m500\"") {
                    ("500 Internal Server Error", "")
                } else if text.contains("\"notify\"") {
                    ("202 Accepted", "")
                } else {
                    ("200 OK", r#"{"jsonrpc":"2.0","id":4,"result":{}}"#)
                };
                let answer = format!(
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(answer.as_bytes()).await;
            });
        }
    });
    port
}

#[tokio::test]
async fn every_request_gets_exactly_one_line_whatever_modbusio_answers() {
    let port = fake_modbusio().await;
    let mut input: Vec<u8> = Vec::new();
    for message in [
        r#"{"jsonrpc":"2.0","id":1,"method":"m404"}"#,
        r#"{"jsonrpc":"2.0","id":2,"method":"m500"}"#,
        // a notification: no line even though the server says 202 without a body
        r#"{"jsonrpc":"2.0","method":"notify"}"#,
        r#"{"jsonrpc":"2.0","id":4,"method":"ok"}"#,
        "not json",
    ] {
        input.extend_from_slice(message.as_bytes());
        input.push(b'\n');
    }
    // invalid UTF-8 is answered, not the end of the bridge
    input.extend_from_slice(b"{\"id\":6,\"method\":\"\xff\"}\n");
    input.extend_from_slice(br#"{"jsonrpc":"2.0","id":7,"method":"ok"}"#);
    input.push(b'\n');
    let mut output = Vec::new();
    modbusio::mcp_bridge::run(port, None, &input[..], &mut output)
        .await
        .unwrap();
    let lines: Vec<Value> = String::from_utf8(output)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(lines.len(), 6, "{lines:?}");
    assert_eq!(lines[0]["id"], 1);
    assert!(
        lines[0]["error"]["message"]
            .as_str()
            .unwrap()
            .contains("404"),
        "{}",
        lines[0]
    );
    assert_eq!(lines[1]["id"], 2);
    assert!(
        lines[1]["error"]["message"]
            .as_str()
            .unwrap()
            .contains("500")
    );
    assert!(lines[2]["result"].is_object(), "{}", lines[2]);
    assert_eq!(lines[3]["error"]["code"], -32700);
    assert_eq!(lines[4]["error"]["code"], -32700);
    assert_eq!(lines[5]["result"], json!({}));
}
