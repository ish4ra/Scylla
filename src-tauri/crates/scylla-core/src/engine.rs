use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DetectedRuntime {
    pub id: String,
    pub name: String,
    pub endpoint: String,
    pub kind: String, // "llm" | "media"
    pub online: bool,
    pub loaded_models: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessagePayload {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InferenceRequest {
    pub endpoint: String,
    pub model: String,
    pub messages: Vec<ChatMessagePayload>,
    pub temperature: Option<f32>,
    pub max_tokens: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InferenceResponse {
    pub content: String,
    pub reasoning: Option<String>,
    pub model: String,
    pub tokens_per_sec: Option<f64>,
    pub elapsed_ms: u64,
}

/// Probe well-known zero-setup local runtimes (Scylla Engine, Ollama, LM Studio, llama-server, ComfyUI)
pub async fn detect_local_runtimes() -> Vec<DetectedRuntime> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(900))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let probes = vec![
        ("scylla-engine", "Scylla Built-in Engine", "http://127.0.0.1:11439", "/v1/models", "llm"),
        ("ollama", "Ollama", "http://127.0.0.1:11434", "/api/tags", "llm"),
        ("lmstudio", "LM Studio", "http://127.0.0.1:1234", "/v1/models", "llm"),
        ("llamacpp", "llama.cpp Server", "http://127.0.0.1:8080", "/v1/models", "llm"),
        ("comfyui", "ComfyUI Media Engine", "http://127.0.0.1:8188", "/system_stats", "media"),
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

/// Call any local OpenAI-compatible runtime (Scylla Engine, Ollama /v1, LM Studio, llama-server)
pub async fn run_chat_completion(req: InferenceRequest) -> Result<InferenceResponse, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    let started = std::time::Instant::now();
    let url = format!("{}/v1/chat/completions", req.endpoint.trim_end_matches('/'));

    let body = serde_json::json!({
        "model": req.model,
        "messages": req.messages,
        "temperature": req.temperature.unwrap_or(0.7),
        "max_tokens": req.max_tokens.unwrap_or(2048),
        "stream": false
    });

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
    let raw_content = json["choices"][0]["message"]["content"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let reasoning_field = json["choices"][0]["message"]["reasoning_content"]
        .as_str()
        .map(|s| s.to_string());

    let (content, extracted_think) = split_think_tags(&raw_content);
    let reasoning = reasoning_field.or(extracted_think);

    let completion_tokens = json["usage"]["completion_tokens"].as_f64();
    let tps = completion_tokens.map(|toks| {
        let secs = (elapsed_ms as f64 / 1000.0).max(0.05);
        ((toks / secs) * 10.0).round() / 10.0
    });

    Ok(InferenceResponse {
        content,
        reasoning,
        model: req.model,
        tokens_per_sec: tps,
        elapsed_ms,
    })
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_reasoning_think_block() {
        let (clean, think) = split_think_tags("<think>step 1\nstep 2</think>\nFinal answer");
        assert_eq!(clean, "Final answer");
        assert_eq!(think.as_deref(), Some("step 1\nstep 2"));
    }
}
