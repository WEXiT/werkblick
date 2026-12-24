//! Client for the kernel worker process: restarts it after crashes and hangs.

use anyhow::{bail, Context, Result};
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{channel, Receiver};
use std::sync::Mutex;
use std::time::Duration;
use werkblick_measure::protocol::{Kernel, Reply, Request};

/// Prefix of protocol lines on a worker's stdout.
pub const MARK: char = '\u{1e}';

struct Process {
    child: Child,
    stdin: ChildStdin,
    lines: Receiver<String>,
}

impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub struct KernelProcess(Mutex<Option<Process>>);

impl Kernel for KernelProcess {
    /// Blocking; call from a blocking task.
    fn call(&self, request: &Request, timeout: Duration) -> Result<Reply> {
        let mut slot = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if slot.is_none() {
            *slot = Some(start()?);
        }
        let p = slot.as_mut().context("CAD-Kernel nicht verfügbar")?;
        let sent = writeln!(p.stdin, "{}", serde_json::to_string(request)?).and_then(|_| p.stdin.flush());
        let line = match sent {
            Ok(()) => p.lines.recv_timeout(timeout).ok(),
            Err(_) => None,
        };
        let Some(line) = line else {
            // Crashed or hanging: the next call gets a fresh process.
            *slot = None;
            bail!("Der CAD-Kernel konnte diese Berechnung nicht ausführen");
        };
        match serde_json::from_str(&line)? {
            Reply::Error(e) => bail!(e),
            r => Ok(r),
        }
    }
}

fn start() -> Result<Process> {
    let mut child = worker_command()
        .arg("worker-kernel")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .context("Der CAD-Kernel konnte nicht gestartet werden")?;
    let stdin = child.stdin.take().context("stdin")?;
    let stdout = child.stdout.take().context("stdout")?;
    let (tx, lines) = channel();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).split(b'\n') {
            let Ok(line) = line else { break };
            if let Some(json) = String::from_utf8_lossy(&line).strip_prefix(MARK) {
                if tx.send(json.to_owned()).is_err() {
                    break;
                }
            }
        }
    });
    Ok(Process { child, stdin, lines })
}

/// This executable, prepared to run as a hidden worker.
pub fn worker_command() -> Command {
    let mut c = Command::new(std::env::current_exe().unwrap_or_else(|_| "werkblick".into()));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        c.creation_flags(CREATE_NO_WINDOW);
    }
    c
}
