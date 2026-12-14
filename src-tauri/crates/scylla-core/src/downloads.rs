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

    let client = reqwest::Client::builder()
        .user_agent("Scylla-Studio/0.1")
        .build()
        .map_err(|e| format!("HTTP client init failed: {}", e))?;

    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Download request failed: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("HuggingFace returned HTTP {}", resp.status()));
    }

    let total = resp.content_length();
    let mut file = tokio::fs::File::create(&part_path)
        .await
        .map_err(|e| format!("Cannot create file: {}", e))?;

    let mut downloaded: u64 = 0;
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("Stream read error: {}", e))?;
        file.write_all(&bytes)
            .await
            .map_err(|e| format!("Disk write error: {}", e))?;
        downloaded += bytes.len() as u64;
        on_progress(downloaded, total);
    }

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
    })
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
}
