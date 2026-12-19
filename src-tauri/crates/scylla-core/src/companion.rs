use crate::audio::{AudioTranscriptionRequest, AudioTranscriptionResult};
#[cfg(not(target_os = "android"))]
use crate::engine;
use crate::engine::{
    InferenceRequest, InferenceResponse, StreamChunkEvent, StreamThinkSplitter,
};
#[cfg(not(target_os = "android"))]
use crate::hardware;
#[cfg(not(target_os = "android"))]
use crate::sidecars;
use crate::sidecars::{MediaGenerationRequest, MediaGenerationResult};
#[cfg(not(target_os = "android"))]
use crate::updater::APP_VERSION;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::net::{IpAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
#[cfg(not(target_os = "android"))]
use std::sync::OnceLock;
use std::time::Duration;
#[cfg(not(target_os = "android"))]
use tokio::io::{AsyncReadExt, AsyncWriteExt};
#[cfg(not(target_os = "android"))]
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{oneshot, Mutex};

pub const DEFAULT_COMPANION_PORT: u16 = 11445;
#[cfg(not(target_os = "android"))]
const MAX_HTTP_BODY_BYTES: usize = 64 * 1024 * 1024; // 64 MB (for multimodal images / audio)

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionHostStatus {
    pub running: bool,
    pub port: u16,
    pub bind_addresses: Vec<String>,
    pub pairing_token: String,
    pub pairing_uri: Option<String>,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CompanionClientConfig {
    pub enabled: bool,
    pub host: String,
    pub token: String,
    pub auto_fallback: bool,
}

impl Default for CompanionClientConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            host: String::new(),
            token: String::new(),
            auto_fallback: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionRemoteStatus {
    pub reachable: bool,
    pub authenticated: bool,
    pub version: Option<String>,
    pub desktop_os: Option<String>,
    pub desktop_gpu: Option<String>,
    pub loaded_llm_models: Vec<String>,
    pub comfyui_online: bool,
    pub whisper_online: bool,
    pub latency_ms: Option<u64>,
    pub detail: String,
}

/// Constant-time token comparison to prevent timing side-channels on bearer token auth.
pub fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() || ab.is_empty() {
        return false;
    }
    let mut diff: u8 = 0;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Generate a fresh 256-bit cryptographically random hex pairing token.
pub fn generate_pairing_token() -> String {
    format!(
        "scylla_{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

/// Normalize a user-supplied Desktop Companion host (`192.168.1.50` -> `http://192.168.1.50:11445`).
pub fn normalize_companion_host(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("Desktop Companion host cannot be empty.".to_string());
    }
    let with_scheme = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else if trimmed.contains(':') {
        format!("http://{}", trimmed)
    } else {
        format!("http://{}:{}", trimmed, DEFAULT_COMPANION_PORT)
    };
    let parsed = reqwest::Url::parse(&with_scheme)
        .map_err(|e| format!("Invalid Desktop Companion URL '{}': {}", raw, e))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Companion host must use http:// or https://".to_string());
    }
    if parsed.host_str().is_none() {
        return Err("Companion URL must include a LAN IP or hostname.".to_string());
    }
    Ok(with_scheme.trim_end_matches('/').to_string())
}

/// Parse a `scylla://pair?host=...&token=...` pairing URI into `(host, token)`.
pub fn parse_pairing_uri(uri: &str) -> Result<(String, String), String> {
    let trimmed = uri.trim();
    if !trimmed.starts_with("scylla://pair") {
        return Err("Pairing URI must start with scylla://pair?".to_string());
    }
    let query = trimmed
        .split_once('?')
        .map(|(_, q)| q)
        .ok_or_else(|| "Pairing URI is missing query parameters.".to_string())?;
    let mut host = String::new();
    let mut token = String::new();
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            let decoded = url_decode_simple(v);
            match k {
                "host" => host = decoded,
                "token" => token = decoded,
                _ => {}
            }
        }
    }
    let normalized = normalize_companion_host(&host)?;
    if token.trim().is_empty() {
        return Err("Pairing URI is missing bearer token.".to_string());
    }
    Ok((normalized, token.trim().to_string()))
}

fn url_decode_simple(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Detect the primary non-loopback LAN IPv4 address for display in Desktop Companion settings.
pub fn detect_lan_ipv4_addresses() -> Vec<String> {
    let mut addrs = Vec::new();
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        // Connecting a UDP socket does not emit network packets; it asks the OS routing table
        // for the preferred outbound LAN interface.
        if sock.connect("192.0.2.1:80").is_ok() {
            if let Ok(local) = sock.local_addr() {
                if let IpAddr::V4(v4) = local.ip() {
                    if !v4.is_loopback() && !v4.is_unspecified() {
                        addrs.push(v4.to_string());
                    }
                }
            }
        }
    }
    if addrs.is_empty() {
        addrs.push("127.0.0.1".to_string());
    }
    addrs
}

// ── Desktop Companion Host Server (Opt-In Authenticated LAN Bridge) ─────────

struct ActiveCompanionHost {
    port: u16,
    token: String,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

#[derive(Clone)]
pub struct CompanionHostManager {
    state: Arc<Mutex<Option<ActiveCompanionHost>>>,
    token_cache: Arc<Mutex<String>>,
}

impl Default for CompanionHostManager {
    fn default() -> Self {
        Self::new(generate_pairing_token())
    }
}

impl CompanionHostManager {
    pub fn new(initial_token: String) -> Self {
        let tok = if initial_token.trim().is_empty() {
            generate_pairing_token()
        } else {
            initial_token
        };
        Self {
            state: Arc::new(Mutex::new(None)),
            token_cache: Arc::new(Mutex::new(tok)),
        }
    }

    pub async fn status(&self) -> CompanionHostStatus {
        let guard = self.state.lock().await;
        let token = self.token_cache.lock().await.clone();
        let addrs = detect_lan_ipv4_addresses();
        if let Some(active) = guard.as_ref() {
            let primary_ip = addrs.first().cloned().unwrap_or_else(|| "127.0.0.1".to_string());
            let pairing_uri = format!(
                "scylla://pair?host=http%3A%2F%2F{}%3A{}&token={}",
                primary_ip, active.port, active.token
            );
            CompanionHostStatus {
                running: true,
                port: active.port,
                bind_addresses: addrs
                    .into_iter()
                    .map(|ip| format!("http://{}:{}", ip, active.port))
                    .collect(),
                pairing_token: active.token.clone(),
                pairing_uri: Some(pairing_uri),
                detail: format!(
                    "Desktop Companion LAN host listening on port {} with mandatory Bearer token authentication.",
                    active.port
                ),
            }
        } else {
            CompanionHostStatus {
                running: false,
                port: DEFAULT_COMPANION_PORT,
                bind_addresses: addrs
                    .into_iter()
                    .map(|ip| format!("http://{}:{}", ip, DEFAULT_COMPANION_PORT))
                    .collect(),
                pairing_token: token,
                pairing_uri: None,
                detail: "Desktop Companion LAN host is OFF (zero LAN exposure until explicitly enabled).".to_string(),
            }
        }
    }

    pub async fn rotate_token(&self) -> CompanionHostStatus {
        let new_tok = generate_pairing_token();
        {
            let mut tc = self.token_cache.lock().await;
            *tc = new_tok.clone();
        }
        let restart_port = {
            let guard = self.state.lock().await;
            guard.as_ref().map(|a| a.port)
        };
        if let Some(port) = restart_port {
            let _ = self.stop().await;
            let _ = self.start(Some(port), Some(new_tok)).await;
        }
        self.status().await
    }

    pub async fn start(
        &self,
        port: Option<u16>,
        override_token: Option<String>,
    ) -> Result<CompanionHostStatus, String> {
        #[cfg(target_os = "android")]
        {
            let _ = (port, override_token);
            return Err("Desktop Companion host server runs only on Windows/macOS/Linux Desktop.".to_string());
        }

        #[cfg(not(target_os = "android"))]
        {
            self.stop().await;
            let bind_port = port.unwrap_or(DEFAULT_COMPANION_PORT);
            let token = match override_token.filter(|s| !s.trim().is_empty()) {
                Some(t) => {
                    let mut tc = self.token_cache.lock().await;
                    *tc = t.clone();
                    t
                }
                None => self.token_cache.lock().await.clone(),
            };

            let listener = TcpListener::bind(("0.0.0.0", bind_port))
                .await
                .map_err(|e| format!("Failed binding Desktop Companion host on port {}: {}", bind_port, e))?;
            let actual_port = listener
                .local_addr()
                .map(|a| a.port())
                .unwrap_or(bind_port);

            let (tx, mut rx) = oneshot::channel::<()>();
            let tok_arc = Arc::new(token.clone());

            tokio::spawn(async move {
                loop {
                    tokio::select! {
                        _ = &mut rx => {
                            break;
                        }
                        accept_res = listener.accept() => {
                            if let Ok((stream, _peer)) = accept_res {
                                let tok = tok_arc.clone();
                                tokio::spawn(async move {
                                    let _ = handle_companion_connection(stream, &tok).await;
                                });
                            }
                        }
                    }
                }
            });

            {
                let mut guard = self.state.lock().await;
                *guard = Some(ActiveCompanionHost {
                    port: actual_port,
                    token,
                    shutdown_tx: Some(tx),
                });
            }

            Ok(self.status().await)
        }
    }

    pub async fn stop(&self) {
        let mut guard = self.state.lock().await;
        if let Some(mut active) = guard.take() {
            if let Some(tx) = active.shutdown_tx.take() {
                let _ = tx.send(());
            }
        }
    }
}

#[cfg(not(target_os = "android"))]
async fn handle_companion_connection(mut stream: TcpStream, expected_token: &str) -> Result<(), String> {
    let mut header_buf = Vec::with_capacity(4096);
    let mut tmp = [0u8; 2048];
    let header_end: usize;

    loop {
        let n = tokio::time::timeout(Duration::from_secs(15), stream.read(&mut tmp))
            .await
            .map_err(|_| "Request timeout".to_string())?
            .map_err(|e| format!("Read error: {}", e))?;
        if n == 0 {
            return Ok(());
        }
        header_buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = find_double_crlf(&header_buf) {
            header_end = pos;
            break;
        }
        if header_buf.len() > 64 * 1024 {
            write_json_response(&mut stream, 431, "Request Header Fields Too Large", &serde_json::json!({"error": "headers too large"})).await?;
            return Ok(());
        }
    }

    let header_str = String::from_utf8_lossy(&header_buf[..header_end]).to_string();
    let mut lines = header_str.lines();
    let req_line = lines.next().unwrap_or("");
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_path = parts.next().unwrap_or("/");
    let path = raw_path.split('?').next().unwrap_or("/");

    let mut auth_header: Option<String> = None;
    let mut content_length: usize = 0;

    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let kl = k.trim().to_lowercase();
            let val = v.trim();
            if kl == "authorization" {
                auth_header = Some(val.to_string());
            } else if kl == "content-length" {
                content_length = val.parse::<usize>().unwrap_or(0);
            }
        }
    }

    if content_length > MAX_HTTP_BODY_BYTES {
        write_json_response(&mut stream, 413, "Payload Too Large", &serde_json::json!({"error": "payload too large"})).await?;
        return Ok(());
    }

    // Read remaining request body
    let mut body = header_buf[header_end + 4..].to_vec();
    while body.len() < content_length {
        let remaining = content_length - body.len();
        let chunk_size = remaining.min(16_384);
        let mut buf = vec![0u8; chunk_size];
        let n = tokio::time::timeout(Duration::from_secs(30), stream.read(&mut buf))
            .await
            .map_err(|_| "Body read timeout".to_string())?
            .map_err(|e| format!("Body read error: {}", e))?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&buf[..n]);
    }
    body.truncate(content_length);

    // Public unauthenticated ping (reveals only protocol marker & auth requirement)
    if method == "GET" && path == "/api/v1/companion/ping" {
        write_json_response(
            &mut stream,
            200,
            "OK",
            &serde_json::json!({
                "scylla": true,
                "version": APP_VERSION,
                "requiresAuth": true
            }),
        )
        .await?;
        return Ok(());
    }

    // Strict constant-time Bearer token authentication on ALL other routes
    let supplied = auth_header
        .as_deref()
        .and_then(|h| h.strip_prefix("Bearer ").or_else(|| h.strip_prefix("bearer ")))
        .unwrap_or("");
    if !constant_time_eq(supplied.trim(), expected_token) {
        write_json_response(
            &mut stream,
            401,
            "Unauthorized",
            &serde_json::json!({
                "error": "Invalid or missing Desktop Companion Bearer token."
            }),
        )
        .await?;
        return Ok(());
    }

    match (method, path) {
        ("GET", "/api/v1/companion/status") => {
            static CACHED_HW: OnceLock<hardware::HardwareProfile> = OnceLock::new();
            let hw_opt = if let Some(hw) = CACHED_HW.get() {
                Some(hw.clone())
            } else {
                let handle = tokio::task::spawn_blocking(|| {
                    CACHED_HW.get_or_init(hardware::scan_hardware).clone()
                });
                tokio::time::timeout(Duration::from_millis(2000), handle)
                    .await
                    .ok()
                    .and_then(|res| res.ok())
            };
            let runtimes = tokio::time::timeout(
                Duration::from_millis(1500),
                engine::detect_local_runtimes(),
            )
            .await
            .unwrap_or_default();
            let loaded_llm_models: Vec<String> = runtimes
                .iter()
                .filter(|r| r.kind == "llm" && r.online)
                .flat_map(|r| r.loaded_models.clone())
                .collect();
            let comfyui_online = runtimes.iter().any(|r| r.kind == "media" && r.online);
            let whisper_online = runtimes
                .iter()
                .any(|r| r.id == "scylla-whisper" && r.online);
            let (desktop_os, gpu_label) = if let Some(hw) = hw_opt {
                let label = hw
                    .gpus
                    .first()
                    .map(|g| format!("{} ({:.0} GB)", g.name, g.vram_gb))
                    .unwrap_or_else(|| format!("{} ({:.0} GB RAM)", hw.cpu_brand, hw.total_ram_gb));
                (format!("{}/{}", hw.os, hw.arch), label)
            } else {
                (
                    format!("{}/{}", std::env::consts::OS, std::env::consts::ARCH),
                    "Desktop Host (scanning GPU...)".to_string(),
                )
            };

            let payload = CompanionRemoteStatus {
                reachable: true,
                authenticated: true,
                version: Some(APP_VERSION.to_string()),
                desktop_os: Some(desktop_os),
                desktop_gpu: Some(gpu_label),
                loaded_llm_models,
                comfyui_online,
                whisper_online,
                latency_ms: None,
                detail: "Connected to Scylla Desktop Companion over authenticated LAN.".to_string(),
            };
            write_json_response(&mut stream, 200, "OK", &payload).await?;
        }
        ("POST", "/api/v1/companion/chat/stream") => {
            let Ok(mut req) = serde_json::from_slice::<InferenceRequest>(&body) else {
                write_json_response(&mut stream, 400, "Bad Request", &serde_json::json!({"error": "Invalid InferenceRequest JSON"})).await?;
                return Ok(());
            };
            // Resolve active desktop LLM endpoint automatically if caller passed companion sentinel
            let runtimes = engine::detect_local_runtimes().await;
            if let Some(online_llm) = runtimes.into_iter().find(|r| r.kind == "llm" && r.online) {
                req.endpoint = online_llm.endpoint;
                if req.model.trim().is_empty() || req.model == "companion-auto" {
                    if let Some(m) = online_llm.loaded_models.first() {
                        req.model = m.clone();
                    }
                }
            } else {
                write_json_response(
                    &mut stream,
                    503,
                    "Service Unavailable",
                    &serde_json::json!({"error": "No local LLM runtime is running on Desktop Scylla. Start llama-server, MLX, or Ollama on Desktop first."}),
                )
                .await?;
                return Ok(());
            }

            let upstream_url = format!("{}/v1/chat/completions", req.endpoint.trim_end_matches('/'));
            let upstream_body = serde_json::json!({
                "model": req.model,
                "messages": req.messages,
                "temperature": req.temperature.unwrap_or(0.7),
                "max_tokens": req.max_tokens.unwrap_or(4096),
                "stream": true,
                "stream_options": { "include_usage": true }
            });
            let client = reqwest::Client::builder()
                .timeout(Duration::from_secs(600))
                .build()
                .unwrap_or_else(|_| reqwest::Client::new());
            match client.post(&upstream_url).json(&upstream_body).send().await {
                Ok(resp) if resp.status().is_success() => {
                    let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: close\r\nTransfer-Encoding: chunked\r\n\r\n";
                    stream.write_all(head.as_bytes()).await.map_err(|e| e.to_string())?;
                    let mut byte_stream = resp.bytes_stream();
                    while let Some(Ok(chunk)) = byte_stream.next().await {
                        if chunk.is_empty() {
                            continue;
                        }
                        let prefix = format!("{:x}\r\n", chunk.len());
                        if stream.write_all(prefix.as_bytes()).await.is_err()
                            || stream.write_all(&chunk).await.is_err()
                            || stream.write_all(b"\r\n").await.is_err()
                        {
                            break;
                        }
                        let _ = stream.flush().await;
                    }
                    let _ = stream.write_all(b"0\r\n\r\n").await;
                    let _ = stream.flush().await;
                }
                Ok(resp) => {
                    let st = resp.status().as_u16();
                    let err_txt = resp.text().await.unwrap_or_default();
                    write_json_response(&mut stream, st, "Upstream Error", &serde_json::json!({"error": err_txt})).await?;
                }
                Err(e) => {
                    write_json_response(&mut stream, 502, "Bad Gateway", &serde_json::json!({"error": e.to_string()})).await?;
                }
            }
        }
        ("POST", "/api/v1/companion/media") => {
            let Ok(req) = serde_json::from_slice::<MediaGenerationRequest>(&body) else {
                write_json_response(&mut stream, 400, "Bad Request", &serde_json::json!({"error": "Invalid MediaGenerationRequest JSON"})).await?;
                return Ok(());
            };
            match sidecars::run_comfyui_media_generation(req).await {
                Ok(res) => write_json_response(&mut stream, 200, "OK", &res).await?,
                Err(err) => write_json_response(&mut stream, 503, "Service Unavailable", &serde_json::json!({"error": err})).await?,
            }
        }
        ("POST", "/api/v1/companion/audio/transcribe") => {
            let Ok(req) = serde_json::from_slice::<AudioTranscriptionRequest>(&body) else {
                write_json_response(&mut stream, 400, "Bad Request", &serde_json::json!({"error": "Invalid AudioTranscriptionRequest JSON"})).await?;
                return Ok(());
            };
            match crate::audio::transcribe_audio(req).await {
                Ok(res) => write_json_response(&mut stream, 200, "OK", &res).await?,
                Err(err) => write_json_response(&mut stream, 503, "Service Unavailable", &serde_json::json!({"error": err})).await?,
            }
        }
        _ => {
            write_json_response(&mut stream, 404, "Not Found", &serde_json::json!({"error": "Unknown companion route"})).await?;
        }
    }

    Ok(())
}

#[cfg(not(target_os = "android"))]
fn find_double_crlf(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

#[cfg(not(target_os = "android"))]
async fn write_json_response<T: Serialize>(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    payload: &T,
) -> Result<(), String> {
    let body = serde_json::to_vec(payload).unwrap_or_else(|_| b"{}".to_vec());
    let head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        status,
        reason,
        body.len()
    );
    stream.write_all(head.as_bytes()).await.map_err(|e| e.to_string())?;
    stream.write_all(&body).await.map_err(|e| e.to_string())?;
    stream.flush().await.map_err(|e| e.to_string())?;
    Ok(())
}

// ── Android / Client Side (Authenticated LAN Offload + Seamless Fallback) ───

pub async fn probe_companion(host: &str, token: &str) -> CompanionRemoteStatus {
    let base = match normalize_companion_host(host) {
        Ok(u) => u,
        Err(err) => {
            return CompanionRemoteStatus {
                reachable: false,
                authenticated: false,
                version: None,
                desktop_os: None,
                desktop_gpu: None,
                loaded_llm_models: vec![],
                comfyui_online: false,
                whisper_online: false,
                latency_ms: None,
                detail: err,
            };
        }
    };

    let started = std::time::Instant::now();
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_millis(1800))
        .timeout(Duration::from_millis(6000))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let url = format!("{}/api/v1/companion/status", base);
    match client
        .get(&url)
        .header(reqwest::header::AUTHORIZATION, format!("Bearer {}", token.trim()))
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => {
            let latency_ms = started.elapsed().as_millis() as u64;
            match resp.json::<CompanionRemoteStatus>().await {
                Ok(mut st) => {
                    st.latency_ms = Some(latency_ms);
                    st
                }
                Err(e) => CompanionRemoteStatus {
                    reachable: true,
                    authenticated: false,
                    version: None,
                    desktop_os: None,
                    desktop_gpu: None,
                    loaded_llm_models: vec![],
                    comfyui_online: false,
                    whisper_online: false,
                    latency_ms: Some(latency_ms),
                    detail: format!("Invalid companion response JSON: {}", e),
                },
            }
        }
        Ok(resp) if resp.status() == reqwest::StatusCode::UNAUTHORIZED => CompanionRemoteStatus {
            reachable: true,
            authenticated: false,
            version: None,
            desktop_os: None,
            desktop_gpu: None,
            loaded_llm_models: vec![],
            comfyui_online: false,
            whisper_online: false,
            latency_ms: Some(started.elapsed().as_millis() as u64),
            detail: "Desktop Companion reached, but Bearer pairing token was rejected (HTTP 401). Re-copy the pairing token from Desktop Settings.".to_string(),
        },
        Ok(resp) => CompanionRemoteStatus {
            reachable: true,
            authenticated: false,
            version: None,
            desktop_os: None,
            desktop_gpu: None,
            loaded_llm_models: vec![],
            comfyui_online: false,
            whisper_online: false,
            latency_ms: Some(started.elapsed().as_millis() as u64),
            detail: format!("Desktop Companion returned HTTP {}.", resp.status()),
        },
        Err(_) => CompanionRemoteStatus {
            reachable: false,
            authenticated: false,
            version: None,
            desktop_os: None,
            desktop_gpu: None,
            loaded_llm_models: vec![],
            comfyui_online: false,
            whisper_online: false,
            latency_ms: None,
            detail: "Desktop Companion is unreachable on this Wi-Fi/LAN. Automatic fallback to 100% offline on-device phone inference is active.".to_string(),
        },
    }
}

pub async fn run_companion_chat_stream<F>(
    host: &str,
    token: &str,
    req: InferenceRequest,
    cancel_flag: Option<Arc<AtomicBool>>,
    mut on_event: F,
) -> Result<InferenceResponse, String>
where
    F: FnMut(StreamChunkEvent),
{
    let base = normalize_companion_host(host)?;
    let request_id = req
        .request_id
        .clone()
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let url = format!("{}/api/v1/companion/chat/stream", base);

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_millis(2500))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    let started = std::time::Instant::now();
    let resp = client
        .post(&url)
        .header(reqwest::header::AUTHORIZATION, format!("Bearer {}", token.trim()))
        .json(&req)
        .send()
        .await
        .map_err(|e| format!("Desktop Companion unreachable at {}: {}", base, e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!("Desktop Companion HTTP {}: {}", status, text));
    }

    let mut content_acc = String::new();
    let mut reasoning_acc = String::new();
    let mut splitter = StreamThinkSplitter::new();
    let mut token_chunks: u64 = 0;
    let mut usage_tokens: Option<f64> = None;
    let mut cancelled = false;
    let mut line_buf = String::new();

    let mut stream = resp.bytes_stream();
    'outer: while let Some(chunk_res) = stream.next().await {
        if cancel_flag
            .as_ref()
            .map(|f| f.load(Ordering::SeqCst))
            .unwrap_or(false)
        {
            cancelled = true;
            break 'outer;
        }
        let bytes = chunk_res.map_err(|e| format!("Companion SSE stream error: {}", e))?;
        line_buf.push_str(&String::from_utf8_lossy(&bytes));
        while let Some(nl_pos) = line_buf.find('\n') {
            let line = line_buf[..nl_pos].trim_end_matches('\r').to_string();
            line_buf.drain(..=nl_pos);
            let trimmed = line.trim();
            let Some(payload) = trimmed.strip_prefix("data:") else {
                continue;
            };
            let payload = payload.trim();
            if payload == "[DONE]" {
                break 'outer;
            }
            let Ok(json) = serde_json::from_str::<serde_json::Value>(payload) else {
                continue;
            };
            if let Some(toks) = json["usage"]["completion_tokens"].as_f64() {
                usage_tokens = Some(toks);
            }
            let delta = &json["choices"][0]["delta"];
            if let Some(rc) = delta["reasoning_content"].as_str() {
                if !rc.is_empty() {
                    token_chunks += 1;
                    reasoning_acc.push_str(rc);
                    let elapsed = started.elapsed().as_millis() as u64;
                    let tps = ((usage_tokens.unwrap_or(token_chunks as f64)
                        / (elapsed as f64 / 1000.0).max(0.05))
                        * 10.0)
                        .round()
                        / 10.0;
                    on_event(StreamChunkEvent {
                        request_id: request_id.clone(),
                        kind: "reasoning".to_string(),
                        delta: rc.to_string(),
                        tokens_per_sec: Some(tps),
                        elapsed_ms: elapsed,
                        tool_calls: vec![],
                    });
                }
            }
            if let Some(piece) = delta["content"].as_str() {
                if !piece.is_empty() {
                    token_chunks += 1;
                    let elapsed = started.elapsed().as_millis() as u64;
                    let tps = ((usage_tokens.unwrap_or(token_chunks as f64)
                        / (elapsed as f64 / 1000.0).max(0.05))
                        * 10.0)
                        .round()
                        / 10.0;
                    for (is_think, seg) in splitter.push(piece) {
                        if seg.is_empty() {
                            continue;
                        }
                        if is_think {
                            reasoning_acc.push_str(&seg);
                            on_event(StreamChunkEvent {
                                request_id: request_id.clone(),
                                kind: "reasoning".to_string(),
                                delta: seg,
                                tokens_per_sec: Some(tps),
                                elapsed_ms: elapsed,
                                tool_calls: vec![],
                            });
                        } else {
                            content_acc.push_str(&seg);
                            on_event(StreamChunkEvent {
                                request_id: request_id.clone(),
                                kind: "token".to_string(),
                                delta: seg,
                                tokens_per_sec: Some(tps),
                                elapsed_ms: elapsed,
                                tool_calls: vec![],
                            });
                        }
                    }
                }
            }
        }
    }

    for (is_think, seg) in splitter.finish() {
        if seg.is_empty() {
            continue;
        }
        let elapsed = started.elapsed().as_millis() as u64;
        if is_think {
            reasoning_acc.push_str(&seg);
            on_event(StreamChunkEvent {
                request_id: request_id.clone(),
                kind: "reasoning".to_string(),
                delta: seg,
                tokens_per_sec: None,
                elapsed_ms: elapsed,
                tool_calls: vec![],
            });
        } else {
            content_acc.push_str(&seg);
            on_event(StreamChunkEvent {
                request_id: request_id.clone(),
                kind: "token".to_string(),
                delta: seg,
                tokens_per_sec: None,
                elapsed_ms: elapsed,
                tool_calls: vec![],
            });
        }
    }

    let elapsed_ms = started.elapsed().as_millis() as u64;
    let final_tps = if token_chunks > 0 || usage_tokens.is_some() {
        Some(
            ((usage_tokens.unwrap_or(token_chunks as f64)
                / (elapsed_ms as f64 / 1000.0).max(0.05))
                * 10.0)
                .round()
                / 10.0,
        )
    } else {
        None
    };

    on_event(StreamChunkEvent {
        request_id,
        kind: "done".to_string(),
        delta: String::new(),
        tokens_per_sec: final_tps,
        elapsed_ms,
        tool_calls: vec![],
    });

    Ok(InferenceResponse {
        content: content_acc.trim().to_string(),
        reasoning: if reasoning_acc.trim().is_empty() {
            None
        } else {
            Some(reasoning_acc.trim().to_string())
        },
        model: format!("{} (Desktop Companion)", req.model),
        tokens_per_sec: final_tps,
        elapsed_ms,
        tool_calls: vec![],
        cancelled,
    })
}

pub async fn run_companion_media(
    host: &str,
    token: &str,
    req: MediaGenerationRequest,
) -> Result<MediaGenerationResult, String> {
    let base = normalize_companion_host(host)?;
    let url = format!("{}/api/v1/companion/media", base);
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_millis(2500))
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    let resp = client
        .post(&url)
        .header(reqwest::header::AUTHORIZATION, format!("Bearer {}", token.trim()))
        .json(&req)
        .send()
        .await
        .map_err(|e| format!("Desktop Companion media offload failed: {}", e))?;

    if !resp.status().is_success() {
        let st = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Desktop Companion ComfyUI HTTP {}: {}", st, body));
    }

    resp.json::<MediaGenerationResult>()
        .await
        .map_err(|e| format!("Invalid Companion media JSON: {}", e))
}

pub async fn transcribe_via_companion(
    host: &str,
    token: &str,
    req: AudioTranscriptionRequest,
) -> Result<AudioTranscriptionResult, String> {
    let base = normalize_companion_host(host)?;
    let url = format!("{}/api/v1/companion/audio/transcribe", base);
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_millis(2500))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    let resp = client
        .post(&url)
        .header(reqwest::header::AUTHORIZATION, format!("Bearer {}", token.trim()))
        .json(&req)
        .send()
        .await
        .map_err(|e| format!("Desktop Companion audio offload failed: {}", e))?;

    if !resp.status().is_success() {
        let st = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Desktop Companion Whisper HTTP {}: {}", st, body));
    }

    resp.json::<AudioTranscriptionResult>()
        .await
        .map_err(|e| format!("Invalid Companion Whisper JSON: {}", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_hosts_and_parses_pairing_uris() {
        assert_eq!(
            normalize_companion_host("192.168.1.42").unwrap(),
            "http://192.168.1.42:11445"
        );
        assert_eq!(
            normalize_companion_host("http://10.0.0.5:11445/").unwrap(),
            "http://10.0.0.5:11445"
        );
        let (h, t) = parse_pairing_uri(
            "scylla://pair?host=http%3A%2F%2F192.168.1.15%3A11445&token=scylla_secret123",
        )
        .unwrap();
        assert_eq!(h, "http://192.168.1.15:11445");
        assert_eq!(t, "scylla_secret123");
    }

    #[test]
    fn constant_time_eq_validates_tokens_strictly() {
        assert!(constant_time_eq("abc123", "abc123"));
        assert!(!constant_time_eq("abc123", "abc124"));
        assert!(!constant_time_eq("abc123", "abc12"));
        assert!(!constant_time_eq("", ""));
    }

    #[cfg(not(target_os = "android"))]
    #[tokio::test]
    async fn companion_host_enforces_bearer_auth_and_serves_status() {
        let token = generate_pairing_token();
        let mgr = CompanionHostManager::new(token.clone());
        let st = mgr.start(Some(0), Some(token.clone())).await.expect("starts host on ephemeral port");
        assert!(st.running);
        assert!(st.port > 0);
        let host = format!("http://127.0.0.1:{}", st.port);

        // Wrong token must be rejected (HTTP 401)
        let bad = probe_companion(&host, "wrong-token").await;
        assert!(bad.reachable);
        assert!(!bad.authenticated);

        // Valid token succeeds
        let good = probe_companion(&host, &token).await;
        assert!(good.reachable);
        assert!(good.authenticated);
        assert!(good.version.is_some());

        mgr.stop().await;
    }
}
