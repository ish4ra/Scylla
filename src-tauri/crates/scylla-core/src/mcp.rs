use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum McpTransport {
    Stdio,
    Http,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpServerConfig {
    pub id: String,
    pub name: String,
    pub transport: McpTransport,
    #[serde(default)]
    pub command: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpToolInfo {
    pub server_id: String,
    pub server_name: String,
    pub name: String,
    pub qualified_name: String,
    pub description: String,
    pub input_schema: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpToolCallResult {
    pub server_id: String,
    pub tool_name: String,
    pub is_error: bool,
    pub content: String,
}

pub fn mcp_config_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".scylla")
        .join("mcp_servers.json")
}

pub fn load_mcp_servers() -> Result<Vec<McpServerConfig>, String> {
    let path = mcp_config_path();
    if !path.is_file() {
        return Ok(vec![]);
    }
    let raw = std::fs::read_to_string(&path)
        .map_err(|e| format!("Failed reading MCP config: {}", e))?;
    serde_json::from_str(&raw).map_err(|e| format!("Invalid MCP config JSON: {}", e))
}

pub fn save_mcp_servers(servers: &[McpServerConfig]) -> Result<(), String> {
    let path = mcp_config_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating .scylla directory: {}", e))?;
    }
    let raw = serde_json::to_string_pretty(servers)
        .map_err(|e| format!("Failed serializing MCP servers: {}", e))?;
    std::fs::write(&path, raw).map_err(|e| format!("Failed saving MCP config: {}", e))
}

pub fn upsert_mcp_server(server: McpServerConfig) -> Result<Vec<McpServerConfig>, String> {
    let mut list = load_mcp_servers()?;
    if let Some(existing) = list.iter_mut().find(|s| s.id == server.id) {
        *existing = server;
    } else {
        list.push(server);
    }
    save_mcp_servers(&list)?;
    Ok(list)
}

pub fn remove_mcp_server(server_id: &str) -> Result<Vec<McpServerConfig>, String> {
    let mut list = load_mcp_servers()?;
    list.retain(|s| s.id != server_id);
    save_mcp_servers(&list)?;
    Ok(list)
}

/// Build qualified OpenAI-safe function name: `mcp__<server_id>__<tool_name>`.
pub fn qualify_mcp_tool_name(server_id: &str, tool_name: &str) -> String {
    let clean_server: String = server_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' { c } else { '_' })
        .collect();
    let clean_tool: String = tool_name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
        .collect();
    format!("mcp__{}__{}", clean_server, clean_tool)
}

/// Convert discovered MCP tools into OpenAI-compatible function-calling schemas.
pub fn mcp_tools_to_openai_schema(tools: &[McpToolInfo]) -> Vec<serde_json::Value> {
    tools
        .iter()
        .map(|t| {
            serde_json::json!({
                "type": "function",
                "function": {
                    "name": t.qualified_name,
                    "description": format!("[MCP: {}] {}", t.server_name, t.description),
                    "parameters": if t.input_schema.is_object() {
                        t.input_schema.clone()
                    } else {
                        serde_json::json!({ "type": "object", "properties": {} })
                    }
                }
            })
        })
        .collect()
}

/// Discover tools exposed by a single MCP server (stdio or JSON-RPC HTTP).
pub async fn list_server_tools(server: &McpServerConfig) -> Result<Vec<McpToolInfo>, String> {
    let res = match server.transport {
        McpTransport::Stdio => stdio_mcp_request(server, "tools/list", serde_json::json!({})).await?,
        McpTransport::Http => http_mcp_request(server, "tools/list", serde_json::json!({})).await?,
    };

    let tools_arr = res["tools"]
        .as_array()
        .cloned()
        .unwrap_or_default();

    let mut out = Vec::new();
    for item in tools_arr {
        let name = item["name"].as_str().unwrap_or("").to_string();
        if name.is_empty() {
            continue;
        }
        out.push(McpToolInfo {
            server_id: server.id.clone(),
            server_name: server.name.clone(),
            qualified_name: qualify_mcp_tool_name(&server.id, &name),
            name,
            description: item["description"]
                .as_str()
                .unwrap_or("MCP server tool")
                .to_string(),
            input_schema: item["inputSchema"].clone(),
        });
    }
    Ok(out)
}

/// Execute a tool on a configured MCP server via JSON-RPC `tools/call`.
pub async fn call_server_tool(
    server: &McpServerConfig,
    tool_name: &str,
    arguments: serde_json::Value,
) -> Result<McpToolCallResult, String> {
    let params = serde_json::json!({
        "name": tool_name,
        "arguments": arguments,
    });

    let res = match server.transport {
        McpTransport::Stdio => stdio_mcp_request(server, "tools/call", params).await?,
        McpTransport::Http => http_mcp_request(server, "tools/call", params).await?,
    };

    let is_error = res["isError"].as_bool().unwrap_or(false);
    let content = extract_mcp_text_content(&res);

    Ok(McpToolCallResult {
        server_id: server.id.clone(),
        tool_name: tool_name.to_string(),
        is_error,
        content,
    })
}

fn extract_mcp_text_content(res: &serde_json::Value) -> String {
    if let Some(arr) = res["content"].as_array() {
        let parts: Vec<String> = arr
            .iter()
            .filter_map(|item| {
                item["text"]
                    .as_str()
                    .map(|s| s.to_string())
                    .or_else(|| Some(item.to_string()))
            })
            .collect();
        if !parts.is_empty() {
            return parts.join("\n");
        }
    }
    res.to_string()
}

/// JSON-RPC 2.0 over stdio transport (MCP protocolVersion 2024-11-05).
async fn stdio_mcp_request(
    server: &McpServerConfig,
    method: &str,
    params: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let command = server
        .command
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| format!("MCP server '{}' is missing command", server.name))?;

    let mut cmd = Command::new(command);
    cmd.args(&server.args)
        .envs(&server.env)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed spawning MCP server '{}': {}", server.name, e))?;

    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "MCP stdin unavailable".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "MCP stdout unavailable".to_string())?;
    let mut reader = BufReader::new(stdout).lines();

    // 1. initialize
    let init_req = serde_json::json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": { "name": "Scylla", "version": "0.2.0" }
        }
    });
    write_jsonrpc_line(&mut stdin, &init_req).await?;
    let _init_resp = read_jsonrpc_response(&mut reader, 1, Duration::from_secs(12)).await?;

    // 2. notifications/initialized
    let notif = serde_json::json!({
        "jsonrpc": "2.0",
        "method": "notifications/initialized"
    });
    write_jsonrpc_line(&mut stdin, &notif).await?;

    // 3. actual method call
    let call_req = serde_json::json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": method,
        "params": params
    });
    write_jsonrpc_line(&mut stdin, &call_req).await?;
    let resp = read_jsonrpc_response(&mut reader, 2, Duration::from_secs(30)).await;

    let _ = child.kill().await;
    let _ = child.wait().await;
    resp
}

async fn write_jsonrpc_line(
    stdin: &mut tokio::process::ChildStdin,
    payload: &serde_json::Value,
) -> Result<(), String> {
    let mut line = serde_json::to_string(payload)
        .map_err(|e| format!("Serialize JSON-RPC failed: {}", e))?;
    line.push('\n');
    stdin
        .write_all(line.as_bytes())
        .await
        .map_err(|e| format!("Write MCP stdin failed: {}", e))?;
    stdin
        .flush()
        .await
        .map_err(|e| format!("Flush MCP stdin failed: {}", e))?;
    Ok(())
}

async fn read_jsonrpc_response(
    lines: &mut tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
    expected_id: u64,
    timeout: Duration,
) -> Result<serde_json::Value, String> {
    let fut = async {
        while let Some(line) = lines
            .next_line()
            .await
            .map_err(|e| format!("Read MCP stdout failed: {}", e))?
        {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
                continue;
            };
            if val["id"].as_u64() == Some(expected_id) {
                if let Some(err) = val.get("error") {
                    return Err(format!("MCP error: {}", err));
                }
                return Ok(val["result"].clone());
            }
        }
        Err("MCP server closed stdout before replying".to_string())
    };

    tokio::time::timeout(timeout, fut)
        .await
        .map_err(|_| "MCP server timed out waiting for JSON-RPC response".to_string())?
}

/// JSON-RPC 2.0 over HTTP (Streamable HTTP / SSE-compatible JSON-RPC endpoint).
async fn http_mcp_request(
    server: &McpServerConfig,
    method: &str,
    params: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let url = server
        .url
        .as_deref()
        .filter(|s| s.starts_with("http://") || s.starts_with("https://"))
        .ok_or_else(|| format!("MCP server '{}' has invalid HTTP URL", server.name))?;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    let body = serde_json::json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": method,
        "params": params
    });

    let resp = client
        .post(url)
        .header("Accept", "application/json, text/event-stream")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("MCP HTTP request failed: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("MCP HTTP server returned {}", resp.status()));
    }

    let text = resp
        .text()
        .await
        .map_err(|e| format!("Failed reading MCP HTTP body: {}", e))?;

    // Handle either direct JSON or `data: {...}` SSE frame
    let json_str = if text.trim_start().starts_with('{') {
        text.trim()
    } else {
        text.lines()
            .find_map(|l| l.trim().strip_prefix("data:").map(|s| s.trim()))
            .unwrap_or(text.trim())
    };

    let val: serde_json::Value = serde_json::from_str(json_str)
        .map_err(|e| format!("Invalid JSON-RPC from MCP HTTP server: {}", e))?;
    if let Some(err) = val.get("error") {
        return Err(format!("MCP HTTP error: {}", err));
    }
    Ok(val["result"].clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn qualifies_mcp_tool_names_cleanly() {
        assert_eq!(
            qualify_mcp_tool_name("github-mcp", "list_issues"),
            "mcp__github_mcp__list_issues"
        );
    }

    #[test]
    fn converts_mcp_tools_to_openai_schema() {
        let tools = vec![McpToolInfo {
            server_id: "fs".into(),
            server_name: "Local FS".into(),
            name: "read".into(),
            qualified_name: "mcp__fs__read".into(),
            description: "Reads a file".into(),
            input_schema: serde_json::json!({
                "type": "object",
                "properties": { "path": { "type": "string" } }
            }),
        }];
        let schema = mcp_tools_to_openai_schema(&tools);
        assert_eq!(schema.len(), 1);
        assert_eq!(schema[0]["function"]["name"], "mcp__fs__read");
    }
}
