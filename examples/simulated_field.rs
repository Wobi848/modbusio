//! Simulated devices for what real plants do: `cargo run --example simulated_field -- <IP> [port]
//! [--rtu] [--close-after N] [--late]`. Unit 1 is busy (exception 06 for every third request,
//! exception 05 for a write), unit 2 leaves every fifth request unanswered, unit 3 holds floats,
//! u32, u64 and f64 in the four word orders, unit 4 answers after 2 s, unit 5 numbers its
//! registers from 1. Other units stay silent. With `--rtu` it passes RTU frames over TCP; with
//! `--close-after N` it closes the connection after every N answers; with `--late` unit 2 answers
//! after 2 s instead of never.

mod sim;

use sim::field;

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let ip = args.first().map_or("127.0.0.4", String::as_str);
    let port = args
        .get(1)
        .and_then(|port| port.parse().ok())
        .unwrap_or(502u16);
    let rtu = args.iter().any(|arg| arg == "--rtu");
    let late = args.iter().any(|arg| arg == "--late");
    let close_after: Option<usize> = args
        .iter()
        .position(|arg| arg == "--close-after")
        .map(|at| {
            args.get(at + 1)
                .and_then(|count| count.parse().ok())
                .filter(|count| *count > 0)
                .expect("--close-after takes a number of answers from 1")
        });
    let address: std::net::SocketAddr = format!("{ip}:{port}").parse().expect("an IP address");
    let listener = tokio::net::TcpListener::bind(address).await?;
    let mut units = field::units(late.then_some(field::LATE_ANSWER));
    if let Some(answers) = close_after {
        units = units.closing_after(answers);
    }
    println!(
        "field cases{} on {address}: units 1 busy, 2 lossy{}, 3 word orders, 4 slow, 5 one-based{}",
        if rtu { " (RTU over TCP)" } else { "" },
        if late { " and late" } else { "" },
        close_after.map_or(String::new(), |answers| format!(
            "; closes after {answers} answers"
        )),
    );
    if rtu {
        sim::serve_rtu_over_tcp(listener, units).await
    } else {
        sim::serve_tcp(listener, units, false).await
    }
}
