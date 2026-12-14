import type {
  ChatMessagePayload,
  DetectedRuntime,
  DownloadProgressEvent,
  FileDiffPreview,
  HardwareProfile,
  LocalModelFile,
  McpServerConfig,
  McpToolCallResult,
  McpToolInfo,
  OpenAiToolCall,
  SearchMatch,
  ShellRunResult,
  SidecarKind,
  SidecarProgressEvent,
  SidecarStatus,
  StreamChunkEvent,
  WorkspaceEntry,
} from "../types/scylla";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriDesktop(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

/** Realistic reference hardware profiles for browser-preview testing & simulation */
export const SIMULATION_PROFILES: Record<string, HardwareProfile> = {
  "win-gtx1650s": {
    os: "windows",
    arch: "x86_64",
    cpu_brand: "Intel Core i5-10400F",
    physical_cores: 6,
    logical_cores: 12,
    total_ram_gb: 32,
    available_ram_gb: 24.5,
    gpus: [
      {
        name: "NVIDIA GeForce GTX 1650 SUPER",
        vendor: "nvidia",
        vram_gb: 4,
        is_unified: false,
        source: "nvidia-smi",
      },
    ],
    primary_vram_gb: 4,
    is_apple_silicon: false,
    unified_memory_gb: null,
    recommended_backend: "cuda",
    free_disk_gb: 240,
    models_dir: "C:\\Users\\ish4ra\\.scylla\\models",
  },
  "mac-m1-16": {
    os: "macos",
    arch: "aarch64",
    cpu_brand: "Apple M1",
    physical_cores: 8,
    logical_cores: 8,
    total_ram_gb: 16,
    available_ram_gb: 11.8,
    gpus: [
      {
        name: "Apple M1 Unified GPU",
        vendor: "apple",
        vram_gb: 12,
        is_unified: true,
        source: "macos_unified",
      },
    ],
    primary_vram_gb: 12,
    is_apple_silicon: true,
    unified_memory_gb: 16,
    recommended_backend: "metal_mlx",
    free_disk_gb: 180,
    models_dir: "/Users/ish4ra/.scylla/models",
  },
  "rtx-4080-64": {
    os: "windows",
    arch: "x86_64",
    cpu_brand: "AMD Ryzen 9 7950X",
    physical_cores: 16,
    logical_cores: 32,
    total_ram_gb: 64,
    available_ram_gb: 52,
    gpus: [
      {
        name: "NVIDIA GeForce RTX 4080",
        vendor: "nvidia",
        vram_gb: 16,
        is_unified: false,
        source: "nvidia-smi",
      },
    ],
    primary_vram_gb: 16,
    is_apple_silicon: false,
    unified_memory_gb: null,
    recommended_backend: "cuda",
    free_disk_gb: 820,
    models_dir: "C:\\Users\\workstation\\.scylla\\models",
  },
};

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const mod = await import("@tauri-apps/api/core");
  return mod.invoke<T>(cmd, args);
}

export async function listenTauriEvent<T>(
  eventName: string,
  handler: (payload: T) => void
): Promise<() => void> {
  if (!isTauriDesktop()) return () => {};
  const mod = await import("@tauri-apps/api/event");
  const unlisten = await mod.listen<T>(eventName, (evt) => handler(evt.payload));
  return unlisten;
}

export async function scanDeviceHardware(): Promise<HardwareProfile> {
  if (isTauriDesktop()) {
    return tauriInvoke<HardwareProfile>("scan_hardware");
  }
  return SIMULATION_PROFILES["win-gtx1650s"];
}

export async function detectLocalRuntimes(): Promise<DetectedRuntime[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<DetectedRuntime[]>("detect_runtimes");
  }
  return [
    {
      id: "scylla-engine",
      name: "Scylla Built-in Engine (llama-server)",
      endpoint: "http://127.0.0.1:11439",
      kind: "llm",
      online: true,
      loaded_models: ["Hermes-3-Llama-3.1-8B.Q4_K_M.gguf"],
    },
    {
      id: "scylla-mlx",
      name: "Apple Silicon MLX Engine",
      endpoint: "http://127.0.0.1:11440",
      kind: "llm",
      online: false,
      loaded_models: [],
    },
    {
      id: "comfyui",
      name: "ComfyUI Auto-Managed Sidecar",
      endpoint: "http://127.0.0.1:8188",
      kind: "media",
      online: false,
      loaded_models: [],
    },
  ];
}

export async function inspectManagedSidecars(hw: HardwareProfile): Promise<SidecarStatus[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<SidecarStatus[]>("inspect_sidecars", { hw });
  }
  return [
    {
      kind: "llama_server",
      name: "Scylla Built-in LLM Engine (llama-server)",
      supported: true,
      installed: false,
      running: false,
      version: null,
      binary_path: null,
      endpoint: "http://127.0.0.1:11439",
      pid: null,
      active_model: null,
      recommended_backend: hw.recommended_backend.toUpperCase(),
      detail: "Auto-downloads official ggml-org/llama.cpp binary tuned for your GPU/CPU.",
    },
    {
      kind: "mlx_server",
      name: "Apple Silicon MLX Runtime (mlx-lm)",
      supported: hw.is_apple_silicon,
      installed: false,
      running: false,
      version: null,
      binary_path: null,
      endpoint: "http://127.0.0.1:11440",
      pid: null,
      active_model: null,
      recommended_backend: hw.is_apple_silicon ? "MetalMlx" : "Apple Silicon Only",
      detail: hw.is_apple_silicon
        ? "One-click isolated Python venv installer for mlx-lm."
        : "Available on Apple Silicon Macs (M1/M2/M3/M4).",
    },
    {
      kind: "comfy_ui",
      name: "ComfyUI Headless Media Sidecar",
      supported: true,
      installed: false,
      running: false,
      version: null,
      binary_path: null,
      endpoint: "http://127.0.0.1:8188",
      pid: null,
      active_model: null,
      recommended_backend:
        !hw.is_apple_silicon && hw.primary_vram_gb <= 6
          ? `${hw.recommended_backend.toUpperCase()} (--lowvram)`
          : hw.recommended_backend.toUpperCase(),
      detail: "Auto-provisions isolated ComfyUI + PyTorch for zero-node-graph Image & Video.",
    },
  ];
}

export async function provisionManagedSidecar(
  kind: SidecarKind,
  hw: HardwareProfile
): Promise<SidecarStatus> {
  if (isTauriDesktop()) {
    return tauriInvoke<SidecarStatus>("provision_sidecar", { kind, hw });
  }
  await new Promise((r) => setTimeout(r, 700));
  return {
    kind,
    name:
      kind === "llama_server"
        ? "Scylla Built-in LLM Engine (llama-server)"
        : kind === "mlx_server"
          ? "Apple Silicon MLX Runtime (mlx-lm)"
          : "ComfyUI Headless Media Sidecar",
    supported: true,
    installed: true,
    running: false,
    version: "preview-build",
    binary_path: `~/.scylla/runtimes/${kind}`,
    endpoint:
      kind === "llama_server"
        ? "http://127.0.0.1:11439"
        : kind === "mlx_server"
          ? "http://127.0.0.1:11440"
          : "http://127.0.0.1:8188",
    pid: null,
    active_model: null,
    recommended_backend: hw.recommended_backend.toUpperCase(),
    detail: "Installed in preview simulation. Desktop build downloads real binaries.",
  };
}

export async function startManagedLlamaServer(params: {
  modelPath: string;
  gpuLayers: number;
  ctxSize?: number;
  hw?: HardwareProfile;
}): Promise<SidecarStatus> {
  if (isTauriDesktop()) {
    return tauriInvoke<SidecarStatus>("start_llama_server", {
      modelPath: params.modelPath,
      gpuLayers: params.gpuLayers,
      ctxSize: params.ctxSize ?? 8192,
      hw: params.hw,
    });
  }
  await new Promise((r) => setTimeout(r, 500));
  return {
    kind: "llama_server",
    name: "Scylla Built-in LLM Engine (llama-server)",
    supported: true,
    installed: true,
    running: true,
    version: "preview-build",
    binary_path: "~/.scylla/runtimes/llama-server/llama-server",
    endpoint: "http://127.0.0.1:11439",
    pid: 4242,
    active_model: params.modelPath.split(/[\\/]/).pop() ?? params.modelPath,
    recommended_backend: params.hw?.recommended_backend.toUpperCase() ?? "CUDA",
    detail: "Serving local GGUF weights (preview mode).",
  };
}

export async function startManagedMlxServer(
  modelRef: string,
  hw?: HardwareProfile
): Promise<SidecarStatus> {
  if (isTauriDesktop()) {
    return tauriInvoke<SidecarStatus>("start_mlx_server", { modelRef, hw });
  }
  throw new Error("MLX server launch requires native macOS Apple Silicon build.");
}

export async function startManagedComfyUi(hw?: HardwareProfile): Promise<SidecarStatus> {
  if (isTauriDesktop()) {
    return tauriInvoke<SidecarStatus>("start_comfyui", { hw });
  }
  await new Promise((r) => setTimeout(r, 500));
  return {
    kind: "comfy_ui",
    name: "ComfyUI Headless Media Sidecar",
    supported: true,
    installed: true,
    running: true,
    version: "comfyui-main",
    binary_path: "~/.scylla/runtimes/comfyui/main.py",
    endpoint: "http://127.0.0.1:8188",
    pid: 8188,
    active_model: "ComfyUI Headless",
    recommended_backend: "CUDA (--lowvram)",
    detail: "Headless ComfyUI running (preview mode).",
  };
}

export async function stopManagedSidecar(kind: SidecarKind): Promise<void> {
  if (isTauriDesktop()) {
    return tauriInvoke<void>("stop_sidecar", { kind });
  }
}

export async function runComfyUiMedia(params: {
  comfyEndpoint?: string;
  prompt: string;
  negativePrompt?: string;
  checkpoint?: string;
  width: number;
  height: number;
  steps: number;
  seed: number;
  kind: "image" | "video";
}): Promise<{
  kind: string;
  prompt_id: string;
  filename: string;
  data_url: string;
  elapsed_ms: number;
}> {
  if (isTauriDesktop()) {
    return tauriInvoke("run_comfyui_media", {
      request: {
        comfy_endpoint: params.comfyEndpoint,
        prompt: params.prompt,
        negative_prompt: params.negativePrompt,
        checkpoint: params.checkpoint,
        width: params.width,
        height: params.height,
        steps: params.steps,
        seed: params.seed,
        kind: params.kind,
      },
    });
  }
  throw new Error("COMFYUI_PREVIEW_MODE");
}

export async function listInstalledModels(): Promise<LocalModelFile[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<LocalModelFile[]>("list_installed_models");
  }
  return [
    {
      filename: "Hermes-3-Llama-3.1-8B.Q4_K_M.gguf",
      path: "~/.scylla/models/Hermes-3-Llama-3.1-8B.Q4_K_M.gguf",
      size_gb: 4.9,
      format: "gguf",
    },
    {
      filename: "Qwen3-4B-abliterated.Q4_K_M.gguf",
      path: "~/.scylla/models/Qwen3-4B-abliterated.Q4_K_M.gguf",
      size_gb: 2.5,
      format: "gguf",
    },
  ];
}

export async function downloadModelToLocal(
  url: string,
  filename: string
): Promise<{ filename: string; saved_path: string; bytes_written: number; resumed: boolean }> {
  if (isTauriDesktop()) {
    return tauriInvoke("download_hf_model", { url, filename });
  }
  await new Promise((r) => setTimeout(r, 900));
  return {
    filename,
    saved_path: `~/.scylla/models/${filename}`,
    bytes_written: 1_073_741_824,
    resumed: false,
  };
}

export interface StreamInferenceResult {
  content: string;
  reasoning?: string;
  model: string;
  tokens_per_sec?: number;
  elapsed_ms: number;
  tool_calls: OpenAiToolCall[];
  cancelled: boolean;
}

export async function runLocalChatStream(params: {
  endpoint: string;
  model: string;
  messages: ChatMessagePayload[];
  temperature?: number;
  maxTokens?: number;
  tools?: Array<Record<string, unknown>>;
  requestId: string;
}): Promise<StreamInferenceResult> {
  if (isTauriDesktop()) {
    return tauriInvoke<StreamInferenceResult>("run_chat_completion_stream", {
      request: {
        endpoint: params.endpoint,
        model: params.model,
        messages: params.messages,
        temperature: params.temperature ?? 0.7,
        max_tokens: params.maxTokens ?? 4096,
        tools: params.tools,
        request_id: params.requestId,
      },
    });
  }
  throw new Error("LOCAL_ENGINE_PREVIEW_MODE");
}

export async function cancelLocalChatStream(requestId: string): Promise<boolean> {
  if (isTauriDesktop()) {
    return tauriInvoke<boolean>("cancel_chat_stream", { requestId });
  }
  return false;
}

// ── Workspace Agent Tools ───────────────────────────────────────────────────
export async function listWorkspaceFiles(workspaceRoot: string): Promise<WorkspaceEntry[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<WorkspaceEntry[]>("list_workspace_files", { workspaceRoot });
  }
  return [
    { path: "src/App.tsx", is_dir: false, size_bytes: 1055 },
    { path: "src/main.tsx", is_dir: false, size_bytes: 280 },
    { path: "README.md", is_dir: false, size_bytes: 3102 },
  ];
}

export async function searchWorkspaceFiles(
  workspaceRoot: string,
  query: string
): Promise<SearchMatch[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<SearchMatch[]>("search_workspace_files", { workspaceRoot, query });
  }
  return [];
}

export async function readWorkspaceFile(workspaceRoot: string, relPath: string): Promise<string> {
  if (isTauriDesktop()) {
    return tauriInvoke<string>("read_workspace_file", { workspaceRoot, relPath });
  }
  return `// Preview mock content for ${relPath}`;
}

export async function previewWorkspaceFileDiff(
  workspaceRoot: string,
  relPath: string,
  newContent: string
): Promise<FileDiffPreview> {
  if (isTauriDesktop()) {
    return tauriInvoke<FileDiffPreview>("preview_file_diff", {
      workspaceRoot,
      relPath,
      newContent,
    });
  }
  return {
    path: relPath,
    is_new_file: false,
    unified_diff: `--- a/${relPath}\n+++ b/${relPath}\n@@ -1 +1 @@\n+${newContent.slice(0, 200)}`,
    additions: newContent.split("\n").length,
    deletions: 0,
  };
}

export async function writeWorkspaceFile(
  workspaceRoot: string,
  relPath: string,
  content: string
): Promise<void> {
  if (isTauriDesktop()) {
    return tauriInvoke<void>("write_workspace_file", { workspaceRoot, relPath, content });
  }
}

export async function runWorkspaceShellCommand(
  workspaceRoot: string,
  command: string
): Promise<ShellRunResult> {
  if (isTauriDesktop()) {
    return tauriInvoke<ShellRunResult>("run_workspace_command", { workspaceRoot, command });
  }
  return {
    exit_code: 0,
    stdout: `[preview] executed: ${command}`,
    stderr: "",
    timed_out: false,
  };
}

// ── MCP Client ──────────────────────────────────────────────────────────────
export async function listMcpServers(): Promise<McpServerConfig[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<McpServerConfig[]>("list_mcp_servers");
  }
  try {
    const raw = localStorage.getItem("scylla.mcp.preview.v1");
    return raw ? (JSON.parse(raw) as McpServerConfig[]) : [];
  } catch {
    return [];
  }
}

export async function upsertMcpServer(server: McpServerConfig): Promise<McpServerConfig[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<McpServerConfig[]>("upsert_mcp_server", { server });
  }
  const existing = await listMcpServers();
  const next = existing.some((s) => s.id === server.id)
    ? existing.map((s) => (s.id === server.id ? server : s))
    : [...existing, server];
  localStorage.setItem("scylla.mcp.preview.v1", JSON.stringify(next));
  return next;
}

export async function removeMcpServer(serverId: string): Promise<McpServerConfig[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<McpServerConfig[]>("remove_mcp_server", { serverId });
  }
  const existing = await listMcpServers();
  const next = existing.filter((s) => s.id !== serverId);
  localStorage.setItem("scylla.mcp.preview.v1", JSON.stringify(next));
  return next;
}

export async function listMcpServerTools(server: McpServerConfig): Promise<McpToolInfo[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<McpToolInfo[]>("list_mcp_server_tools", { server });
  }
  return [];
}

export async function callMcpTool(
  server: McpServerConfig,
  toolName: string,
  args: Record<string, unknown>
): Promise<McpToolCallResult> {
  if (isTauriDesktop()) {
    return tauriInvoke<McpToolCallResult>("call_mcp_tool", {
      server,
      toolName,
      arguments: args,
    });
  }
  return {
    server_id: server.id,
    tool_name: toolName,
    is_error: false,
    content: `[preview] called ${server.name}.${toolName}(${JSON.stringify(args)})`,
  };
}

export type { DownloadProgressEvent, SidecarProgressEvent, StreamChunkEvent };
