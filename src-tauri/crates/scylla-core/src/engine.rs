use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DetectedRuntime {
    pub id: String,
    pub name: String,
    pub endpoint: String,
    pub kind: String, // "llm" | "media"
    pub online: bool,
    pub loaded_models: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OpenAiToolFunction {
    pub name: String,
    pub arguments: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OpenAiToolCall {
    pub id: String,
    #[serde(rename = "type")]
    pub call_type: String,
    pub function: OpenAiToolFunction,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ImageUrlPart {
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ContentPart {
    Text { text: String },
    ImageUrl { image_url: ImageUrlPart },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(untagged)]
pub enum MessageContent {
    Text(String),
    Parts(Vec<ContentPart>),
}

impl Default for MessageContent {
    fn default() -> Self {
        Self::Text(String::new())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessagePayload {
    pub role: String,
    #[serde(default)]
    pub content: MessageContent,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_call_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<Vec<OpenAiToolCall>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InferenceRequest {
    pub endpoint: String,
    pub model: String,
    pub messages: Vec<ChatMessagePayload>,
    pub temperature: Option<f32>,
    pub max_tokens: Option<u32>,
    #[serde(default)]
    pub tools: Option<Vec<serde_json::Value>>,
    #[serde(default)]
    pub request_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InferenceResponse {
    pub content: String,
    pub reasoning: Option<String>,
    pub model: String,
    pub tokens_per_sec: Option<f64>,
    pub elapsed_ms: u64,
    #[serde(default)]
    pub tool_calls: Vec<OpenAiToolCall>,
    #[serde(default)]
    pub cancelled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StreamChunkEvent {
    pub request_id: String,
    pub kind: String, // "token" | "reasoning" | "done" | "error"
    pub delta: String,
    pub tokens_per_sec: Option<f64>,
    pub elapsed_ms: u64,
    #[serde(default)]
    pub tool_calls: Vec<OpenAiToolCall>,
}

/// Tracks active streaming inference requests so the UI can stop generation immediately.
#[derive(Clone, Default)]
pub struct StreamCancelRegistry {
    flags: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

impl StreamCancelRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn register(&self, request_id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        let mut map = self.flags.lock().await;
        map.insert(request_id.to_string(), flag.clone());
        flag
    }

    pub async fn cancel(&self, request_id: &str) -> bool {
        let map = self.flags.lock().await;
        if let Some(flag) = map.get(request_id) {
            flag.store(true, Ordering::SeqCst);
            return true;
        }
        false
    }

    pub async fn unregister(&self, request_id: &str) {
        let mut map = self.flags.lock().await;
        map.remove(request_id);
    }
}

/// Probe well-known zero-setup local runtimes (Scylla llama-server, MLX, Ollama, LM Studio, llama.cpp, ComfyUI)
pub async fn detect_local_runtimes() -> Vec<DetectedRuntime> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(900))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let probes = vec![
        (
            "scylla-engine",
            "Scylla Built-in Engine (llama-server)",
            "http://127.0.0.1:11439",
            "/v1/models",
            "llm",
        ),
        (
            "scylla-mlx",
            "Apple Silicon MLX Engine",
            "http://127.0.0.1:11440",
            "/v1/models",
            "llm",
        ),
        ("ollama", "Ollama", "http://127.0.0.1:11434", "/api/tags", "llm"),
        ("lmstudio", "LM Studio", "http://127.0.0.1:1234", "/v1/models", "llm"),
        ("llamacpp", "llama.cpp Server", "http://127.0.0.1:8080", "/v1/models", "llm"),
        ("comfyui", "ComfyUI Media Engine", "http://127.0.0.1:8188", "/system_stats", "media"),
        (
            "scylla-whisper",
            "Scylla Whisper STT Sidecar",
            "http://127.0.0.1:11441",
            "/health",
            "audio",
        ),
        (
            "local-tts",
            "Local TTS Server (Kokoro / Piper)",
            "http://127.0.0.1:8880",
            "/v1/models",
            "audio",
        ),
    ];

    let mut out = Vec::new();
    for (id, name, base, path, kind) in probes {
        let url = format!("{}{}", base, path);
        let mut online = false;
        let mut models = Vec::new();

        if let Ok(resp) = client.get(&url).send().await {
            if resp.status().is_success() {
                online = true;
                if let Ok(json) = resp.json::<serde_json::Value>().await {
                    if let Some(arr) = json["models"].as_array() {
                        for item in arr {
                            if let Some(n) = item["name"].as_str() {
                                models.push(n.to_string());
                            }
                        }
                    } else if let Some(arr) = json["data"].as_array() {
                        for item in arr {
                            if let Some(n) = item["id"].as_str() {
                                models.push(n.to_string());
                            }
                        }
                    }
                }
            }
        }

        out.push(DetectedRuntime {
            id: id.to_string(),
            name: name.to_string(),
            endpoint: base.to_string(),
            kind: kind.to_string(),
            online,
            loaded_models: models,
        });
    }

    out
}

fn build_completion_body(req: &InferenceRequest, stream: bool) -> serde_json::Value {
    let mut body = serde_json::json!({
        "model": req.model,
        "messages": req.messages,
        "temperature": req.temperature.unwrap_or(0.7),
        "max_tokens": req.max_tokens.unwrap_or(4096),
        "stream": stream
    });

    if stream {
        body["stream_options"] = serde_json::json!({ "include_usage": true });
    }
    if let Some(tools) = &req.tools {
        if !tools.is_empty() {
            body["tools"] = serde_json::Value::Array(tools.clone());
            body["tool_choice"] = serde_json::json!("auto");
        }
    }
    body
}

/// Non-streaming local OpenAI-compatible chat completion.
pub async fn run_chat_completion(req: InferenceRequest) -> Result<InferenceResponse, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    let started = std::time::Instant::now();
    let url = format!("{}/v1/chat/completions", req.endpoint.trim_end_matches('/'));
    let body = build_completion_body(&req, false);

    let resp = client
        .post(&url)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Could not reach local engine at {}: {}", url, e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!("Local engine HTTP {}: {}", status, text));
    }

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Invalid JSON from local engine: {}", e))?;

    let elapsed_ms = started.elapsed().as_millis() as u64;
    let msg = &json["choices"][0]["message"];
    let raw_content = msg["content"].as_str().unwrap_or("").to_string();
    let reasoning_field = msg["reasoning_content"]
        .as_str()
        .map(|s| s.to_string());

    let (clean_content, extracted_think) = split_think_tags(&raw_content);
    let reasoning = reasoning_field.or(extracted_think);

    let mut tool_calls: Vec<OpenAiToolCall> = msg["tool_calls"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| serde_json::from_value::<OpenAiToolCall>(v.clone()).ok())
                .collect()
        })
        .unwrap_or_default();

    let final_content = if tool_calls.is_empty() {
        let (stripped, xml_calls) = extract_xml_tool_calls(&clean_content);
        if !xml_calls.is_empty() {
            tool_calls = xml_calls;
            stripped
        } else {
            clean_content
        }
    } else {
        clean_content
    };

    let completion_tokens = json["usage"]["completion_tokens"].as_f64();
    let tps = completion_tokens.map(|toks| {
        let secs = (elapsed_ms as f64 / 1000.0).max(0.05);
        ((toks / secs) * 10.0).round() / 10.0
    });

    Ok(InferenceResponse {
        content: final_content,
        reasoning,
        model: req.model,
        tokens_per_sec: tps,
        elapsed_ms,
        tool_calls,
        cancelled: false,
    })
}

/// True token-by-token SSE streaming against any OpenAI-compatible local runtime
/// (`llama-server`, `mlx_lm.server`, `Ollama /v1`, `LM Studio`), with live `<think>`
/// reasoning separation, incremental `tool_calls` assembly, and cancellation support.
pub async fn run_chat_completion_stream<F>(
    req: InferenceRequest,
    cancel_flag: Option<Arc<AtomicBool>>,
    mut on_event: F,
) -> Result<InferenceResponse, String>
where
    F: FnMut(StreamChunkEvent),
{
    let request_id = req
        .request_id
        .clone()
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    let started = std::time::Instant::now();
    let url = format!("{}/v1/chat/completions", req.endpoint.trim_end_matches('/'));
    let body = build_completion_body(&req, true);

    let resp = client
        .post(&url)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Could not reach local engine at {}: {}", url, e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!("Local engine HTTP {}: {}", status, text));
    }

    let mut content_acc = String::new();
    let mut reasoning_acc = String::new();
    let mut splitter = StreamThinkSplitter::new();
    let mut tool_acc = ToolCallAccumulator::default();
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

        let bytes = chunk_res.map_err(|e| format!("SSE stream read error: {}", e))?;
        let text = String::from_utf8_lossy(&bytes);
        line_buf.push_str(&text);

        while let Some(nl_pos) = line_buf.find('\n') {
            let line = line_buf[..nl_pos].trim_end_matches('\r').to_string();
            line_buf.drain(..=nl_pos);

            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with(':') {
                continue;
            }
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
            if delta.is_null() {
                continue;
            }

            // 1. Native reasoning_content (DeepSeek R1, Qwen3, llama.cpp --reasoning-format)
            if let Some(rc) = delta["reasoning_content"].as_str() {
                if !rc.is_empty() {
                    token_chunks += 1;
                    reasoning_acc.push_str(rc);
                    let elapsed = started.elapsed().as_millis() as u64;
                    let tps = estimate_tps(usage_tokens.unwrap_or(token_chunks as f64), elapsed);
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

            // 2. Content delta (run through stateful <think> tag splitter)
            if let Some(piece) = delta["content"].as_str() {
                if !piece.is_empty() {
                    token_chunks += 1;
                    let elapsed = started.elapsed().as_millis() as u64;
                    let tps = estimate_tps(usage_tokens.unwrap_or(token_chunks as f64), elapsed);
                    for (is_think, segment) in splitter.push(piece) {
                        if segment.is_empty() {
                            continue;
                        }
                        if is_think {
                            reasoning_acc.push_str(&segment);
                            on_event(StreamChunkEvent {
                                request_id: request_id.clone(),
                                kind: "reasoning".to_string(),
                                delta: segment,
                                tokens_per_sec: Some(tps),
                                elapsed_ms: elapsed,
                                tool_calls: vec![],
                            });
                        } else {
                            content_acc.push_str(&segment);
                            on_event(StreamChunkEvent {
                                request_id: request_id.clone(),
                                kind: "token".to_string(),
                                delta: segment,
                                tokens_per_sec: Some(tps),
                                elapsed_ms: elapsed,
                                tool_calls: vec![],
                            });
                        }
                    }
                }
            }

            // 3. Incremental OpenAI tool_calls deltas
            if let Some(tcs) = delta["tool_calls"].as_array() {
                for tc in tcs {
                    tool_acc.push_delta(tc);
                }
            }
        }
    }

    // Flush any pending buffered tag characters from StreamThinkSplitter
    for (is_think, segment) in splitter.finish() {
        if segment.is_empty() {
            continue;
        }
        let elapsed = started.elapsed().as_millis() as u64;
        if is_think {
            reasoning_acc.push_str(&segment);
            on_event(StreamChunkEvent {
                request_id: request_id.clone(),
                kind: "reasoning".to_string(),
                delta: segment,
                tokens_per_sec: None,
                elapsed_ms: elapsed,
                tool_calls: vec![],
            });
        } else {
            content_acc.push_str(&segment);
            on_event(StreamChunkEvent {
                request_id: request_id.clone(),
                kind: "token".to_string(),
                delta: segment,
                tokens_per_sec: None,
                elapsed_ms: elapsed,
                tool_calls: vec![],
            });
        }
    }

    let elapsed_ms = started.elapsed().as_millis() as u64;
    let final_tps = if token_chunks > 0 || usage_tokens.is_some() {
        Some(estimate_tps(
            usage_tokens.unwrap_or(token_chunks as f64),
            elapsed_ms,
        ))
    } else {
        None
    };

    let mut tool_calls = tool_acc.finalize();
    let final_content = if tool_calls.is_empty() {
        let (stripped, xml_calls) = extract_xml_tool_calls(&content_acc);
        if !xml_calls.is_empty() {
            tool_calls = xml_calls;
            stripped
        } else {
            content_acc.trim().to_string()
        }
    } else {
        content_acc.trim().to_string()
    };

    on_event(StreamChunkEvent {
        request_id,
        kind: "done".to_string(),
        delta: String::new(),
        tokens_per_sec: final_tps,
        elapsed_ms,
        tool_calls: tool_calls.clone(),
    });

    Ok(InferenceResponse {
        content: final_content,
        reasoning: if reasoning_acc.trim().is_empty() {
            None
        } else {
            Some(reasoning_acc.trim().to_string())
        },
        model: req.model,
        tokens_per_sec: final_tps,
        elapsed_ms,
        tool_calls,
        cancelled,
    })
}

fn estimate_tps(tokens: f64, elapsed_ms: u64) -> f64 {
    let secs = (elapsed_ms as f64 / 1000.0).max(0.05);
    ((tokens / secs) * 10.0).round() / 10.0
}

#[derive(Default)]
struct ToolCallAccumulator {
    items: BTreeMap<usize, OpenAiToolCall>,
}

impl ToolCallAccumulator {
    fn push_delta(&mut self, delta: &serde_json::Value) {
        let idx = delta["index"].as_u64().unwrap_or(0) as usize;
        let entry = self.items.entry(idx).or_insert_with(|| OpenAiToolCall {
            id: format!("call_{}", idx),
            call_type: "function".to_string(),
            function: OpenAiToolFunction {
                name: String::new(),
                arguments: String::new(),
            },
        });
        if let Some(id) = delta["id"].as_str() {
            if !id.is_empty() {
                entry.id = id.to_string();
            }
        }
        if let Some(name) = delta["function"]["name"].as_str() {
            entry.function.name.push_str(name);
        }
        if let Some(args) = delta["function"]["arguments"].as_str() {
            entry.function.arguments.push_str(args);
        }
    }

    fn finalize(self) -> Vec<OpenAiToolCall> {
        self.items
            .into_values()
            .filter(|c| !c.function.name.is_empty())
            .collect()
    }
}

/// Stateful streaming parser that separates `<think>...</think>` blocks across arbitrary chunk boundaries.
pub struct StreamThinkSplitter {
    in_think: bool,
    pending: String,
}

impl StreamThinkSplitter {
    pub fn new() -> Self {
        Self {
            in_think: false,
            pending: String::new(),
        }
    }

    /// Push incoming text chunk and receive `(is_reasoning, text)` segments safe to emit immediately.
    pub fn push(&mut self, chunk: &str) -> Vec<(bool, String)> {
        self.pending.push_str(chunk);
        let mut out = Vec::new();

        loop {
            let tag = if self.in_think { "</think>" } else { "<think>" };
            if let Some(pos) = self.pending.find(tag) {
                if pos > 0 {
                    out.push((self.in_think, self.pending[..pos].to_string()));
                }
                self.pending.drain(..pos + tag.len());
                self.in_think = !self.in_think;
                continue;
            }

            // Keep only a trailing prefix that might be the start of `tag`
            let keep = longest_tag_prefix_suffix(&self.pending, tag);
            let flush_len = self.pending.len().saturating_sub(keep);
            if flush_len > 0 {
                out.push((self.in_think, self.pending[..flush_len].to_string()));
                self.pending.drain(..flush_len);
            }
            break;
        }
        out
    }

    pub fn finish(&mut self) -> Vec<(bool, String)> {
        if self.pending.is_empty() {
            return vec![];
        }
        let rem = std::mem::take(&mut self.pending);
        vec![(self.in_think, rem)]
    }
}

impl Default for StreamThinkSplitter {
    fn default() -> Self {
        Self::new()
    }
}

fn longest_tag_prefix_suffix(haystack: &str, tag: &str) -> usize {
    let max_k = haystack.len().min(tag.len().saturating_sub(1));
    for k in (1..=max_k).rev() {
        if haystack.is_char_boundary(haystack.len() - k) && haystack.ends_with(&tag[..k]) {
            return k;
        }
    }
    0
}

pub fn split_think_tags(raw: &str) -> (String, Option<String>) {
    if let Some(start) = raw.find("<think>") {
        if let Some(end) = raw.find("</think>") {
            if end > start + 7 {
                let thought = raw[start + 7..end].trim().to_string();
                let mut rest = String::new();
                rest.push_str(&raw[..start]);
                rest.push_str(&raw[end + 8..]);
                return (rest.trim().to_string(), Some(thought));
            }
        }
    }
    (raw.to_string(), None)
}

/// Extract Hermes 3 / Qwen style `<tool_call>{"name": "...", "arguments": {...}}</tool_call>` blocks
/// when a local model emits inline XML tool calls instead of OpenAI `delta.tool_calls`.
pub fn extract_xml_tool_calls(raw: &str) -> (String, Vec<OpenAiToolCall>) {
    let mut remaining = String::new();
    let mut calls = Vec::new();
    let mut cursor = raw;
    let mut idx = 0usize;

    while let Some(start) = cursor.find("<tool_call>") {
        remaining.push_str(&cursor[..start]);
        let after_start = &cursor[start + "<tool_call>".len()..];
        let Some(end) = after_start.find("</tool_call>") else {
            remaining.push_str(&cursor[start..]);
            cursor = "";
            break;
        };
        let inner = after_start[..end].trim();
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(inner) {
            if let Some(name) = val["name"].as_str() {
                let args_val = &val["arguments"];
                let arguments = if let Some(s) = args_val.as_str() {
                    s.to_string()
                } else {
                    args_val.to_string()
                };
                calls.push(OpenAiToolCall {
                    id: format!("xml_call_{}", idx),
                    call_type: "function".to_string(),
                    function: OpenAiToolFunction {
                        name: name.to_string(),
                        arguments,
                    },
                });
                idx += 1;
            }
        }
        cursor = &after_start[end + "</tool_call>".len()..];
    }
    remaining.push_str(cursor);
    (remaining.trim().to_string(), calls)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_reasoning_think_block() {
        let (clean, think) = split_think_tags("<think>step 1\nstep 2</think>\nFinal answer");
        assert_eq!(clean, "Final answer");
        assert_eq!(think.as_deref(), Some("step 1\nstep 2"));
    }

    #[test]
    fn stream_think_splitter_handles_split_tag_chunks() {
        let mut s = StreamThinkSplitter::new();
        let chunks = ["<th", "ink>Plan", "ning...", "</thi", "nk>Hello ", "world"];
        let mut reasoning = String::new();
        let mut content = String::new();
        for c in chunks {
            for (is_r, seg) in s.push(c) {
                if is_r {
                    reasoning.push_str(&seg);
                } else {
                    content.push_str(&seg);
                }
            }
        }
        for (is_r, seg) in s.finish() {
            if is_r {
                reasoning.push_str(&seg);
            } else {
                content.push_str(&seg);
            }
        }
        assert_eq!(reasoning, "Planning...");
        assert_eq!(content, "Hello world");
    }

    #[test]
    fn extracts_hermes_xml_tool_calls() {
        let raw = r#"Let me inspect that file.
<tool_call>
{"name": "read_file", "arguments": {"path": "src/App.tsx"}}
</tool_call>"#;
        let (clean, calls) = extract_xml_tool_calls(raw);
        assert_eq!(clean, "Let me inspect that file.");
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].function.name, "read_file");
        assert!(calls[0].function.arguments.contains("src/App.tsx"));
    }

    #[test]
    fn accumulates_openai_streaming_tool_calls() {
        let mut acc = ToolCallAccumulator::default();
        acc.push_delta(&serde_json::json!({
            "index": 0,
            "id": "call_abc",
            "function": { "name": "write_file", "arguments": "{\"path\":" }
        }));
        acc.push_delta(&serde_json::json!({
            "index": 0,
            "function": { "arguments": "\"src/main.rs\",\"content\":\"fn main() {}\"}" }
        }));
        let res = acc.finalize();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].id, "call_abc");
        assert_eq!(res[0].function.name, "write_file");
        assert!(res[0].function.arguments.contains("src/main.rs"));
    }

    #[test]
    fn serializes_multimodal_image_url_payload_and_plain_text() {
        let text_msg = ChatMessagePayload {
            role: "user".into(),
            content: MessageContent::Text("hello".into()),
            tool_call_id: None,
            name: None,
            tool_calls: None,
        };
        let text_json = serde_json::to_value(&text_msg).expect("serialize text");
        assert_eq!(text_json["content"], "hello");

        let vlm_msg = ChatMessagePayload {
            role: "user".into(),
            content: MessageContent::Parts(vec![
                ContentPart::Text {
                    text: "What is in this screenshot?".into(),
                },
                ContentPart::ImageUrl {
                    image_url: ImageUrlPart {
                        url: "data:image/png;base64,iVBORw0KGgo=".into(),
                        detail: Some("auto".into()),
                    },
                },
            ]),
            tool_call_id: None,
            name: None,
            tool_calls: None,
        };
        let vlm_json = serde_json::to_value(&vlm_msg).expect("serialize vlm");
        assert_eq!(vlm_json["content"][0]["type"], "text");
        assert_eq!(vlm_json["content"][1]["type"], "image_url");
        assert_eq!(
            vlm_json["content"][1]["image_url"]["url"],
            "data:image/png;base64,iVBORw0KGgo="
        );

        let roundtrip: ChatMessagePayload =
            serde_json::from_value(vlm_json).expect("deserialize vlm");
        assert_eq!(roundtrip.content, vlm_msg.content);
    }
}
