//! HTTP interface. Bound to the loopback interface only; requests from other
//! web sites are rejected.

use crate::store::Store;
use anyhow::{Context, Result};
use axum::body::Body;
use axum::extract::{DefaultBodyLimit, Multipart, Path, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri};
use axum::middleware::{from_fn_with_state, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Instant;
use tokio::io::AsyncWriteExt;
use werkblick_core::import;
use werkblick_core::section::Plane;
use werkblick_measure::{Library, Measurer, NodeRef, Pick, Selection};

#[derive(rust_embed::RustEmbed)]
#[folder = "../../web/dist"]
struct Assets;

pub struct App {
    pub store: Arc<Store>,
    pub measure: Measurer,
    pub port: u16,
    /// Authorises other local instances to hand over files.
    pub token: String,
    pub started: Instant,
    /// Milliseconds since start of the last sign of life of a window.
    pub last_seen: AtomicU64,
}

type Shared = Arc<App>;

pub struct ApiError(StatusCode, anyhow::Error);
impl<E: Into<anyhow::Error>> From<E> for ApiError {
    fn from(e: E) -> Self {
        Self(StatusCode::UNPROCESSABLE_ENTITY, e.into())
    }
}
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error": format!("{:#}", self.1)}))).into_response()
    }
}
type Api<T> = std::result::Result<T, ApiError>;

pub fn router(app: Shared) -> Router {
    Router::new()
        .route("/api/info", get(info))
        .route("/api/ping", post(|| async { StatusCode::NO_CONTENT }))
        .route("/api/import", post(upload).layer(DefaultBodyLimit::disable()))
        .route("/api/open", post(open))
        .route("/api/jobs/{id}", get(job).merge(delete(cancel)))
        .route("/api/documents/{id}/scene", get(scene))
        .route("/api/documents/{id}/mesh", get(mesh))
        .route("/api/measure/entity", post(entity))
        .route("/api/measure/pair", post(pair))
        .route("/api/measure/points", post(points))
        .route("/api/measure/wall", post(wall))
        .route("/api/properties", post(properties))
        .route("/api/section", post(section))
        .fallback(asset)
        .layer(from_fn_with_state(app.clone(), guard))
        .with_state(app)
}

/// Blocks DNS rebinding (foreign Host) and cross-site requests.
async fn guard(State(app): State<Shared>, request: Request, next: Next) -> Response {
    let h = request.headers();
    let text = |n: &str| h.get(n).and_then(|v| v.to_str().ok());
    let own = [format!("127.0.0.1:{}", app.port), format!("localhost:{}", app.port)];
    let host = text("host").is_some_and(|v| own.iter().any(|o| o == v));
    let origin = text("origin").is_none_or(|v| own.iter().any(|o| v.strip_prefix("http://") == Some(o)));
    let api = request.uri().path().starts_with("/api/");
    let site = !api || text("sec-fetch-site").is_none_or(|s| s == "same-origin" || s == "none");
    if !host || !origin || !site {
        return (StatusCode::FORBIDDEN, "Zugriff verweigert").into_response();
    }
    app.last_seen.store(app.started.elapsed().as_millis() as u64, Ordering::Relaxed);
    let mut r = next.run(request).await;
    let out = r.headers_mut();
    for (k, v) in [
        ("content-security-policy", "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"),
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "no-referrer"),
        ("cross-origin-resource-policy", "same-origin"),
    ] {
        out.insert(k, HeaderValue::from_static(v));
    }
    r
}

async fn asset(method: Method, uri: Uri) -> Response {
    if method != Method::GET && method != Method::HEAD {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let path = match uri.path().trim_start_matches('/') {
        "" => "index.html",
        p => p,
    };
    let Some(file) = Assets::get(path) else { return StatusCode::NOT_FOUND.into_response() };
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    let cache = if path.starts_with("assets/") { "public, max-age=31536000, immutable" } else { "no-cache" };
    ([(header::CONTENT_TYPE, mime.as_ref()), (header::CACHE_CONTROL, cache)], file.data).into_response()
}

async fn info() -> Json<Value> {
    let formats: Vec<Value> = import::FORMATS
        .iter()
        .map(|f| json!({"name": f.name, "extensions": f.extensions, "exact": f.exact}))
        .collect();
    Json(json!({"name": "werkblick", "version": env!("CARGO_PKG_VERSION"), "formats": formats, "companions": import::COMPANIONS}))
}

/// Stores the files of one drop side by side, then imports every model.
async fn upload(State(app): State<Shared>, mut form: Multipart) -> Api<Json<Value>> {
    let dir = Arc::new(app.store.upload_dir()?);
    let mut models = Vec::new();
    let mut skipped = Vec::new();
    while let Some(mut field) = form.next_field().await? {
        let Some(name) = field.file_name().and_then(safe_name) else { continue };
        let path = dir.0.join(&name);
        let known = import::format_of(&path).is_some();
        if !known && !import::COMPANIONS.contains(&import::extension(&path).as_str()) {
            skipped.push(name);
            continue;
        }
        let mut out = tokio::fs::File::create(&path).await?;
        while let Some(chunk) = field.chunk().await? {
            out.write_all(&chunk).await?;
        }
        out.flush().await?;
        if known && !models.contains(&path) {
            models.push(path);
        }
    }
    let jobs: Vec<_> = models.into_iter().map(|m| app.store.import(m, Some(dir.clone()))).collect();
    Ok(Json(json!({"jobs": jobs, "skipped": skipped})))
}

/// Last path component without characters Windows forbids.
fn safe_name(raw: &str) -> Option<String> {
    let base = raw.rsplit(['/', '\\']).next()?;
    let s: String = base.chars().map(|c| if c.is_control() || "<>:\"|?*".contains(c) { '_' } else { c }).collect();
    let s = s.trim_end_matches(['.', ' ']);
    // Keep the extension when shortening overly long names.
    let n = s.chars().count();
    let s: String = if n > 120 { s.chars().skip(n - 120).collect() } else { s.into() };
    (!s.is_empty()).then_some(s)
}

#[derive(Deserialize)]
struct Open {
    paths: Vec<PathBuf>,
}

/// Used by a second program start to pass its files to the running instance.
async fn open(State(app): State<Shared>, headers: HeaderMap, Json(o): Json<Open>) -> Api<Json<Value>> {
    if headers.get("x-werkblick-token").and_then(|v| v.to_str().ok()) != Some(app.token.as_str()) {
        return Err(ApiError(StatusCode::FORBIDDEN, anyhow::anyhow!("Zugriff verweigert")));
    }
    let jobs: Vec<_> = o.paths.into_iter().map(|p| app.store.import(p, None).id).collect();
    Ok(Json(json!({"jobs": jobs})))
}

async fn job(State(app): State<Shared>, Path(id): Path<String>) -> Api<Json<Value>> {
    let j = app.store.job(&id).context("Operation not found").map_err(|e| ApiError(StatusCode::NOT_FOUND, e))?;
    Ok(Json(serde_json::to_value(j)?))
}

async fn cancel(State(app): State<Shared>, Path(id): Path<String>) -> StatusCode {
    app.store.cancel(&id);
    StatusCode::NO_CONTENT
}

async fn blocking<T: Send + 'static>(app: Shared, f: impl FnOnce(&App) -> Result<T> + Send + 'static) -> Api<T> {
    Ok(tokio::task::spawn_blocking(move || f(&app)).await??)
}

async fn scene(State(app): State<Shared>, Path(id): Path<String>) -> Api<Json<Value>> {
    let s = blocking(app, move |a| a.store.scene_file(&id)).await?;
    Ok(Json(serde_json::to_value(s)?))
}

async fn mesh(State(app): State<Shared>, Path(id): Path<String>) -> Api<Response> {
    let data = tokio::fs::read(app.store.mesh_path(&id)?).await.context("The model is no longer available")?;
    // Load in the background so that the first measurement is instantaneous.
    tokio::task::spawn_blocking(move || app.store.load(&id).map(|_| ()));
    Ok(([(header::CONTENT_TYPE, "application/octet-stream")], Body::from(data)).into_response())
}

async fn entity(State(app): State<Shared>, Json(p): Json<Pick>) -> Api<Json<Value>> {
    Ok(Json(blocking(app, move |a| Ok(serde_json::to_value(a.measure.entity(&p)?)?)).await?))
}

#[derive(Deserialize)]
struct PairRequest {
    a: Pick,
    b: Pick,
}

async fn pair(State(app): State<Shared>, Json(p): Json<PairRequest>) -> Api<Json<Value>> {
    Ok(Json(blocking(app, move |a| Ok(serde_json::to_value(a.measure.pair(&p.a, &p.b)?)?)).await?))
}

async fn points(State(app): State<Shared>, Json(p): Json<Vec<Pick>>) -> Api<Json<Value>> {
    Ok(Json(blocking(app, move |a| a.measure.three_points(&p)).await?))
}

#[derive(Deserialize)]
struct WallRequest {
    pick: Pick,
    visible: Vec<NodeRef>,
}

async fn wall(State(app): State<Shared>, Json(p): Json<WallRequest>) -> Api<Json<Value>> {
    Ok(Json(blocking(app, move |a| Ok(serde_json::to_value(a.measure.wall(&p.pick, &p.visible)?)?)).await?))
}

async fn properties(State(app): State<Shared>, Json(s): Json<Selection>) -> Api<Json<Value>> {
    Ok(Json(blocking(app, move |a| a.measure.properties(&s.nodes, s.frame.as_ref())).await?))
}

#[derive(Deserialize)]
struct SectionRequest {
    plane: Plane,
    nodes: Vec<NodeRef>,
}

async fn section(State(app): State<Shared>, Json(r): Json<SectionRequest>) -> Api<Response> {
    let data = blocking(app, move |a| a.measure.section(r.plane, &r.nodes)).await?;
    Ok(([(header::CONTENT_TYPE, "application/octet-stream")], data).into_response())
}

#[cfg(test)]
mod tests {
    use super::safe_name;

    #[test]
    fn file_names_cannot_escape() {
        assert_eq!(safe_name("..\\..\\a/b.stl").as_deref(), Some("b.stl"));
        assert_eq!(safe_name("a:b?.stp").as_deref(), Some("a_b_.stp"));
        assert_eq!(safe_name(".."), None);
        assert_eq!(safe_name("x/"), None);
        assert!(safe_name(&("ä".repeat(300) + ".step")).unwrap().ends_with(".step"));
    }
}
