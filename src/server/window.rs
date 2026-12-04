//! The start opens the page in an app window of a Chromium browser (no address bar, no tabs),
//! with the user's normal profile, and otherwise in a tab of the default browser
//! (docs/concept-bacnetio-sync-2.md, part D).
//!
//! Copied from bacnetio (src/server/window.rs), unchanged except for the name in this comment and
//! the concept it points to.

use std::io;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// Width and height of a new app window; the browser keeps it on the screen.
const WINDOW_SIZE: (u32, u32) = (1366, 800);

/// How the start shows the page.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Open {
    /// A window of its own, if there is a browser that can make one.
    Window,
    /// A tab in the default browser (`--tab`).
    Tab,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum System {
    Windows,
    Linux,
    /// macOS and the rest: the default browser only.
    Other,
}

/// A program to start and its arguments.
#[derive(Debug, PartialEq, Eq)]
struct Launch {
    program: PathBuf,
    args: Vec<String>,
}

/// Shows `url`; true if it opened in a window of its own. What did not work is printed.
pub fn open_page(open: Open, url: &str) -> bool {
    let system = if cfg!(windows) {
        System::Windows
    } else if cfg!(target_os = "linux") {
        System::Linux
    } else {
        System::Other
    };
    // without a screen there is nothing to open; the address is in the console
    if system == System::Linux
        && std::env::var_os("DISPLAY").is_none()
        && std::env::var_os("WAYLAND_DISPLAY").is_none()
    {
        return false;
    }
    let browsers = match open {
        Open::Window => candidates(system, &folders(system))
            .into_iter()
            .filter(|path| path.is_file())
            .collect(),
        Open::Tab => Vec::new(),
    };
    if open == Open::Window && browsers.is_empty() {
        println!("No browser for a window of its own found; using the default browser.");
    }
    show(system, &browsers, url, start_app_window, start_default)
}

/// The first browser that starts gets the app window; without one, the default browser.
fn show(
    system: System,
    browsers: &[PathBuf],
    url: &str,
    mut app: impl FnMut(&Launch) -> io::Result<()>,
    default: impl FnOnce(&Launch) -> io::Result<()>,
) -> bool {
    for browser in browsers {
        match app(&app_window(browser, url, WINDOW_SIZE)) {
            Ok(()) => return true,
            Err(error) => println!("Cannot start {}: {error}", browser.display()),
        }
    }
    if default(&default_browser(system, url)).is_err() {
        println!("Open {url} in your browser.");
    }
    false
}

/// Where the folders to look in come from: install folders on Windows, the PATH on Linux.
fn folders(system: System) -> Vec<PathBuf> {
    let variable = |name: &str| std::env::var_os(name).unwrap_or_default();
    match system {
        System::Windows => ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"]
            .map(|name| PathBuf::from(variable(name)))
            .to_vec(),
        System::Linux => std::env::split_paths(&variable("PATH")).collect(),
        System::Other => Vec::new(),
    }
}

/// Where a browser with app windows may be, the preferred one first.
fn candidates(system: System, folders: &[PathBuf]) -> Vec<PathBuf> {
    let programs: &[&str] = match system {
        System::Windows => &[
            "Microsoft/Edge/Application/msedge.exe",
            "Google/Chrome/Application/chrome.exe",
        ],
        System::Linux => &["google-chrome", "chromium", "chromium-browser"],
        System::Other => &[],
    };
    programs
        .iter()
        .flat_map(|program| {
            folders
                .iter()
                // an empty or relative entry would look in the current folder
                .filter(|folder| folder.is_absolute())
                .map(move |folder| folder.join(program))
        })
        .collect()
}

/// No `--user-data-dir`: in the user's own profile the page keeps its settings.
fn app_window(browser: &Path, url: &str, (width, height): (u32, u32)) -> Launch {
    Launch {
        program: browser.to_path_buf(),
        args: vec![
            format!("--app={url}"),
            format!("--window-size={width},{height}"),
        ],
    }
}

fn default_browser(system: System, url: &str) -> Launch {
    let (program, args): (&str, &[&str]) = match system {
        // "start" is a cmd built-in; the empty title keeps the URL from being taken as title
        System::Windows => ("cmd", &["/C", "start", "", url]),
        System::Linux => ("xdg-open", &[url]),
        System::Other => ("open", &[url]),
    };
    Launch {
        program: program.into(),
        args: args.iter().map(ToString::to_string).collect(),
    }
}

/// A browser started here may be the user's whole browser: it must not print into the console,
/// nor be closed along with bacnetio by Ctrl+C in its terminal.
fn start_app_window(launch: &Launch) -> io::Result<()> {
    let mut command = Command::new(&launch.program);
    command
        .args(&launch.args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    command.spawn().map(drop)
}

fn start_default(launch: &Launch) -> io::Result<()> {
    Command::new(&launch.program)
        .args(&launch.args)
        .spawn()
        .map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    const URL: &str = "http://127.0.0.1:8081/";

    /// An absolute folder on the system the test runs on.
    fn folder(name: &str) -> PathBuf {
        std::env::temp_dir().join(name)
    }

    /// What `show` starts when the programs in `broken` cannot be started.
    fn started(browsers: &[&str], broken: &[&str]) -> (bool, Vec<Launch>) {
        let browsers: Vec<PathBuf> = browsers.iter().map(PathBuf::from).collect();
        let started = std::cell::RefCell::new(Vec::new());
        let start = |launch: &Launch| {
            let fails = broken.iter().any(|name| launch.program == Path::new(name));
            started.borrow_mut().push(Launch {
                program: launch.program.clone(),
                args: launch.args.clone(),
            });
            if fails {
                Err(io::Error::from(io::ErrorKind::PermissionDenied))
            } else {
                Ok(())
            }
        };
        let window = show(System::Linux, &browsers, URL, start, start);
        (window, started.into_inner())
    }

    #[test]
    fn an_app_window_is_asked_for_with_the_address_and_size_in_the_users_profile() {
        let launch = app_window(Path::new("msedge"), URL, WINDOW_SIZE);
        assert_eq!(launch.program, Path::new("msedge"));
        assert_eq!(
            launch.args,
            ["--app=http://127.0.0.1:8081/", "--window-size=1366,800"]
        );
    }

    #[test]
    fn on_windows_edge_comes_before_chrome_in_every_install_folder() {
        let folders = [folder("x86"), folder("programs"), folder("local")];
        let edge = "Microsoft/Edge/Application/msedge.exe";
        let chrome = "Google/Chrome/Application/chrome.exe";
        let expected: Vec<PathBuf> = [edge, chrome]
            .iter()
            .flat_map(|program| folders.iter().map(move |folder| folder.join(program)))
            .collect();
        assert_eq!(candidates(System::Windows, &folders), expected);
    }

    #[test]
    fn on_linux_chrome_comes_before_chromium_and_the_current_folder_is_not_searched() {
        let folders = [folder("a"), PathBuf::new(), PathBuf::from("."), folder("b")];
        let expected: Vec<PathBuf> = ["google-chrome", "chromium", "chromium-browser"]
            .iter()
            .flat_map(|name| [folder("a").join(name), folder("b").join(name)])
            .collect();
        assert_eq!(candidates(System::Linux, &folders), expected);
        assert!(candidates(System::Other, &folders).is_empty());
    }

    #[test]
    fn the_first_browser_that_starts_gets_the_window() {
        let (window, launches) = started(&["edge", "chrome", "chromium"], &["edge"]);
        assert!(window);
        let programs: Vec<&Path> = launches.iter().map(|l| l.program.as_path()).collect();
        assert_eq!(programs, [Path::new("edge"), Path::new("chrome")]);
    }

    #[test]
    fn without_a_browser_that_starts_the_default_browser_opens_the_page() {
        for (browsers, broken) in [(vec![], vec![]), (vec!["chromium"], vec!["chromium"])] {
            let (window, launches) = started(&browsers, &broken);
            assert!(!window);
            assert_eq!(launches.last(), Some(&default_browser(System::Linux, URL)));
            assert_eq!(launches.len(), browsers.len() + 1);
        }
    }

    #[test]
    fn the_default_browser_is_opened_by_each_systems_own_command() {
        let line = |system| {
            let launch = default_browser(system, URL);
            format!("{} {}", launch.program.display(), launch.args.join("|"))
        };
        assert_eq!(line(System::Windows), format!("cmd /C|start||{URL}"));
        assert_eq!(line(System::Linux), format!("xdg-open {URL}"));
        assert_eq!(line(System::Other), format!("open {URL}"));
    }
}
