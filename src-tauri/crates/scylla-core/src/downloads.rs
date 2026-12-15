use crate::hardware::default_models_dir;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tokio::io::AsyncWriteExt;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalModelFile {
    pub filename: String,
    pub path: String,
    pub size_gb: f64,
    pub format: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadResult {
    pub filename: String,
    pub saved_path: String,
    pub bytes_written: u64,
    pub resumed: bool,
}

pub fn list_installed_models() -> Result<Vec<LocalModelFile>, String> {
    let dir = default_models_dir();
    if !dir.exists() {
        return Ok(vec![]);
    }

    let mut out = Vec::new();
    let entries = std::fs::read_dir(&dir).map_err(|e| format!("Failed reading models dir: {}", e))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            let ext = path
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_lowercase();
            if matches!(ext.as_str(), "gguf" | "safetensors" | "bin" | "mlx") {
                let meta = entry.metadata().ok();
                let size_gb = meta
                    .map(|m| ((m.len() as f64 / 1_073_741_824.0) * 100.0).round() / 100.0)
                    .unwrap_or(0.0);
                out.push(LocalModelFile {
                    filename: entry.file_name().to_string_lossy().to_string(),
                    path: path.to_string_lossy().to_string(),
                    size_gb,
                    format: ext,
                });
            }
        }
    }
    out.sort_by(|a, b| a.filename.cmp(&b.filename));
    Ok(out)
}

pub fn delete_installed_model(filename: &str) -> Result<(), String> {
    let safe_name = sanitize_filename(filename)?;
    let dir = default_models_dir();
    let target = dir.join(&safe_name);
    if target.exists() {
        std::fs::remove_file(&target).map_err(|e| format!("Failed deleting model: {}", e))?;
    }
    let part = dir.join(format!("{}.part", safe_name));
    if part.exists() {
        let _ = std::fs::remove_file(&part);
    }
    Ok(())
}

pub fn sanitize_filename(name: &str) -> Result<String, String> {
    let clean = PathBuf::from(name)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    if clean.is_empty() || clean.contains("..") || clean.contains('/') || clean.contains('\\') {
        return Err("Invalid model filename".to_string());
    }
    Ok(clean)
}

/// Download a HuggingFace model weight with automatic HTTP Range resume on `.part` files.
pub async fn download_model_file<F>(
    url: &str,
    filename: &str,
    mut on_progress: F,
) -> Result<DownloadResult, String>
where
    F: FnMut(u64, Option<u64>),
{
    if !url.starts_with("https://huggingface.co/") && !url.starts_with("https://hf.co/") {
        return Err("Only HTTPS HuggingFace URLs are permitted for auto-downloads".to_string());
    }

    let safe_name = sanitize_filename(filename)?;
    let dir = default_models_dir();
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("Failed to create models dir: {}", e))?;

    let final_path = dir.join(&safe_name);
    let part_path = dir.join(format!("{}.part", safe_name));

    let existing_bytes = tokio::fs::metadata(&part_path)
        .await
        .map(|m| m.len())
        .unwrap_or(0);

    let client = reqwest::Client::builder()
        .user_agent("Scylla-Studio/0.2")
        .build()
        .map_err(|e| format!("HTTP client init failed: {}", e))?;

    let mut req_builder = client.get(url);
    if existing_bytes > 0 {
        req_builder = req_builder.header(reqwest::header::RANGE, format!("bytes={}-", existing_bytes));
    }

    let resp = req_builder
        .send()
        .await
        .map_err(|e| format!("Download request failed: {}", e))?;

    let status = resp.status();
    let resumed = existing_bytes > 0 && status == reqwest::StatusCode::PARTIAL_CONTENT;

    if !status.is_success() {
        return Err(format!("HuggingFace returned HTTP {}", status));
    }

    let total = if resumed {
        resp.content_length().map(|rem| rem + existing_bytes)
    } else {
        resp.content_length()
    };

    // Guard against filling device storage (critical on Android internal/external app storage)
    if let Some(remaining_bytes) = resp.content_length() {
        let free_bytes = crate::hardware::detect_free_disk_bytes(&dir);
        check_storage_headroom(remaining_bytes, free_bytes)?;
    }

    let mut file = if resumed {
        tokio::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&part_path)
            .await
            .map_err(|e| format!("Cannot open partial file for resume: {}", e))?
    } else {
        tokio::fs::File::create(&part_path)
            .await
            .map_err(|e| format!("Cannot create file: {}", e))?
    };

    let mut downloaded: u64 = if resumed { existing_bytes } else { 0 };
    if resumed {
        on_progress(downloaded, total);
    }

    let mut stream = resp.bytes_stream();
    let mut last_emit = std::time::Instant::now();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("Stream read error: {}", e))?;
        file.write_all(&bytes)
            .await
            .map_err(|e| format!("Disk write error: {}", e))?;
        downloaded += bytes.len() as u64;
        if last_emit.elapsed() >= std::time::Duration::from_millis(120) {
            on_progress(downloaded, total);
            last_emit = std::time::Instant::now();
        }
    }
    on_progress(downloaded, total);

    file.flush()
        .await
        .map_err(|e| format!("Flush error: {}", e))?;
    drop(file);

    tokio::fs::rename(&part_path, &final_path)
        .await
        .map_err(|e| format!("Failed finalizing download: {}", e))?;

    Ok(DownloadResult {
        filename: safe_name,
        saved_path: final_path.to_string_lossy().to_string(),
        bytes_written: downloaded,
        resumed,
    })
}

/// Minimum free space safety margin kept on disk (256 MiB) so Android/Desktop storage never exhausts.
pub const STORAGE_SAFETY_MARGIN_BYTES: u64 = 256 * 1024 * 1024;

pub fn check_storage_headroom(remaining_bytes: u64, available_bytes: u64) -> Result<(), String> {
    if available_bytes == 0 || remaining_bytes == 0 {
        return Ok(());
    }
    let needed = remaining_bytes.saturating_add(STORAGE_SAFETY_MARGIN_BYTES);
    if needed > available_bytes {
        return Err(format!(
            "Insufficient storage space: need {:.2} GB (including 256 MB safety buffer), only {:.2} GB free.",
            needed as f64 / 1_073_741_824.0,
            available_bytes as f64 / 1_073_741_824.0
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_path_traversal_filenames() {
        assert!(sanitize_filename("../evil.gguf").is_ok()); // basename only: "evil.gguf"
        assert_eq!(sanitize_filename("../evil.gguf").unwrap(), "evil.gguf");
        assert!(sanitize_filename("").is_err());
    }

    #[test]
    fn enforces_storage_headroom_before_download() {
        let two_gb = 2 * 1024 * 1024 * 1024;
        let one_gb = 1024 * 1024 * 1024;
        assert!(check_storage_headroom(two_gb, one_gb).is_err());
        assert!(check_storage_headroom(one_gb, two_gb).is_ok());
    }
}
