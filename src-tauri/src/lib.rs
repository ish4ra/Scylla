use scylla_core::{
    agent_tools::{self, ShellRunResult, WorkspaceEntry},
    downloads::{self, DownloadResult, LocalModelFile},
    eligibility::{self, EligibilityResult, ModelSpec},
    engine::{self, DetectedRuntime, InferenceRequest, InferenceResponse},
    hardware::{self, HardwareProfile},
};
use tauri::Emitter;

#[tauri::command]
fn scan_hardware() -> HardwareProfile {
    hardware::scan_hardware()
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
async fn run_chat_completion(request: InferenceRequest) -> Result<InferenceResponse, String> {
    engine::run_chat_completion(request).await
}

#[tauri::command]
fn list_installed_models() -> Result<Vec<LocalModelFile>, String> {
    downloads::list_installed_models()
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

#[tauri::command]
fn list_workspace_files(workspace_root: String) -> Result<Vec<WorkspaceEntry>, String> {
    agent_tools::list_workspace_files(&workspace_root, 500)
}

#[tauri::command]
fn read_workspace_file(workspace_root: String, rel_path: String) -> Result<String, String> {
    agent_tools::read_workspace_file(&workspace_root, &rel_path)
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            scan_hardware,
            evaluate_model_eligibility,
            detect_runtimes,
            run_chat_completion,
            list_installed_models,
            download_hf_model,
            list_workspace_files,
            read_workspace_file,
            write_workspace_file,
            run_workspace_command,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Scylla application");
}
