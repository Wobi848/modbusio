//! `modbusio mcp` (docs/concept-ai.md): the stdio transport of MCP that an AI program starts. It
//! forwards each JSON-RPC line on stdin to `POST /mcp` of the modbusio already running and writes
//! each answer as one line to stdout; a notification gets none. It starts a modbusio without a
//! window when none runs, so the user sees in the interface what the AI found. It opens no
//! connection to a device itself: a serial line takes one process, and many devices one TCP
//! connection.
//!
//! Copied from bacnetio (`src/mcp_bridge.rs`), unchanged apart from the program's name. A write the
//! AI asks for waits for the user's answer for up to a minute, well within the request's timeout.

use std::net::{Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::time::{Duration, SystemTime};

use anyhow::{Context, anyhow};
use serde_json::{Value, json};
use tokio::io::{
    AsyncBufRead, AsyncBufReadExt, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader,
};
use tokio::net::TcpStream;
use tokio::time::{Instant, sleep, timeout};

use crate::server::{already_running, is_modbusio};

/// How long a started modbusio has to answer.
const START_WAIT: Duration = Duration::from_secs(15);
const START_POLL: Duration = Duration::from_millis(200);
/// modbusio is on this computer: no connection within this time means nobody listens.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
/// As long as a read of a slow device may take.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);
/// Marks the bridge that is starting a modbusio in the data folder, so a second bridge waits
/// for that one instead of starting another.
const LOCK_FILE: &str = "mcp-starting";
/// A lock this old was left by a bridge that died.
const LOCK_STALE: Duration = Duration::from_secs(60);
/// JSON-RPC's code for an error of the server itself.
const SERVER_ERROR: i64 = -32000;
const PARSE_ERROR: i64 = -32700;

/// Forwards every line of `input` until it ends, the answers to `output`. `web_port` is where a
/// modbusio is looked for and, if none runs, started.
pub async fn run(
    web_port: u16,
    data_dir: Option<PathBuf>,
    mut input: impl AsyncBufRead + Unpin,
    mut output: impl AsyncWrite + Unpin,
) -> anyhow::Result<()> {
    let mut upstream = Upstream {
        web_port,
        data_dir,
        address: None,
        started: None,
    };
    let mut line = Vec::new();
    loop {
        line.clear();
        if input
            .read_until(b'\n', &mut line)
            .await
            .context("cannot read stdin")?
            == 0
        {
            return Ok(());
        }
        let answer = match std::str::from_utf8(&line).map(str::trim) {
            Ok("") => continue,
            Ok(text) => upstream.forward(text).await,
            Err(_) => Some(error_line(
                Value::Null,
                PARSE_ERROR,
                "the message is not valid UTF-8",
            )),
        };
        if let Some(answer) = answer {
            output.write_all(answer.as_bytes()).await?;
            output.write_all(b"\n").await?;
            output.flush().await?;
        }
    }
}

/// The modbusio the messages go to.
struct Upstream {
    web_port: u16,
    data_dir: Option<PathBuf>,
    /// Where it was found; forgotten when it cannot be reached.
    address: Option<SocketAddr>,
    /// The one this bridge started, as long as it may still be coming up.
    started: Option<Child>,
}

impl Upstream {
    /// The answer line to one message: always one for a request (it has an id), none for a
    /// notification.
    async fn forward(&mut self, line: &str) -> Option<String> {
        let Ok(message) = serde_json::from_str::<Value>(line) else {
            return Some(error_line(
                Value::Null,
                PARSE_ERROR,
                "the message is not JSON",
            ));
        };
        let id = message.get("id").cloned();
        match self.relay(line).await {
            Ok(answer) => answer,
            // a notification has nobody to tell
            Err(error) => id.map(|id| error_line(id, SERVER_ERROR, &format!("{error:#}"))),
        }
    }

    /// Sends the message to modbusio; its answer as one line, `None` when it gives none (202).
    async fn relay(&mut self, line: &str) -> anyhow::Result<Option<String>> {
        let target = match self.address {
            Some(address) => address,
            None => {
                let address = self.find_or_start().await?;
                self.address = Some(address);
                address
            }
        };
        let (status, body) = match post(target, "/mcp", line).await {
            Ok(answer) => answer,
            Err(error) => {
                // modbusio was closed meanwhile: look again on the next message
                self.address = None;
                return Err(anyhow!(
                    "cannot reach modbusio at http://{target}/: {error:#}. Start modbusio, or try again."
                ));
            }
        };
        match status {
            202 => Ok(None),
            200 => {
                let answer: Value =
                    serde_json::from_str(&body).context("modbusio's answer is not JSON")?;
                Ok(Some(answer.to_string()))
            }
            _ => Err(anyhow!(
                "modbusio answered with status {status}{}",
                match body.trim() {
                    "" => String::new(),
                    text => format!(": {text}"),
                }
            )),
        }
    }

    /// The running modbusio; if none answers, one is started (or the one another bridge or this
    /// one started a moment ago is waited for).
    async fn find_or_start(&mut self) -> anyhow::Result<SocketAddr> {
        if let Some(address) = self.find().await {
            return Ok(address);
        }
        let _lock = self.start_unless_starting()?;
        let deadline = Instant::now() + START_WAIT;
        loop {
            let exited = self.started_has_exited();
            if let Some(address) = self.find().await {
                return Ok(address);
            }
            if let Some(status) = exited {
                return Err(anyhow!(
                    "the modbusio that was started ended at once ({status})"
                ));
            }
            if Instant::now() >= deadline {
                return Err(anyhow!(
                    "modbusio did not answer within {} seconds after it was started",
                    START_WAIT.as_secs()
                ));
            }
            sleep(START_POLL).await;
        }
    }

    /// The running one: the one that serves the data folder, else the one on `web_port`.
    async fn find(&self) -> Option<SocketAddr> {
        if let Some(dir) = &self.data_dir
            && let Some(address) = already_running(dir).await
        {
            return Some(address);
        }
        let address = SocketAddr::from((Ipv4Addr::LOCALHOST, self.web_port));
        is_modbusio(address).await.then_some(address)
    }

    /// Starts a modbusio unless one is on its way: one this bridge started that still lives, or
    /// one another bridge is starting for the data folder. The lock to hold while waiting.
    fn start_unless_starting(&mut self) -> anyhow::Result<Option<StartLock>> {
        if self.started.is_some() && self.started_has_exited().is_none() {
            return Ok(None);
        }
        let lock = match &self.data_dir {
            Some(dir) => match StartLock::take(dir).context("cannot write to the data folder")? {
                Some(lock) => Some(lock),
                None => return Ok(None),
            },
            None => None,
        };
        eprintln!("modbusio mcp: no modbusio is running; starting one without a window ...");
        self.started =
            Some(start(self.web_port, self.data_dir.as_deref()).context("cannot start modbusio")?);
        Ok(lock)
    }

    /// How the modbusio this bridge started ended; `None` while it lives or if none was started.
    fn started_has_exited(&mut self) -> Option<std::process::ExitStatus> {
        let status = self.started.as_mut()?.try_wait().ok().flatten()?;
        self.started = None;
        Some(status)
    }
}

/// The note in the data folder that a bridge is starting a modbusio, removed when dropped.
struct StartLock(PathBuf);

impl StartLock {
    /// `None` if another bridge holds it.
    fn take(data_dir: &Path) -> std::io::Result<Option<StartLock>> {
        std::fs::create_dir_all(data_dir)?;
        let path = data_dir.join(LOCK_FILE);
        for _ in 0..2 {
            match std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&path)
            {
                Ok(_) => return Ok(Some(StartLock(path))),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                    if !is_stale(&path) {
                        return Ok(None);
                    }
                    // already gone if the other bridge was just done
                    let _ = std::fs::remove_file(&path);
                }
                Err(error) => return Err(error),
            }
        }
        Ok(None)
    }
}

impl Drop for StartLock {
    fn drop(&mut self) {
        // nothing to do if it is gone
        let _ = std::fs::remove_file(&self.0);
    }
}

fn is_stale(path: &Path) -> bool {
    std::fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|modified| SystemTime::now().duration_since(modified).ok())
        .is_some_and(|age| age > LOCK_STALE)
}

fn error_line(id: Value, code: i64, message: &str) -> String {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }).to_string()
}

/// Starts this program as a modbusio without a window that goes on after the bridge ends.
fn start(web_port: u16, data_dir: Option<&Path>) -> std::io::Result<Child> {
    let mut command = std::process::Command::new(std::env::current_exe()?);
    command
        .arg("--no-browser")
        .args(["--web-port", &web_port.to_string()]);
    if let Some(dir) = data_dir {
        command.arg("--data-dir").arg(dir);
    }
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    detach(&mut command);
    command.spawn()
}

#[cfg(unix)]
fn detach(command: &mut std::process::Command) {
    use std::os::unix::process::CommandExt;
    // its own process group: closing the AI program's terminal does not stop it
    command.process_group(0);
}

#[cfg(windows)]
fn detach(command: &mut std::process::Command) {
    use std::os::windows::process::CommandExt;
    const DETACHED_PROCESS: u32 = 0x0000_0008;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(DETACHED_PROCESS | CREATE_NO_WINDOW);
}

/// One HTTP/1.1 POST with a JSON body to modbusio: the status and the body of the answer. The
/// `Host` is the server's own address, which its guard (server/guard.rs) demands. The connection
/// is closed after the answer and the answer has a `Content-Length` (axum), so the body is what
/// follows the head: a chunked answer is not read.
pub async fn post(address: SocketAddr, path: &str, body: &str) -> anyhow::Result<(u16, String)> {
    let stream = timeout(CONNECT_TIMEOUT, TcpStream::connect(address))
        .await
        .map_err(|_| anyhow!("no connection within {} seconds", CONNECT_TIMEOUT.as_secs()))??;
    timeout(
        REQUEST_TIMEOUT,
        exchange(stream, address.port(), path, body),
    )
    .await
    .map_err(|_| anyhow!("no answer within {} seconds", REQUEST_TIMEOUT.as_secs()))?
}

async fn exchange(
    mut stream: TcpStream,
    port: u16,
    path: &str,
    body: &str,
) -> anyhow::Result<(u16, String)> {
    let request = format!(
        "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\n\
         Accept: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(request.as_bytes()).await?;
    let mut answer = Vec::new();
    BufReader::new(stream).read_to_end(&mut answer).await?;
    let answer = String::from_utf8_lossy(&answer);
    let (head, body) = answer
        .split_once("\r\n\r\n")
        .ok_or_else(|| anyhow!("no HTTP answer"))?;
    let status = head
        .split_whitespace()
        .nth(1)
        .and_then(|status| status.parse().ok())
        .ok_or_else(|| anyhow!("no HTTP status"))?;
    Ok((status, body.to_string()))
}
