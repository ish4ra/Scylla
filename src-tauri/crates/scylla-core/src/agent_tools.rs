use serde::{Deserialize, Serialize};
use similar::TextDiff;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use tokio::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceEntry {
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchMatch {
    pub path: String,
    pub line_number: usize,
    pub line_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileDiffPreview {
    pub path: String,
    pub is_new_file: bool,
    pub unified_diff: String,
    pub additions: usize,
    pub deletions: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShellRunResult {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
}

const IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    ".next",
    "__pycache__",
    ".venv",
    "venv",
];

fn expand_tilde(raw: &str) -> PathBuf {
    if let Some(rest) = raw.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest);
        }
    } else if raw == "~" {
        if let Some(home) = dirs::home_dir() {
            return home;
        }
    }
    PathBuf::from(raw)
}

fn resolve_sandboxed(workspace_root: &str, rel_path: &str) -> Result<PathBuf, String> {
    let root_path = expand_tilde(workspace_root);
    let root = root_path
        .canonicalize()
        .map_err(|e| format!("Invalid workspace root '{}': {}", workspace_root, e))?;

    // Reject absolute paths or parent traversals explicitly before touching filesystem
    let rel = Path::new(rel_path);
    if rel.is_absolute() {
        return Err("Blocked: absolute paths are not allowed inside workspace tools".to_string());
    }
    let mut normalized_rel = PathBuf::new();
    for comp in rel.components() {
        match comp {
            Component::Normal(part) => normalized_rel.push(part),
            Component::CurDir => {}
            Component::ParentDir => {
                if !normalized_rel.pop() {
                    return Err("Blocked: path escapes active workspace sandbox".to_string());
                }
            }
            Component::RootDir | Component::Prefix(_) => {
                return Err("Blocked: path escapes active workspace sandbox".to_string());
            }
        }
    }

    let joined = root.join(&normalized_rel);
    let candidate = if joined.exists() {
        joined
            .canonicalize()
            .map_err(|e| format!("Path error: {}", e))?
    } else {
        // Walk up to deepest existing ancestor and verify canonical containment
        let mut probe = joined.as_path();
        let mut suffix_parts = Vec::new();
        while !probe.exists() {
            if let Some(name) = probe.file_name() {
                suffix_parts.push(name.to_os_string());
            }
            probe = probe
                .parent()
                .ok_or_else(|| "Invalid file path".to_string())?;
        }
        let mut canon = probe
            .canonicalize()
            .map_err(|e| format!("Parent directory error: {}", e))?;
        for part in suffix_parts.into_iter().rev() {
            canon.push(part);
        }
        canon
    };

    if !candidate.starts_with(&root) {
        return Err("Blocked: path escapes active workspace sandbox".to_string());
    }
    Ok(candidate)
}

pub fn list_workspace_files(
    workspace_root: &str,
    max_entries: usize,
) -> Result<Vec<WorkspaceEntry>, String> {
    let root = expand_tilde(workspace_root)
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
                .replace('\\', "/");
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

pub fn search_workspace_files(
    workspace_root: &str,
    query: &str,
    max_matches: usize,
) -> Result<Vec<SearchMatch>, String> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(vec![]);
    }
    let q_lower = q.to_lowercase();
    let files = list_workspace_files(workspace_root, 1500)?;
    let root = expand_tilde(workspace_root)
        .canonicalize()
        .map_err(|e| format!("Invalid workspace root: {}", e))?;

    let mut matches = Vec::new();
    for entry in files {
        if entry.is_dir || entry.size_bytes > 1_048_576 {
            continue;
        }
        let full = root.join(&entry.path);
        let Ok(content) = std::fs::read_to_string(&full) else {
            continue;
        };
        for (idx, line) in content.lines().enumerate() {
            if line.to_lowercase().contains(&q_lower) {
                matches.push(SearchMatch {
                    path: entry.path.clone(),
                    line_number: idx + 1,
                    line_text: line.chars().take(240).collect(),
                });
                if matches.len() >= max_matches {
                    return Ok(matches);
                }
            }
        }
    }
    Ok(matches)
}

pub fn read_workspace_file(workspace_root: &str, rel_path: &str) -> Result<String, String> {
    let path = resolve_sandboxed(workspace_root, rel_path)?;
    std::fs::read_to_string(&path).map_err(|e| format!("Failed reading file: {}", e))
}

/// Generate a unified diff preview for an agent `write_file` action BEFORE writing to disk.
pub fn preview_file_diff(
    workspace_root: &str,
    rel_path: &str,
    new_content: &str,
) -> Result<FileDiffPreview, String> {
    let path = resolve_sandboxed(workspace_root, rel_path)?;
    let (old_content, is_new_file) = if path.exists() {
        (
            std::fs::read_to_string(&path).unwrap_or_default(),
            false,
        )
    } else {
        (String::new(), true)
    };

    let diff = TextDiff::from_lines(old_content.as_str(), new_content);
    let mut additions = 0usize;
    let mut deletions = 0usize;
    for change in diff.iter_all_changes() {
        match change.tag() {
            similar::ChangeTag::Insert => additions += 1,
            similar::ChangeTag::Delete => deletions += 1,
            similar::ChangeTag::Equal => {}
        }
    }

    let unified = diff
        .unified_diff()
        .context_radius(3)
        .header(&format!("a/{}", rel_path), &format!("b/{}", rel_path))
        .to_string();

    Ok(FileDiffPreview {
        path: rel_path.to_string(),
        is_new_file,
        unified_diff: if unified.is_empty() {
            format!("(no changes to {})", rel_path)
        } else {
            unified
        },
        additions,
        deletions,
    })
}

pub fn write_workspace_file(
    workspace_root: &str,
    rel_path: &str,
    content: &str,
) -> Result<(), String> {
    let path = resolve_sandboxed(workspace_root, rel_path)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating parent directories: {}", e))?;
    }
    std::fs::write(&path, content).map_err(|e| format!("Failed writing file: {}", e))
}

pub async fn run_workspace_command(
    workspace_root: &str,
    command: &str,
) -> Result<ShellRunResult, String> {
    #[cfg(target_os = "android")]
    {
        let _ = (workspace_root, command);
        return Err(
            "Local shell execution is disabled on Android. Connect to Desktop Companion over LAN to run coding agent shell commands."
                .to_string(),
        );
    }

    #[cfg(not(target_os = "android"))]
    {
        let root = expand_tilde(workspace_root)
            .canonicalize()
            .map_err(|e| format!("Invalid workspace root: {}", e))?;

        let mut cmd = if cfg!(target_os = "windows") {
            let mut c = Command::new("powershell");
            c.args(["-NoProfile", "-Command", command]);
            c
        } else {
            let mut c = Command::new("sh");
            c.args(["-lc", command]);
            c
        };
        cmd.current_dir(&root);

        let fut = cmd.output();
        match tokio::time::timeout(Duration::from_secs(60), fut).await {
            Ok(Ok(output)) => {
                let stdout = truncate_output(&String::from_utf8_lossy(&output.stdout), 16_000);
                let stderr = truncate_output(&String::from_utf8_lossy(&output.stderr), 8_000);
                Ok(ShellRunResult {
                    exit_code: output.status.code().unwrap_or(-1),
                    stdout,
                    stderr,
                    timed_out: false,
                })
            }
            Ok(Err(e)) => Err(format!("Failed spawning shell command: {}", e)),
            Err(_) => Ok(ShellRunResult {
                exit_code: 124,
                stdout: String::new(),
                stderr: "Command timed out after 60s".to_string(),
                timed_out: true,
            }),
        }
    }
}

fn truncate_output(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        s.to_string()
    } else {
        let prefix: String = s.chars().take(max_chars).collect();
        format!("{}\n...[output truncated]", prefix)
    }
}

/// Built-in OpenAI-compatible workspace tool declarations passed to local coding/agent models.
pub fn built_in_agent_tools() -> Vec<serde_json::Value> {
    vec![
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "list_files",
                "description": "List files and directories inside the active local workspace.",
                "parameters": {
                    "type": "object",
                    "properties": {},
                    "required": []
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "read_file",
                "description": "Read the UTF-8 contents of a file inside the active workspace.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Relative file path inside the workspace." }
                    },
                    "required": ["path"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "search_files",
                "description": "Search for a text substring across workspace source files.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "description": "Substring to search for (case-insensitive)." }
                    },
                    "required": ["query"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "write_file",
                "description": "Create or overwrite a file in the active workspace. Requires user approval via diff preview.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Relative file path inside the workspace." },
                        "content": { "type": "string", "description": "Full updated file content." }
                    },
                    "required": ["path", "content"]
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "run_shell",
                "description": "Run a shell command inside the workspace directory. Requires user approval.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "command": { "type": "string", "description": "Shell command to run." }
                    },
                    "required": ["command"]
                }
            }
        }),
    ]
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

    #[test]
    fn generates_unified_diff_preview() {
        let dir = std::env::temp_dir().join(format!("scylla_diff_test_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("hello.txt"), "line 1\nline 2\n").unwrap();

        let preview =
            preview_file_diff(&dir.to_string_lossy(), "hello.txt", "line 1\nline 2 updated\nline 3\n")
                .unwrap();
        assert!(!preview.is_new_file);
        assert_eq!(preview.additions, 2);
        assert_eq!(preview.deletions, 1);
        assert!(preview.unified_diff.contains("+line 2 updated"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn searches_workspace_files_safely() {
        let dir = std::env::temp_dir().join(format!("scylla_search_test_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("main.rs"), "fn main() {\n    println!(\"scylla_marker\");\n}\n")
            .unwrap();

        let matches = search_workspace_files(&dir.to_string_lossy(), "scylla_marker", 20).unwrap();
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].line_number, 2);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
