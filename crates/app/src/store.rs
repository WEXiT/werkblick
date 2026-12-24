//! Import jobs, on-disk cache and loaded documents.

use crate::kernel::{worker_command, MARK};
use anyhow::{ensure, Context, Result};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::SystemTime;
use tokio::io::{AsyncBufReadExt, BufReader};
use werkblick_core::model::CACHE_VERSION;
use werkblick_core::{import, SceneFile};
use werkblick_measure::{Library, Loaded};

/// Cached models are dropped, oldest first, beyond this size.
const CACHE_LIMIT: u64 = 8 << 30;
const MEMORY_LIMIT: usize = 4 << 30;

#[derive(Debug, Clone, Serialize)]
pub struct Job {
    pub id: String,
    pub name: String,
    /// queued | read | transfer | tessellate | write | done | failed
    pub stage: String,
    pub progress: f64,
    pub document: Option<String>,
    pub error: Option<String>,
}

struct JobEntry {
    job: Job,
    task: Option<tokio::task::AbortHandle>,
}

pub struct Store {
    root: PathBuf,
    jobs: Mutex<HashMap<String, JobEntry>>,
    loaded: Mutex<Vec<(String, Arc<Loaded>)>>,
    counter: AtomicU64,
    slots: tokio::sync::Semaphore,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Removes a directory when dropped.
pub struct TempDir(pub PathBuf);
impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

impl Store {
    pub fn new(root: PathBuf) -> Result<Self> {
        let upload = root.join("upload");
        let _ = std::fs::remove_dir_all(&upload);
        std::fs::create_dir_all(&upload)?;
        std::fs::create_dir_all(root.join("cache"))?;
        let s = Self {
            root,
            jobs: Default::default(),
            loaded: Default::default(),
            counter: AtomicU64::new(1),
            slots: tokio::sync::Semaphore::new(2),
        };
        s.prune();
        Ok(s)
    }

    pub fn upload_dir(&self) -> Result<TempDir> {
        let n = self.counter.fetch_add(1, Ordering::Relaxed);
        let dir = self.root.join("upload").join(format!("{}-{n}", std::process::id()));
        std::fs::create_dir_all(&dir)?;
        Ok(TempDir(dir))
    }

    /// Starts the import of `file`. `hold` keeps uploaded files alive.
    pub fn import(self: &Arc<Self>, file: PathBuf, hold: Option<Arc<TempDir>>) -> Job {
        let id = self.counter.fetch_add(1, Ordering::Relaxed).to_string();
        let name = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let job = Job { id: id.clone(), name: name.clone(), stage: "queued".into(), progress: 0.0, document: None, error: None };
        lock(&self.jobs).insert(id.clone(), JobEntry { job: job.clone(), task: None });
        let me = self.clone();
        let key = id.clone();
        let task = tokio::spawn(async move {
            let result = me.run(&key, &file, &name).await;
            drop(hold);
            me.update(&key, |j| match result {
                Ok(doc) => {
                    j.stage = "done".into();
                    j.progress = 1.0;
                    j.document = Some(doc);
                }
                Err(e) => {
                    j.stage = "failed".into();
                    j.error = Some(format!("{e:#}"));
                }
            });
        });
        if let Some(e) = lock(&self.jobs).get_mut(&id) {
            e.task = Some(task.abort_handle());
        }
        job
    }

    fn update(&self, id: &str, f: impl FnOnce(&mut Job)) {
        if let Some(e) = lock(&self.jobs).get_mut(id) {
            f(&mut e.job);
        }
    }

    pub fn job(&self, id: &str) -> Option<Job> {
        lock(&self.jobs).get(id).map(|e| e.job.clone())
    }

    /// Aborts the task; the worker is killed with it.
    pub fn cancel(&self, id: &str) {
        if let Some(t) = lock(&self.jobs).remove(id).and_then(|e| e.task) {
            t.abort();
        }
    }

    async fn run(&self, job: &str, file: &Path, name: &str) -> Result<String> {
        import::format_of(file).context("Dieses Dateiformat wird nicht unterstützt")?;
        let _slot = self.slots.acquire().await?;
        let source = file.to_path_buf();
        let id = tokio::task::spawn_blocking(move || fingerprint(&source)).await??;
        let dir = self.root.join("cache").join(&id);
        if self.scene_file(&id).is_ok() {
            // Refresh the timestamp used for pruning.
            let _ = std::fs::write(dir.join("used"), b"");
            return Ok(id);
        }
        let part = TempDir(self.root.join("cache").join(format!("{id}.{job}.part")));
        let mut child = tokio::process::Command::from(worker_command())
            .arg("worker-import")
            .arg(file)
            .arg(&part.0)
            .arg(name)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .context("Der Import konnte nicht gestartet werden")?;
        let mut lines = BufReader::new(child.stdout.take().context("stdout")?).split(b'\n');
        let mut error = None;
        while let Some(line) = lines.next_segment().await? {
            let text = String::from_utf8_lossy(&line);
            let Some(json) = text.strip_prefix(MARK) else { continue };
            let v: serde_json::Value = serde_json::from_str(json).unwrap_or_default();
            if let Some(e) = v["error"].as_str() {
                error = Some(e.to_owned());
            } else if let Some(stage) = v["stage"].as_str() {
                self.update(job, |j| {
                    j.stage = stage.into();
                    j.progress = v["progress"].as_f64().unwrap_or(0.0);
                });
            }
        }
        let status = child.wait().await?;
        if let Some(e) = error {
            anyhow::bail!(e);
        }
        ensure!(status.success(), "Die Datei ist beschädigt oder zu komplex: Der Import wurde unerwartet beendet");
        if self.scene_file(&id).is_err() {
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::rename(&part.0, &dir).context("Der Zwischenspeicher ist nicht beschreibbar")?;
        }
        Ok(id)
    }

    fn dir(&self, id: &str) -> Result<PathBuf> {
        ensure!(!id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_hexdigit()), "Ungültige Dokumentkennung");
        Ok(self.root.join("cache").join(id))
    }

    pub fn scene_file(&self, id: &str) -> Result<SceneFile> {
        let bytes = std::fs::read(self.dir(id)?.join("scene.json")).context("Das Modell ist nicht mehr vorhanden")?;
        let scene: SceneFile = serde_json::from_slice(&bytes)?;
        ensure!(scene.version == CACHE_VERSION, "Der Zwischenspeicher ist veraltet");
        Ok(scene)
    }

    pub fn mesh_path(&self, id: &str) -> Result<PathBuf> {
        Ok(self.dir(id)?.join("mesh.bin"))
    }

    fn prune(&self) {
        let mut entries: Vec<(SystemTime, u64, PathBuf)> = Vec::new();
        for e in std::fs::read_dir(self.root.join("cache")).into_iter().flatten().flatten() {
            let dir = e.path();
            if dir.extension().is_some_and(|x| x == "part") {
                let _ = std::fs::remove_dir_all(&dir);
                continue;
            }
            let files: Vec<_> =
                std::fs::read_dir(&dir).into_iter().flatten().flatten().filter_map(|f| f.metadata().ok()).collect();
            let used = files.iter().filter_map(|m| m.modified().ok()).max().unwrap_or(SystemTime::UNIX_EPOCH);
            entries.push((used, files.iter().map(|m| m.len()).sum(), dir));
        }
        entries.sort_by_key(|e| std::cmp::Reverse(e.0));
        let mut total = 0;
        for (_, size, dir) in entries {
            total += size;
            if total > CACHE_LIMIT {
                let _ = std::fs::remove_dir_all(dir);
            }
        }
    }
}

impl Library for Store {
    fn load(&self, id: &str) -> Result<Arc<Loaded>> {
        let mut list = lock(&self.loaded);
        if let Some(i) = list.iter().position(|l| l.0 == id) {
            let e = list.remove(i);
            list.push(e.clone());
            return Ok(e.1);
        }
        let scene = self.scene_file(id)?;
        let dir = self.dir(id)?;
        let mesh = std::fs::read(dir.join("mesh.bin"))?;
        let fitted = || Ok(std::fs::read(dir.join("fitted.json"))?);
        let l = Arc::new(Loaded::new(id, scene, &mesh, fitted, dir.to_string_lossy().into_owned())?);
        list.push((id.to_owned(), l.clone()));
        while list.len() > 1 && list.iter().map(|l| l.1.doc.memory()).sum::<usize>() > MEMORY_LIMIT {
            list.remove(0);
        }
        Ok(l)
    }
}

/// Content hash; companions (materials, buffers) take part.
fn fingerprint(file: &Path) -> Result<String> {
    let mut h = Sha256::new();
    h.update(CACHE_VERSION.to_le_bytes());
    // The name is shown in the tree and thus part of the cached result.
    h.update(file.file_name().unwrap_or_default().to_string_lossy().as_bytes());
    let mut files = vec![file.to_path_buf()];
    if matches!(import::extension(file).as_str(), "obj" | "gltf") {
        let mut extra: Vec<PathBuf> = std::fs::read_dir(file.parent().unwrap_or(Path::new(".")))?
            .flatten()
            .map(|e| e.path())
            .filter(|p| import::COMPANIONS.contains(&import::extension(p).as_str()))
            .collect();
        extra.sort();
        files.extend(extra);
    }
    let mut buf = vec![0; 1 << 20];
    for f in files {
        let mut r = std::fs::File::open(&f).context("Die Datei kann nicht gelesen werden")?;
        loop {
            let n = r.read(&mut buf)?;
            if n == 0 {
                break;
            }
            h.update(&buf[..n]);
        }
    }
    Ok(h.finalize().iter().take(16).map(|b| format!("{b:02x}")).collect())
}
