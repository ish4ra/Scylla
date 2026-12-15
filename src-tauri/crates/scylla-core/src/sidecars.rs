use crate::hardware::{ComputeBackend, HardwareProfile};
use base64::Engine as _;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::{Child, Command};
use tokio::sync::Mutex;

pub const DEFAULT_LLAMA_PORT: u16 = 11439;
pub const DEFAULT_MLX_PORT: u16 = 11440;
pub const DEFAULT_COMFY_PORT: u16 = 8188;
pub const DEFAULT_WHISPER_PORT: u16 = 11441;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum SidecarKind {
    LlamaServer,
    MlxServer,
    ComfyUi,
    WhisperServer,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SidecarStatus {
    pub kind: SidecarKind,
    pub name: String,
    pub supported: bool,
    pub installed: bool,
    pub running: bool,
    pub version: Option<String>,
    pub binary_path: Option<String>,
    pub endpoint: String,
    pub pid: Option<u32>,
    pub active_model: Option<String>,
    pub recommended_backend: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SidecarProgressEvent {
    pub kind: SidecarKind,
    pub stage: String,
    pub percent: Option<f64>,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReleaseAsset {
    pub name: String,
    pub browser_download_url: String,
    pub size: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SelectedLlamaAssets {
    pub primary_name: String,
    pub primary_url: String,
    pub companion_name: Option<String>,
    pub companion_url: Option<String>,
    pub backend_label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaGenerationRequest {
    pub comfy_endpoint: Option<String>,
    pub prompt: String,
    pub negative_prompt: Option<String>,
    pub checkpoint: Option<String>,
    pub width: u32,
    pub height: u32,
    pub steps: u32,
    pub seed: u64,
    pub kind: String, // "image" | "video"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaGenerationResult {
    pub kind: String,
    pub prompt_id: String,
    pub filename: String,
    pub data_url: String,
    pub elapsed_ms: u64,
}

struct ManagedProcess {
    child: Child,
    pid: Option<u32>,
    port: u16,
    active_model: Option<String>,
}

/// Thread-safe lifecycle manager for Scylla's auto-managed local runtimes
/// (`llama-server`, `mlx_lm.server`, and `ComfyUI`).
#[derive(Clone, Default)]
pub struct SidecarManager {
    processes: Arc<Mutex<HashMap<SidecarKind, ManagedProcess>>>,
}

pub fn default_runtimes_dir() -> PathBuf {
    crate::hardware::scylla_data_dir().join("runtimes")
}

pub fn llama_runtime_dir() -> PathBuf {
    default_runtimes_dir().join("llama-server")
}

pub fn mlx_venv_dir() -> PathBuf {
    default_runtimes_dir().join("mlx-venv")
}

pub fn comfyui_dir() -> PathBuf {
    default_runtimes_dir().join("comfyui")
}

pub fn whisper_runtime_dir() -> PathBuf {
    default_runtimes_dir().join("whisper-server")
}

fn exe_suffix() -> &'static str {
    if cfg!(target_os = "windows") {
        ".exe"
    } else {
        ""
    }
}

fn venv_python(venv_root: &Path) -> PathBuf {
    if cfg!(target_os = "windows") {
        venv_root.join("Scripts").join("python.exe")
    } else {
        venv_root.join("bin").join("python3")
    }
}

/// Locate an installed `llama-server` binary inside Scylla's managed folder or system PATH.
pub fn find_llama_server_binary() -> Option<PathBuf> {
    let bin_name = format!("llama-server{}", exe_suffix());
    let root = llama_runtime_dir();

    // Direct or nested inside extracted release directory
    let direct = root.join(&bin_name);
    if direct.is_file() {
        return Some(direct);
    }
    let build_bin = root.join("build").join("bin").join(&bin_name);
    if build_bin.is_file() {
        return Some(build_bin);
    }
    if root.exists() {
        if let Some(found) = find_file_recursive(&root, &bin_name, 3) {
            return Some(found);
        }
    }

    // Fallback: check system PATH
    which_in_path(&bin_name)
}

/// Locate an installed `whisper-server` binary or isolated Python faster-whisper bridge script.
pub fn find_whisper_server_binary() -> Option<PathBuf> {
    let bin_name = format!("whisper-server{}", exe_suffix());
    let root = whisper_runtime_dir();

    let direct = root.join(&bin_name);
    if direct.is_file() {
        return Some(direct);
    }
    if root.exists() {
        if let Some(found) = find_file_recursive(&root, &bin_name, 3) {
            return Some(found);
        }
    }
    which_in_path(&bin_name)
}

pub fn find_whisper_python_bridge() -> Option<(PathBuf, PathBuf)> {
    let root = whisper_runtime_dir();
    let py = venv_python(&root.join(".venv"));
    let script = root.join("scylla_whisper_bridge.py");
    if py.is_file() && script.is_file() {
        Some((py, script))
    } else {
        None
    }
}

/// Locate any installed Whisper GGML `.bin` model inside `~/.scylla/models/` or `~/.scylla/runtimes/whisper-server/`.
pub fn find_whisper_model() -> Option<PathBuf> {
    let search_dirs = [crate::hardware::default_models_dir(), whisper_runtime_dir()];
    for dir in search_dirs {
        if let Ok(entries) = std::fs::read_dir(&dir) {
            let mut candidates: Vec<PathBuf> = entries
                .flatten()
                .map(|e| e.path())
                .filter(|p| {
                    p.is_file()
                        && p.file_name()
                            .and_then(|n| n.to_str())
                            .map(|n| {
                                let l = n.to_lowercase();
                                l.starts_with("ggml-") && l.ends_with(".bin")
                            })
                            .unwrap_or(false)
                })
                .collect();
            candidates.sort();
            if let Some(first) = candidates.into_iter().next() {
                return Some(first);
            }
        }
    }
    None
}

/// Locate a companion `mmproj*.gguf` file next to a Vision GGUF model so `llama-server` enables multimodal input.
pub fn find_matching_mmproj(model_path: &Path) -> Option<PathBuf> {
    let parent = model_path.parent()?;
    let stem = model_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    let is_vlm_hint = stem.contains("vl")
        || stem.contains("vision")
        || stem.contains("pixtral")
        || stem.contains("llava")
        || stem.contains("gemma-3");
    if !is_vlm_hint {
        return None;
    }
    let entries = std::fs::read_dir(parent).ok()?;
    let mut fallback: Option<PathBuf> = None;
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let name = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_lowercase();
        if !name.contains("mmproj") || !name.ends_with(".gguf") {
            continue;
        }
        if (stem.contains("qwen") && name.contains("qwen"))
            || (stem.contains("pixtral") && name.contains("pixtral"))
            || (stem.contains("gemma") && name.contains("gemma"))
            || (stem.contains("llava") && name.contains("llava"))
        {
            return Some(p);
        }
        if fallback.is_none() {
            fallback = Some(p);
        }
    }
    fallback
}

fn find_file_recursive(dir: &Path, target_name: &str, max_depth: usize) -> Option<PathBuf> {
    if max_depth == 0 {
        return None;
    }
    let entries = std::fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() && p.file_name().and_then(|n| n.to_str()) == Some(target_name) {
            return Some(p);
        }
        if p.is_dir() {
            if let Some(found) = find_file_recursive(&p, target_name, max_depth - 1) {
                return Some(found);
            }
        }
    }
    None
}

fn which_in_path(binary: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(binary);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn read_version_marker(dir: &Path) -> Option<String> {
    std::fs::read_to_string(dir.join(".scylla-version"))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Select the best prebuilt `ggml-org/llama.cpp` GitHub Release asset for the user's hardware.
pub fn select_llama_release_asset(
    hw: &HardwareProfile,
    assets: &[ReleaseAsset],
) -> Option<SelectedLlamaAssets> {
    let is_archive = |name: &str| {
        let lower = name.to_lowercase();
        lower.ends_with(".zip") || lower.ends_with(".tar.gz") || lower.ends_with(".tgz")
    };

    let find_matching = |needles: &[&str], excludes: &[&str]| -> Option<&ReleaseAsset> {
        assets.iter().find(|a| {
            let lower = a.name.to_lowercase();
            is_archive(&lower)
                && needles.iter().all(|n| lower.contains(n))
                && excludes.iter().all(|ex| !lower.contains(ex))
        })
    };

    match (hw.os.as_str(), hw.arch.as_str()) {
        ("macos", "aarch64") => {
            let primary = find_matching(&["bin-macos-arm64"], &["xcframework"])?;
            Some(SelectedLlamaAssets {
                primary_name: primary.name.clone(),
                primary_url: primary.browser_download_url.clone(),
                companion_name: None,
                companion_url: None,
                backend_label: "Metal (Apple Silicon)".to_string(),
            })
        }
        ("macos", _) => {
            let primary = find_matching(&["bin-macos-x64"], &["xcframework"])?;
            Some(SelectedLlamaAssets {
                primary_name: primary.name.clone(),
                primary_url: primary.browser_download_url.clone(),
                companion_name: None,
                companion_url: None,
                backend_label: "macOS x64".to_string(),
            })
        }
        ("windows", _) => {
            if hw.recommended_backend == ComputeBackend::Cuda {
                // Prefer CUDA 12.4 build + matching cudart DLL pack so zero CUDA Toolkit install is required
                if let Some(primary) = find_matching(&["bin-win-cuda-12.4-x64"], &["cudart"])
                    .or_else(|| find_matching(&["bin-win-cuda-cu12.4-x64"], &["cudart"]))
                    .or_else(|| find_matching(&["bin-win-cuda", "x64"], &["cudart"]))
                {
                    let companion = find_matching(&["cudart-llama-bin-win-cuda-12.4-x64"], &[])
                        .or_else(|| find_matching(&["cudart-llama-bin-win-cuda-cu12.4-x64"], &[]))
                        .or_else(|| find_matching(&["cudart-llama-bin-win-cuda", "x64"], &[]));
                    return Some(SelectedLlamaAssets {
                        primary_name: primary.name.clone(),
                        primary_url: primary.browser_download_url.clone(),
                        companion_name: companion.map(|c| c.name.clone()),
                        companion_url: companion.map(|c| c.browser_download_url.clone()),
                        backend_label: "NVIDIA CUDA (Windows)".to_string(),
                    });
                }
            }
            if matches!(
                hw.recommended_backend,
                ComputeBackend::Vulkan | ComputeBackend::Rocm | ComputeBackend::Cuda
            ) {
                if let Some(primary) = find_matching(&["bin-win-vulkan-x64"], &[]) {
                    return Some(SelectedLlamaAssets {
                        primary_name: primary.name.clone(),
                        primary_url: primary.browser_download_url.clone(),
                        companion_name: None,
                        companion_url: None,
                        backend_label: "Vulkan GPU (Windows)".to_string(),
                    });
                }
            }
            let primary = find_matching(&["bin-win-cpu-x64"], &[])
                .or_else(|| find_matching(&["bin-win-avx2-x64"], &[]))?;
            Some(SelectedLlamaAssets {
                primary_name: primary.name.clone(),
                primary_url: primary.browser_download_url.clone(),
                companion_name: None,
                companion_url: None,
                backend_label: "CPU AVX2 (Windows)".to_string(),
            })
        }
        _ => {
            // Linux x64 / arm64
            let arch_needle = if hw.arch == "aarch64" { "arm64" } else { "x64" };
            let primary = if matches!(
                hw.recommended_backend,
                ComputeBackend::Vulkan | ComputeBackend::Cuda | ComputeBackend::Rocm
            ) {
                find_matching(&["bin-ubuntu-vulkan", arch_needle], &[])
                    .or_else(|| find_matching(&["bin-ubuntu", arch_needle], &["sycl"]))
            } else {
                find_matching(&["bin-ubuntu", arch_needle], &["vulkan", "sycl"])
            }?;
            Some(SelectedLlamaAssets {
                primary_name: primary.name.clone(),
                primary_url: primary.browser_download_url.clone(),
                companion_name: None,
                companion_url: None,
                backend_label: format!("Linux ({:?})", hw.recommended_backend),
            })
        }
    }
}

/// Safe ZIP extraction with strict Zip Slip path-traversal guard.
pub fn extract_zip_safe(zip_path: &Path, dest_dir: &Path) -> Result<usize, String> {
    let file = std::fs::File::open(zip_path).map_err(|e| format!("Open zip failed: {}", e))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Invalid zip archive: {}", e))?;
    std::fs::create_dir_all(dest_dir).map_err(|e| format!("Create extract dir failed: {}", e))?;

    let mut count = 0usize;
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Read zip entry {} failed: {}", i, e))?;
        let Some(rel_path) = sanitize_archive_path(entry.name()) else {
            return Err(format!("Blocked unsafe archive path: {}", entry.name()));
        };
        let out_path = dest_dir.join(&rel_path);
        if entry.is_dir() {
            std::fs::create_dir_all(&out_path)
                .map_err(|e| format!("Create dir {:?} failed: {}", out_path, e))?;
        } else {
            if let Some(parent) = out_path.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Create parent {:?} failed: {}", parent, e))?;
            }
            let mut out_file = std::fs::File::create(&out_path)
                .map_err(|e| format!("Create file {:?} failed: {}", out_path, e))?;
            std::io::copy(&mut entry, &mut out_file)
                .map_err(|e| format!("Write extracted file {:?} failed: {}", out_path, e))?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if let Some(mode) = entry.unix_mode() {
                    let _ = std::fs::set_permissions(&out_path, std::fs::Permissions::from_mode(mode));
                } else if out_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.starts_with("llama-"))
                    .unwrap_or(false)
                {
                    let _ = std::fs::set_permissions(&out_path, std::fs::Permissions::from_mode(0o755));
                }
            }
            count += 1;
        }
    }
    Ok(count)
}

/// Safe `.tar.gz` extraction with strict path-traversal guard.
pub fn extract_tar_gz_safe(archive_path: &Path, dest_dir: &Path) -> Result<usize, String> {
    let file =
        std::fs::File::open(archive_path).map_err(|e| format!("Open tar.gz failed: {}", e))?;
    let gz = flate2::read::GzDecoder::new(file);
    let mut tar = tar::Archive::new(gz);
    std::fs::create_dir_all(dest_dir).map_err(|e| format!("Create extract dir failed: {}", e))?;

    let mut count = 0usize;
    let entries = tar
        .entries()
        .map_err(|e| format!("Read tar entries failed: {}", e))?;
    for entry_res in entries {
        let mut entry = entry_res.map_err(|e| format!("Read tar entry failed: {}", e))?;
        let raw_path = entry
            .path()
            .map_err(|e| format!("Invalid tar entry path: {}", e))?
            .to_string_lossy()
            .to_string();
        let Some(rel_path) = sanitize_archive_path(&raw_path) else {
            return Err(format!("Blocked unsafe tar path: {}", raw_path));
        };
        let out_path = dest_dir.join(&rel_path);
        if entry.header().entry_type().is_dir() {
            std::fs::create_dir_all(&out_path)
                .map_err(|e| format!("Create dir {:?} failed: {}", out_path, e))?;
        } else if entry.header().entry_type().is_file() {
            if let Some(parent) = out_path.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Create parent {:?} failed: {}", parent, e))?;
            }
            let mut buf = Vec::new();
            entry
                .read_to_end(&mut buf)
                .map_err(|e| format!("Read tar entry bytes failed: {}", e))?;
            std::fs::write(&out_path, &buf)
                .map_err(|e| format!("Write tar file {:?} failed: {}", out_path, e))?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if let Ok(mode) = entry.header().mode() {
                    let _ =
                        std::fs::set_permissions(&out_path, std::fs::Permissions::from_mode(mode));
                }
            }
            count += 1;
        }
    }
    Ok(count)
}

pub fn sanitize_archive_path(raw: &str) -> Option<PathBuf> {
    let normalized = raw.replace('\\', "/");
    let path = Path::new(&normalized);
    let mut clean = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::Normal(part) => clean.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    if clean.as_os_str().is_empty() {
        return None;
    }
    Some(clean)
}

async fn download_url_to_file<F>(
    client: &reqwest::Client,
    url: &str,
    dest: &Path,
    mut on_chunk: F,
) -> Result<(), String>
where
    F: FnMut(u64, Option<u64>),
{
    let allowed = url.starts_with("https://github.com/")
        || url.starts_with("https://objects.githubusercontent.com/")
        || url.starts_with("https://release-assets.githubusercontent.com/")
        || url.starts_with("https://codeload.github.com/");
    if !allowed {
        return Err(format!("Blocked untrusted sidecar download URL: {}", url));
    }

    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Sidecar download request failed: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("Sidecar download returned HTTP {}", resp.status()));
    }
    let total = resp.content_length();
    let mut file = tokio::fs::File::create(dest)
        .await
        .map_err(|e| format!("Failed creating temp archive: {}", e))?;
    let mut downloaded = 0u64;
    let mut stream = resp.bytes_stream();
    let mut last_emit = std::time::Instant::now();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("Stream read failed: {}", e))?;
        file.write_all(&bytes)
            .await
            .map_err(|e| format!("Disk write failed: {}", e))?;
        downloaded += bytes.len() as u64;
        if last_emit.elapsed() >= Duration::from_millis(150) {
            on_chunk(downloaded, total);
            last_emit = std::time::Instant::now();
        }
    }
    on_chunk(downloaded, total);
    file.flush()
        .await
        .map_err(|e| format!("Flush archive failed: {}", e))?;
    Ok(())
}

fn find_system_python() -> Option<String> {
    for candidate in ["python3", "python", "py"] {
        if let Ok(out) = std::process::Command::new(candidate)
            .arg("--version")
            .output()
        {
            if out.status.success() {
                return Some(candidate.to_string());
            }
        }
    }
    None
}

impl SidecarManager {
    pub fn new() -> Self {
        Self::default()
    }

    /// Inspect installation and live running status of all auto-managed sidecars.
    pub async fn inspect_sidecars(&self, hw: &HardwareProfile) -> Vec<SidecarStatus> {
        if cfg!(target_os = "android") || hw.os == "android" {
            return vec![
                SidecarStatus {
                    kind: SidecarKind::LlamaServer,
                    name: "In-Process Native LLM Engine (ARM64 NEON)".to_string(),
                    supported: false,
                    installed: true,
                    running: false,
                    version: Some("in-process-ggml".to_string()),
                    binary_path: None,
                    endpoint: "in-process://llama-cpp".to_string(),
                    pid: None,
                    active_model: None,
                    recommended_backend: format!("{:?}", hw.recommended_backend),
                    detail: "Android bundles llama.cpp in-process inside the APK (SELinux W^X compliant; zero external binary execution).".to_string(),
                },
                SidecarStatus {
                    kind: SidecarKind::MlxServer,
                    name: "Apple Silicon MLX Runtime (mlx-lm)".to_string(),
                    supported: false,
                    installed: false,
                    running: false,
                    version: None,
                    binary_path: None,
                    endpoint: format!("http://127.0.0.1:{}", DEFAULT_MLX_PORT),
                    pid: None,
                    active_model: None,
                    recommended_backend: "macOS Apple Silicon Only".to_string(),
                    detail: "Desktop macOS Apple Silicon only. Pair Desktop Companion to offload to a Mac on LAN.".to_string(),
                },
                SidecarStatus {
                    kind: SidecarKind::ComfyUi,
                    name: "ComfyUI Headless Media Sidecar".to_string(),
                    supported: false,
                    installed: false,
                    running: false,
                    version: None,
                    binary_path: None,
                    endpoint: format!("http://127.0.0.1:{}", DEFAULT_COMFY_PORT),
                    pid: None,
                    active_model: None,
                    recommended_backend: "Desktop Companion LAN Offload".to_string(),
                    detail: "Unavailable directly on Android. Enable Desktop Companion over LAN to run ComfyUI Image/Video on your PC/Mac.".to_string(),
                },
                SidecarStatus {
                    kind: SidecarKind::WhisperServer,
                    name: "Local Voice Engine (On-Device Speech / TTS)".to_string(),
                    supported: false,
                    installed: true,
                    running: false,
                    version: Some("android-native-voice".to_string()),
                    binary_path: None,
                    endpoint: "in-process://android-voice".to_string(),
                    pid: None,
                    active_model: None,
                    recommended_backend: "Android Offline Speech + TTS".to_string(),
                    detail: "Android uses on-device offline speech/TTS or Desktop Companion Whisper offload (no downloaded executables).".to_string(),
                },
            ];
        }

        let mut procs = self.processes.lock().await;
        // Reap any exited children so status stays truthful
        let mut dead = Vec::new();
        for (k, mp) in procs.iter_mut() {
            if let Ok(Some(_)) = mp.child.try_wait() {
                dead.push(*k);
            }
        }
        for k in dead {
            procs.remove(&k);
        }

        let llama_bin = find_llama_server_binary();
        let llama_proc = procs.get(&SidecarKind::LlamaServer);
        let llama_port = llama_proc.map(|p| p.port).unwrap_or(DEFAULT_LLAMA_PORT);
        let llama_status = SidecarStatus {
            kind: SidecarKind::LlamaServer,
            name: "Scylla Built-in LLM Engine (llama-server)".to_string(),
            supported: true,
            installed: llama_bin.is_some(),
            running: llama_proc.is_some(),
            version: read_version_marker(&llama_runtime_dir()),
            binary_path: llama_bin.as_ref().map(|p| p.to_string_lossy().to_string()),
            endpoint: format!("http://127.0.0.1:{}", llama_port),
            pid: llama_proc.and_then(|p| p.pid),
            active_model: llama_proc.and_then(|p| p.active_model.clone()),
            recommended_backend: format!("{:?}", hw.recommended_backend),
            detail: if llama_proc.is_some() {
                "Serving local GGUF weights over OpenAI-compatible SSE API.".to_string()
            } else if llama_bin.is_some() {
                "Binary installed and ready for zero-setup launch.".to_string()
            } else {
                "Auto-downloads official ggml-org/llama.cpp binary tuned for your GPU/CPU."
                    .to_string()
            },
        };

        let mlx_py = venv_python(&mlx_venv_dir());
        let mlx_installed = hw.is_apple_silicon && mlx_py.is_file();
        let mlx_proc = procs.get(&SidecarKind::MlxServer);
        let mlx_port = mlx_proc.map(|p| p.port).unwrap_or(DEFAULT_MLX_PORT);
        let mlx_status = SidecarStatus {
            kind: SidecarKind::MlxServer,
            name: "Apple Silicon MLX Runtime (mlx-lm)".to_string(),
            supported: hw.is_apple_silicon,
            installed: mlx_installed,
            running: mlx_proc.is_some(),
            version: read_version_marker(&mlx_venv_dir()),
            binary_path: if mlx_installed {
                Some(mlx_py.to_string_lossy().to_string())
            } else {
                None
            },
            endpoint: format!("http://127.0.0.1:{}", mlx_port),
            pid: mlx_proc.and_then(|p| p.pid),
            active_model: mlx_proc.and_then(|p| p.active_model.clone()),
            recommended_backend: if hw.is_apple_silicon {
                "MetalMlx".to_string()
            } else {
                "Apple Silicon Only".to_string()
            },
            detail: if !hw.is_apple_silicon {
                "Available on Apple Silicon Macs (M1/M2/M3/M4). Use llama-server on this device."
                    .to_string()
            } else if mlx_proc.is_some() {
                "Native Apple Silicon Unified Memory MLX server active.".to_string()
            } else if mlx_installed {
                "Isolated mlx-lm venv ready for zero-setup Apple Silicon acceleration.".to_string()
            } else {
                "One-click isolated Python venv installer for mlx-lm + mflux.".to_string()
            },
        };

        let comfy_main = comfyui_dir().join("main.py");
        let comfy_py = venv_python(&comfyui_dir().join(".venv"));
        let comfy_installed = comfy_main.is_file() && comfy_py.is_file();
        let comfy_proc = procs.get(&SidecarKind::ComfyUi);
        let comfy_port = comfy_proc.map(|p| p.port).unwrap_or(DEFAULT_COMFY_PORT);
        let comfy_status = SidecarStatus {
            kind: SidecarKind::ComfyUi,
            name: "ComfyUI Headless Media Sidecar".to_string(),
            supported: true,
            installed: comfy_installed,
            running: comfy_proc.is_some(),
            version: read_version_marker(&comfyui_dir()),
            binary_path: if comfy_installed {
                Some(comfy_main.to_string_lossy().to_string())
            } else {
                None
            },
            endpoint: format!("http://127.0.0.1:{}", comfy_port),
            pid: comfy_proc.and_then(|p| p.pid),
            active_model: comfy_proc.and_then(|p| p.active_model.clone()),
            recommended_backend: if hw.primary_vram_gb <= 6.0 && !hw.is_apple_silicon {
                format!("{:?} (--lowvram)", hw.recommended_backend)
            } else {
                format!("{:?}", hw.recommended_backend)
            },
            detail: if comfy_proc.is_some() {
                "Headless Image & Video diffusion pipeline running (zero node-graphs).".to_string()
            } else if comfy_installed {
                "Installed and ready to launch headless for Image/Video generation.".to_string()
            } else {
                "Auto-provisions isolated ComfyUI + PyTorch environment for Image & Video."
                    .to_string()
            },
        };

        let whisper_bin = find_whisper_server_binary();
        let whisper_py = find_whisper_python_bridge();
        let whisper_installed = whisper_bin.is_some() || whisper_py.is_some();
        let whisper_proc = procs.get(&SidecarKind::WhisperServer);
        let whisper_port = whisper_proc.map(|p| p.port).unwrap_or(DEFAULT_WHISPER_PORT);
        let whisper_model = find_whisper_model();
        let whisper_status = SidecarStatus {
            kind: SidecarKind::WhisperServer,
            name: "Local Whisper Voice Engine (STT)".to_string(),
            supported: true,
            installed: whisper_installed,
            running: whisper_proc.is_some(),
            version: read_version_marker(&whisper_runtime_dir()),
            binary_path: whisper_bin
                .as_ref()
                .map(|p| p.to_string_lossy().to_string())
                .or_else(|| whisper_py.as_ref().map(|(_, s)| s.to_string_lossy().to_string())),
            endpoint: format!("http://127.0.0.1:{}", whisper_port),
            pid: whisper_proc.and_then(|p| p.pid),
            active_model: whisper_proc
                .and_then(|p| p.active_model.clone())
                .or_else(|| {
                    whisper_model
                        .as_ref()
                        .and_then(|p| p.file_name())
                        .map(|n| n.to_string_lossy().to_string())
                }),
            recommended_backend: if whisper_bin.is_some() {
                format!("{:?} (whisper.cpp)", hw.recommended_backend)
            } else if whisper_py.is_some() {
                "faster-whisper (local venv)".to_string()
            } else {
                format!("{:?} / CPU", hw.recommended_backend)
            },
            detail: if whisper_proc.is_some() {
                "Serving local push-to-talk & audio file transcription on 127.0.0.1.".to_string()
            } else if whisper_installed {
                "Installed and ready for zero-setup offline voice transcription.".to_string()
            } else {
                "Auto-provisions local Whisper STT server (whisper.cpp / faster-whisper) for Voice Studio."
                    .to_string()
            },
        };

        vec![llama_status, mlx_status, comfy_status, whisper_status]
    }

    /// Provision (download & install) a sidecar into `~/.scylla/runtimes/`.
    pub async fn provision_sidecar<F>(
        &self,
        kind: SidecarKind,
        hw: &HardwareProfile,
        mut on_progress: F,
    ) -> Result<SidecarStatus, String>
    where
        F: FnMut(SidecarProgressEvent),
    {
        if cfg!(target_os = "android") || hw.os == "android" {
            return Err(
                "Android SELinux/W^X forbids executing downloaded binaries at runtime. Scylla Android already bundles its native in-process llama.cpp engine inside the APK — download a GGUF in Model Hub and tap Load On-Device."
                    .to_string(),
            );
        }

        match kind {
            SidecarKind::LlamaServer => self.provision_llama_server(hw, &mut on_progress).await?,
            SidecarKind::MlxServer => self.provision_mlx(hw, &mut on_progress).await?,
            SidecarKind::ComfyUi => self.provision_comfyui(hw, &mut on_progress).await?,
            SidecarKind::WhisperServer => self.provision_whisper(hw, &mut on_progress).await?,
        }
        let statuses = self.inspect_sidecars(hw).await;
        statuses
            .into_iter()
            .find(|s| s.kind == kind)
            .ok_or_else(|| "Sidecar status unavailable after provisioning".to_string())
    }

    async fn provision_llama_server<F>(
        &self,
        hw: &HardwareProfile,
        on_progress: &mut F,
    ) -> Result<(), String>
    where
        F: FnMut(SidecarProgressEvent),
    {
        on_progress(SidecarProgressEvent {
            kind: SidecarKind::LlamaServer,
            stage: "discovering".to_string(),
            percent: Some(5.0),
            detail: "Fetching latest official ggml-org/llama.cpp release metadata...".to_string(),
        });

        let client = reqwest::Client::builder()
            .user_agent("Scylla-Studio/0.2")
            .timeout(Duration::from_secs(600))
            .build()
            .map_err(|e| format!("HTTP client error: {}", e))?;

        let rel: serde_json::Value = client
            .get("https://api.github.com/repos/ggml-org/llama.cpp/releases/latest")
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|e| format!("GitHub Releases API failed: {}", e))?
            .error_for_status()
            .map_err(|e| format!("GitHub Releases HTTP error: {}", e))?
            .json()
            .await
            .map_err(|e| format!("Invalid GitHub Releases JSON: {}", e))?;

        let tag_name = rel["tag_name"].as_str().unwrap_or("latest").to_string();
        let assets: Vec<ReleaseAsset> = serde_json::from_value(rel["assets"].clone())
            .map_err(|e| format!("Failed parsing release assets: {}", e))?;

        let selected = select_llama_release_asset(hw, &assets).ok_or_else(|| {
            format!(
                "No prebuilt llama.cpp archive found for {}/{} ({:?})",
                hw.os, hw.arch, hw.recommended_backend
            )
        })?;

        let runtime_dir = llama_runtime_dir();
        tokio::fs::create_dir_all(&runtime_dir)
            .await
            .map_err(|e| format!("Create runtime dir failed: {}", e))?;

        let primary_archive = runtime_dir.join(&selected.primary_name);
        on_progress(SidecarProgressEvent {
            kind: SidecarKind::LlamaServer,
            stage: "downloading".to_string(),
            percent: Some(12.0),
            detail: format!(
                "Downloading {} ({}) — {}...",
                selected.primary_name, tag_name, selected.backend_label
            ),
        });

        download_url_to_file(&client, &selected.primary_url, &primary_archive, |done, total| {
            let pct = total
                .filter(|t| *t > 0)
                .map(|t| 12.0 + (done as f64 / t as f64) * 58.0);
            on_progress(SidecarProgressEvent {
                kind: SidecarKind::LlamaServer,
                stage: "downloading".to_string(),
                percent: pct,
                detail: format!(
                    "Downloading {} ({:.1} MB)...",
                    selected.primary_name,
                    done as f64 / 1_048_576.0
                ),
            });
        })
        .await?;

        on_progress(SidecarProgressEvent {
            kind: SidecarKind::LlamaServer,
            stage: "extracting".to_string(),
            percent: Some(72.0),
            detail: format!("Extracting {}...", selected.primary_name),
        });

        let extract_dir = runtime_dir.clone();
        let archive_clone = primary_archive.clone();
        tokio::task::spawn_blocking(move || {
            let lower = archive_clone.to_string_lossy().to_lowercase();
            if lower.ends_with(".zip") {
                extract_zip_safe(&archive_clone, &extract_dir)
            } else {
                extract_tar_gz_safe(&archive_clone, &extract_dir)
            }
        })
        .await
        .map_err(|e| format!("Extraction task panicked: {}", e))??;
        let _ = tokio::fs::remove_file(&primary_archive).await;

        if let (Some(comp_name), Some(comp_url)) = (selected.companion_name, selected.companion_url) {
            on_progress(SidecarProgressEvent {
                kind: SidecarKind::LlamaServer,
                stage: "downloading_cuda_runtime".to_string(),
                percent: Some(82.0),
                detail: format!("Downloading CUDA runtime DLLs ({})...", comp_name),
            });
            let comp_archive = runtime_dir.join(&comp_name);
            download_url_to_file(&client, &comp_url, &comp_archive, |_, _| {}).await?;
            let target_dir = find_llama_server_binary()
                .and_then(|p| p.parent().map(|d| d.to_path_buf()))
                .unwrap_or_else(|| runtime_dir.clone());
            let comp_clone = comp_archive.clone();
            tokio::task::spawn_blocking(move || extract_zip_safe(&comp_clone, &target_dir))
                .await
                .map_err(|e| format!("CUDA DLL extraction failed: {}", e))??;
            let _ = tokio::fs::remove_file(&comp_archive).await;
        }

        tokio::fs::write(runtime_dir.join(".scylla-version"), &tag_name)
            .await
            .map_err(|e| format!("Write version marker failed: {}", e))?;

        on_progress(SidecarProgressEvent {
            kind: SidecarKind::LlamaServer,
            stage: "ready".to_string(),
            percent: Some(100.0),
            detail: format!("llama-server {} ready ({}).", tag_name, selected.backend_label),
        });

        Ok(())
    }

    async fn provision_mlx<F>(
        &self,
        hw: &HardwareProfile,
        on_progress: &mut F,
    ) -> Result<(), String>
    where
        F: FnMut(SidecarProgressEvent),
    {
        if !hw.is_apple_silicon {
            return Err("MLX runtime requires an Apple Silicon Mac (M1/M2/M3/M4).".to_string());
        }
        let python = find_system_python()
            .ok_or_else(|| "Python 3 not found on PATH. Install Python 3.11+ or Xcode Command Line Tools.".to_string())?;
        let venv = mlx_venv_dir();
        tokio::fs::create_dir_all(default_runtimes_dir())
            .await
            .map_err(|e| format!("Create runtimes dir failed: {}", e))?;

        on_progress(SidecarProgressEvent {
            kind: SidecarKind::MlxServer,
            stage: "creating_venv".to_string(),
            percent: Some(20.0),
            detail: "Creating isolated Python virtual environment for MLX...".to_string(),
        });

        if !venv_python(&venv).is_file() {
            let out = Command::new(&python)
                .args(["-m", "venv", &venv.to_string_lossy()])
                .output()
                .await
                .map_err(|e| format!("Failed creating MLX venv: {}", e))?;
            if !out.status.success() {
                return Err(format!(
                    "venv creation failed: {}",
                    String::from_utf8_lossy(&out.stderr)
                ));
            }
        }

        on_progress(SidecarProgressEvent {
            kind: SidecarKind::MlxServer,
            stage: "installing_packages".to_string(),
            percent: Some(55.0),
            detail: "Installing mlx-lm (OpenAI-compatible Apple Silicon server)...".to_string(),
        });

        let py_bin = venv_python(&venv);
        let install = Command::new(&py_bin)
            .args(["-m", "pip", "install", "--upgrade", "pip", "mlx-lm"])
            .output()
            .await
            .map_err(|e| format!("Failed running pip for mlx-lm: {}", e))?;
        if !install.status.success() {
            return Err(format!(
                "pip install mlx-lm failed: {}",
                String::from_utf8_lossy(&install.stderr)
            ));
        }

        let _ = tokio::fs::write(venv.join(".scylla-version"), "mlx-lm-latest").await;
        on_progress(SidecarProgressEvent {
            kind: SidecarKind::MlxServer,
            stage: "ready".to_string(),
            percent: Some(100.0),
            detail: "Apple Silicon MLX runtime installed and ready.".to_string(),
        });
        Ok(())
    }

    async fn provision_comfyui<F>(
        &self,
        hw: &HardwareProfile,
        on_progress: &mut F,
    ) -> Result<(), String>
    where
        F: FnMut(SidecarProgressEvent),
    {
        let python = find_system_python()
            .ok_or_else(|| "Python 3.10+ is required on PATH to provision ComfyUI.".to_string())?;
        let dir = comfyui_dir();
        tokio::fs::create_dir_all(default_runtimes_dir())
            .await
            .map_err(|e| format!("Create runtimes dir failed: {}", e))?;

        if !dir.join("main.py").is_file() {
            on_progress(SidecarProgressEvent {
                kind: SidecarKind::ComfyUi,
                stage: "cloning".to_string(),
                percent: Some(15.0),
                detail: "Downloading ComfyUI (comfyanonymous/ComfyUI)...".to_string(),
            });
            let clone = Command::new("git")
                .args([
                    "clone",
                    "--depth",
                    "1",
                    "https://github.com/comfyanonymous/ComfyUI.git",
                    &dir.to_string_lossy(),
                ])
                .output()
                .await
                .map_err(|e| format!("Failed running git clone for ComfyUI: {}", e))?;
            if !clone.status.success() {
                return Err(format!(
                    "ComfyUI clone failed: {}",
                    String::from_utf8_lossy(&clone.stderr)
                ));
            }
        }

        let venv = dir.join(".venv");
        if !venv_python(&venv).is_file() {
            on_progress(SidecarProgressEvent {
                kind: SidecarKind::ComfyUi,
                stage: "creating_venv".to_string(),
                percent: Some(35.0),
                detail: "Creating isolated Python environment for ComfyUI...".to_string(),
            });
            let out = Command::new(&python)
                .args(["-m", "venv", &venv.to_string_lossy()])
                .output()
                .await
                .map_err(|e| format!("Failed creating ComfyUI venv: {}", e))?;
            if !out.status.success() {
                return Err(format!(
                    "ComfyUI venv failed: {}",
                    String::from_utf8_lossy(&out.stderr)
                ));
            }
        }

        let py_bin = venv_python(&venv);
        on_progress(SidecarProgressEvent {
            kind: SidecarKind::ComfyUi,
            stage: "installing_torch".to_string(),
            percent: Some(55.0),
            detail: format!("Installing PyTorch for {:?}...", hw.recommended_backend),
        });

        let mut torch_args = vec!["-m", "pip", "install", "torch", "torchvision", "torchaudio"];
        if hw.recommended_backend == ComputeBackend::Cuda {
            torch_args.extend(["--index-url", "https://download.pytorch.org/whl/cu124"]);
        } else if hw.recommended_backend == ComputeBackend::Rocm {
            torch_args.extend(["--index-url", "https://download.pytorch.org/whl/rocm6.2"]);
        }

        let torch_out = Command::new(&py_bin)
            .args(&torch_args)
            .output()
            .await
            .map_err(|e| format!("PyTorch install failed: {}", e))?;
        if !torch_out.status.success() {
            return Err(format!(
                "PyTorch install error: {}",
                String::from_utf8_lossy(&torch_out.stderr)
            ));
        }

        on_progress(SidecarProgressEvent {
            kind: SidecarKind::ComfyUi,
            stage: "installing_requirements".to_string(),
            percent: Some(80.0),
            detail: "Installing ComfyUI requirements...".to_string(),
        });

        let req_path = dir.join("requirements.txt");
        let req_out = Command::new(&py_bin)
            .args(["-m", "pip", "install", "-r", &req_path.to_string_lossy()])
            .output()
            .await
            .map_err(|e| format!("ComfyUI requirements install failed: {}", e))?;
        if !req_out.status.success() {
            return Err(format!(
                "ComfyUI requirements failed: {}",
                String::from_utf8_lossy(&req_out.stderr)
            ));
        }

        let _ = tokio::fs::write(dir.join(".scylla-version"), "comfyui-main").await;
        on_progress(SidecarProgressEvent {
            kind: SidecarKind::ComfyUi,
            stage: "ready".to_string(),
            percent: Some(100.0),
            detail: "ComfyUI headless media sidecar installed and ready.".to_string(),
        });
        Ok(())
    }

    async fn provision_whisper<F>(
        &self,
        hw: &HardwareProfile,
        on_progress: &mut F,
    ) -> Result<(), String>
    where
        F: FnMut(SidecarProgressEvent),
    {
        let runtime_dir = whisper_runtime_dir();
        tokio::fs::create_dir_all(&runtime_dir)
            .await
            .map_err(|e| format!("Create whisper runtime dir failed: {}", e))?;

        on_progress(SidecarProgressEvent {
            kind: SidecarKind::WhisperServer,
            stage: "discovering".to_string(),
            percent: Some(10.0),
            detail: "Checking official ggml-org/whisper.cpp prebuilt release assets...".to_string(),
        });

        let client = reqwest::Client::builder()
            .user_agent("Scylla-Studio/0.3")
            .timeout(Duration::from_secs(600))
            .build()
            .map_err(|e| format!("HTTP client error: {}", e))?;

        let mut installed_native = false;
        if let Ok(resp) = client
            .get("https://api.github.com/repos/ggml-org/whisper.cpp/releases/latest")
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(rel) = resp.json::<serde_json::Value>().await {
                    let tag = rel["tag_name"].as_str().unwrap_or("latest").to_string();
                    if let Ok(assets) =
                        serde_json::from_value::<Vec<ReleaseAsset>>(rel["assets"].clone())
                    {
                        if let Some(asset) = select_whisper_release_asset(hw, &assets) {
                            let archive_path = runtime_dir.join(&asset.name);
                            on_progress(SidecarProgressEvent {
                                kind: SidecarKind::WhisperServer,
                                stage: "downloading".to_string(),
                                percent: Some(25.0),
                                detail: format!("Downloading {} ({})...", asset.name, tag),
                            });
                            download_url_to_file(
                                &client,
                                &asset.browser_download_url,
                                &archive_path,
                                |done, total| {
                                    let pct = total
                                        .filter(|t| *t > 0)
                                        .map(|t| 25.0 + (done as f64 / t as f64) * 40.0);
                                    on_progress(SidecarProgressEvent {
                                        kind: SidecarKind::WhisperServer,
                                        stage: "downloading".to_string(),
                                        percent: pct,
                                        detail: format!(
                                            "Downloading {} ({:.1} MB)...",
                                            asset.name,
                                            done as f64 / 1_048_576.0
                                        ),
                                    });
                                },
                            )
                            .await?;

                            let extract_dir = runtime_dir.clone();
                            let archive_clone = archive_path.clone();
                            tokio::task::spawn_blocking(move || {
                                let lower = archive_clone.to_string_lossy().to_lowercase();
                                if lower.ends_with(".zip") {
                                    extract_zip_safe(&archive_clone, &extract_dir)
                                } else {
                                    extract_tar_gz_safe(&archive_clone, &extract_dir)
                                }
                            })
                            .await
                            .map_err(|e| format!("Whisper extraction panicked: {}", e))??;
                            let _ = tokio::fs::remove_file(&archive_path).await;

                            if find_whisper_server_binary().is_some() {
                                let _ = tokio::fs::write(runtime_dir.join(".scylla-version"), &tag)
                                    .await;
                                installed_native = true;
                            }
                        }
                    }
                }
            }
        }

        if installed_native {
            // Ensure at least one fast GGML model (`ggml-base.en.bin`) is present locally
            if find_whisper_model().is_none() {
                on_progress(SidecarProgressEvent {
                    kind: SidecarKind::WhisperServer,
                    stage: "downloading_model".to_string(),
                    percent: Some(72.0),
                    detail: "Downloading Whisper Base EN model (148 MB) from HuggingFace..."
                        .to_string(),
                });
                crate::downloads::download_model_file(
                    "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin",
                    "ggml-base.en.bin",
                    |done, total| {
                        let pct = total
                            .filter(|t| *t > 0)
                            .map(|t| 72.0 + (done as f64 / t as f64) * 25.0);
                        on_progress(SidecarProgressEvent {
                            kind: SidecarKind::WhisperServer,
                            stage: "downloading_model".to_string(),
                            percent: pct,
                            detail: format!(
                                "Downloading ggml-base.en.bin ({:.1} MB)...",
                                done as f64 / 1_048_576.0
                            ),
                        });
                    },
                )
                .await?;
            }
        } else {
            // Zero-setup cross-platform fallback (Apple Silicon / Linux): isolated faster-whisper venv + HTTP bridge
            let python = find_system_python().ok_or_else(|| {
                "No prebuilt whisper-server binary matched this OS and Python 3 was not found on PATH."
                    .to_string()
            })?;
            let venv = runtime_dir.join(".venv");
            if !venv_python(&venv).is_file() {
                on_progress(SidecarProgressEvent {
                    kind: SidecarKind::WhisperServer,
                    stage: "creating_venv".to_string(),
                    percent: Some(30.0),
                    detail: "Creating isolated Python environment for faster-whisper...".to_string(),
                });
                let out = Command::new(&python)
                    .args(["-m", "venv", &venv.to_string_lossy()])
                    .output()
                    .await
                    .map_err(|e| format!("Failed creating Whisper venv: {}", e))?;
                if !out.status.success() {
                    return Err(format!(
                        "Whisper venv failed: {}",
                        String::from_utf8_lossy(&out.stderr)
                    ));
                }
            }
            on_progress(SidecarProgressEvent {
                kind: SidecarKind::WhisperServer,
                stage: "installing_packages".to_string(),
                percent: Some(65.0),
                detail: "Installing faster-whisper local speech engine...".to_string(),
            });
            let py_bin = venv_python(&venv);
            let pip = Command::new(&py_bin)
                .args(["-m", "pip", "install", "--upgrade", "faster-whisper"])
                .output()
                .await
                .map_err(|e| format!("pip install faster-whisper failed: {}", e))?;
            if !pip.status.success() {
                return Err(format!(
                    "faster-whisper install error: {}",
                    String::from_utf8_lossy(&pip.stderr)
                ));
            }
            tokio::fs::write(
                runtime_dir.join("scylla_whisper_bridge.py"),
                WHISPER_BRIDGE_SCRIPT,
            )
            .await
            .map_err(|e| format!("Failed writing Whisper bridge script: {}", e))?;
            let _ = tokio::fs::write(runtime_dir.join(".scylla-version"), "faster-whisper-local")
                .await;
        }

        on_progress(SidecarProgressEvent {
            kind: SidecarKind::WhisperServer,
            stage: "ready".to_string(),
            percent: Some(100.0),
            detail: "Local Whisper STT sidecar installed and ready.".to_string(),
        });
        Ok(())
    }

    /// Launch `llama-server` with hardware-tuned GPU layer offload (`-ngl`), `--jinja` tool-calling,
    /// and automatic `--mmproj` discovery when loading local Vision/VLM GGUF models.
    pub async fn start_llama_server(
        &self,
        model_path: &str,
        hw: &HardwareProfile,
        gpu_layers: i32,
        ctx_size: Option<u32>,
        port: Option<u16>,
    ) -> Result<SidecarStatus, String> {
        if cfg!(target_os = "android") || hw.os == "android" {
            return Err(
                "Desktop llama-server sidecar is disabled on Android (SELinux W^X). Use Scylla's built-in in-process native LLM loader."
                    .to_string(),
            );
        }
        let bin = find_llama_server_binary().ok_or_else(|| {
            "llama-server is not installed yet. Click 'Provision Engine' in Settings first."
                .to_string()
        })?;
        if !Path::new(model_path).is_file() {
            return Err(format!("Model file not found at {}", model_path));
        }

        self.stop_sidecar(SidecarKind::LlamaServer).await?;

        let port = port.unwrap_or(DEFAULT_LLAMA_PORT);
        let ctx = ctx_size.unwrap_or(8192);
        let ngl_val = if gpu_layers < 0 {
            "999".to_string()
        } else {
            gpu_layers.to_string()
        };

        let mut args = vec![
            "-m".to_string(),
            model_path.to_string(),
            "--host".to_string(),
            "127.0.0.1".to_string(),
            "--port".to_string(),
            port.to_string(),
            "-ngl".to_string(),
            ngl_val,
            "-c".to_string(),
            ctx.to_string(),
            "--jinja".to_string(),
            "--metrics".to_string(),
        ];
        if let Some(mmproj) = find_matching_mmproj(Path::new(model_path)) {
            args.push("--mmproj".to_string());
            args.push(mmproj.to_string_lossy().to_string());
        }

        let mut cmd = Command::new(&bin);
        cmd.args(&args)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());

        if let Some(parent) = bin.parent() {
            cmd.current_dir(parent);
        }

        let child = cmd
            .spawn()
            .map_err(|e| format!("Failed launching llama-server: {}", e))?;
        let pid = child.id();
        let model_name = Path::new(model_path)
            .file_name()
            .map(|n| n.to_string_lossy().to_string());

        {
            let mut procs = self.processes.lock().await;
            procs.insert(
                SidecarKind::LlamaServer,
                ManagedProcess {
                    child,
                    pid,
                    port,
                    active_model: model_name,
                },
            );
        }

        // Wait briefly for health endpoint (up to 15s for model weight mmap)
        let endpoint = format!("http://127.0.0.1:{}", port);
        wait_for_http_ready(&format!("{}/health", endpoint), Duration::from_secs(15)).await;

        let statuses = self.inspect_sidecars(hw).await;
        statuses
            .into_iter()
            .find(|s| s.kind == SidecarKind::LlamaServer)
            .ok_or_else(|| "llama-server failed to register".to_string())
    }

    /// Launch Apple Silicon `mlx_lm.server` for a local or HuggingFace MLX model.
    pub async fn start_mlx_server(
        &self,
        model_ref: &str,
        hw: &HardwareProfile,
        port: Option<u16>,
    ) -> Result<SidecarStatus, String> {
        if !hw.is_apple_silicon {
            return Err("MLX server requires Apple Silicon.".to_string());
        }
        let py = venv_python(&mlx_venv_dir());
        if !py.is_file() {
            return Err("MLX venv is not installed yet. Click 'Provision' first.".to_string());
        }

        self.stop_sidecar(SidecarKind::MlxServer).await?;
        let port = port.unwrap_or(DEFAULT_MLX_PORT);

        let child = Command::new(&py)
            .args([
                "-m",
                "mlx_lm.server",
                "--model",
                model_ref,
                "--host",
                "127.0.0.1",
                "--port",
                &port.to_string(),
            ])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| format!("Failed starting mlx_lm.server: {}", e))?;
        let pid = child.id();

        {
            let mut procs = self.processes.lock().await;
            procs.insert(
                SidecarKind::MlxServer,
                ManagedProcess {
                    child,
                    pid,
                    port,
                    active_model: Some(model_ref.to_string()),
                },
            );
        }

        let endpoint = format!("http://127.0.0.1:{}", port);
        wait_for_http_ready(&format!("{}/v1/models", endpoint), Duration::from_secs(12)).await;

        let statuses = self.inspect_sidecars(hw).await;
        statuses
            .into_iter()
            .find(|s| s.kind == SidecarKind::MlxServer)
            .ok_or_else(|| "mlx_lm.server failed to register".to_string())
    }

    /// Launch headless ComfyUI with automatic `--lowvram` tuning for 4–6 GB GPUs.
    pub async fn start_comfyui(
        &self,
        hw: &HardwareProfile,
        port: Option<u16>,
    ) -> Result<SidecarStatus, String> {
        if cfg!(target_os = "android") || hw.os == "android" {
            return Err(
                "ComfyUI Python sidecar cannot run directly on Android. Enable Desktop Companion in Settings to offload Image/Video jobs to your Windows/Mac PC over LAN."
                    .to_string(),
            );
        }
        let dir = comfyui_dir();
        let py = venv_python(&dir.join(".venv"));
        let main_py = dir.join("main.py");
        if !py.is_file() || !main_py.is_file() {
            return Err("ComfyUI is not installed yet. Click 'Provision' in Settings.".to_string());
        }

        self.stop_sidecar(SidecarKind::ComfyUi).await?;
        let port = port.unwrap_or(DEFAULT_COMFY_PORT);

        let mut args = vec![
            main_py.to_string_lossy().to_string(),
            "--listen".to_string(),
            "127.0.0.1".to_string(),
            "--port".to_string(),
            port.to_string(),
            "--disable-auto-launch".to_string(),
        ];

        if !hw.is_apple_silicon && hw.primary_vram_gb <= 6.0 && hw.primary_vram_gb >= 2.0 {
            args.push("--lowvram".to_string());
        } else if !hw.is_apple_silicon && hw.primary_vram_gb < 2.0 {
            args.push("--cpu".to_string());
        }

        let child = Command::new(&py)
            .args(&args)
            .current_dir(&dir)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| format!("Failed launching ComfyUI: {}", e))?;
        let pid = child.id();

        {
            let mut procs = self.processes.lock().await;
            procs.insert(
                SidecarKind::ComfyUi,
                ManagedProcess {
                    child,
                    pid,
                    port,
                    active_model: Some("ComfyUI Headless".to_string()),
                },
            );
        }

        let endpoint = format!("http://127.0.0.1:{}", port);
        wait_for_http_ready(&format!("{}/system_stats", endpoint), Duration::from_secs(15)).await;

        let statuses = self.inspect_sidecars(hw).await;
        statuses
            .into_iter()
            .find(|s| s.kind == SidecarKind::ComfyUi)
            .ok_or_else(|| "ComfyUI failed to register".to_string())
    }

    /// Launch local Whisper STT sidecar (`whisper-server` native binary or isolated `faster-whisper` bridge).
    pub async fn start_whisper_server(
        &self,
        model_ref: Option<&str>,
        hw: &HardwareProfile,
        port: Option<u16>,
    ) -> Result<SidecarStatus, String> {
        if cfg!(target_os = "android") || hw.os == "android" {
            return Err(
                "Desktop whisper-server binary is disabled on Android (SELinux W^X). Use on-device offline speech recognition or Desktop Companion Whisper offload."
                    .to_string(),
            );
        }
        self.stop_sidecar(SidecarKind::WhisperServer).await?;
        let port = port.unwrap_or(DEFAULT_WHISPER_PORT);

        let (child, active_model) = if let Some(bin) = find_whisper_server_binary() {
            let model_path = match model_ref.filter(|s| !s.trim().is_empty()) {
                Some(p) if Path::new(p).is_file() => PathBuf::from(p),
                Some(name) => {
                    let candidate = crate::hardware::default_models_dir().join(name);
                    if candidate.is_file() {
                        candidate
                    } else {
                        find_whisper_model().ok_or_else(|| {
                            "No Whisper GGML model found in ~/.scylla/models/. Download Whisper Base EN in Model Hub or re-run Auto-Install."
                                .to_string()
                        })?
                    }
                }
                None => find_whisper_model().ok_or_else(|| {
                    "No Whisper GGML model found in ~/.scylla/models/. Download Whisper Base EN in Model Hub or re-run Auto-Install."
                        .to_string()
                })?,
            };

            let mut cmd = Command::new(&bin);
            cmd.args([
                "-m",
                &model_path.to_string_lossy(),
                "--host",
                "127.0.0.1",
                "--port",
                &port.to_string(),
                "--convert",
            ])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
            if let Some(parent) = bin.parent() {
                cmd.current_dir(parent);
            }
            let child = cmd
                .spawn()
                .map_err(|e| format!("Failed launching whisper-server: {}", e))?;
            let label = model_path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "whisper.cpp".to_string());
            (child, label)
        } else if let Some((py, script)) = find_whisper_python_bridge() {
            let model_name = model_ref
                .filter(|s| !s.trim().is_empty() && !s.ends_with(".bin"))
                .unwrap_or("base.en");
            let child = Command::new(&py)
                .args([
                    script.to_string_lossy().to_string(),
                    "--host".to_string(),
                    "127.0.0.1".to_string(),
                    "--port".to_string(),
                    port.to_string(),
                    "--model".to_string(),
                    model_name.to_string(),
                ])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()
                .map_err(|e| format!("Failed launching faster-whisper bridge: {}", e))?;
            (child, format!("faster-whisper:{}", model_name))
        } else {
            return Err(
                "Whisper sidecar is not installed yet. Click 'Auto-Install' in Audio Studio or Customize first."
                    .to_string(),
            );
        };

        let pid = child.id();
        {
            let mut procs = self.processes.lock().await;
            procs.insert(
                SidecarKind::WhisperServer,
                ManagedProcess {
                    child,
                    pid,
                    port,
                    active_model: Some(active_model),
                },
            );
        }

        let endpoint = format!("http://127.0.0.1:{}", port);
        wait_for_http_ready(&format!("{}/health", endpoint), Duration::from_secs(12)).await;

        let statuses = self.inspect_sidecars(hw).await;
        statuses
            .into_iter()
            .find(|s| s.kind == SidecarKind::WhisperServer)
            .ok_or_else(|| "Whisper sidecar failed to register".to_string())
    }

    pub async fn stop_sidecar(&self, kind: SidecarKind) -> Result<(), String> {
        let mut procs = self.processes.lock().await;
        if let Some(mut mp) = procs.remove(&kind) {
            let _ = mp.child.kill().await;
            let _ = mp.child.wait().await;
        }
        Ok(())
    }

    pub async fn stop_all(&self) {
        let mut procs = self.processes.lock().await;
        for (_, mut mp) in procs.drain() {
            let _ = mp.child.kill().await;
            let _ = mp.child.wait().await;
        }
    }
}

/// Select the best prebuilt `ggml-org/whisper.cpp` archive for the current OS/GPU when available.
pub fn select_whisper_release_asset<'a>(
    hw: &HardwareProfile,
    assets: &'a [ReleaseAsset],
) -> Option<&'a ReleaseAsset> {
    let is_archive = |name: &str| {
        let l = name.to_lowercase();
        l.ends_with(".zip") || l.ends_with(".tar.gz") || l.ends_with(".tgz")
    };
    let find_matching = |needles: &[&str], excludes: &[&str]| -> Option<&'a ReleaseAsset> {
        assets.iter().find(|a| {
            let lower = a.name.to_lowercase();
            is_archive(&lower)
                && needles.iter().all(|n| lower.contains(n))
                && excludes.iter().all(|ex| !lower.contains(ex))
        })
    };

    match (hw.os.as_str(), hw.arch.as_str()) {
        ("windows", _) => {
            if hw.recommended_backend == ComputeBackend::Cuda {
                if let Some(a) = find_matching(&["whisper-cublas", "x64"], &[])
                    .or_else(|| find_matching(&["whisper-cuda", "x64"], &[]))
                {
                    return Some(a);
                }
            }
            find_matching(&["whisper-bin-x64"], &["cublas", "cuda"])
                .or_else(|| find_matching(&["win", "x64"], &["arm64"]))
        }
        ("macos", "aarch64") => find_matching(&["macos", "arm64"], &["xcframework"]),
        ("linux", "x86_64") => find_matching(&["linux", "x64"], &[])
            .or_else(|| find_matching(&["ubuntu", "x64"], &[])),
        _ => None,
    }
}

const WHISPER_BRIDGE_SCRIPT: &str = r#"#!/usr/bin/env python3
import argparse, email, json, os, tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from faster_whisper import WhisperModel

MODEL = None

def parse_multipart(content_type: str, body: bytes):
    raw = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("utf-8") + body
    msg = email.message_from_bytes(raw)
    audio_bytes, filename, language = None, "audio.webm", None
    for part in msg.walk():
        disp = part.get("Content-Disposition", "")
        if "name=\"file\"" in disp:
            audio_bytes = part.get_payload(decode=True)
            if part.get_filename():
                filename = part.get_filename()
        elif "name=\"language\"" in disp:
            val = (part.get_payload(decode=True) or b"").decode("utf-8", "ignore").strip()
            if val and val != "auto":
                language = val
    return audio_bytes, filename, language

class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def _send_json(self, code: int, payload: dict):
        data = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path in ("/health", "/v1/models"):
            self._send_json(200, {"status": "ok", "engine": "faster-whisper"})
        else:
            self._send_json(404, {"error": "not found"})

    def do_POST(self):
        if self.path not in ("/inference", "/v1/audio/transcriptions"):
            self._send_json(404, {"error": "not found"})
            return
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length)
        ctype = self.headers.get("Content-Type", "")
        audio_bytes, filename, language = parse_multipart(ctype, body)
        if not audio_bytes:
            self._send_json(400, {"error": "missing audio file field"})
            return
        ext = os.path.splitext(filename)[1] or ".webm"
        with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tf:
            tf.write(audio_bytes)
            tmp_path = tf.name
        try:
            segments, info = MODEL.transcribe(tmp_path, language=language)
            text = " ".join(s.text.strip() for s in segments).strip()
            self._send_json(200, {"text": text, "language": getattr(info, "language", language)})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})
        finally:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=11441)
    p.add_argument("--model", default="base.en")
    args = p.parse_args()
    MODEL = WhisperModel(args.model, device="auto", compute_type="int8")
    HTTPServer((args.host, args.port), Handler).serve_forever()
"#;

async fn wait_for_http_ready(url: &str, max_wait: Duration) {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(600))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());
    let deadline = std::time::Instant::now() + max_wait;
    while std::time::Instant::now() < deadline {
        if let Ok(resp) = client.get(url).send().await {
            if resp.status().is_success() || resp.status().as_u16() == 503 {
                // 503 on llama-server /health means loading model; keep waiting until 200
                if resp.status().is_success() {
                    return;
                }
            }
        }
        tokio::time::sleep(Duration::from_millis(350)).await;
    }
}

/// Submit a zero-node-graph txt2img workflow to a running local ComfyUI sidecar
/// and return the rendered PNG as a base64 `data:image/png;base64,...` URI.
pub async fn run_comfyui_media_generation(
    req: MediaGenerationRequest,
) -> Result<MediaGenerationResult, String> {
    let started = std::time::Instant::now();
    let base = req
        .comfy_endpoint
        .unwrap_or_else(|| format!("http://127.0.0.1:{}", DEFAULT_COMFY_PORT));
    let base = base.trim_end_matches('/');

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    // Discover first available checkpoint if caller did not specify one
    let checkpoint = match req.checkpoint {
        Some(c) if !c.is_empty() => c,
        _ => discover_comfy_checkpoint(&client, base)
            .await
            .ok_or_else(|| {
                "No checkpoint found in ComfyUI models/checkpoints. Download an image model from Model Hub first."
                    .to_string()
            })?,
    };

    let client_id = uuid::Uuid::new_v4().to_string();
    let workflow = build_standard_txt2img_workflow(
        &checkpoint,
        &req.prompt,
        req.negative_prompt
            .as_deref()
            .unwrap_or("blurry, low quality, watermark, deformed"),
        req.width,
        req.height,
        req.steps,
        req.seed,
    );

    let submit_resp: serde_json::Value = client
        .post(format!("{}/prompt", base))
        .json(&serde_json::json!({
            "prompt": workflow,
            "client_id": client_id,
        }))
        .send()
        .await
        .map_err(|e| format!("ComfyUI unreachable at {}: {}", base, e))?
        .error_for_status()
        .map_err(|e| format!("ComfyUI rejected workflow: {}", e))?
        .json()
        .await
        .map_err(|e| format!("Invalid ComfyUI /prompt JSON: {}", e))?;

    let prompt_id = submit_resp["prompt_id"]
        .as_str()
        .ok_or_else(|| "ComfyUI did not return a prompt_id".to_string())?
        .to_string();

    // Poll `/history/{prompt_id}` until output image is available
    let deadline = std::time::Instant::now() + Duration::from_secs(300);
    let mut output_image: Option<(String, String, String)> = None;
    while std::time::Instant::now() < deadline {
        if let Ok(resp) = client
            .get(format!("{}/history/{}", base, prompt_id))
            .send()
            .await
        {
            if let Ok(json) = resp.json::<serde_json::Value>().await {
                if let Some(outputs) = json[&prompt_id]["outputs"].as_object() {
                    for (_node_id, node_out) in outputs {
                        if let Some(imgs) = node_out["images"].as_array() {
                            if let Some(first) = imgs.first() {
                                let fname = first["filename"].as_str().unwrap_or("").to_string();
                                let subfolder =
                                    first["subfolder"].as_str().unwrap_or("").to_string();
                                let img_type =
                                    first["type"].as_str().unwrap_or("output").to_string();
                                if !fname.is_empty() {
                                    output_image = Some((fname, subfolder, img_type));
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }
        if output_image.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(650)).await;
    }

    let (filename, subfolder, img_type) =
        output_image.ok_or_else(|| "Timed out waiting for ComfyUI render output".to_string())?;

    let bytes = client
        .get(format!("{}/view", base))
        .query(&[
            ("filename", filename.as_str()),
            ("subfolder", subfolder.as_str()),
            ("type", img_type.as_str()),
        ])
        .send()
        .await
        .map_err(|e| format!("Failed downloading rendered image from ComfyUI: {}", e))?
        .error_for_status()
        .map_err(|e| format!("ComfyUI /view HTTP error: {}", e))?
        .bytes()
        .await
        .map_err(|e| format!("Failed reading image bytes: {}", e))?;

    let mime = if filename.to_lowercase().ends_with(".webp") {
        "image/webp"
    } else if filename.to_lowercase().ends_with(".jpg") || filename.to_lowercase().ends_with(".jpeg")
    {
        "image/jpeg"
    } else {
        "image/png"
    };
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);

    Ok(MediaGenerationResult {
        kind: req.kind,
        prompt_id,
        filename,
        data_url: format!("data:{};base64,{}", mime, encoded),
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

async fn discover_comfy_checkpoint(client: &reqwest::Client, base: &str) -> Option<String> {
    let resp = client
        .get(format!("{}/object_info/CheckpointLoaderSimple", base))
        .send()
        .await
        .ok()?;
    let json: serde_json::Value = resp.json().await.ok()?;
    json["CheckpointLoaderSimple"]["input"]["required"]["ckpt_name"][0][0]
        .as_str()
        .map(|s| s.to_string())
}

pub fn build_standard_txt2img_workflow(
    checkpoint: &str,
    prompt: &str,
    negative_prompt: &str,
    width: u32,
    height: u32,
    steps: u32,
    seed: u64,
) -> serde_json::Value {
    serde_json::json!({
        "3": {
            "class_type": "KSampler",
            "inputs": {
                "cfg": 6.5,
                "denoise": 1.0,
                "latent_image": ["5", 0],
                "model": ["4", 0],
                "negative": ["7", 0],
                "positive": ["6", 0],
                "sampler_name": "dpmpp_2m",
                "scheduler": "karras",
                "seed": seed,
                "steps": steps.clamp(4, 60)
            }
        },
        "4": {
            "class_type": "CheckpointLoaderSimple",
            "inputs": { "ckpt_name": checkpoint }
        },
        "5": {
            "class_type": "EmptyLatentImage",
            "inputs": {
                "batch_size": 1,
                "height": height.clamp(256, 2048),
                "width": width.clamp(256, 2048)
            }
        },
        "6": {
            "class_type": "CLIPTextEncode",
            "inputs": { "clip": ["4", 1], "text": prompt }
        },
        "7": {
            "class_type": "CLIPTextEncode",
            "inputs": { "clip": ["4", 1], "text": negative_prompt }
        },
        "8": {
            "class_type": "VAEDecode",
            "inputs": { "samples": ["3", 0], "vae": ["4", 2] }
        },
        "9": {
            "class_type": "SaveImage",
            "inputs": { "filename_prefix": "scylla_studio", "images": ["8", 0] }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hardware::{DetectedGpu, GpuVendor};

    fn sample_assets() -> Vec<ReleaseAsset> {
        vec![
            ReleaseAsset {
                name: "llama-b5200-bin-macos-arm64.zip".into(),
                browser_download_url: "https://github.com/ggml-org/llama.cpp/releases/download/b5200/llama-b5200-bin-macos-arm64.zip".into(),
                size: Some(25_000_000),
            },
            ReleaseAsset {
                name: "llama-b5200-bin-win-cuda-12.4-x64.zip".into(),
                browser_download_url: "https://github.com/ggml-org/llama.cpp/releases/download/b5200/llama-b5200-bin-win-cuda-12.4-x64.zip".into(),
                size: Some(120_000_000),
            },
            ReleaseAsset {
                name: "cudart-llama-bin-win-cuda-12.4-x64.zip".into(),
                browser_download_url: "https://github.com/ggml-org/llama.cpp/releases/download/b5200/cudart-llama-bin-win-cuda-12.4-x64.zip".into(),
                size: Some(250_000_000),
            },
            ReleaseAsset {
                name: "llama-b5200-bin-win-vulkan-x64.zip".into(),
                browser_download_url: "https://github.com/ggml-org/llama.cpp/releases/download/b5200/llama-b5200-bin-win-vulkan-x64.zip".into(),
                size: Some(40_000_000),
            },
            ReleaseAsset {
                name: "llama-b5200-bin-ubuntu-x64.zip".into(),
                browser_download_url: "https://github.com/ggml-org/llama.cpp/releases/download/b5200/llama-b5200-bin-ubuntu-x64.zip".into(),
                size: Some(35_000_000),
            },
        ]
    }

    fn mock_hw(os: &str, arch: &str, backend: ComputeBackend, is_apple: bool) -> HardwareProfile {
        HardwareProfile {
            os: os.into(),
            arch: arch.into(),
            cpu_brand: "Test CPU".into(),
            physical_cores: 8,
            logical_cores: 16,
            total_ram_gb: 32.0,
            available_ram_gb: 24.0,
            gpus: vec![DetectedGpu {
                name: "Test GPU".into(),
                vendor: GpuVendor::Nvidia,
                vram_gb: 4.0,
                is_unified: is_apple,
                source: "test".into(),
            }],
            primary_vram_gb: 4.0,
            is_apple_silicon: is_apple,
            unified_memory_gb: if is_apple { Some(16.0) } else { None },
            recommended_backend: backend,
            free_disk_gb: 150.0,
            models_dir: "/tmp/models".into(),
            is_mobile: os == "android",
            android_lmk_budget_gb: None,
        }
    }

    #[test]
    fn selects_windows_cuda_plus_cudart_companion() {
        let hw = mock_hw("windows", "x86_64", ComputeBackend::Cuda, false);
        let sel = select_llama_release_asset(&hw, &sample_assets()).expect("should match cuda");
        assert_eq!(sel.primary_name, "llama-b5200-bin-win-cuda-12.4-x64.zip");
        assert_eq!(
            sel.companion_name.as_deref(),
            Some("cudart-llama-bin-win-cuda-12.4-x64.zip")
        );
    }

    #[test]
    fn selects_macos_arm64_metal_asset() {
        let hw = mock_hw("macos", "aarch64", ComputeBackend::MetalMlx, true);
        let sel = select_llama_release_asset(&hw, &sample_assets()).expect("should match macos");
        assert_eq!(sel.primary_name, "llama-b5200-bin-macos-arm64.zip");
        assert!(sel.companion_name.is_none());
    }

    #[test]
    fn blocks_zip_slip_paths() {
        assert!(sanitize_archive_path("../../etc/passwd").is_none());
        assert!(sanitize_archive_path("/abs/evil.exe").is_none());
        assert_eq!(
            sanitize_archive_path("bin/llama-server.exe"),
            Some(PathBuf::from("bin/llama-server.exe"))
        );
    }

    #[test]
    fn selects_whisper_windows_cuda_and_cpu_assets() {
        let assets = vec![
            ReleaseAsset {
                name: "whisper-cublas-12.4.0-bin-x64.zip".into(),
                browser_download_url: "https://github.com/ggml-org/whisper.cpp/releases/download/v1.7/whisper-cublas-12.4.0-bin-x64.zip".into(),
                size: Some(45_000_000),
            },
            ReleaseAsset {
                name: "whisper-bin-x64.zip".into(),
                browser_download_url: "https://github.com/ggml-org/whisper.cpp/releases/download/v1.7/whisper-bin-x64.zip".into(),
                size: Some(12_000_000),
            },
        ];
        let win_cuda = mock_hw("windows", "x86_64", ComputeBackend::Cuda, false);
        assert_eq!(
            select_whisper_release_asset(&win_cuda, &assets).map(|a| a.name.as_str()),
            Some("whisper-cublas-12.4.0-bin-x64.zip")
        );
        let win_cpu = mock_hw("windows", "x86_64", ComputeBackend::Cpu, false);
        assert_eq!(
            select_whisper_release_asset(&win_cpu, &assets).map(|a| a.name.as_str()),
            Some("whisper-bin-x64.zip")
        );
    }
}
