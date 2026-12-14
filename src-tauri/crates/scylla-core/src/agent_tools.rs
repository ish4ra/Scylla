use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tokio::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceEntry {
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShellRunResult {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
}

const IGNORED_DIRS: &[&str] = &[".git", "node_modules", "target", "dist", ".next", "__pycache__"];

fn resolve_sandboxed(workspace_root: &str, rel_path: &str) -> Result<PathBuf, String> {
    let root = Path::new(workspace_root)
        .canonicalize()
        .map_err(|e| format!("Invalid workspace root: {}", e))?;
    let joined = root.join(rel_path);
    let candidate = if joined.exists() {
        joined
            .canonicalize()
            .map_err(|e| format!("Path error: {}", e))?
    } else {
        // Normalize parent for newly created files
        let parent = joined
            .parent()
            .ok_or_else(|| "Invalid file path".to_string())?;
        let canon_parent = parent
            .canonicalize()
            .map_err(|e| format!("Parent directory missing: {}", e))?;
        let file_name = joined
            .file_name()
            .ok_or_else(|| "Missing filename".to_string())?;
        canon_parent.join(file_name)
    };

    if !candidate.starts_with(&root) {
        return Err("Blocked: path escapes active workspace sandbox".to_string());
    }
    Ok(candidate)
}

pub fn list_workspace_files(workspace_root: &str, max_entries: usize) -> Result<Vec<WorkspaceEntry>, String> {
    let root = Path::new(workspace_root)
        .canonicalize()
        .map_err(|e| format!("Invalid workspace root: {}", e))?;

    let mut results = Vec::new();
    let mut stack = vec![root.clone()];

    while let Some(dir) = stack.pop() {
        let Ok(read) = std::fs::read_dir(&dir) else {
            continue;
        };
        let mut entries: Vec<_> = read.flatten().collect();
        entries.sort_by_key(|e| e.file_name());

        for entry in entries {
            let name = entry.file_name().to_string_lossy().to_string();
            let path = entry.path();
            let is_dir = path.is_dir();

            if is_dir && IGNORED_DIRS.contains(&name.as_str()) {
                continue;
            }

            let rel = path
                .strip_prefix(&root)
                .unwrap_or(&path)
                .to_string_lossy()
                .to_string();
            let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);

            results.push(WorkspaceEntry {
                path: rel,
                is_dir,
                size_bytes,
            });

            if results.len() >= max_entries {
                return Ok(results);
            }
            if is_dir {
                stack.push(path);
            }
        }
    }

    Ok(results)
}

pub fn read_workspace_file(workspace_root: &str, rel_path: &str) -> Result<String, String> {
    let path = resolve_sandboxed(workspace_root, rel_path)?;
    std::fs::read_to_string(&path).map_err(|e| format!("Failed reading file: {}", e))
}

pub fn write_workspace_file(workspace_root: &str, rel_path: &str, content: &str) -> Result<(), String> {
    let path = resolve_sandboxed(workspace_root, rel_path)?;
    std::fs::write(&path, content).map_err(|e| format!("Failed writing file: {}", e))
}

pub async fn run_workspace_command(workspace_root: &str, command: &str) -> Result<ShellRunResult, String> {
    let root = Path::new(workspace_root)
        .canonicalize()
        .map_err(|e| format!("Invalid workspace root: {}", e))?;

    let output = if cfg!(target_os = "windows") {
        Command::new("powershell")
            .args(["-NoProfile", "-Command", command])
            .current_dir(&root)
            .output()
            .await
    } else {
        Command::new("sh")
            .args(["-lc", command])
            .current_dir(&root)
            .output()
            .await
    }
    .map_err(|e| format!("Failed spawning shell command: {}", e))?;

    Ok(ShellRunResult {
        exit_code: output.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_escape_from_workspace() {
        let tmp = std::env::temp_dir();
        let res = resolve_sandboxed(&tmp.to_string_lossy(), "../../../etc/passwd");
        assert!(res.is_err());
    }
}
