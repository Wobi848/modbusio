//! One open connection to a line: a TCP connection, or a byte stream carrying RTU frames (serial
//! port, or a gateway passing RTU over TCP). Sends a request, waits for its answer.

use std::fmt;
use std::io;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::time::{Instant, timeout_at};

use crate::capture::{Capture, Direction};
use crate::endpoint::{Endpoint, RtsDirection, Target};
use crate::protocol::{Exception, PduError, Request, Response, pdu, rtu, tcp};
use crate::traffic::{Cancellation, Outcome, Pending};

pub trait ByteStream: AsyncRead + AsyncWrite + Unpin + Send {
    /// Raises or lowers RTS, which adapters without automatic direction take for "transmit".
    /// A stream without such a line has nothing to switch.
    fn set_request_to_send(&mut self, _level: bool) -> io::Result<()> {
        Ok(())
    }
}

impl ByteStream for TcpStream {}

/// Why a connection could not be opened, for *Test connection* to say it in words.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum OpenCause {
    /// The host answered that nothing listens on the port.
    Refused,
    /// Nothing came back before the connect timeout.
    NoAnswer,
    Other,
}

#[derive(Clone, Debug, PartialEq)]
pub enum LinkError {
    /// No answer in time.
    Timeout,
    /// Bytes came back, but no valid answer: damaged on the line, or wrong speed or parity.
    Damaged {
        bytes: usize,
    },
    /// An answer whose CRC does not match.
    Crc,
    Exception(Exception),
    /// The answer does not fit the request.
    Malformed(String),
    /// Another unit answered: a second master, or two devices with one address.
    OtherUnit(u8),
    /// The device closed or reset the connection.
    Closed,
    /// The connection could not be opened.
    Open(String, OpenCause),
    /// modbusio did not send the request, for this reason.
    NotSent(String),
    Io(String),
}

impl LinkError {
    /// The connection is no longer usable and is opened anew for the next request.
    pub fn drops_connection(&self) -> bool {
        matches!(
            self,
            LinkError::Closed | LinkError::Io(_) | LinkError::Open(..)
        )
    }

    /// Something answered: the device is there, even if it refused.
    pub fn device_answered(&self) -> bool {
        matches!(
            self,
            LinkError::Exception(exception) if !exception.from_gateway()
        ) || matches!(self, LinkError::Malformed(_))
    }

    /// A stable code for the interface to translate (docs/api.md).
    pub fn code(&self) -> String {
        match self {
            LinkError::Timeout => "timeout".into(),
            LinkError::Damaged { .. } => "damaged".into(),
            LinkError::Crc => "crc".into(),
            LinkError::Exception(exception) => format!("exception_{:02x}", exception.0),
            LinkError::Malformed(_) => "malformed".into(),
            LinkError::OtherUnit(_) => "other_unit".into(),
            LinkError::Closed => "closed".into(),
            LinkError::Open(..) => "open".into(),
            LinkError::NotSent(_) => "not_sent".into(),
            LinkError::Io(_) => "io".into(),
        }
    }
}

impl fmt::Display for LinkError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            LinkError::Timeout => f.write_str("no answer in time"),
            LinkError::Damaged { bytes } => write!(
                f,
                "{bytes} bytes came back but no valid answer: wrong speed or parity, or damaged on the line"
            ),
            LinkError::Crc => f.write_str("answer damaged on the line (CRC does not match)"),
            LinkError::Exception(exception) => exception.fmt(f),
            LinkError::Malformed(reason) => write!(f, "answer does not fit the request: {reason}"),
            LinkError::OtherUnit(unit) => write!(
                f,
                "unit {unit} answered instead: another master on the line, or two devices with one address"
            ),
            LinkError::Closed => f.write_str("the device closed the connection"),
            LinkError::Open(reason, _) => write!(f, "cannot open the connection: {reason}"),
            LinkError::NotSent(reason) => write!(f, "not sent: {reason}"),
            LinkError::Io(reason) => write!(f, "connection failed: {reason}"),
        }
    }
}

impl std::error::Error for LinkError {}

impl From<PduError> for LinkError {
    fn from(error: PduError) -> Self {
        match error {
            PduError::Exception(exception) => LinkError::Exception(exception),
            PduError::Malformed(reason) => LinkError::Malformed(reason),
        }
    }
}

/// How an exchange ended, for *Own traffic*.
fn outcome_of(result: &Result<Response, LinkError>) -> Outcome {
    match result {
        Ok(_) => Outcome::Answered,
        Err(LinkError::Exception(exception)) => Outcome::Exception(exception.0),
        Err(LinkError::Timeout) => Outcome::Timeout,
        Err(LinkError::Damaged { .. } | LinkError::Crc) => Outcome::Damaged,
        Err(other) => Outcome::Failed(other.code()),
    }
}

fn io_error(error: io::Error) -> LinkError {
    match error.kind() {
        io::ErrorKind::UnexpectedEof
        | io::ErrorKind::ConnectionReset
        | io::ErrorKind::ConnectionAborted
        | io::ErrorKind::BrokenPipe => LinkError::Closed,
        _ => LinkError::Io(error.to_string()),
    }
}

enum Io {
    Tcp {
        stream: TcpStream,
        /// Bytes that arrived and are no whole frame yet. A wait that runs out in the middle of
        /// an answer leaves its start here, so the next answer is still found.
        received: Vec<u8>,
    },
    Rtu(Box<dyn ByteStream>),
}

pub struct Link {
    pub endpoint: Endpoint,
    io: Io,
    transaction: u16,
    capture: Arc<Capture>,
    /// The silence that has to pass on a serial line before the next request.
    gap: Duration,
    opened: Instant,
    last_activity: Instant,
    /// Local and remote address of a TCP connection, for the capture.
    addresses: Option<(SocketAddr, SocketAddr)>,
    /// Whether the adapter of a serial line gives back what it sends, as two-wire adapters
    /// without direction control do. Learnt from answers that cannot be taken for the request.
    echoes: Option<bool>,
    /// What the exchange under way has sent and received, for *Own traffic*.
    pending: Pending,
    /// How a serial line is switched to sending, where its adapter does not do it itself.
    direction: Option<RtsSend>,
}

impl Link {
    pub async fn open(
        endpoint: &Endpoint,
        connect_timeout: Duration,
        capture: Arc<Capture>,
        rts: Option<RtsDirection>,
    ) -> Result<Link, LinkError> {
        let (io, addresses, gap, direction) = match endpoint {
            Endpoint::Tcp(address) | Endpoint::RtuOverTcp(address) => {
                let stream = connect(*address, connect_timeout).await?;
                let _ = stream.set_nodelay(true);
                let addresses = stream.local_addr().ok().map(|local| (local, *address));
                let io = if matches!(endpoint, Endpoint::Tcp(_)) {
                    Io::Tcp {
                        stream,
                        received: Vec::new(),
                    }
                } else {
                    Io::Rtu(Box::new(stream))
                };
                // a gateway puts the frame on its line; a short pause between requests helps it
                (io, addresses, Duration::from_millis(5), None)
            }
            Endpoint::Serial(settings) => {
                let mut port = crate::serial::open(settings)?;
                let direction = match rts {
                    Some(rts) => {
                        crate::serial::lower_rts(&mut port, &settings.port)?;
                        Some(RtsSend {
                            rts,
                            baud: settings.baud,
                        })
                    }
                    None => None,
                };
                let gap = Duration::from_micros(rtu::frame_gap_micros(settings.baud));
                (Io::Rtu(port), None, gap, direction)
            }
        };
        Ok(Link {
            endpoint: endpoint.clone(),
            io,
            transaction: 0,
            capture,
            gap,
            opened: Instant::now(),
            last_activity: Instant::now(),
            addresses,
            echoes: None,
            pending: Pending::default(),
            direction,
        })
    }

    /// When this connection was opened; tells it from a later one to the same line.
    pub fn opened(&self) -> Instant {
        self.opened
    }

    /// When the last request ended.
    pub fn last_activity(&self) -> Instant {
        self.last_activity
    }

    /// Whether the device has closed this TCP connection since the last exchange, as far as the
    /// system has seen it yet, so that a request sent now would be lost. A close that arrives
    /// later is not seen: then a read is asked once more, a write is not. Bytes waiting are kept
    /// for the next exchange. A byte stream carrying RTU frames is not looked at.
    pub fn closed_by_peer(&mut self) -> bool {
        let Io::Tcp { stream, received } = &mut self.io else {
            return false;
        };
        let mut chunk = [0u8; 512];
        loop {
            match stream.try_read(&mut chunk) {
                Ok(0) => return true,
                Ok(read) => received.extend_from_slice(&chunk[..read]),
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => return false,
                Err(_) => return true,
            }
        }
    }

    pub async fn exchange(
        &mut self,
        unit: u8,
        request: &Request,
        timeout: Duration,
    ) -> Result<Response, LinkError> {
        request.check().map_err(LinkError::Malformed)?;
        let pdu = request.encode();
        let deadline = Instant::now() + timeout;
        self.pending.begin();
        // a dropped future still leaves its request in the own traffic
        let _cancellation = Cancellation {
            pending: self.pending.clone(),
            traffic: self.capture.clone(),
            target: Target {
                endpoint: self.endpoint.clone(),
                unit,
            },
            function: pdu[0],
            addresses: self.addresses,
        };
        let result = match self.io {
            Io::Tcp { .. } => self.exchange_tcp(unit, &pdu, request, deadline).await,
            Io::Rtu(_) => self.exchange_rtu(unit, &pdu, request, timeout).await,
        };
        self.last_activity = Instant::now();
        self.keep_traffic(unit, pdu[0], &result);
        result
    }

    fn keep_traffic(&self, unit: u8, function: u8, result: &Result<Response, LinkError>) {
        let target = Target {
            endpoint: self.endpoint.clone(),
            unit,
        };
        let outcome = outcome_of(result);
        if let Some(exchange) = self
            .pending
            .finish(target, function, self.addresses, outcome)
        {
            self.capture.traffic.push(exchange);
        }
    }

    fn record(&self, direction: Direction, bytes: &[u8]) {
        self.capture
            .record(&self.endpoint, self.addresses, direction, bytes);
    }

    async fn exchange_tcp(
        &mut self,
        unit: u8,
        pdu: &[u8],
        request: &Request,
        deadline: Instant,
    ) -> Result<Response, LinkError> {
        self.transaction = self.transaction.wrapping_add(1);
        let transaction = self.transaction;
        let frame = tcp::frame(transaction, unit, pdu);
        self.record(Direction::Sent, &frame);
        self.pending.sent(&frame);
        let Io::Tcp { stream, received } = &mut self.io else {
            unreachable!("exchange_tcp on a TCP link")
        };
        stream.write_all(&frame).await.map_err(io_error)?;
        loop {
            // what answers is no Modbus TCP: nothing more can be read from this connection
            let taken = tcp::take_frame(received).map_err(|reason| {
                LinkError::Io(format!("the answer is not Modbus TCP: {reason}"))
            })?;
            if let Some((header, answer)) = taken {
                self.capture
                    .record(&self.endpoint, self.addresses, Direction::Received, &answer);
                // a late answer to an earlier request that timed out: skip it
                if header.transaction != transaction {
                    continue;
                }
                self.pending.answered(&answer);
                // the transaction number names the request; the unit in the header is not
                // compared, as devices that hold one unit only answer with their own
                return Ok(pdu::decode_response(request, &answer[tcp::HEADER..])?);
            }
            if !read_more(stream, received, deadline).await? {
                return Err(LinkError::Timeout);
            }
        }
    }

    async fn exchange_rtu(
        &mut self,
        unit: u8,
        pdu: &[u8],
        request: &Request,
        timeout: Duration,
    ) -> Result<Response, LinkError> {
        let frame = rtu::frame(unit, pdu);
        let quiet_until = self.last_activity + self.gap;
        let Io::Rtu(stream) = &mut self.io else {
            unreachable!("exchange_rtu on an RTU link")
        };
        drain(stream).await;
        tokio::time::sleep_until(quiet_until).await;
        self.capture
            .record(&self.endpoint, self.addresses, Direction::Sent, &frame);
        self.pending.sent(&frame);
        send_frame(stream, &frame, self.direction)
            .await
            .map_err(io_error)?;
        // the wait for the answer starts once the request has left (Serial Line 2.4.1): the
        // pause before it and the delays of a line driven by RTS take nothing from it
        let deadline = Instant::now() + timeout;
        let mut buffer: Vec<u8> = Vec::new();
        let mut skipped = 0;
        // the bytes thrown away, kept for the own traffic: a wrong speed or parity shows as these
        let mut thrown: Vec<u8> = Vec::new();
        // The answer to a single write is the request once more. On a line known to give nothing
        // back it is the answer; anywhere else the bytes that follow tell.
        let may_echo = !(request.answer_repeats_it() && self.echoes == Some(false));
        let mut echo_taken = false;
        let mut waited_out = false;
        loop {
            let mut undecided = false;
            if may_echo && !echo_taken {
                if buffer.starts_with(&frame) {
                    buffer.drain(..frame.len());
                    echo_taken = true;
                } else {
                    // the start of the echo, or of an answer that begins like the request
                    undecided = !waited_out && frame.starts_with(&buffer);
                }
            }
            let received = match rtu::parse_answer(&buffer) {
                _ if undecided => rtu::Received::Incomplete,
                // a damaged frame not of this unit: noise before the answer, such as the 00 or FF
                // a transceiver puts on the line as it switches; the answer may follow it
                rtu::Received::BadCrc { .. } if buffer[0] != unit => {
                    rtu::Received::Garbage("noise".into())
                }
                received => received,
            };
            match received {
                rtu::Received::Incomplete => {}
                rtu::Received::Frame {
                    unit: answered,
                    length,
                } => {
                    self.capture.record(
                        &self.endpoint,
                        self.addresses,
                        Direction::Received,
                        &buffer[..length],
                    );
                    self.pending.answered(&buffer[..length]);
                    if answered != unit {
                        return Err(LinkError::OtherUnit(answered));
                    }
                    if may_echo {
                        self.echoes = Some(echo_taken);
                    }
                    return Ok(pdu::decode_response(request, &buffer[1..length - 2])?);
                }
                rtu::Received::BadCrc { length } => {
                    self.capture.record(
                        &self.endpoint,
                        self.addresses,
                        Direction::Received,
                        &buffer[..length],
                    );
                    self.pending.answered(&buffer[..length]);
                    drain(stream).await;
                    return Err(LinkError::Crc);
                }
                rtu::Received::Garbage(_) => {
                    if thrown.len() < MAX_THROWN_KEPT {
                        thrown.push(buffer[0]);
                    }
                    buffer.remove(0);
                    skipped += 1;
                    continue;
                }
            }
            if waited_out {
                let nothing_followed = echo_taken && buffer.is_empty() && skipped == 0;
                if nothing_followed && self.echoes != Some(true) {
                    // no adapter is known to echo here: what looked like one was the answer.
                    // Behind an adapter not known yet, a unit that is silent would look the same;
                    // a write is safe from that, as the old value is read first on the same line
                    // (`write::write`), which fails for a silent unit and tells of the echo otherwise
                    if let Ok(response) = pdu::decode_response(request, pdu) {
                        self.capture.record(
                            &self.endpoint,
                            self.addresses,
                            Direction::Received,
                            &frame,
                        );
                        self.pending.answered(&frame);
                        return Ok(response);
                    }
                }
                let bytes = skipped + buffer.len();
                if bytes > 0 {
                    thrown.extend_from_slice(&buffer);
                    self.pending.answered(&thrown);
                }
                return Err(if bytes > 0 {
                    LinkError::Damaged { bytes }
                } else {
                    LinkError::Timeout
                });
            }
            waited_out = !read_more(stream, &mut buffer, deadline).await?;
        }
    }
}

/// How many bytes thrown away while waiting for an RTU answer the own traffic keeps (an answer is
/// at most 256 bytes).
const MAX_THROWN_KEPT: usize = 256;
async fn connect(address: SocketAddr, connect_timeout: Duration) -> Result<TcpStream, LinkError> {
    match tokio::time::timeout(connect_timeout, TcpStream::connect(address)).await {
        Err(_) => Err(LinkError::Open(
            format!("{address} does not answer"),
            OpenCause::NoAnswer,
        )),
        Ok(Err(error)) if error.kind() == io::ErrorKind::ConnectionRefused => Err(LinkError::Open(
            format!(
                "{address} refuses the connection (no Modbus server on this port, or it takes no more connections)"
            ),
            OpenCause::Refused,
        )),
        Ok(Err(error)) => Err(LinkError::Open(
            format!("{address}: {error}"),
            OpenCause::Other,
        )),
        Ok(Ok(stream)) => Ok(stream),
    }
}

/// Waits for more bytes and adds them to `received`; `false` when none came before `deadline`.
/// Unlike reading an exact number of bytes, this loses nothing when the wait runs out.
async fn read_more(
    stream: &mut (impl AsyncRead + Unpin),
    received: &mut Vec<u8>,
    deadline: Instant,
) -> Result<bool, LinkError> {
    let mut chunk = [0u8; 512];
    match timeout_at(deadline, stream.read(&mut chunk)).await {
        Err(_) => Ok(false),
        Ok(Ok(0)) => Err(LinkError::Closed),
        Ok(Ok(read)) => {
            received.extend_from_slice(&chunk[..read]);
            Ok(true)
        }
        Ok(Err(error)) => Err(io_error(error)),
    }
}

/// A serial line whose adapter has to be told by RTS that it sends.
#[derive(Clone, Copy)]
struct RtsSend {
    rts: RtsDirection,
    baud: u32,
}

/// Puts a frame on the line. With a direction: RTS up, the delay before, the bytes, the time they
/// need to leave the adapter, the delay after, RTS down (docs/concept-bacnetio-sync-2.md, F.5).
/// RTS goes down also when sending failed or the future is dropped (the caller's timeout, a
/// closed line), or the adapter would stay on the bus.
async fn send_frame(
    stream: &mut Box<dyn ByteStream>,
    frame: &[u8],
    direction: Option<RtsSend>,
) -> io::Result<()> {
    let Some(direction) = direction else {
        stream.write_all(frame).await?;
        return stream.flush().await;
    };
    let mut raised = RtsRaised::up(stream)?;
    let sent = send_with_rts_up(raised.stream(), frame, direction).await;
    let lowered = raised.lower();
    sent.and(lowered)
}

/// RTS is up while this lives. Dropping it lowers RTS, which is all a dropped future can do; the
/// error of that case has nobody to go to, [`RtsRaised::lower`] hands it on.
struct RtsRaised<'stream> {
    stream: &'stream mut Box<dyn ByteStream>,
    lowered: bool,
}

impl<'stream> RtsRaised<'stream> {
    fn up(stream: &'stream mut Box<dyn ByteStream>) -> io::Result<RtsRaised<'stream>> {
        stream.set_request_to_send(true)?;
        Ok(RtsRaised {
            stream,
            lowered: false,
        })
    }

    fn stream(&mut self) -> &mut Box<dyn ByteStream> {
        self.stream
    }

    fn lower(&mut self) -> io::Result<()> {
        self.lowered = true;
        self.stream.set_request_to_send(false)
    }
}

impl Drop for RtsRaised<'_> {
    fn drop(&mut self) {
        if !self.lowered {
            let _ = self.stream.set_request_to_send(false);
        }
    }
}

async fn send_with_rts_up(
    stream: &mut Box<dyn ByteStream>,
    frame: &[u8],
    direction: RtsSend,
) -> io::Result<()> {
    tokio::time::sleep(Duration::from_millis(direction.rts.before_ms.into())).await;
    // flushing waits for the driver, which on Windows says nothing about the wire and with a USB
    // adapter little anywhere: the time the bytes need at this speed is waited out as well
    let on_the_wire = Instant::now()
        + Duration::from_micros(rtu::character_micros(direction.baud) * frame.len() as u64);
    stream.write_all(frame).await?;
    stream.flush().await?;
    tokio::time::sleep_until(on_the_wire).await;
    tokio::time::sleep(Duration::from_millis(direction.rts.after_ms.into())).await;
    Ok(())
}

/// Throws away what is waiting: a late answer to an earlier request would be taken for this one.
async fn drain(stream: &mut Box<dyn ByteStream>) {
    let mut chunk = [0u8; 512];
    while let Ok(Ok(read)) =
        tokio::time::timeout(Duration::from_millis(1), stream.read(&mut chunk)).await
    {
        if read == 0 {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use std::pin::Pin;
    use std::sync::Mutex;
    use std::task::{Context, Poll};

    use tokio::io::ReadBuf;

    use super::*;

    type Events = Arc<Mutex<Vec<(&'static str, Instant)>>>;

    /// A port that notes when RTS changes and when bytes are written.
    struct Noting(Events);

    impl Noting {
        fn note(&self, what: &'static str) {
            self.0.lock().expect("events").push((what, Instant::now()));
        }
    }

    impl AsyncRead for Noting {
        fn poll_read(
            self: Pin<&mut Self>,
            _: &mut Context,
            _: &mut ReadBuf,
        ) -> Poll<io::Result<()>> {
            Poll::Pending
        }
    }

    impl AsyncWrite for Noting {
        fn poll_write(
            self: Pin<&mut Self>,
            _: &mut Context,
            bytes: &[u8],
        ) -> Poll<io::Result<usize>> {
            self.note("write");
            Poll::Ready(Ok(bytes.len()))
        }
        fn poll_flush(self: Pin<&mut Self>, _: &mut Context) -> Poll<io::Result<()>> {
            Poll::Ready(Ok(()))
        }
        fn poll_shutdown(self: Pin<&mut Self>, _: &mut Context) -> Poll<io::Result<()>> {
            Poll::Ready(Ok(()))
        }
    }

    impl ByteStream for Noting {
        fn set_request_to_send(&mut self, level: bool) -> io::Result<()> {
            self.note(if level { "rts up" } else { "rts down" });
            Ok(())
        }
    }

    fn noted(events: &Events) -> Vec<&'static str> {
        events
            .lock()
            .expect("events")
            .iter()
            .map(|(what, _)| *what)
            .collect()
    }

    fn since(events: &Events, from: usize, to: usize) -> Duration {
        let events = events.lock().expect("events");
        events[to].1 - events[from].1
    }

    #[tokio::test]
    async fn with_a_direction_rts_is_up_around_the_bytes_and_down_after_the_delay() {
        let events = Events::default();
        let mut stream: Box<dyn ByteStream> = Box::new(Noting(events.clone()));
        let direction = RtsSend {
            rts: RtsDirection {
                before_ms: 20,
                after_ms: 30,
            },
            baud: 9600,
        };
        // 8 bytes at 9600 baud need about 9 ms on the wire
        send_frame(&mut stream, &[0; 8], Some(direction))
            .await
            .expect("sent");
        assert_eq!(noted(&events), ["rts up", "write", "rts down"]);
        assert!(since(&events, 0, 1) >= Duration::from_millis(20));
        assert!(since(&events, 1, 2) >= Duration::from_millis(9 + 30));
    }

    #[tokio::test]
    async fn a_dropped_send_lowers_rts() {
        let events = Events::default();
        let mut stream: Box<dyn ByteStream> = Box::new(Noting(events.clone()));
        let direction = RtsSend {
            rts: RtsDirection {
                before_ms: 500,
                after_ms: 0,
            },
            baud: 9600,
        };
        // the caller gives up in the middle of the delay before the bytes
        let cut = tokio::time::timeout(
            Duration::from_millis(20),
            send_frame(&mut stream, &[0; 8], Some(direction)),
        )
        .await;
        assert!(cut.is_err(), "the send was cut short");
        assert_eq!(noted(&events), ["rts up", "rts down"]);
    }

    impl ByteStream for tokio::io::DuplexStream {}

    #[tokio::test]
    async fn the_delay_before_sending_does_not_shorten_the_wait_for_the_answer() {
        let (ours, mut device) = tokio::io::duplex(512);
        let request = Request::Read {
            area: crate::protocol::Area::HoldingRegister,
            address: 0,
            count: 1,
        };
        // the device answers 300 ms after the request has come in
        tokio::spawn(async move {
            let mut received = [0u8; 8];
            device.read_exact(&mut received).await.expect("the request");
            tokio::time::sleep(Duration::from_millis(300)).await;
            let answer = rtu::frame(1, &[0x03, 0x02, 0x12, 0x34]);
            device.write_all(&answer).await.expect("the answer");
            device
        });
        let mut link = Link {
            endpoint: Endpoint::Serial(crate::endpoint::SerialSettings {
                port: "test".into(),
                baud: 9600,
                parity: crate::endpoint::Parity::Even,
                stop_bits: 1,
            }),
            io: Io::Rtu(Box::new(ours)),
            transaction: 0,
            capture: Arc::default(),
            gap: Duration::ZERO,
            opened: Instant::now(),
            last_activity: Instant::now(),
            addresses: None,
            echoes: None,
            pending: Pending::default(),
            direction: Some(RtsSend {
                rts: RtsDirection {
                    before_ms: 300,
                    after_ms: 0,
                },
                baud: 9600,
            }),
        };
        // the delay before sending and the answer take longer than the wait together: the answer
        // still counts, as it came in time after the request had left
        let answer = link.exchange(1, &request, Duration::from_millis(500)).await;
        assert_eq!(answer, Ok(Response::Registers(vec![0x1234])));
    }

    #[tokio::test]
    async fn without_a_direction_rts_is_left_alone() {
        let events = Events::default();
        let mut stream: Box<dyn ByteStream> = Box::new(Noting(events.clone()));
        send_frame(&mut stream, &[0; 8], None).await.expect("sent");
        assert_eq!(noted(&events), ["write"]);
    }
}
