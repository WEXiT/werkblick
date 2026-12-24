//! Program start: single instance, window, shutdown.

use crate::api::{router, App};
use crate::kernel::KernelProcess;
use crate::store::Store;
use crate::Options;
use anyhow::{Context, Result};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use werkblick_measure::Measurer;

/// Background tabs may be throttled to one timer per minute.
const IDLE_LIMIT: Duration = Duration::from_secs(200);

pub fn run(o: Options) -> Result<()> {
    let files: Vec<PathBuf> = o.files.iter().map(|f| std::path::absolute(f).unwrap_or_else(|_| f.clone())).collect();
    std::fs::create_dir_all(&o.data_dir).context("Der Datenordner kann nicht angelegt werden")?;
    let lock = o.data_dir.join("instance.json");
    if o.window {
        if let Some(url) = hand_over(&lock, &files) {
            return show(&url, o.default_browser);
        }
    }
    tokio::runtime::Builder::new_multi_thread().enable_all().build()?.block_on(async move {
        let listener = match tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, o.port)).await {
            Ok(l) => l,
            Err(_) => tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?,
        };
        let port = listener.local_addr()?.port();
        let store = Arc::new(Store::new(o.data_dir)?);
        let token = random_token();
        std::fs::write(&lock, json!({"port": port, "token": token}).to_string())?;
        let app = Arc::new(App {
            measure: Measurer { store: store.clone(), kernel: Box::new(KernelProcess::default()) },
            store: store.clone(),
            port,
            token,
            started: Instant::now(),
            last_seen: AtomicU64::new(0),
        });
        let jobs: Vec<String> = files.into_iter().map(|f| store.import(f, None).id).collect();
        let url = window_url(port, &jobs);
        println!("Werkblick läuft unter {url}");
        if o.window {
            show(&url, o.default_browser)?;
        }
        let watch = app.clone();
        let server = axum::serve(listener, router(app));
        tokio::select! {
            r = server => r?,
            _ = idle(watch), if o.window => {}
        }
        let _ = std::fs::remove_file(&lock);
        Ok(())
    })
}

async fn idle(app: Arc<App>) {
    loop {
        tokio::time::sleep(Duration::from_secs(5)).await;
        let seen = Duration::from_millis(app.last_seen.load(Ordering::Relaxed));
        if app.started.elapsed().saturating_sub(seen) > IDLE_LIMIT {
            return;
        }
    }
}

fn window_url(port: u16, jobs: &[String]) -> String {
    let hash = if jobs.is_empty() { String::new() } else { format!("#jobs={}", jobs.join(",")) };
    format!("http://127.0.0.1:{port}/{hash}")
}

/// Passes files to a running instance and returns the address to show.
fn hand_over(lock: &std::path::Path, files: &[PathBuf]) -> Option<String> {
    let v: Value = serde_json::from_slice(&std::fs::read(lock).ok()?).ok()?;
    let (port, token) = (u16::try_from(v["port"].as_u64()?).ok()?, v["token"].as_str()?);
    let body = json!({"paths": files}).to_string();
    let mut s = TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, port).into(), Duration::from_millis(500)).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    write!(
        s,
        "POST /api/open HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-Werkblick-Token: {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
    .ok()?;
    let mut answer = String::new();
    s.read_to_string(&mut answer).ok()?;
    if !answer.starts_with("HTTP/1.1 200") {
        return None;
    }
    let v: Value = serde_json::from_str(answer.split_once("\r\n\r\n")?.1).ok()?;
    let jobs: Vec<String> = v["jobs"].as_array()?.iter().filter_map(|j| j.as_str().map(str::to_owned)).collect();
    Some(window_url(port, &jobs))
}

/// Prefers a chromeless Edge window, falls back to the default browser.
fn show(url: &str, default_browser: bool) -> Result<()> {
    if !default_browser {
        for base in ["ProgramFiles(x86)", "ProgramFiles"] {
            let Some(dir) = std::env::var_os(base) else { continue };
            let edge = PathBuf::from(dir).join("Microsoft/Edge/Application/msedge.exe");
            if edge.exists() && std::process::Command::new(edge).arg(format!("--app={url}")).spawn().is_ok() {
                return Ok(());
            }
        }
    }
    let (cmd, args): (&str, &[&str]) =
        if cfg!(windows) { ("rundll32", &["url.dll,FileProtocolHandler"]) } else { ("xdg-open", &[]) };
    std::process::Command::new(cmd).args(args).arg(url).spawn().context("Es konnte kein Browser geöffnet werden")?;
    Ok(())
}

fn random_token() -> String {
    use std::hash::{BuildHasher, Hasher};
    // RandomState is seeded by the operating system.
    (0..4)
        .map(|i| {
            let mut h = std::collections::hash_map::RandomState::new().build_hasher();
            h.write_u32(i);
            format!("{:016x}", h.finish())
        })
        .collect()
}

pub fn report_error(message: &str) {
    eprintln!("Fehler: {message}");
    #[cfg(all(windows, not(debug_assertions)))]
    {
        #[link(name = "user32")]
        extern "system" {
            fn MessageBoxW(h: *mut std::ffi::c_void, text: *const u16, caption: *const u16, kind: u32) -> i32;
        }
        if std::env::args().nth(1).is_some_and(|a| a.starts_with("worker-") || a == "write-fixture") {
            return;
        }
        let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
        // SAFETY: both strings are NUL-terminated and outlive the call.
        unsafe { MessageBoxW(std::ptr::null_mut(), wide(message).as_ptr(), wide("Werkblick").as_ptr(), 0x10) };
    }
}
