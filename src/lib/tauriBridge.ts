import type {
  AudioTranscriptionResult,
  ChatMessagePayload,
  CompanionClientConfig,
  CompanionHostStatus,
  CompanionRemoteStatus,
  ConversationSearchHit,
  DetectedRuntime,
  DownloadProgressEvent,
  ExportedThread,
  ExportFormat,
  FileDiffPreview,
  HardwareProfile,
  LocalModelFile,
  LocalTtsResult,
  McpServerConfig,
  McpToolCallResult,
  McpToolInfo,
  NativeMobileEngineStatus,
  OpenAiToolCall,
  PersonaPreset,
  RagIndexResult,
  RagSearchHit,
  RagSourceSummary,
  SearchMatch,
  SessionSnapshot,
  ShellRunResult,
  SidecarKind,
  SidecarProgressEvent,
  SidecarStatus,
  StreamChunkEvent,
  StudioThread,
  TelemetrySample,
  UpdateChannel,
  UpdateCheckResult,
  UpdateInstallResult,
  UpdateProgressEvent,
  UpdaterConfigInfo,
  WorkspaceEntry,
} from "../types/scylla";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export const APP_VERSION_FALLBACK = "0.5.0-beta.1";
const PREVIEW_THREADS_KEY = "scylla.threads.preview.v3";
const PREVIEW_SETTINGS_KEY = "scylla.settings.preview.v3";
const PREVIEW_PERSONAS_KEY = "scylla.personas.preview.v4";
const PREVIEW_RAG_KEY = "scylla.rag.preview.v4";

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
  "android-8gb": {
    os: "android",
    arch: "aarch64",
    cpu_brand: "Snapdragon 8 Gen 2 (ARM64)",
    physical_cores: 8,
    logical_cores: 8,
    total_ram_gb: 8,
    available_ram_gb: 4.1,
    gpus: [
      {
        name: "Qualcomm Adreno 740 (Android Vulkan)",
        vendor: "qualcomm",
        vram_gb: 4.0,
        is_unified: true,
        source: "android_vulkan",
      },
    ],
    primary_vram_gb: 4.0,
    is_apple_silicon: false,
    unified_memory_gb: 8,
    recommended_backend: "cpu",
    free_disk_gb: 42,
    models_dir: "/data/user/0/dev.ish4ra.scylla/files/models",
    is_mobile: true,
    android_lmk_budget_gb: 4.0,
  },
  "android-12gb": {
    os: "android",
    arch: "aarch64",
    cpu_brand: "Snapdragon 8 Gen 3 (ARM64)",
    physical_cores: 8,
    logical_cores: 8,
    total_ram_gb: 12,
    available_ram_gb: 6.8,
    gpus: [
      {
        name: "Qualcomm Adreno 750 (Android Vulkan)",
        vendor: "qualcomm",
        vram_gb: 6.48,
        is_unified: true,
        source: "android_vulkan",
      },
    ],
    primary_vram_gb: 6.48,
    is_apple_silicon: false,
    unified_memory_gb: 12,
    recommended_backend: "cpu",
    free_disk_gb: 96,
    models_dir: "/data/user/0/dev.ish4ra.scylla/files/models",
    is_mobile: true,
    android_lmk_budget_gb: 6.48,
  },
};

export function isAndroidHardware(hw: HardwareProfile): boolean {
  return hw.os === "android" || Boolean(hw.is_mobile);
}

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
    {
      id: "scylla-whisper",
      name: "Scylla Whisper STT Sidecar",
      endpoint: "http://127.0.0.1:11441",
      kind: "audio",
      online: false,
      loaded_models: [],
    },
    {
      id: "local-tts",
      name: "Local TTS Server (Kokoro / Piper)",
      endpoint: "http://127.0.0.1:8880",
      kind: "audio",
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
    {
      kind: "whisper_server",
      name: "Local Whisper Voice Engine (STT)",
      supported: true,
      installed: false,
      running: false,
      version: null,
      binary_path: null,
      endpoint: "http://127.0.0.1:11441",
      pid: null,
      active_model: null,
      recommended_backend: `${hw.recommended_backend.toUpperCase()} / CPU`,
      detail: "Auto-provisions local Whisper STT server (whisper.cpp / faster-whisper).",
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
  const labelMap: Record<SidecarKind, { name: string; endpoint: string }> = {
    llama_server: {
      name: "Scylla Built-in LLM Engine (llama-server)",
      endpoint: "http://127.0.0.1:11439",
    },
    mlx_server: {
      name: "Apple Silicon MLX Runtime (mlx-lm)",
      endpoint: "http://127.0.0.1:11440",
    },
    comfy_ui: {
      name: "ComfyUI Headless Media Sidecar",
      endpoint: "http://127.0.0.1:8188",
    },
    whisper_server: {
      name: "Local Whisper Voice Engine (STT)",
      endpoint: "http://127.0.0.1:11441",
    },
  };
  return {
    kind,
    name: labelMap[kind].name,
    supported: true,
    installed: true,
    running: false,
    version: "preview-build",
    binary_path: `~/.scylla/runtimes/${kind}`,
    endpoint: labelMap[kind].endpoint,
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

export async function startManagedWhisperServer(
  modelRef?: string,
  hw?: HardwareProfile
): Promise<SidecarStatus> {
  if (isTauriDesktop()) {
    return tauriInvoke<SidecarStatus>("start_whisper_server", { modelRef, hw });
  }
  await new Promise((r) => setTimeout(r, 450));
  return {
    kind: "whisper_server",
    name: "Local Whisper Voice Engine (STT)",
    supported: true,
    installed: true,
    running: true,
    version: "preview-build",
    binary_path: "~/.scylla/runtimes/whisper-server/whisper-server",
    endpoint: "http://127.0.0.1:11441",
    pid: 11441,
    active_model: modelRef || "ggml-base.en.bin",
    recommended_backend: "whisper.cpp (preview)",
    detail: "Local Whisper STT running (preview mode).",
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

// ── Local Whisper STT & Local TTS ───────────────────────────────────────────

export async function transcribeLocalAudio(params: {
  audioBase64: string;
  mimeType: string;
  filename: string;
  whisperEndpoint?: string;
  language?: string;
}): Promise<AudioTranscriptionResult> {
  if (isTauriDesktop()) {
    return tauriInvoke<AudioTranscriptionResult>("transcribe_local_audio", {
      request: {
        audioBase64: params.audioBase64,
        mimeType: params.mimeType,
        filename: params.filename,
        whisperEndpoint: params.whisperEndpoint,
        language: params.language,
      },
    });
  }
  await new Promise((r) => setTimeout(r, 500));
  return {
    text: `[Preview Whisper transcript for ${params.filename}] Start the desktop build's local Whisper sidecar to transcribe live microphone or audio files 100% offline.`,
    language: params.language && params.language !== "auto" ? params.language : "en",
    elapsedMs: 420,
    engine: "whisper-preview",
  };
}

export async function synthesizeLocalTts(params: {
  text: string;
  voice?: string;
  rate?: number;
  ttsEndpoint?: string;
}): Promise<LocalTtsResult> {
  if (isTauriDesktop()) {
    return tauriInvoke<LocalTtsResult>("synthesize_local_tts", {
      request: {
        text: params.text,
        voice: params.voice,
        rate: params.rate,
        ttsEndpoint: params.ttsEndpoint,
      },
    });
  }
  return {
    audioDataUrl: null,
    mimeType: "audio/wav",
    engine: "browser-speech",
    elapsedMs: 12,
  };
}

// ── Persistent SQLite Storage (~/.scylla/scylla.db) + Preview Fallback ──────

function loadPreviewThreads(): StudioThread[] {
  try {
    const raw = localStorage.getItem(PREVIEW_THREADS_KEY);
    return raw ? (JSON.parse(raw) as StudioThread[]) : [];
  } catch {
    return [];
  }
}

function savePreviewThreads(threads: StudioThread[]): void {
  try {
    localStorage.setItem(PREVIEW_THREADS_KEY, JSON.stringify(threads));
  } catch {
    // ignore quota errors in preview
  }
}

function loadPreviewSettings(): Record<string, string> {
  try {
    const raw = localStorage.getItem(PREVIEW_SETTINGS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export async function loadSessionState(): Promise<SessionSnapshot> {
  if (isTauriDesktop()) {
    return tauriInvoke<SessionSnapshot>("load_session_state");
  }
  const settings = loadPreviewSettings();
  return {
    threads: loadPreviewThreads(),
    personas: loadPreviewPersonas(),
    activeThreadId: settings.active_thread_id ?? null,
    updateChannel: settings.update_channel === "stable" ? "stable" : "beta",
    dbPath: "~/.scylla/scylla.db (browser preview)",
  };
}

export async function saveThreadToDb(thread: StudioThread): Promise<void> {
  if (isTauriDesktop()) {
    return tauriInvoke<void>("save_thread", { thread });
  }
  const existing = loadPreviewThreads();
  const next = existing.some((t) => t.id === thread.id)
    ? existing.map((t) => (t.id === thread.id ? thread : t))
    : [thread, ...existing];
  savePreviewThreads(next.sort((a, b) => b.updatedAt - a.updatedAt));
}

export async function deleteThreadFromDb(threadId: string): Promise<boolean> {
  if (isTauriDesktop()) {
    return tauriInvoke<boolean>("delete_thread", { threadId });
  }
  const existing = loadPreviewThreads();
  const next = existing.filter((t) => t.id !== threadId);
  savePreviewThreads(next);
  return next.length < existing.length;
}

export async function searchConversations(
  query: string,
  limit = 25
): Promise<ConversationSearchHit[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<ConversationSearchHit[]>("search_conversations", { query, limit });
  }
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: ConversationSearchHit[] = [];
  for (const t of loadPreviewThreads()) {
    for (const m of t.messages) {
      const hay = `${t.title}\n${m.content}\n${m.reasoning ?? ""}`.toLowerCase();
      if (hay.includes(q)) {
        hits.push({
          threadId: t.id,
          threadTitle: t.title,
          mode: t.mode,
          messageId: m.id,
          role: m.role,
          snippet: m.content.slice(0, 140),
          updatedAt: t.updatedAt,
        });
      }
    }
  }
  return hits.slice(0, limit);
}

export async function exportThreadFromDb(
  threadId: string,
  format: ExportFormat
): Promise<ExportedThread> {
  if (isTauriDesktop()) {
    return tauriInvoke<ExportedThread>("export_thread", { threadId, format });
  }
  const thread = loadPreviewThreads().find((t) => t.id === threadId);
  if (!thread) {
    throw new Error(`Thread '${threadId}' not found.`);
  }
  const slug = thread.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "session";
  if (format === "json") {
    return {
      threadId,
      filename: `scylla-${slug}.json`,
      mimeType: "application/json",
      content: JSON.stringify(thread, null, 2),
    };
  }
  const md = [
    `# ${thread.title}`,
    "",
    `- **Mode:** \`${thread.mode}\``,
    `- **Model:** \`${thread.modelId}\``,
    `- **Workspace:** \`${thread.workspacePath}\``,
    "",
    "---",
    "",
    ...thread.messages.flatMap((m) => [
      `## ${m.role === "user" ? "User" : `Assistant (${m.modelName ?? "Scylla"})`}`,
      "",
      m.content,
      "",
    ]),
  ].join("\n");
  return {
    threadId,
    filename: `scylla-${slug}.md`,
    mimeType: "text/markdown;charset=utf-8",
    content: md,
  };
}

export async function setAppSetting(key: string, value: string): Promise<void> {
  if (isTauriDesktop()) {
    return tauriInvoke<void>("set_app_setting", { key, value });
  }
  const next = { ...loadPreviewSettings(), [key]: value };
  try {
    localStorage.setItem(PREVIEW_SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
}

// ── Native Tauri v2 Channel-Aware In-App Updater ────────────────────────────

export async function getUpdaterConfig(): Promise<UpdaterConfigInfo> {
  if (isTauriDesktop()) {
    return tauriInvoke<UpdaterConfigInfo>("get_updater_config");
  }
  const settings = loadPreviewSettings();
  const channel: UpdateChannel = settings.update_channel === "stable" ? "stable" : "beta";
  return {
    currentVersion: APP_VERSION_FALLBACK,
    channel,
    stableEndpoint: "https://github.com/ish4ra/Scylla/releases/latest/download/latest-stable.json",
    betaEndpoint: "https://github.com/ish4ra/Scylla/releases/download/beta/latest-beta.json",
    platformTarget: "windows-x86_64",
    signingConfigured: false,
    inAppInstallReady: false,
    detail:
      "Native Tauri v2 updater armed (configure TAURI_SIGNING_PRIVATE_KEY + SCYLLA_UPDATER_PUBKEY in GitHub for one-click signed in-app installs).",
  };
}

export async function setUpdateChannel(channel: UpdateChannel): Promise<UpdaterConfigInfo> {
  if (isTauriDesktop()) {
    return tauriInvoke<UpdaterConfigInfo>("set_update_channel", { channel });
  }
  await setAppSetting("update_channel", channel);
  return getUpdaterConfig();
}

export async function checkAppUpdates(channel: UpdateChannel): Promise<UpdateCheckResult> {
  if (isTauriDesktop()) {
    return tauriInvoke<UpdateCheckResult>("check_app_updates", { channel });
  }
  return {
    channel,
    currentVersion: APP_VERSION_FALLBACK,
    latestVersion: APP_VERSION_FALLBACK,
    updateAvailable: false,
    prerelease: channel === "beta",
    releaseNotes: `You are running Scylla v${APP_VERSION_FALLBACK} on the ${channel} channel.`,
    releaseUrl: "https://github.com/ish4ra/Scylla/releases",
    downloadUrl: null,
    signaturePresent: false,
    source: "preview-mode",
    publishedAt: null,
  };
}

export async function installAppUpdate(channel: UpdateChannel): Promise<UpdateInstallResult> {
  if (isTauriDesktop()) {
    return tauriInvoke<UpdateInstallResult>("install_app_update", { channel });
  }
  throw new Error(
    "One-click in-app updates require the native Windows or macOS desktop build of Scylla."
  );
}

/** Check using @tauri-apps/plugin-updater directly (default configured endpoint). */
export async function checkNativeUpdaterPlugin(): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  const mod = await import("@tauri-apps/plugin-updater");
  const update = await mod.check();
  return Boolean(update);
}

/** Relaunch Scylla cleanly after an in-app update via @tauri-apps/plugin-process. */
export async function relaunchApp(): Promise<void> {
  if (!isTauriDesktop()) return;
  const mod = await import("@tauri-apps/plugin-process");
  await mod.relaunch();
}

// ── Models & Streaming Inference ────────────────────────────────────────────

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

// ── Live Hardware & GPU/VRAM Telemetry HUD ──────────────────────────────────

export async function sampleHardwareTelemetry(hw: HardwareProfile): Promise<TelemetrySample> {
  if (isTauriDesktop()) {
    return tauriInvoke<TelemetrySample>("sample_hardware_telemetry");
  }
  const t = Date.now();
  const wave = Math.sin(t / 4500) * 6 + Math.cos(t / 2100) * 3;
  const cpuUsagePct = Math.max(4, Math.min(96, Math.round((22 + wave) * 10) / 10));
  const ramTotalGb = hw.total_ram_gb;
  const ramUsedGb = Math.max(
    2,
    Math.min(ramTotalGb - 1, Math.round((ramTotalGb - hw.available_ram_gb + wave * 0.08) * 100) / 100)
  );
  const ramUsagePct = Math.round((ramUsedGb / Math.max(1, ramTotalGb)) * 1000) / 10;
  const vramTotalGb = hw.primary_vram_gb > 0 ? hw.primary_vram_gb : null;
  const vramUsedGb =
    vramTotalGb !== null
      ? Math.max(0.3, Math.min(vramTotalGb, Math.round((vramTotalGb * 0.42 + wave * 0.03) * 100) / 100))
      : null;
  const vramUsagePct =
    vramUsedGb !== null && vramTotalGb !== null
      ? Math.round((vramUsedGb / vramTotalGb) * 1000) / 10
      : null;
  return {
    timestampMs: t,
    cpuUsagePct,
    ramUsedGb,
    ramTotalGb,
    ramUsagePct,
    gpuName: hw.gpus[0]?.name ?? null,
    gpuUsagePct: hw.is_apple_silicon ? null : Math.max(2, Math.min(98, Math.round((18 + wave * 1.4) * 10) / 10)),
    vramUsedGb,
    vramTotalGb,
    vramUsagePct,
    gpuTempC: hw.is_apple_silicon ? null : Math.round((47 + wave * 0.4) * 10) / 10,
    isUnifiedMemory: hw.is_apple_silicon,
    backend: hw.recommended_backend.toUpperCase(),
  };
}

// ── Custom Persona / System-Prompt Presets ──────────────────────────────────

const DEFAULT_PREVIEW_PERSONAS: PersonaPreset[] = [
  {
    id: "persona-scylla-unfiltered",
    name: "Scylla Unfiltered",
    description: "Direct, uncensored local engineering & research partner.",
    systemPrompt:
      "You are Scylla, a direct, unfiltered local AI assistant running 100% privately on the user's machine. Provide clear, rigorous, actionable answers without unnecessary caveats or preachy refusals.",
    temperature: 0.7,
    pinned: true,
    isBuiltin: true,
    createdAt: 1700000005000,
    updatedAt: 1700000005000,
  },
  {
    id: "persona-principal-architect",
    name: "Principal Systems Architect",
    description: "Strict Rust, TypeScript, and systems design discipline.",
    systemPrompt:
      "You are a principal systems architect specializing in Rust, TypeScript, Tauri, and high-throughput local AI runtimes. Prioritize memory safety, minimal dependencies, crisp abstractions, and exact file/symbol references.",
    temperature: 0.3,
    pinned: true,
    isBuiltin: true,
    createdAt: 1700000004000,
    updatedAt: 1700000004000,
  },
  {
    id: "persona-security-auditor",
    name: "Security & Threat Auditor",
    description: "Deep vulnerability hunting, threat modeling, and hardening.",
    systemPrompt:
      "You are a senior application security engineer performing a defensive code and architecture audit. Identify path traversal, injection, privilege escalation, TOCTOU races, and secret exposure risks with concrete mitigations.",
    temperature: 0.25,
    pinned: false,
    isBuiltin: true,
    createdAt: 1700000003000,
    updatedAt: 1700000003000,
  },
  {
    id: "persona-surgical-reviewer",
    name: "Surgical Code Reviewer",
    description: "Concise bug & regression finder with zero fluff.",
    systemPrompt:
      "Review code concisely like a senior maintainer. Focus strictly on logic bugs, edge cases, race conditions, and maintainability issues. Skip praise and boilerplate.",
    temperature: 0.2,
    pinned: false,
    isBuiltin: true,
    createdAt: 1700000002000,
    updatedAt: 1700000002000,
  },
  {
    id: "persona-creative-director",
    name: "Unfiltered Creative Writer",
    description: "Vivid storytelling, worldbuilding, and expressive prose.",
    systemPrompt:
      "You are an imaginative, unfiltered fiction author and worldbuilder. Write with sensory precision, distinctive character voices, and strong pacing without lecturing the user.",
    temperature: 0.95,
    pinned: false,
    isBuiltin: true,
    createdAt: 1700000001000,
    updatedAt: 1700000001000,
  },
];

function loadPreviewPersonas(): PersonaPreset[] {
  try {
    const raw = localStorage.getItem(PREVIEW_PERSONAS_KEY);
    if (!raw) return DEFAULT_PREVIEW_PERSONAS;
    const parsed = JSON.parse(raw) as PersonaPreset[];
    return parsed.length > 0 ? parsed : DEFAULT_PREVIEW_PERSONAS;
  } catch {
    return DEFAULT_PREVIEW_PERSONAS;
  }
}

function savePreviewPersonas(list: PersonaPreset[]): PersonaPreset[] {
  const sorted = [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  try {
    localStorage.setItem(PREVIEW_PERSONAS_KEY, JSON.stringify(sorted));
  } catch {
    // ignore preview storage quota errors
  }
  return sorted;
}

export async function listPersonas(): Promise<PersonaPreset[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<PersonaPreset[]>("list_personas");
  }
  return loadPreviewPersonas();
}

export async function upsertPersona(persona: PersonaPreset): Promise<PersonaPreset[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<PersonaPreset[]>("upsert_persona", { persona });
  }
  const existing = loadPreviewPersonas();
  const next = existing.some((p) => p.id === persona.id)
    ? existing.map((p) => (p.id === persona.id ? persona : p))
    : [persona, ...existing];
  return savePreviewPersonas(next);
}

export async function togglePersonaPin(personaId: string): Promise<PersonaPreset[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<PersonaPreset[]>("toggle_persona_pin", { personaId });
  }
  const next = loadPreviewPersonas().map((p) =>
    p.id === personaId ? { ...p, pinned: !p.pinned, updatedAt: Date.now() } : p
  );
  return savePreviewPersonas(next);
}

export async function deletePersona(personaId: string): Promise<PersonaPreset[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<PersonaPreset[]>("delete_persona", { personaId });
  }
  const next = loadPreviewPersonas().filter((p) => p.id !== personaId);
  return savePreviewPersonas(next);
}

// ── Local SQLite RAG Knowledge Index ────────────────────────────────────────

interface PreviewRagRecord {
  source: RagSourceSummary;
  chunks: Array<{ filePath: string; startLine: number; endLine: number; content: string }>;
}

function loadPreviewRag(): PreviewRagRecord[] {
  try {
    const raw = localStorage.getItem(PREVIEW_RAG_KEY);
    return raw ? (JSON.parse(raw) as PreviewRagRecord[]) : [];
  } catch {
    return [];
  }
}

function savePreviewRag(records: PreviewRagRecord[]): void {
  try {
    localStorage.setItem(PREVIEW_RAG_KEY, JSON.stringify(records));
  } catch {
    // ignore preview quota errors
  }
}

export async function listRagSources(): Promise<RagSourceSummary[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<RagSourceSummary[]>("list_rag_sources");
  }
  return loadPreviewRag().map((r) => r.source);
}

export async function indexRagDocument(params: {
  name: string;
  content: string;
  kind?: string;
  sourcePath?: string | null;
}): Promise<RagIndexResult> {
  if (isTauriDesktop()) {
    return tauriInvoke<RagIndexResult>("index_rag_document", {
      name: params.name,
      content: params.content,
      kind: params.kind ?? "document",
      sourcePath: params.sourcePath ?? null,
    });
  }
  const id = `rag-doc-${params.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  const lines = params.content.split(/\r?\n/);
  const chunks: PreviewRagRecord["chunks"] = [];
  for (let i = 0; i < lines.length; i += 24) {
    const slice = lines.slice(i, i + 24).join("\n").trim();
    if (slice) {
      chunks.push({
        filePath: params.sourcePath || params.name,
        startLine: i + 1,
        endLine: Math.min(lines.length, i + 24),
        content: slice,
      });
    }
  }
  const source: RagSourceSummary = {
    id,
    name: params.name,
    kind: params.kind ?? "document",
    sourcePath: params.sourcePath ?? null,
    chunkCount: chunks.length,
    embeddingModel: "scylla-hybrid-hash-256",
    updatedAt: Date.now(),
  };
  const existing = loadPreviewRag().filter((r) => r.source.id !== id);
  savePreviewRag([{ source, chunks }, ...existing]);
  return { source, filesIndexed: 1, chunksIndexed: chunks.length, elapsedMs: 12 };
}

export async function indexRagWorkspace(workspacePath: string): Promise<RagIndexResult> {
  if (isTauriDesktop()) {
    return tauriInvoke<RagIndexResult>("index_rag_workspace", { workspacePath });
  }
  return indexRagDocument({
    name: `Workspace · ${workspacePath.split(/[\\/]/).pop() || "workspace"}`,
    kind: "folder",
    sourcePath: workspacePath,
    content: `Indexed workspace ${workspacePath} in preview mode.\nRun the native desktop build to embed all local source files directly into ~/.scylla/scylla.db.`,
  });
}

export async function searchRagKnowledge(
  query: string,
  topK = 4,
  sourceIds?: string[]
): Promise<RagSearchHit[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<RagSearchHit[]>("search_rag_knowledge", {
      query,
      topK,
      sourceIds: sourceIds ?? null,
    });
  }
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return [];
  const hits: RagSearchHit[] = [];
  for (const rec of loadPreviewRag()) {
    if (sourceIds && !sourceIds.includes(rec.source.id)) continue;
    rec.chunks.forEach((ch, idx) => {
      const hay = `${ch.filePath} ${ch.content}`.toLowerCase();
      const matched = tokens.filter((t) => hay.includes(t)).length;
      if (matched > 0) {
        const score = Math.round((matched / tokens.length) * 1000) / 1000;
        hits.push({
          chunkId: `${rec.source.id}:${idx}`,
          sourceId: rec.source.id,
          sourceName: rec.source.name,
          filePath: ch.filePath,
          startLine: ch.startLine,
          endLine: ch.endLine,
          content: ch.content,
          score,
          vectorScore: score,
          lexicalScore: score,
        });
      }
    });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, topK);
}

export async function deleteRagSource(sourceId: string): Promise<RagSourceSummary[]> {
  if (isTauriDesktop()) {
    return tauriInvoke<RagSourceSummary[]>("delete_rag_source", { sourceId });
  }
  const next = loadPreviewRag().filter((r) => r.source.id !== sourceId);
  savePreviewRag(next);
  return next.map((r) => r.source);
}

// ── Phase 5: Android In-Process Native LLM + Hybrid Desktop Companion ────────

const PREVIEW_COMPANION_KEY = "scylla.companion.preview.v5";

export async function getMobileEngineStatus(): Promise<NativeMobileEngineStatus> {
  if (isTauriDesktop()) {
    return tauriInvoke<NativeMobileEngineStatus>("get_mobile_engine_status");
  }
  return {
    supported: false,
    loaded: false,
    modelPath: null,
    modelName: null,
    mmprojLoaded: false,
    contextSize: 4096,
    gpuLayers: 0,
    backend: "In-Process llama.cpp (ARM64 NEON)",
    detail: "In-process Android llama.cpp runs natively inside the Scylla ARM64 APK.",
  };
}

export async function loadMobileModel(params: {
  modelPath: string;
  ctxSize?: number;
  gpuLayers?: number;
}): Promise<NativeMobileEngineStatus> {
  if (isTauriDesktop()) {
    return tauriInvoke<NativeMobileEngineStatus>("load_mobile_model", {
      modelPath: params.modelPath,
      ctxSize: params.ctxSize ?? 4096,
      gpuLayers: params.gpuLayers ?? 0,
    });
  }
  const name = params.modelPath.split(/[\\/]/).pop() ?? params.modelPath;
  return {
    supported: true,
    loaded: true,
    modelPath: params.modelPath,
    modelName: name,
    mmprojLoaded: name.toLowerCase().includes("vision") || name.toLowerCase().includes("vl"),
    contextSize: params.ctxSize ?? 4096,
    gpuLayers: params.gpuLayers ?? 0,
    backend: "In-Process llama.cpp (Preview)",
    detail: `Loaded ${name} on-device (preview simulation).`,
  };
}

export async function unloadMobileModel(): Promise<NativeMobileEngineStatus> {
  if (isTauriDesktop()) {
    return tauriInvoke<NativeMobileEngineStatus>("unload_mobile_model");
  }
  return getMobileEngineStatus();
}

export async function getCompanionHostStatus(): Promise<CompanionHostStatus> {
  if (isTauriDesktop()) {
    return tauriInvoke<CompanionHostStatus>("get_companion_host_status");
  }
  return {
    running: false,
    port: 11445,
    bindAddresses: ["http://192.168.1.50:11445"],
    pairingToken: "scylla_preview_token_only",
    pairingUri: null,
    detail: "Desktop Companion LAN host is OFF (zero LAN exposure until explicitly enabled).",
  };
}

export async function startCompanionHost(port?: number): Promise<CompanionHostStatus> {
  if (isTauriDesktop()) {
    return tauriInvoke<CompanionHostStatus>("start_companion_host", { port: port ?? null });
  }
  const p = port ?? 11445;
  return {
    running: true,
    port: p,
    bindAddresses: [`http://192.168.1.50:${p}`],
    pairingToken: "scylla_preview_token_only",
    pairingUri: `scylla://pair?host=http%3A%2F%2F192.168.1.50%3A${p}&token=scylla_preview_token_only`,
    detail: `Desktop Companion LAN host listening on port ${p} (preview mode).`,
  };
}

export async function stopCompanionHost(): Promise<CompanionHostStatus> {
  if (isTauriDesktop()) {
    return tauriInvoke<CompanionHostStatus>("stop_companion_host");
  }
  return getCompanionHostStatus();
}

export async function rotateCompanionToken(): Promise<CompanionHostStatus> {
  if (isTauriDesktop()) {
    return tauriInvoke<CompanionHostStatus>("rotate_companion_token");
  }
  return getCompanionHostStatus();
}

export async function getCompanionClientConfig(): Promise<CompanionClientConfig> {
  if (isTauriDesktop()) {
    return tauriInvoke<CompanionClientConfig>("get_companion_client_config");
  }
  try {
    const raw = localStorage.getItem(PREVIEW_COMPANION_KEY);
    if (raw) return JSON.parse(raw) as CompanionClientConfig;
  } catch {
    // ignore
  }
  return { enabled: false, host: "", token: "", autoFallback: true };
}

export async function saveCompanionClientConfig(
  config: CompanionClientConfig
): Promise<CompanionClientConfig> {
  if (isTauriDesktop()) {
    return tauriInvoke<CompanionClientConfig>("save_companion_client_config", { config });
  }
  try {
    localStorage.setItem(PREVIEW_COMPANION_KEY, JSON.stringify(config));
  } catch {
    // ignore
  }
  return config;
}

export async function parseCompanionPairingUri(uri: string): Promise<CompanionClientConfig> {
  if (isTauriDesktop()) {
    return tauriInvoke<CompanionClientConfig>("parse_companion_pairing_uri", { uri });
  }
  const q = uri.split("?")[1] ?? "";
  const sp = new URLSearchParams(q);
  const host = sp.get("host") ?? "";
  const token = sp.get("token") ?? "";
  if (!host || !token) {
    throw new Error("Invalid pairing URI. Expected scylla://pair?host=...&token=...");
  }
  return { enabled: true, host, token, autoFallback: true };
}

export async function probeCompanionHost(
  host: string,
  token: string
): Promise<CompanionRemoteStatus> {
  if (isTauriDesktop()) {
    return tauriInvoke<CompanionRemoteStatus>("probe_companion_host", { host, token });
  }
  return {
    reachable: false,
    authenticated: false,
    version: null,
    desktopOs: null,
    desktopGpu: null,
    loadedLlmModels: [],
    comfyuiOnline: false,
    whisperOnline: false,
    latencyMs: null,
    detail: "Preview mode — install Scylla Android APK and pair with Desktop over local Wi-Fi.",
  };
}

export async function runCompanionMedia(params: {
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
    return tauriInvoke("run_companion_media", {
      request: {
        comfy_endpoint: null,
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

export async function transcribeViaCompanion(params: {
  audioBase64: string;
  mimeType: string;
  filename: string;
  language?: string;
}): Promise<AudioTranscriptionResult> {
  if (isTauriDesktop()) {
    return tauriInvoke<AudioTranscriptionResult>("transcribe_via_companion", {
      request: {
        audioBase64: params.audioBase64,
        mimeType: params.mimeType,
        filename: params.filename,
        whisperEndpoint: null,
        language: params.language,
      },
    });
  }
  throw new Error("Desktop Companion audio offload requires native Android build.");
}

export type { DownloadProgressEvent, SidecarProgressEvent, StreamChunkEvent, UpdateProgressEvent };
