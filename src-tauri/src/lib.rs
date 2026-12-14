use scylla_core::{
    agent_tools::{self, FileDiffPreview, SearchMatch, ShellRunResult, WorkspaceEntry},
    audio::{self, AudioTranscriptionRequest, AudioTranscriptionResult, LocalTtsRequest, LocalTtsResult},
    downloads::{self, DownloadResult, LocalModelFile},
    eligibility::{self, EligibilityResult, ModelSpec},
    engine::{self, DetectedRuntime, InferenceRequest, InferenceResponse, StreamCancelRegistry},
    hardware::{self, HardwareProfile, TelemetryMonitor, TelemetrySample},
    mcp::{self, McpServerConfig, McpToolCallResult, McpToolInfo},
    rag::{self, RagIndexResult, RagSearchHit, RagSourceSummary},
    sidecars::{
        self, MediaGenerationRequest, MediaGenerationResult, SidecarKind, SidecarManager,
        SidecarStatus,
    },
    storage::{
        ConversationSearchHit, ConversationStore, ExportFormat, ExportedThread, PersonaPreset,
        SessionSnapshot, StoredThread,
    },
    updater::{
        self, UpdateChannel, UpdateCheckResult, UpdateInstallResult, UpdateProgressEvent,
        UpdaterConfigInfo,
    },
};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc,
};
use tauri::{Emitter, Manager, RunEvent, State};
use tauri_plugin_updater::UpdaterExt;

#[tauri::command]
fn scan_hardware() -> HardwareProfile {
    hardware::scan_hardware()
}

#[tauri::command]
fn sample_hardware_telemetry(monitor: State<'_, TelemetryMonitor>) -> TelemetrySample {
    monitor.sample()
}

#[tauri::command]
fn evaluate_model_eligibility(hw: HardwareProfile, model: ModelSpec) -> EligibilityResult {
    eligibility::evaluate_eligibility(&hw, &model)
}

#[tauri::command]
async fn detect_runtimes() -> Vec<DetectedRuntime> {
    engine::detect_local_runtimes().await
}

#[tauri::command]
async fn inspect_sidecars(
    sidecars: State<'_, SidecarManager>,
    hw: Option<HardwareProfile>,
) -> Result<Vec<SidecarStatus>, String> {
    let profile = hw.unwrap_or_else(hardware::scan_hardware);
    Ok(sidecars.inspect_sidecars(&profile).await)
}

#[tauri::command]
async fn provision_sidecar(
    app: tauri::AppHandle,
    sidecars: State<'_, SidecarManager>,
    kind: SidecarKind,
    hw: Option<HardwareProfile>,
) -> Result<SidecarStatus, String> {
    let profile = hw.unwrap_or_else(hardware::scan_hardware);
    sidecars
        .provision_sidecar(kind, &profile, move |evt| {
            let _ = app.emit("scylla://sidecar-progress", &evt);
        })
        .await
}

#[tauri::command]
async fn start_llama_server(
    sidecars: State<'_, SidecarManager>,
    model_path: String,
    gpu_layers: i32,
    ctx_size: Option<u32>,
    port: Option<u16>,
    hw: Option<HardwareProfile>,
) -> Result<SidecarStatus, String> {
    let profile = hw.unwrap_or_else(hardware::scan_hardware);
    sidecars
        .start_llama_server(&model_path, &profile, gpu_layers, ctx_size, port)
        .await
}

#[tauri::command]
async fn start_mlx_server(
    sidecars: State<'_, SidecarManager>,
    model_ref: String,
    port: Option<u16>,
    hw: Option<HardwareProfile>,
) -> Result<SidecarStatus, String> {
    let profile = hw.unwrap_or_else(hardware::scan_hardware);
    sidecars.start_mlx_server(&model_ref, &profile, port).await
}

#[tauri::command]
async fn start_comfyui(
    sidecars: State<'_, SidecarManager>,
    port: Option<u16>,
    hw: Option<HardwareProfile>,
) -> Result<SidecarStatus, String> {
    let profile = hw.unwrap_or_else(hardware::scan_hardware);
    sidecars.start_comfyui(&profile, port).await
}

#[tauri::command]
async fn start_whisper_server(
    sidecars: State<'_, SidecarManager>,
    model_ref: Option<String>,
    port: Option<u16>,
    hw: Option<HardwareProfile>,
) -> Result<SidecarStatus, String> {
    let profile = hw.unwrap_or_else(hardware::scan_hardware);
    sidecars
        .start_whisper_server(model_ref.as_deref(), &profile, port)
        .await
}

#[tauri::command]
async fn stop_sidecar(
    sidecars: State<'_, SidecarManager>,
    kind: SidecarKind,
) -> Result<(), String> {
    sidecars.stop_sidecar(kind).await
}

#[tauri::command]
async fn run_comfyui_media(
    request: MediaGenerationRequest,
) -> Result<MediaGenerationResult, String> {
    sidecars::run_comfyui_media_generation(request).await
}

#[tauri::command]
async fn transcribe_local_audio(
    request: AudioTranscriptionRequest,
) -> Result<AudioTranscriptionResult, String> {
    audio::transcribe_audio(request).await
}

#[tauri::command]
async fn synthesize_local_tts(request: LocalTtsRequest) -> Result<LocalTtsResult, String> {
    audio::synthesize_local_tts(request).await
}

#[tauri::command]
async fn run_chat_completion(request: InferenceRequest) -> Result<InferenceResponse, String> {
    engine::run_chat_completion(request).await
}

#[tauri::command]
async fn run_chat_completion_stream(
    app: tauri::AppHandle,
    cancels: State<'_, StreamCancelRegistry>,
    request: InferenceRequest,
) -> Result<InferenceResponse, String> {
    let req_id = request.request_id.clone().unwrap_or_else(|| {
        format!(
            "req-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        )
    });

    let mut req = request;
    req.request_id = Some(req_id.clone());

    let cancel_flag = cancels.register(&req_id).await;
    let res = engine::run_chat_completion_stream(req, Some(cancel_flag), move |evt| {
        let _ = app.emit("scylla://chat-stream", &evt);
    })
    .await;
    cancels.unregister(&req_id).await;
    res
}

#[tauri::command]
async fn cancel_chat_stream(
    cancels: State<'_, StreamCancelRegistry>,
    request_id: String,
) -> Result<bool, String> {
    Ok(cancels.cancel(&request_id).await)
}

#[tauri::command]
fn list_installed_models() -> Result<Vec<LocalModelFile>, String> {
    downloads::list_installed_models()
}

#[tauri::command]
fn delete_installed_model(filename: String) -> Result<(), String> {
    downloads::delete_installed_model(&filename)
}

#[tauri::command]
async fn download_hf_model(
    app: tauri::AppHandle,
    url: String,
    filename: String,
) -> Result<DownloadResult, String> {
    let fname = filename.clone();
    downloads::download_model_file(&url, &filename, move |downloaded, total| {
        let _ = app.emit(
            "scylla://download-progress",
            serde_json::json!({
                "filename": fname,
                "downloaded": downloaded,
                "total": total,
            }),
        );
    })
    .await
}

// ── Persistent SQLite Conversation Storage (~/.scylla/scylla.db) ────────────

#[tauri::command]
fn load_session_state(store: State<'_, ConversationStore>) -> Result<SessionSnapshot, String> {
    store.load_session_snapshot()
}

#[tauri::command]
fn save_thread(store: State<'_, ConversationStore>, thread: StoredThread) -> Result<(), String> {
    store.save_thread(&thread)
}

#[tauri::command]
fn delete_thread(store: State<'_, ConversationStore>, thread_id: String) -> Result<bool, String> {
    store.delete_thread(&thread_id)
}

#[tauri::command]
fn search_conversations(
    store: State<'_, ConversationStore>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<ConversationSearchHit>, String> {
    store.search_conversations(&query, limit.unwrap_or(25))
}

#[tauri::command]
fn export_thread(
    store: State<'_, ConversationStore>,
    thread_id: String,
    format: ExportFormat,
) -> Result<ExportedThread, String> {
    store.export_thread(&thread_id, format)
}

#[tauri::command]
fn set_app_setting(
    store: State<'_, ConversationStore>,
    key: String,
    value: String,
) -> Result<(), String> {
    store.set_setting(&key, &value)
}

// ── Custom Persona / System-Prompt Presets (~/.scylla/scylla.db) ────────────

#[tauri::command]
fn list_personas(store: State<'_, ConversationStore>) -> Result<Vec<PersonaPreset>, String> {
    store.list_personas()
}

#[tauri::command]
fn upsert_persona(
    store: State<'_, ConversationStore>,
    persona: PersonaPreset,
) -> Result<Vec<PersonaPreset>, String> {
    store.upsert_persona(&persona)
}

#[tauri::command]
fn toggle_persona_pin(
    store: State<'_, ConversationStore>,
    persona_id: String,
) -> Result<Vec<PersonaPreset>, String> {
    store.toggle_persona_pin(&persona_id)
}

#[tauri::command]
fn delete_persona(
    store: State<'_, ConversationStore>,
    persona_id: String,
) -> Result<Vec<PersonaPreset>, String> {
    store.delete_persona(&persona_id)
}

// ── Local RAG / Document & Codebase Embeddings Index (~/.scylla/scylla.db) ──

#[tauri::command]
fn list_rag_sources(store: State<'_, ConversationStore>) -> Result<Vec<RagSourceSummary>, String> {
    rag::list_rag_sources(&store)
}

#[tauri::command]
fn index_rag_document(
    store: State<'_, ConversationStore>,
    name: String,
    content: String,
    kind: Option<String>,
    source_path: Option<String>,
) -> Result<RagIndexResult, String> {
    rag::index_document_text(
        &store,
        &name,
        &content,
        kind.as_deref().unwrap_or("document"),
        source_path.as_deref(),
    )
}

#[tauri::command]
fn index_rag_workspace(
    store: State<'_, ConversationStore>,
    workspace_path: String,
) -> Result<RagIndexResult, String> {
    rag::index_workspace_directory(&store, &workspace_path)
}

#[tauri::command]
fn search_rag_knowledge(
    store: State<'_, ConversationStore>,
    query: String,
    top_k: Option<usize>,
    source_ids: Option<Vec<String>>,
) -> Result<Vec<RagSearchHit>, String> {
    rag::search_rag_chunks(&store, &query, top_k.unwrap_or(4), source_ids.as_deref())
}

#[tauri::command]
fn delete_rag_source(
    store: State<'_, ConversationStore>,
    source_id: String,
) -> Result<Vec<RagSourceSummary>, String> {
    rag::delete_rag_source(&store, &source_id)
}

// ── Native Channel-Aware Tauri v2 In-App Updater ────────────────────────────

fn read_config_updater_pubkey(app: &tauri::AppHandle) -> Option<String> {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|v| v.get("pubkey"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

#[tauri::command]
fn get_updater_config(
    app: tauri::AppHandle,
    store: State<'_, ConversationStore>,
) -> Result<UpdaterConfigInfo, String> {
    let ch = store
        .get_setting("update_channel")?
        .map(|s| UpdateChannel::from_str_lossy(&s))
        .unwrap_or(UpdateChannel::Beta);
    let cfg_pk = read_config_updater_pubkey(&app);
    Ok(updater::get_updater_config_info_with_pubkey(
        ch,
        cfg_pk.as_deref(),
    ))
}

#[tauri::command]
fn set_update_channel(
    app: tauri::AppHandle,
    store: State<'_, ConversationStore>,
    channel: UpdateChannel,
) -> Result<UpdaterConfigInfo, String> {
    store.set_setting("update_channel", channel.as_str())?;
    let cfg_pk = read_config_updater_pubkey(&app);
    Ok(updater::get_updater_config_info_with_pubkey(
        channel,
        cfg_pk.as_deref(),
    ))
}

#[tauri::command]
async fn check_app_updates(channel: UpdateChannel) -> Result<UpdateCheckResult, String> {
    updater::check_for_updates(channel).await
}

#[tauri::command]
async fn install_app_update(
    app: tauri::AppHandle,
    sidecars: State<'_, SidecarManager>,
    channel: UpdateChannel,
) -> Result<UpdateInstallResult, String> {
    let cfg_pk = read_config_updater_pubkey(&app);
    let Some(pubkey) = updater::effective_updater_pubkey(cfg_pk.as_deref()) else {
        return Err(
            "In-app update signing public key is not embedded in this build yet. Add TAURI_SIGNING_PRIVATE_KEY (Secret) and SCYLLA_UPDATER_PUBKEY (Variable) in GitHub Actions to enable one-click signed in-app installs."
                .to_string(),
        );
    };

    let endpoint_str = updater::resolve_channel_manifest_url(channel).await;
    if !updater::is_trusted_release_url(&endpoint_str) {
        return Err(format!(
            "Blocked untrusted updater manifest endpoint: {}",
            endpoint_str
        ));
    }
    let endpoint_url = url::Url::parse(&endpoint_str)
        .map_err(|e| format!("Invalid updater endpoint URL: {}", e))?;

    let _ = app.emit(
        "scylla://update-progress",
        &UpdateProgressEvent {
            stage: "checking".to_string(),
            version: updater::APP_VERSION.to_string(),
            downloaded: 0,
            total: None,
            percent: Some(5.0),
            detail: format!("Checking signed {} update manifest...", channel.as_str()),
        },
    );

    let tauri_updater = app
        .updater_builder()
        .endpoints(vec![endpoint_url])
        .map_err(|e| format!("Failed configuring updater endpoint: {}", e))?
        .pubkey(pubkey)
        .version_comparator(move |current, remote| {
            updater::should_install_version(
                &current.to_string(),
                &remote.version.to_string(),
                channel,
            )
        })
        .build()
        .map_err(|e| format!("Failed initializing Tauri v2 updater: {}", e))?;

    let Some(update) = tauri_updater
        .check()
        .await
        .map_err(|e| format!("Failed checking signed update manifest: {}", e))?
    else {
        return Ok(UpdateInstallResult {
            installed: false,
            version: updater::APP_VERSION.to_string(),
            channel,
            needs_relaunch: false,
            detail: format!(
                "Already up to date on the {} channel (v{}).",
                channel.as_str(),
                updater::APP_VERSION
            ),
        });
    };

    if !updater::is_trusted_release_url(update.download_url.as_str()) {
        return Err(format!(
            "Blocked untrusted update download URL: {}",
            update.download_url
        ));
    }

    let target_version = update.version.clone();
    let app_dl = app.clone();
    let ver_dl = target_version.clone();
    let downloaded_acc = Arc::new(AtomicU64::new(0));
    let downloaded_ref = downloaded_acc.clone();

    let app_fin = app.clone();
    let ver_fin = target_version.clone();
    let downloaded_fin = downloaded_acc.clone();

    let bytes = update
        .download(
            move |chunk_len, content_len| {
                let total_so_far =
                    downloaded_ref.fetch_add(chunk_len as u64, Ordering::Relaxed) + chunk_len as u64;
                let pct = content_len.and_then(|tot| {
                    if tot > 0 {
                        Some(((total_so_far as f64 / tot as f64) * 100.0).min(100.0))
                    } else {
                        None
                    }
                });
                let _ = app_dl.emit(
                    "scylla://update-progress",
                    &UpdateProgressEvent {
                        stage: "downloading".to_string(),
                        version: ver_dl.clone(),
                        downloaded: total_so_far,
                        total: content_len,
                        percent: pct,
                        detail: format!("Downloading Scylla v{}...", ver_dl),
                    },
                );
            },
            move || {
                let done_bytes = downloaded_fin.load(Ordering::Relaxed);
                let _ = app_fin.emit(
                    "scylla://update-progress",
                    &UpdateProgressEvent {
                        stage: "verifying".to_string(),
                        version: ver_fin.clone(),
                        downloaded: done_bytes,
                        total: Some(done_bytes),
                        percent: Some(100.0),
                        detail: "Verifying minisign cryptographic signature...".to_string(),
                    },
                );
            },
        )
        .await
        .map_err(|e| format!("Update download or signature verification failed: {}", e))?;

    let _ = app.emit(
        "scylla://update-progress",
        &UpdateProgressEvent {
            stage: "installing".to_string(),
            version: target_version.clone(),
            downloaded: bytes.len() as u64,
            total: Some(bytes.len() as u64),
            percent: Some(100.0),
            detail: "Stopping local sidecars and installing verified update...".to_string(),
        },
    );

    // Gracefully stop running local sidecars so Windows NSIS has zero locked binaries
    sidecars.stop_all().await;

    update
        .install(&bytes)
        .map_err(|e| format!("Failed installing verified update: {}", e))?;

    let _ = app.emit(
        "scylla://update-progress",
        &UpdateProgressEvent {
            stage: "ready".to_string(),
            version: target_version.clone(),
            downloaded: bytes.len() as u64,
            total: Some(bytes.len() as u64),
            percent: Some(100.0),
            detail: format!("Scylla v{} installed — relaunching...", target_version),
        },
    );

    Ok(UpdateInstallResult {
        installed: true,
        version: target_version,
        channel,
        needs_relaunch: !cfg!(windows),
        detail: "Verified update installed successfully.".to_string(),
    })
}

// ── Workspace Agent Tools ───────────────────────────────────────────────────

#[tauri::command]
fn list_workspace_files(workspace_root: String) -> Result<Vec<WorkspaceEntry>, String> {
    agent_tools::list_workspace_files(&workspace_root, 500)
}

#[tauri::command]
fn search_workspace_files(
    workspace_root: String,
    query: String,
) -> Result<Vec<SearchMatch>, String> {
    agent_tools::search_workspace_files(&workspace_root, &query, 100)
}

#[tauri::command]
fn read_workspace_file(workspace_root: String, rel_path: String) -> Result<String, String> {
    agent_tools::read_workspace_file(&workspace_root, &rel_path)
}

#[tauri::command]
fn preview_file_diff(
    workspace_root: String,
    rel_path: String,
    new_content: String,
) -> Result<FileDiffPreview, String> {
    agent_tools::preview_file_diff(&workspace_root, &rel_path, &new_content)
}

#[tauri::command]
fn write_workspace_file(
    workspace_root: String,
    rel_path: String,
    content: String,
) -> Result<(), String> {
    agent_tools::write_workspace_file(&workspace_root, &rel_path, &content)
}

#[tauri::command]
async fn run_workspace_command(
    workspace_root: String,
    command: String,
) -> Result<ShellRunResult, String> {
    agent_tools::run_workspace_command(&workspace_root, &command).await
}

#[tauri::command]
fn get_builtin_agent_tools() -> Vec<serde_json::Value> {
    agent_tools::built_in_agent_tools()
}

// ── MCP Client ──────────────────────────────────────────────────────────────

#[tauri::command]
fn list_mcp_servers() -> Result<Vec<McpServerConfig>, String> {
    mcp::load_mcp_servers()
}

#[tauri::command]
fn upsert_mcp_server(server: McpServerConfig) -> Result<Vec<McpServerConfig>, String> {
    mcp::upsert_mcp_server(server)
}

#[tauri::command]
fn remove_mcp_server(server_id: String) -> Result<Vec<McpServerConfig>, String> {
    mcp::remove_mcp_server(&server_id)
}

#[tauri::command]
async fn list_mcp_server_tools(server: McpServerConfig) -> Result<Vec<McpToolInfo>, String> {
    mcp::list_server_tools(&server).await
}

#[tauri::command]
async fn call_mcp_tool(
    server: McpServerConfig,
    tool_name: String,
    arguments: serde_json::Value,
) -> Result<McpToolCallResult, String> {
    mcp::call_server_tool(&server, &tool_name, arguments).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let conversation_store = ConversationStore::open_default()
        .or_else(|_| ConversationStore::open_in_memory())
        .expect("failed initializing Scylla SQLite conversation store");

    let mut updater_builder = tauri_plugin_updater::Builder::new();
    if let Some(env_pk) = option_env!("SCYLLA_UPDATER_PUBKEY") {
        let trimmed = env_pk.trim();
        if !trimmed.is_empty() {
            updater_builder = updater_builder.pubkey(trimmed);
        }
    }

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(updater_builder.build())
        .manage(SidecarManager::new())
        .manage(StreamCancelRegistry::new())
        .manage(TelemetryMonitor::new())
        .manage(conversation_store)
        .invoke_handler(tauri::generate_handler![
            scan_hardware,
            sample_hardware_telemetry,
            evaluate_model_eligibility,
            detect_runtimes,
            inspect_sidecars,
            provision_sidecar,
            start_llama_server,
            start_mlx_server,
            start_comfyui,
            start_whisper_server,
            stop_sidecar,
            run_comfyui_media,
            transcribe_local_audio,
            synthesize_local_tts,
            run_chat_completion,
            run_chat_completion_stream,
            cancel_chat_stream,
            list_installed_models,
            delete_installed_model,
            download_hf_model,
            load_session_state,
            save_thread,
            delete_thread,
            search_conversations,
            export_thread,
            set_app_setting,
            list_personas,
            upsert_persona,
            toggle_persona_pin,
            delete_persona,
            list_rag_sources,
            index_rag_document,
            index_rag_workspace,
            search_rag_knowledge,
            delete_rag_source,
            get_updater_config,
            set_update_channel,
            check_app_updates,
            install_app_update,
            list_workspace_files,
            search_workspace_files,
            read_workspace_file,
            preview_file_diff,
            write_workspace_file,
            run_workspace_command,
            get_builtin_agent_tools,
            list_mcp_servers,
            upsert_mcp_server,
            remove_mcp_server,
            list_mcp_server_tools,
            call_mcp_tool,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Scylla application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let mgr = app_handle.state::<SidecarManager>().inner().clone();
            tauri::async_runtime::block_on(async move {
                mgr.stop_all().await;
            });
        }
    });
}
