use std::path::PathBuf;

use clap::Parser;
use modbusio::{
    server::{self, Open},
    storage,
};

mod cli;

#[derive(Parser)]
#[command(
    version = concat!(env!("CARGO_PKG_VERSION"), " ", env!("MODBUSIO_COMMIT")),
    about = "Modbus browser. Without a command it opens in a window of its own."
)]
struct Cli {
    #[command(subcommand)]
    command: Option<cli::Command>,
    /// Port of the local web server
    #[arg(long, default_value_t = server::DEFAULT_PORT, global = true)]
    web_port: u16,
    /// Do not open the browser
    #[arg(long)]
    no_browser: bool,
    /// Open a tab in the default browser instead of a window of its own
    #[arg(long, conflicts_with = "no_browser")]
    tab: bool,
    /// Folder for the write log, profiles and sites (default: the user's local application data)
    #[arg(long, value_name = "DIR", global = true)]
    data_dir: Option<PathBuf>,
    /// Offer the loopback interface as an adapter, for the browser tests' simulated devices
    #[arg(long, hide = true)]
    test_loopback: bool,
}

impl Cli {
    /// How the start without a command shows the page; `None` with `--no-browser`.
    fn open(&self) -> Option<Open> {
        if self.no_browser {
            None
        } else if self.tab {
            Some(Open::Tab)
        } else {
            Some(Open::Window)
        }
    }
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();
    let open = cli.open();
    let data_dir = cli.data_dir.or_else(storage::default_dir);
    let Some(command) = cli.command else {
        let served = server::serve(cli.web_port, open, data_dir, cli.test_loopback).await;
        if let Err(error) = &served {
            eprintln!("Error: {error:#}");
            wait_for_enter();
        }
        return served;
    };
    cli::run(command, data_dir, cli.web_port).await
}

/// A double-clicked program on Windows closes its window at once; keep the error readable.
fn wait_for_enter() {
    if cfg!(windows) {
        eprintln!("Press Enter to close.");
        let _ = std::io::stdin().read_line(&mut String::new());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn open(arguments: &[&str]) -> Option<Option<Open>> {
        Cli::try_parse_from(arguments).ok().map(|cli| cli.open())
    }

    #[test]
    fn the_start_opens_a_window_a_tab_or_nothing() {
        assert_eq!(open(&["modbusio"]), Some(Some(Open::Window)));
        assert_eq!(open(&["modbusio", "--tab"]), Some(Some(Open::Tab)));
        assert_eq!(open(&["modbusio", "--no-browser"]), Some(None));
        assert_eq!(open(&["modbusio", "--tab", "--no-browser"]), None);
    }
}
