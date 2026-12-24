#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]
//! Werkblick: local web server, kernel worker and command line.

mod api;
mod kernel;
mod launch;
mod store;
mod worker;

use anyhow::Result;
use std::path::PathBuf;

pub struct Options {
    pub files: Vec<PathBuf>,
    pub port: u16,
    pub data_dir: PathBuf,
    /// Open a window at start and quit once the last window is closed.
    pub window: bool,
    pub default_browser: bool,
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let result = match args.get(1).map(String::as_str) {
        Some("worker-import") => worker::import(&args[2..]),
        Some("worker-kernel") => worker::kernel(),
        #[cfg(debug_assertions)] // test data for tests/http.rs
        Some("write-fixture") => worker::fixture(&args[2..]),
        _ => parse().and_then(launch::run),
    };
    if let Err(e) = result {
        launch::report_error(&format!("{e:#}"));
        std::process::exit(1);
    }
}

fn parse() -> Result<Options> {
    use lexopt::prelude::*;
    let base = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    let mut o = Options { files: vec![], port: 7413, data_dir: base.join("Werkblick"), window: true, default_browser: false };
    let mut p = lexopt::Parser::from_env();
    while let Some(arg) = p.next()? {
        match arg {
            Long("port") => o.port = p.value()?.parse()?,
            Long("data-dir") => o.data_dir = p.value()?.into(),
            Long("server") => o.window = false,
            Long("browser") => o.default_browser = true,
            Value(v) => o.files.push(v.into()),
            _ => return Err(arg.unexpected().into()),
        }
    }
    Ok(o)
}
