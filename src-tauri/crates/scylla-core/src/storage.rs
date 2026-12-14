use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

/// Persistent thread record matching the frontend `StudioThread` schema.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StoredThread {
    pub id: String,
    pub title: String,
    pub mode: String,
    pub model_id: String,
    pub uncensored_mode: bool,
    pub workspace_path: String,
    pub messages: Vec<StoredMessage>,
    pub updated_at: i64,
    #[serde(default)]
    pub created_at: Option<i64>,
}

/// Persistent message record matching the frontend `StudioMessage` schema.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StoredMessage {
    pub id: String,
    pub role: String,
    pub content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tokens_per_sec: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub elapsed_ms: Option<u64>,
    pub created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_steps: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media_preview: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attachments: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audio_meta: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConversationSearchHit {
    pub thread_id: String,
    pub thread_title: String,
    pub mode: String,
    pub message_id: String,
    pub role: String,
    pub snippet: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSnapshot {
    pub threads: Vec<StoredThread>,
    pub active_thread_id: Option<String>,
    pub update_channel: String,
    pub db_path: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ExportFormat {
    Markdown,
    Json,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportedThread {
    pub thread_id: String,
    pub filename: String,
    pub mime_type: String,
    pub content: String,
}

pub fn default_db_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".scylla")
        .join("scylla.db")
}

/// Thread-safe local SQLite store for Scylla conversations, FTS5 full-text search,
/// Markdown/JSON exports, and session restore settings (`~/.scylla/scylla.db`).
#[derive(Clone)]
pub struct ConversationStore {
    conn: Arc<Mutex<Connection>>,
    db_path: PathBuf,
}

impl ConversationStore {
    pub fn open_default() -> Result<Self, String> {
        Self::open(default_db_path())
    }

    pub fn open<P: AsRef<Path>>(path: P) -> Result<Self, String> {
        let db_path = path.as_ref().to_path_buf();
        if let Some(parent) = db_path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed creating ~/.scylla directory: {}", e))?;
            }
        }
        let conn = Connection::open(&db_path)
            .map_err(|e| format!("Failed opening SQLite database {:?}: {}", db_path, e))?;
        let store = Self {
            conn: Arc::new(Mutex::new(conn)),
            db_path,
        };
        store.init_schema()?;
        Ok(store)
    }

    pub fn open_in_memory() -> Result<Self, String> {
        let conn = Connection::open_in_memory()
            .map_err(|e| format!("Failed opening in-memory SQLite database: {}", e))?;
        let store = Self {
            conn: Arc::new(Mutex::new(conn)),
            db_path: PathBuf::from(":memory:"),
        };
        store.init_schema()?;
        Ok(store)
    }

    pub fn db_path_string(&self) -> String {
        self.db_path.to_string_lossy().to_string()
    }

    fn init_schema(&self) -> Result<(), String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite connection lock poisoned".to_string())?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;
            PRAGMA synchronous = NORMAL;

            CREATE TABLE IF NOT EXISTS threads (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                mode TEXT NOT NULL,
                model_id TEXT NOT NULL,
                uncensored_mode INTEGER NOT NULL DEFAULT 1,
                workspace_path TEXT NOT NULL DEFAULT '~/workspace',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS messages (
                id TEXT PRIMARY KEY,
                thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
                seq INTEGER NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                reasoning TEXT,
                model_name TEXT,
                tokens_per_sec REAL,
                elapsed_ms INTEGER,
                created_at INTEGER NOT NULL,
                agent_steps_json TEXT,
                media_preview_json TEXT,
                attachments_json TEXT,
                audio_meta_json TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_messages_thread_seq
                ON messages(thread_id, seq, created_at);

            CREATE INDEX IF NOT EXISTS idx_threads_updated
                ON threads(updated_at DESC);

            CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
                thread_id UNINDEXED,
                message_id UNINDEXED,
                thread_title,
                content,
                reasoning,
                tokenize = 'unicode61'
            );

            CREATE TABLE IF NOT EXISTS kv_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            ",
        )
        .map_err(|e| format!("Failed initializing Scylla SQLite schema: {}", e))?;
        Ok(())
    }

    /// Persist a thread and all its messages atomically, updating the FTS5 search index.
    pub fn save_thread(&self, thread: &StoredThread) -> Result<(), String> {
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite connection lock poisoned".to_string())?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed starting SQLite transaction: {}", e))?;

        let created_at = thread.created_at.unwrap_or(thread.updated_at);
        tx.execute(
            "INSERT INTO threads (id, title, mode, model_id, uncensored_mode, workspace_path, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET
               title = excluded.title,
               mode = excluded.mode,
               model_id = excluded.model_id,
               uncensored_mode = excluded.uncensored_mode,
               workspace_path = excluded.workspace_path,
               updated_at = excluded.updated_at",
            params![
                thread.id,
                thread.title,
                thread.mode,
                thread.model_id,
                if thread.uncensored_mode { 1 } else { 0 },
                thread.workspace_path,
                created_at,
                thread.updated_at,
            ],
        )
        .map_err(|e| format!("Failed saving thread {}: {}", thread.id, e))?;

        // Replace messages for this thread cleanly to stay 100% in sync with edits/streaming
        tx.execute("DELETE FROM messages WHERE thread_id = ?1", params![thread.id])
            .map_err(|e| format!("Failed clearing thread messages: {}", e))?;
        tx.execute(
            "DELETE FROM messages_fts WHERE thread_id = ?1",
            params![thread.id],
        )
        .map_err(|e| format!("Failed clearing FTS5 rows: {}", e))?;

        {
            let mut insert_msg = tx
                .prepare(
                    "INSERT INTO messages (
                        id, thread_id, seq, role, content, reasoning, model_name,
                        tokens_per_sec, elapsed_ms, created_at,
                        agent_steps_json, media_preview_json, attachments_json, audio_meta_json
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
                )
                .map_err(|e| format!("Prepare message insert failed: {}", e))?;

            let mut insert_fts = tx
                .prepare(
                    "INSERT INTO messages_fts (thread_id, message_id, thread_title, content, reasoning)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                )
                .map_err(|e| format!("Prepare FTS insert failed: {}", e))?;

            for (seq, msg) in thread.messages.iter().enumerate() {
                let agent_steps_json = msg
                    .agent_steps
                    .as_ref()
                    .and_then(|v| serde_json::to_string(v).ok());
                let media_preview_json = msg
                    .media_preview
                    .as_ref()
                    .and_then(|v| serde_json::to_string(v).ok());
                let attachments_json = msg
                    .attachments
                    .as_ref()
                    .and_then(|v| serde_json::to_string(v).ok());
                let audio_meta_json = msg
                    .audio_meta
                    .as_ref()
                    .and_then(|v| serde_json::to_string(v).ok());

                insert_msg
                    .execute(params![
                        msg.id,
                        thread.id,
                        seq as i64,
                        msg.role,
                        msg.content,
                        msg.reasoning,
                        msg.model_name,
                        msg.tokens_per_sec,
                        msg.elapsed_ms.map(|v| v as i64),
                        msg.created_at,
                        agent_steps_json,
                        media_preview_json,
                        attachments_json,
                        audio_meta_json,
                    ])
                    .map_err(|e| format!("Insert message {} failed: {}", msg.id, e))?;

                insert_fts
                    .execute(params![
                        thread.id,
                        msg.id,
                        thread.title,
                        msg.content,
                        msg.reasoning.as_deref().unwrap_or(""),
                    ])
                    .map_err(|e| format!("Insert FTS row {} failed: {}", msg.id, e))?;
            }

            // Also index empty threads by title so they remain searchable
            if thread.messages.is_empty() {
                insert_fts
                    .execute(params![thread.id, "", thread.title, "", ""])
                    .map_err(|e| format!("Insert FTS title row failed: {}", e))?;
            }
        }

        tx.commit()
            .map_err(|e| format!("Failed committing SQLite transaction: {}", e))?;
        Ok(())
    }

    /// Load all threads ordered by most recently updated, with full message history.
    pub fn list_threads(&self) -> Result<Vec<StoredThread>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite connection lock poisoned".to_string())?;

        let mut stmt = conn
            .prepare(
                "SELECT id, title, mode, model_id, uncensored_mode, workspace_path, created_at, updated_at
                 FROM threads
                 ORDER BY updated_at DESC",
            )
            .map_err(|e| format!("Query threads failed: {}", e))?;

        let thread_rows = stmt
            .query_map([], |row| {
                Ok(StoredThread {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    mode: row.get(2)?,
                    model_id: row.get(3)?,
                    uncensored_mode: row.get::<_, i64>(4)? != 0,
                    workspace_path: row.get(5)?,
                    created_at: Some(row.get(6)?),
                    updated_at: row.get(7)?,
                    messages: Vec::new(),
                })
            })
            .map_err(|e| format!("Map threads failed: {}", e))?;

        let mut threads = Vec::new();
        for row in thread_rows {
            threads.push(row.map_err(|e| format!("Read thread row failed: {}", e))?);
        }

        let mut msg_stmt = conn
            .prepare(
                "SELECT id, role, content, reasoning, model_name, tokens_per_sec, elapsed_ms,
                        created_at, agent_steps_json, media_preview_json, attachments_json, audio_meta_json
                 FROM messages
                 WHERE thread_id = ?1
                 ORDER BY seq ASC, created_at ASC",
            )
            .map_err(|e| format!("Prepare messages query failed: {}", e))?;

        for thread in &mut threads {
            let rows = msg_stmt
                .query_map(params![thread.id], |row| {
                    let elapsed: Option<i64> = row.get(6)?;
                    let agent_steps_raw: Option<String> = row.get(8)?;
                    let media_raw: Option<String> = row.get(9)?;
                    let attach_raw: Option<String> = row.get(10)?;
                    let audio_raw: Option<String> = row.get(11)?;

                    Ok(StoredMessage {
                        id: row.get(0)?,
                        role: row.get(1)?,
                        content: row.get(2)?,
                        reasoning: row.get(3)?,
                        model_name: row.get(4)?,
                        tokens_per_sec: row.get(5)?,
                        elapsed_ms: elapsed.and_then(|v| u64::try_from(v).ok()),
                        created_at: row.get(7)?,
                        agent_steps: agent_steps_raw
                            .and_then(|s| serde_json::from_str(&s).ok()),
                        media_preview: media_raw.and_then(|s| serde_json::from_str(&s).ok()),
                        attachments: attach_raw.and_then(|s| serde_json::from_str(&s).ok()),
                        audio_meta: audio_raw.and_then(|s| serde_json::from_str(&s).ok()),
                    })
                })
                .map_err(|e| format!("Query messages failed: {}", e))?;

            for m in rows {
                thread
                    .messages
                    .push(m.map_err(|e| format!("Read message row failed: {}", e))?);
            }
        }

        Ok(threads)
    }

    pub fn get_thread(&self, thread_id: &str) -> Result<Option<StoredThread>, String> {
        let threads = self.list_threads()?;
        Ok(threads.into_iter().find(|t| t.id == thread_id))
    }

    pub fn delete_thread(&self, thread_id: &str) -> Result<bool, String> {
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite connection lock poisoned".to_string())?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Start delete transaction failed: {}", e))?;
        tx.execute(
            "DELETE FROM messages_fts WHERE thread_id = ?1",
            params![thread_id],
        )
        .map_err(|e| format!("Delete FTS rows failed: {}", e))?;
        let deleted = tx
            .execute("DELETE FROM threads WHERE id = ?1", params![thread_id])
            .map_err(|e| format!("Delete thread failed: {}", e))?;
        tx.commit()
            .map_err(|e| format!("Commit delete transaction failed: {}", e))?;
        Ok(deleted > 0)
    }

    /// Full-text search across thread titles, message content, and reasoning traces using SQLite FTS5.
    pub fn search_conversations(
        &self,
        raw_query: &str,
        limit: usize,
    ) -> Result<Vec<ConversationSearchHit>, String> {
        let trimmed = raw_query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }

        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite connection lock poisoned".to_string())?;
        let max_rows = limit.clamp(1, 100) as i64;

        let fts_query = build_safe_fts5_query(trimmed);
        if let Some(q) = fts_query {
            let mut stmt = conn
                .prepare(
                    "SELECT
                        f.thread_id,
                        t.title,
                        t.mode,
                        f.message_id,
                        COALESCE(m.role, 'thread') AS role,
                        COALESCE(
                            NULLIF(snippet(messages_fts, 3, '«', '»', '…', 18), ''),
                            NULLIF(snippet(messages_fts, 4, '«', '»', '…', 18), ''),
                            t.title
                        ) AS snippet_text,
                        t.updated_at
                     FROM messages_fts f
                     JOIN threads t ON t.id = f.thread_id
                     LEFT JOIN messages m ON m.id = f.message_id
                     WHERE messages_fts MATCH ?1
                     ORDER BY bm25(messages_fts), t.updated_at DESC
                     LIMIT ?2",
                )
                .map_err(|e| format!("Prepare FTS5 search failed: {}", e))?;

            let rows = stmt
                .query_map(params![q, max_rows], |row| {
                    Ok(ConversationSearchHit {
                        thread_id: row.get(0)?,
                        thread_title: row.get(1)?,
                        mode: row.get(2)?,
                        message_id: row.get(3)?,
                        role: row.get(4)?,
                        snippet: row.get(5)?,
                        updated_at: row.get(6)?,
                    })
                })
                .map_err(|e| format!("Execute FTS5 search failed: {}", e))?;

            let mut hits = Vec::new();
            for r in rows {
                hits.push(r.map_err(|e| format!("Read FTS5 row failed: {}", e))?);
            }
            if !hits.is_empty() {
                return Ok(hits);
            }
        }

        // Fallback substring LIKE search for symbols/paths like `src/App.tsx` or `#8162E8`
        let like_pattern = format!("%{}%", trimmed.to_lowercase());
        let mut stmt = conn
            .prepare(
                "SELECT
                    t.id,
                    t.title,
                    t.mode,
                    COALESCE(m.id, '') AS message_id,
                    COALESCE(m.role, 'thread') AS role,
                    COALESCE(substr(m.content, 1, 140), t.title) AS snippet_text,
                    t.updated_at
                 FROM threads t
                 LEFT JOIN messages m ON m.thread_id = t.id
                 WHERE lower(t.title) LIKE ?1
                    OR lower(COALESCE(m.content, '')) LIKE ?1
                    OR lower(COALESCE(m.reasoning, '')) LIKE ?1
                 ORDER BY t.updated_at DESC
                 LIMIT ?2",
            )
            .map_err(|e| format!("Prepare LIKE search failed: {}", e))?;

        let rows = stmt
            .query_map(params![like_pattern, max_rows], |row| {
                Ok(ConversationSearchHit {
                    thread_id: row.get(0)?,
                    thread_title: row.get(1)?,
                    mode: row.get(2)?,
                    message_id: row.get(3)?,
                    role: row.get(4)?,
                    snippet: row.get(5)?,
                    updated_at: row.get(6)?,
                })
            })
            .map_err(|e| format!("Execute LIKE search failed: {}", e))?;

        let mut hits = Vec::new();
        for r in rows {
            hits.push(r.map_err(|e| format!("Read LIKE row failed: {}", e))?);
        }
        Ok(hits)
    }

    /// Export a single thread as clean Markdown or structured JSON.
    pub fn export_thread(
        &self,
        thread_id: &str,
        format: ExportFormat,
    ) -> Result<ExportedThread, String> {
        let thread = self
            .get_thread(thread_id)?
            .ok_or_else(|| format!("Thread '{}' not found in SQLite store", thread_id))?;

        let slug = sanitize_filename_slug(&thread.title);
        match format {
            ExportFormat::Json => {
                let content = serde_json::to_string_pretty(&thread)
                    .map_err(|e| format!("Serialize thread JSON failed: {}", e))?;
                Ok(ExportedThread {
                    thread_id: thread.id,
                    filename: format!("scylla-{}.json", slug),
                    mime_type: "application/json".to_string(),
                    content,
                })
            }
            ExportFormat::Markdown => {
                let mut md = String::new();
                md.push_str(&format!("# {}\n\n", thread.title));
                md.push_str(&format!(
                    "- **Mode:** `{}`\n- **Model:** `{}`\n- **Uncensored Mode:** `{}`\n- **Workspace:** `{}`\n- **Messages:** {}\n\n---\n\n",
                    thread.mode,
                    thread.model_id,
                    if thread.uncensored_mode { "ON" } else { "OFF" },
                    thread.workspace_path,
                    thread.messages.len()
                ));

                for msg in &thread.messages {
                    let heading = match msg.role.as_str() {
                        "user" => "## User".to_string(),
                        "assistant" => match &msg.model_name {
                            Some(name) => format!("## Assistant ({})", name),
                            None => "## Assistant".to_string(),
                        },
                        other => format!("## {}", other),
                    };
                    md.push_str(&heading);
                    if let Some(tps) = msg.tokens_per_sec {
                        md.push_str(&format!(" — `{:.1} tok/s`", tps));
                    }
                    md.push_str("\n\n");

                    if let Some(attachments) = msg.attachments.as_ref().and_then(|v| v.as_array()) {
                        if !attachments.is_empty() {
                            md.push_str(&format!(
                                "_Attached {} image(s): {}_\n\n",
                                attachments.len(),
                                attachments
                                    .iter()
                                    .filter_map(|a| a["name"].as_str())
                                    .collect::<Vec<_>>()
                                    .join(", ")
                            ));
                        }
                    }

                    if let Some(reasoning) = &msg.reasoning {
                        if !reasoning.trim().is_empty() {
                            md.push_str("<details>\n<summary>Reasoning Trace</summary>\n\n");
                            md.push_str(reasoning.trim());
                            md.push_str("\n\n</details>\n\n");
                        }
                    }

                    if !msg.content.trim().is_empty() {
                        md.push_str(msg.content.trim());
                        md.push_str("\n\n");
                    }

                    if let Some(steps) = msg.agent_steps.as_ref().and_then(|v| v.as_array()) {
                        for step in steps {
                            let title = step["title"].as_str().unwrap_or("Agent Step");
                            let status = step["status"].as_str().unwrap_or("completed");
                            md.push_str(&format!("**Tool Step:** `{}` (`{}`)\n\n", title, status));
                            if let Some(diff) = step["diffPreview"].as_str() {
                                md.push_str("```diff\n");
                                md.push_str(diff);
                                md.push_str("\n```\n\n");
                            }
                            if let Some(out) = step["output"].as_str() {
                                md.push_str("```text\n");
                                md.push_str(out);
                                md.push_str("\n```\n\n");
                            }
                        }
                    }
                }

                Ok(ExportedThread {
                    thread_id: thread.id,
                    filename: format!("scylla-{}.md", slug),
                    mime_type: "text/markdown;charset=utf-8".to_string(),
                    content: md,
                })
            }
        }
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite connection lock poisoned".to_string())?;
        conn.query_row(
            "SELECT value FROM kv_settings WHERE key = ?1",
            params![key],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("Read setting '{}' failed: {}", key, e))
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "SQLite connection lock poisoned".to_string())?;
        conn.execute(
            "INSERT INTO kv_settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )
        .map_err(|e| format!("Save setting '{}' failed: {}", key, e))?;
        Ok(())
    }

    pub fn load_session_snapshot(&self) -> Result<SessionSnapshot, String> {
        let threads = self.list_threads()?;
        let active_thread_id = self.get_setting("active_thread_id")?;
        let update_channel = self
            .get_setting("update_channel")?
            .unwrap_or_else(|| "beta".to_string());
        Ok(SessionSnapshot {
            threads,
            active_thread_id,
            update_channel,
            db_path: self.db_path_string(),
        })
    }
}

/// Convert arbitrary user search input into a safe SQLite FTS5 prefix query
/// without throwing syntax errors on quotes, hyphens, colons, or boolean operators.
pub fn build_safe_fts5_query(input: &str) -> Option<String> {
    let tokens: Vec<String> = input
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|tok| format!("\"{}\"*", tok.replace('"', "")))
        .collect();
    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" "))
    }
}

fn sanitize_filename_slug(title: &str) -> String {
    let slug: String = title
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let collapsed: String = slug
        .split('-')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    if collapsed.is_empty() {
        "session".to_string()
    } else {
        collapsed.chars().take(48).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_thread(id: &str, title: &str, content: &str, updated_at: i64) -> StoredThread {
        StoredThread {
            id: id.to_string(),
            title: title.to_string(),
            mode: "coding".to_string(),
            model_id: "qwen2.5-coder-7b-abliterated".to_string(),
            uncensored_mode: true,
            workspace_path: "~/projects/scylla".to_string(),
            created_at: Some(updated_at - 1000),
            updated_at,
            messages: vec![
                StoredMessage {
                    id: format!("{}-u1", id),
                    role: "user".to_string(),
                    content: content.to_string(),
                    reasoning: None,
                    model_name: None,
                    tokens_per_sec: None,
                    elapsed_ms: None,
                    created_at: updated_at - 500,
                    agent_steps: None,
                    media_preview: None,
                    attachments: Some(serde_json::json!([
                        { "id": "img-1", "name": "diagram.png", "mimeType": "image/png" }
                    ])),
                    audio_meta: None,
                },
                StoredMessage {
                    id: format!("{}-a1", id),
                    role: "assistant".to_string(),
                    content: "Implemented SQLite FTS5 indexing and WAL persistence.".to_string(),
                    reasoning: Some("Checked rusqlite bundled FTS5 support first.".to_string()),
                    model_name: Some("Qwen 2.5 Coder 7B".to_string()),
                    tokens_per_sec: Some(42.5),
                    elapsed_ms: Some(1240),
                    created_at: updated_at,
                    agent_steps: None,
                    media_preview: None,
                    attachments: None,
                    audio_meta: None,
                },
            ],
        }
    }

    #[test]
    fn persists_restores_and_deletes_threads() {
        let store = ConversationStore::open_in_memory().expect("open mem db");
        let t1 = sample_thread("t-1", "First Session", "Build local whisper server", 1000);
        let t2 = sample_thread("t-2", "Second Session", "Debug Metal GPU layers", 2000);

        store.save_thread(&t1).expect("save t1");
        store.save_thread(&t2).expect("save t2");
        store.set_setting("active_thread_id", "t-2").expect("save active");

        let snap = store.load_session_snapshot().expect("snapshot");
        assert_eq!(snap.threads.len(), 2);
        assert_eq!(snap.threads[0].id, "t-2");
        assert_eq!(snap.threads[1].id, "t-1");
        assert_eq!(snap.active_thread_id.as_deref(), Some("t-2"));
        assert_eq!(snap.threads[1].messages.len(), 2);
        assert!(snap.threads[1].messages[0].attachments.is_some());

        assert!(store.delete_thread("t-1").expect("delete t1"));
        assert_eq!(store.list_threads().expect("list").len(), 1);
    }

    #[test]
    fn fts5_full_text_search_matches_content_and_reasoning() {
        let store = ConversationStore::open_in_memory().expect("open mem db");
        store
            .save_thread(&sample_thread(
                "t-whisper",
                "Audio Transcription Setup",
                "Configure push-to-talk Whisper sidecar locally",
                3000,
            ))
            .expect("save");
        store
            .save_thread(&sample_thread(
                "t-vlm",
                "Vision Screenshot Review",
                "Inspect UI screenshot with Qwen2.5-VL",
                4000,
            ))
            .expect("save");

        let hits = store.search_conversations("whisper sidecar", 10).expect("fts5 search");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].thread_id, "t-whisper");

        let reasoning_hits = store.search_conversations("rusqlite", 10).expect("reasoning fts5");
        assert!(!reasoning_hits.is_empty());

        // Special characters should never crash FTS5 syntax
        let weird_hits = store
            .search_conversations("Qwen2.5-VL: \"test\" (foo)", 10)
            .expect("safe query");
        assert!(weird_hits.is_empty() || weird_hits[0].thread_id == "t-vlm");
    }

    #[test]
    fn exports_markdown_and_json() {
        let store = ConversationStore::open_in_memory().expect("open mem db");
        store
            .save_thread(&sample_thread(
                "t-exp",
                "Phase 3 Architecture Plan",
                "Export this thread cleanly",
                5000,
            ))
            .expect("save");

        let md = store
            .export_thread("t-exp", ExportFormat::Markdown)
            .expect("md export");
        assert_eq!(md.filename, "scylla-phase-3-architecture-plan.md");
        assert!(md.content.contains("# Phase 3 Architecture Plan"));
        assert!(md.content.contains("Reasoning Trace"));
        assert!(md.content.contains("diagram.png"));

        let js = store
            .export_thread("t-exp", ExportFormat::Json)
            .expect("json export");
        assert_eq!(js.filename, "scylla-phase-3-architecture-plan.json");
        let parsed: StoredThread = serde_json::from_str(&js.content).expect("valid json");
        assert_eq!(parsed.id, "t-exp");
    }

    #[test]
    fn persists_to_disk_across_reopen() {
        let tmp = std::env::temp_dir().join(format!("scylla-test-{}.db", uuid::Uuid::new_v4()));
        {
            let store = ConversationStore::open(&tmp).expect("open disk db");
            store
                .save_thread(&sample_thread("t-disk", "Disk Restore", "Hello disk", 9999))
                .expect("save disk");
            store.set_setting("update_channel", "stable").expect("save channel");
        }
        {
            let reopened = ConversationStore::open(&tmp).expect("reopen disk db");
            let snap = reopened.load_session_snapshot().expect("reload snapshot");
            assert_eq!(snap.threads.len(), 1);
            assert_eq!(snap.threads[0].title, "Disk Restore");
            assert_eq!(snap.update_channel, "stable");
        }
        let _ = std::fs::remove_file(&tmp);
        let _ = std::fs::remove_file(tmp.with_extension("db-wal"));
        let _ = std::fs::remove_file(tmp.with_extension("db-shm"));
    }
}
