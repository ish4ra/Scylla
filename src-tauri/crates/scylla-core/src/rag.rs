use crate::storage::{build_safe_fts5_query, ConversationStore};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

pub const LOCAL_EMBEDDING_DIM: usize = 256;
pub const LOCAL_EMBEDDING_MODEL: &str = "scylla-hybrid-hash-256";
const MAX_INDEXED_FILES: usize = 400;
const MAX_FILE_BYTES: u64 = 384 * 1024;
const DEFAULT_CHUNK_CHARS: usize = 900;
const DEFAULT_OVERLAP_CHARS: usize = 160;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RagSourceSummary {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub source_path: Option<String>,
    pub chunk_count: usize,
    pub embedding_model: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RagSearchHit {
    pub chunk_id: String,
    pub source_id: String,
    pub source_name: String,
    pub file_path: String,
    pub start_line: usize,
    pub end_line: usize,
    pub content: String,
    pub score: f64,
    pub vector_score: f64,
    pub lexical_score: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RagIndexResult {
    pub source: RagSourceSummary,
    pub files_indexed: usize,
    pub chunks_indexed: usize,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone)]
pub struct TextChunk {
    pub chunk_index: usize,
    pub start_line: usize,
    pub end_line: usize,
    pub content: String,
}

/// Initialize the SQLite tables and FTS5 index for Scylla's local RAG knowledge store.
pub fn init_rag_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS rag_sources (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            kind TEXT NOT NULL,
            source_path TEXT,
            chunk_count INTEGER NOT NULL DEFAULT 0,
            embedding_model TEXT NOT NULL DEFAULT 'scylla-hybrid-hash-256',
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS rag_chunks (
            id TEXT PRIMARY KEY,
            source_id TEXT NOT NULL REFERENCES rag_sources(id) ON DELETE CASCADE,
            file_path TEXT NOT NULL,
            chunk_index INTEGER NOT NULL,
            start_line INTEGER NOT NULL,
            end_line INTEGER NOT NULL,
            content TEXT NOT NULL,
            embedding_json TEXT NOT NULL,
            embedding_dim INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_rag_chunks_source
            ON rag_chunks(source_id, file_path, chunk_index);

        CREATE VIRTUAL TABLE IF NOT EXISTS rag_chunks_fts USING fts5(
            chunk_id UNINDEXED,
            source_id UNINDEXED,
            file_path,
            content,
            tokenize = 'unicode61'
        );
        ",
    )
    .map_err(|e| format!("Failed initializing Scylla RAG SQLite schema: {}", e))
}

/// Split text into line-aligned overlapping chunks preserving 1-indexed line bounds.
pub fn chunk_text(text: &str, max_chars: usize, overlap_chars: usize) -> Vec<TextChunk> {
    let lines: Vec<&str> = text.lines().collect();
    if lines.is_empty() {
        return Vec::new();
    }

    let max_c = max_chars.max(200);
    let overlap_c = overlap_chars.min(max_c / 2);
    let mut chunks = Vec::new();
    let mut start_idx = 0usize;

    while start_idx < lines.len() {
        let mut end_idx = start_idx;
        let mut char_count = 0usize;

        while end_idx < lines.len() {
            let line_len = lines[end_idx].len() + 1;
            if end_idx > start_idx && char_count + line_len > max_c {
                break;
            }
            char_count += line_len;
            end_idx += 1;
        }

        let content = lines[start_idx..end_idx].join("\n").trim().to_string();
        if !content.is_empty() {
            chunks.push(TextChunk {
                chunk_index: chunks.len(),
                start_line: start_idx + 1,
                end_line: end_idx,
                content,
            });
        }

        if end_idx >= lines.len() {
            break;
        }

        // Backtrack by ~overlap_c characters for smooth sliding-window context continuity
        let mut back_chars = 0usize;
        let mut next_start = end_idx;
        while next_start > start_idx + 1 {
            let prev_len = lines[next_start - 1].len() + 1;
            if back_chars + prev_len > overlap_c {
                break;
            }
            back_chars += prev_len;
            next_start -= 1;
        }
        start_idx = if next_start <= start_idx {
            end_idx
        } else {
            next_start
        };
    }

    chunks
}

/// Compute a fast, deterministic 256-dim L2-normalized local embedding vector
/// combining identifier-aware word unigrams, bigrams, and character 3-grams.
pub fn embed_text_local(text: &str) -> Vec<f32> {
    let mut vec = vec![0.0_f32; LOCAL_EMBEDDING_DIM];
    let tokens = tokenize_code_and_prose(text);
    if tokens.is_empty() {
        return vec;
    }

    for (idx, tok) in tokens.iter().enumerate() {
        if is_stop_word(tok) {
            continue;
        }
        add_hashed_feature(&mut vec, tok.as_bytes(), 1.6);

        // Word bigram for phrase/API semantics
        if idx + 1 < tokens.len() && !is_stop_word(&tokens[idx + 1]) {
            let bigram = format!("{} {}", tok, tokens[idx + 1]);
            add_hashed_feature(&mut vec, bigram.as_bytes(), 1.2);
        }

        // Character 3-grams for fuzzy code identifiers & stems
        let chars: Vec<char> = tok.chars().collect();
        if chars.len() >= 3 {
            let capped = chars.len().min(20);
            for w in chars[..capped].windows(3) {
                let mut buf = [0u8; 16];
                let mut pos = 0;
                for &ch in w {
                    let encoded = ch.encode_utf8(&mut buf[pos..]);
                    pos += encoded.len();
                }
                add_hashed_feature(&mut vec, &buf[..pos], 0.45);
            }
        }
    }

    l2_normalize(&mut vec);
    vec
}

pub fn cosine_similarity(a: &[f32], b: &[f32]) -> f64 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let mut dot = 0.0_f64;
    for (&x, &y) in a.iter().zip(b.iter()) {
        dot += (x as f64) * (y as f64);
    }
    dot.clamp(-1.0, 1.0)
}

fn add_hashed_feature(vec: &mut [f32], bytes: &[u8], weight: f32) {
    let h = fnv1a_64(bytes);
    let bucket = (h as usize) % vec.len();
    let sign = if ((h >> 32) & 1) == 0 { 1.0_f32 } else { -1.0_f32 };
    vec[bucket] += sign * weight;
}

fn fnv1a_64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

fn l2_normalize(vec: &mut [f32]) {
    let norm_sq: f32 = vec.iter().map(|v| v * v).sum();
    let norm = norm_sq.sqrt();
    if norm > 1e-8 {
        for v in vec.iter_mut() {
            *v /= norm;
        }
    }
}

/// Split prose & source code identifiers (`camelCase`, `snake_case`, `kebab-case`) into lowercase tokens.
fn tokenize_code_and_prose(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    let mut prev_lower = false;

    for ch in text.chars() {
        if ch.is_alphanumeric() {
            if ch.is_uppercase() && prev_lower && !current.is_empty() {
                if current.len() >= 2 {
                    out.push(current.to_lowercase());
                }
                current.clear();
            }
            prev_lower = ch.is_lowercase();
            current.push(ch);
        } else {
            if current.len() >= 2 {
                out.push(current.to_lowercase());
            }
            current.clear();
            prev_lower = false;
        }
    }
    if current.len() >= 2 {
        out.push(current.to_lowercase());
    }
    out
}

fn is_stop_word(word: &str) -> bool {
    matches!(
        word,
        "the"
            | "and"
            | "for"
            | "with"
            | "that"
            | "this"
            | "from"
            | "into"
            | "your"
            | "are"
            | "was"
            | "were"
            | "not"
            | "but"
            | "can"
            | "has"
            | "have"
            | "will"
            | "all"
            | "use"
    )
}

fn expand_tilde_path(raw: &str) -> PathBuf {
    let trimmed = raw.trim();
    if trimmed == "~" {
        return dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    }
    if let Some(rest) = trimmed.strip_prefix("~/").or_else(|| trimmed.strip_prefix("~\\")) {
        return dirs::home_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join(rest);
    }
    PathBuf::from(trimmed)
}

fn is_ignored_dir(name: &str) -> bool {
    matches!(
        name,
        ".git"
            | "node_modules"
            | "target"
            | "dist"
            | "build"
            | ".next"
            | ".nuxt"
            | ".venv"
            | "venv"
            | "__pycache__"
            | ".idea"
            | ".vscode"
            | "coverage"
            | ".turbo"
            | "vendor"
    )
}

fn is_indexable_text_file(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    let lower_name = name.to_lowercase();
    if matches!(
        lower_name.as_str(),
        "package-lock.json"
            | "cargo.lock"
            | "yarn.lock"
            | "pnpm-lock.yaml"
            | "bun.lockb"
            | ".ds_store"
    ) {
        return false;
    }
    if matches!(
        lower_name.as_str(),
        "readme" | "license" | "dockerfile" | "makefile" | "justfile"
    ) {
        return true;
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();
    matches!(
        ext.as_str(),
        "md" | "txt"
            | "rs"
            | "ts"
            | "tsx"
            | "js"
            | "jsx"
            | "mjs"
            | "cjs"
            | "py"
            | "go"
            | "java"
            | "kt"
            | "swift"
            | "c"
            | "h"
            | "cpp"
            | "hpp"
            | "cs"
            | "rb"
            | "php"
            | "html"
            | "css"
            | "scss"
            | "json"
            | "toml"
            | "yaml"
            | "yml"
            | "sql"
            | "sh"
            | "ps1"
            | "xml"
            | "env"
            | "csv"
            | "graphql"
    )
}

fn collect_indexable_files(root: &Path, dir: &Path, out: &mut Vec<PathBuf>) {
    if out.len() >= MAX_INDEXED_FILES {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut paths: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
    paths.sort();

    for path in paths {
        if out.len() >= MAX_INDEXED_FILES {
            break;
        }
        let Ok(meta) = std::fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                if !is_ignored_dir(name) && !name.starts_with('.') {
                    collect_indexable_files(root, &path, out);
                }
            }
        } else if meta.is_file() && meta.len() > 0 && meta.len() <= MAX_FILE_BYTES {
            if is_indexable_text_file(&path) {
                out.push(path);
            }
        }
    }
}

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Index a single document or custom knowledge note into `~/.scylla/scylla.db`.
pub fn index_document_text(
    store: &ConversationStore,
    name: &str,
    content: &str,
    kind: &str,
    source_path: Option<&str>,
) -> Result<RagIndexResult, String> {
    let started = std::time::Instant::now();
    let trimmed_name = name.trim();
    if trimmed_name.is_empty() {
        return Err("Document name cannot be empty.".to_string());
    }
    if content.trim().is_empty() {
        return Err("Document content cannot be empty.".to_string());
    }

    let source_id = format!(
        "rag-doc-{}",
        trimmed_name
            .to_lowercase()
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
            .collect::<String>()
            .trim_matches('-')
    );
    let chunks = chunk_text(content, DEFAULT_CHUNK_CHARS, DEFAULT_OVERLAP_CHARS);
    let updated_at = now_millis();

    let summary = store.with_connection_mut(|conn| {
        let tx = conn
            .transaction()
            .map_err(|e| format!("Start RAG transaction failed: {}", e))?;

        tx.execute("DELETE FROM rag_chunks_fts WHERE source_id = ?1", params![source_id])
            .map_err(|e| format!("Clear RAG FTS rows failed: {}", e))?;
        tx.execute("DELETE FROM rag_chunks WHERE source_id = ?1", params![source_id])
            .map_err(|e| format!("Clear RAG chunks failed: {}", e))?;

        tx.execute(
            "INSERT INTO rag_sources (id, name, kind, source_path, chunk_count, embedding_model, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               kind = excluded.kind,
               source_path = excluded.source_path,
               chunk_count = excluded.chunk_count,
               embedding_model = excluded.embedding_model,
               updated_at = excluded.updated_at",
            params![
                source_id,
                trimmed_name,
                kind,
                source_path,
                chunks.len() as i64,
                LOCAL_EMBEDDING_MODEL,
                updated_at,
            ],
        )
        .map_err(|e| format!("Upsert RAG source failed: {}", e))?;

        {
            let mut ins_chunk = tx
                .prepare(
                    "INSERT INTO rag_chunks (
                        id, source_id, file_path, chunk_index, start_line, end_line,
                        content, embedding_json, embedding_dim, updated_at
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                )
                .map_err(|e| format!("Prepare RAG chunk insert failed: {}", e))?;
            let mut ins_fts = tx
                .prepare(
                    "INSERT INTO rag_chunks_fts (chunk_id, source_id, file_path, content)
                     VALUES (?1, ?2, ?3, ?4)",
                )
                .map_err(|e| format!("Prepare RAG FTS insert failed: {}", e))?;

            for chunk in &chunks {
                let chunk_id = format!("{}:{}", source_id, chunk.chunk_index);
                let emb = embed_text_local(&chunk.content);
                let emb_json = serde_json::to_string(&emb)
                    .map_err(|e| format!("Serialize embedding failed: {}", e))?;
                let file_label = source_path.unwrap_or(trimmed_name);
                ins_chunk
                    .execute(params![
                        chunk_id,
                        source_id,
                        file_label,
                        chunk.chunk_index as i64,
                        chunk.start_line as i64,
                        chunk.end_line as i64,
                        chunk.content,
                        emb_json,
                        LOCAL_EMBEDDING_DIM as i64,
                        updated_at,
                    ])
                    .map_err(|e| format!("Insert RAG chunk failed: {}", e))?;
                ins_fts
                    .execute(params![chunk_id, source_id, file_label, chunk.content])
                    .map_err(|e| format!("Insert RAG FTS row failed: {}", e))?;
            }
        }

        tx.commit()
            .map_err(|e| format!("Commit RAG transaction failed: {}", e))?;

        Ok(RagSourceSummary {
            id: source_id,
            name: trimmed_name.to_string(),
            kind: kind.to_string(),
            source_path: source_path.map(|s| s.to_string()),
            chunk_count: chunks.len(),
            embedding_model: LOCAL_EMBEDDING_MODEL.to_string(),
            updated_at,
        })
    })?;

    Ok(RagIndexResult {
        chunks_indexed: summary.chunk_count,
        source: summary,
        files_indexed: 1,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

/// Index an entire local codebase/workspace directory into `~/.scylla/scylla.db`.
pub fn index_workspace_directory(
    store: &ConversationStore,
    workspace_path: &str,
) -> Result<RagIndexResult, String> {
    let started = std::time::Instant::now();
    let root = expand_tilde_path(workspace_path);
    if !root.exists() || !root.is_dir() {
        return Err(format!(
            "Workspace directory does not exist: {}",
            root.to_string_lossy()
        ));
    }

    let canon = std::fs::canonicalize(&root).unwrap_or(root);
    let mut files = Vec::new();
    collect_indexable_files(&canon, &canon, &mut files);
    if files.is_empty() {
        return Err(format!(
            "No indexable code/text files found in {}",
            canon.to_string_lossy()
        ));
    }

    let folder_name = canon
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("workspace")
        .to_string();
    let canon_str = canon.to_string_lossy().to_string();
    let source_id = format!("rag-ws-{:016x}", fnv1a_64(canon_str.as_bytes()));
    let updated_at = now_millis();

    let mut prepared_chunks: Vec<(String, TextChunk, Vec<f32>)> = Vec::new();
    let mut files_indexed = 0usize;

    for file in &files {
        let Ok(raw) = std::fs::read_to_string(file) else {
            continue;
        };
        if raw.trim().is_empty() || raw.contains('\0') {
            continue;
        }
        let rel = file
            .strip_prefix(&canon)
            .unwrap_or(file)
            .to_string_lossy()
            .replace('\\', "/");
        let file_chunks = chunk_text(&raw, DEFAULT_CHUNK_CHARS, DEFAULT_OVERLAP_CHARS);
        if file_chunks.is_empty() {
            continue;
        }
        files_indexed += 1;
        for ch in file_chunks {
            let embed_input = format!("file: {}\n{}", rel, ch.content);
            let emb = embed_text_local(&embed_input);
            prepared_chunks.push((rel.clone(), ch, emb));
        }
    }

    let total_chunks = prepared_chunks.len();
    let source_name = format!("Workspace · {}", folder_name);

    let summary = store.with_connection_mut(|conn| {
        let tx = conn
            .transaction()
            .map_err(|e| format!("Start workspace RAG transaction failed: {}", e))?;

        tx.execute("DELETE FROM rag_chunks_fts WHERE source_id = ?1", params![source_id])
            .map_err(|e| format!("Clear workspace FTS rows failed: {}", e))?;
        tx.execute("DELETE FROM rag_chunks WHERE source_id = ?1", params![source_id])
            .map_err(|e| format!("Clear workspace chunks failed: {}", e))?;

        tx.execute(
            "INSERT INTO rag_sources (id, name, kind, source_path, chunk_count, embedding_model, updated_at)
             VALUES (?1, ?2, 'folder', ?3, ?4, ?5, ?6)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               source_path = excluded.source_path,
               chunk_count = excluded.chunk_count,
               embedding_model = excluded.embedding_model,
               updated_at = excluded.updated_at",
            params![
                source_id,
                source_name,
                canon_str,
                total_chunks as i64,
                LOCAL_EMBEDDING_MODEL,
                updated_at,
            ],
        )
        .map_err(|e| format!("Upsert workspace RAG source failed: {}", e))?;

        {
            let mut ins_chunk = tx
                .prepare(
                    "INSERT INTO rag_chunks (
                        id, source_id, file_path, chunk_index, start_line, end_line,
                        content, embedding_json, embedding_dim, updated_at
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                )
                .map_err(|e| format!("Prepare workspace RAG chunk insert failed: {}", e))?;
            let mut ins_fts = tx
                .prepare(
                    "INSERT INTO rag_chunks_fts (chunk_id, source_id, file_path, content)
                     VALUES (?1, ?2, ?3, ?4)",
                )
                .map_err(|e| format!("Prepare workspace RAG FTS insert failed: {}", e))?;

            for (global_idx, (rel_path, ch, emb)) in prepared_chunks.iter().enumerate() {
                let chunk_id = format!("{}:{}", source_id, global_idx);
                let emb_json = serde_json::to_string(emb)
                    .map_err(|e| format!("Serialize chunk embedding failed: {}", e))?;
                ins_chunk
                    .execute(params![
                        chunk_id,
                        source_id,
                        rel_path,
                        ch.chunk_index as i64,
                        ch.start_line as i64,
                        ch.end_line as i64,
                        ch.content,
                        emb_json,
                        LOCAL_EMBEDDING_DIM as i64,
                        updated_at,
                    ])
                    .map_err(|e| format!("Insert workspace RAG chunk failed: {}", e))?;
                ins_fts
                    .execute(params![chunk_id, source_id, rel_path, ch.content])
                    .map_err(|e| format!("Insert workspace RAG FTS row failed: {}", e))?;
            }
        }

        tx.commit()
            .map_err(|e| format!("Commit workspace RAG transaction failed: {}", e))?;

        Ok(RagSourceSummary {
            id: source_id,
            name: source_name,
            kind: "folder".to_string(),
            source_path: Some(canon_str),
            chunk_count: total_chunks,
            embedding_model: LOCAL_EMBEDDING_MODEL.to_string(),
            updated_at,
        })
    })?;

    Ok(RagIndexResult {
        source: summary,
        files_indexed,
        chunks_indexed: total_chunks,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

pub fn list_rag_sources(store: &ConversationStore) -> Result<Vec<RagSourceSummary>, String> {
    store.with_connection(|conn| {
        let mut stmt = conn
            .prepare(
                "SELECT id, name, kind, source_path, chunk_count, embedding_model, updated_at
                 FROM rag_sources
                 ORDER BY updated_at DESC",
            )
            .map_err(|e| format!("Query RAG sources failed: {}", e))?;
        let rows = stmt
            .query_map([], |row| {
                Ok(RagSourceSummary {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    kind: row.get(2)?,
                    source_path: row.get(3)?,
                    chunk_count: row.get::<_, i64>(4)?.max(0) as usize,
                    embedding_model: row.get(5)?,
                    updated_at: row.get(6)?,
                })
            })
            .map_err(|e| format!("Map RAG sources failed: {}", e))?;

        let mut sources = Vec::new();
        for r in rows {
            sources.push(r.map_err(|e| format!("Read RAG source row failed: {}", e))?);
        }
        Ok(sources)
    })
}

pub fn delete_rag_source(
    store: &ConversationStore,
    source_id: &str,
) -> Result<Vec<RagSourceSummary>, String> {
    store.with_connection_mut(|conn| {
        let tx = conn
            .transaction()
            .map_err(|e| format!("Start delete RAG source transaction failed: {}", e))?;
        tx.execute("DELETE FROM rag_chunks_fts WHERE source_id = ?1", params![source_id])
            .map_err(|e| format!("Delete RAG FTS rows failed: {}", e))?;
        tx.execute("DELETE FROM rag_sources WHERE id = ?1", params![source_id])
            .map_err(|e| format!("Delete RAG source failed: {}", e))?;
        tx.commit()
            .map_err(|e| format!("Commit delete RAG source transaction failed: {}", e))?;
        Ok(())
    })?;
    list_rag_sources(store)
}

/// Hybrid semantic vector + SQLite FTS5 BM25 retrieval across all indexed local documents & codebases.
pub fn search_rag_chunks(
    store: &ConversationStore,
    query: &str,
    top_k: usize,
    source_ids: Option<&[String]>,
) -> Result<Vec<RagSearchHit>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let limit = top_k.clamp(1, 20);
    let query_vec = embed_text_local(trimmed);
    let filter_set: Option<HashSet<&str>> =
        source_ids.map(|ids| ids.iter().map(|s| s.as_str()).collect());

    store.with_connection(|conn| {
        // 1. Lexical FTS5 candidates & normalized BM25 boost
        let mut fts_scores: HashMap<String, f64> = HashMap::new();
        if let Some(fts_q) = build_safe_fts5_query(trimmed) {
            if let Ok(mut stmt) = conn.prepare(
                "SELECT chunk_id, bm25(rag_chunks_fts) AS rank
                 FROM rag_chunks_fts
                 WHERE rag_chunks_fts MATCH ?1
                 ORDER BY rank
                 LIMIT 60",
            ) {
                if let Ok(rows) = stmt.query_map(params![fts_q], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, f64>(1)?))
                }) {
                    for (rank_idx, r) in rows.flatten().enumerate() {
                        // Reciprocal rank score in (0, 1]
                        let lexical = 1.0 / (1.0 + (rank_idx as f64) * 0.25);
                        fts_scores.insert(r.0, lexical);
                    }
                }
            }
        }

        // 2. Scan stored embeddings and compute hybrid score (0.65 cosine + 0.35 lexical)
        let mut stmt = conn
            .prepare(
                "SELECT c.id, c.source_id, s.name, c.file_path, c.start_line, c.end_line, c.content, c.embedding_json
                 FROM rag_chunks c
                 JOIN rag_sources s ON s.id = c.source_id",
            )
            .map_err(|e| format!("Query RAG chunks failed: {}", e))?;

        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, i64>(4)?.max(1) as usize,
                    row.get::<_, i64>(5)?.max(1) as usize,
                    row.get::<_, String>(6)?,
                    row.get::<_, String>(7)?,
                ))
            })
            .map_err(|e| format!("Map RAG chunks failed: {}", e))?;

        let mut scored: Vec<RagSearchHit> = Vec::new();
        for row in rows {
            let (chunk_id, source_id, source_name, file_path, start_line, end_line, content, emb_raw) =
                row.map_err(|e| format!("Read RAG chunk row failed: {}", e))?;
            if let Some(ref allow) = filter_set {
                if !allow.contains(source_id.as_str()) {
                    continue;
                }
            }
            let emb: Vec<f32> = serde_json::from_str(&emb_raw).unwrap_or_default();
            let vector_score = cosine_similarity(&query_vec, &emb).max(0.0);
            let lexical_score = fts_scores.get(&chunk_id).copied().unwrap_or(0.0);
            let combined = (vector_score * 0.65) + (lexical_score * 0.35);
            if combined >= 0.08 {
                scored.push(RagSearchHit {
                    chunk_id,
                    source_id,
                    source_name,
                    file_path,
                    start_line,
                    end_line,
                    content,
                    score: (combined * 1000.0).round() / 1000.0,
                    vector_score: (vector_score * 1000.0).round() / 1000.0,
                    lexical_score: (lexical_score * 1000.0).round() / 1000.0,
                });
            }
        }

        scored.sort_by(|a, b| {
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        scored.truncate(limit);
        Ok(scored)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chunks_preserve_line_numbers_and_overlap() {
        let lines: Vec<String> = (1..=60)
            .map(|i| format!("line {} — fn process_vector_embedding_{}(x: f32) -> f32", i, i))
            .collect();
        let text = lines.join("\n");
        let chunks = chunk_text(&text, 400, 120);
        assert!(chunks.len() >= 3);
        assert_eq!(chunks[0].start_line, 1);
        assert!(chunks[1].start_line <= chunks[0].end_line);
        assert_eq!(chunks.last().unwrap().end_line, 60);
    }

    #[test]
    fn indexes_and_retrieves_documents_and_codebase_from_sqlite() {
        let store = ConversationStore::open_in_memory().expect("open mem db");
        index_document_text(
            &store,
            "Architecture Notes",
            "Scylla uses Tauri v2 updater with minisign public key verification.\nWindows NSIS installs silently in passive mode.\nmacOS extracts Scylla.app.tar.gz atomically.",
            "note",
            Some("docs/updater.md"),
        )
        .expect("index doc 1");

        index_document_text(
            &store,
            "Audio Guide",
            "Whisper server runs locally on port 11441 for offline speech transcription.\nKokoro TTS synthesizes local WAV audio.",
            "note",
            Some("docs/audio.md"),
        )
        .expect("index doc 2");

        let sources = list_rag_sources(&store).expect("list sources");
        assert_eq!(sources.len(), 2);

        let hits = search_rag_chunks(&store, "minisign updater verification NSIS", 3, None)
            .expect("search rag");
        assert!(!hits.is_empty());
        assert_eq!(hits[0].file_path, "docs/updater.md");
        assert!(hits[0].score > 0.2);

        let after_delete = delete_rag_source(&store, &sources[0].id).expect("delete source");
        assert_eq!(after_delete.len(), 1);
    }

    #[test]
    fn indexes_temp_workspace_directory_skipping_ignored_dirs() {
        let tmp = std::env::temp_dir().join(format!("scylla-rag-ws-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(tmp.join("src")).unwrap();
        std::fs::create_dir_all(tmp.join("node_modules/pkg")).unwrap();
        std::fs::write(
            tmp.join("src/telemetry.rs"),
            "pub fn sample_gpu_vram_metrics() -> f64 {\n    // Queries nvidia-smi utilization and VRAM\n    4.0\n}\n",
        )
        .unwrap();
        std::fs::write(
            tmp.join("node_modules/pkg/index.js"),
            "export const ignored = 'should never be indexed';",
        )
        .unwrap();

        let store = ConversationStore::open_in_memory().expect("mem db");
        let res = index_workspace_directory(&store, tmp.to_str().unwrap()).expect("index ws");
        assert_eq!(res.files_indexed, 1);
        assert!(res.chunks_indexed >= 1);

        let hits = search_rag_chunks(&store, "nvidia-smi VRAM telemetry", 4, None).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].file_path, "src/telemetry.rs");

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
