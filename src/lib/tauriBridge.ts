import type {
  DetectedRuntime,
  HardwareProfile,
  LocalModelFile,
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
      name: "Scylla Built-in Engine (llama.cpp)",
      endpoint: "http://127.0.0.1:11439",
      kind: "llm",
      online: true,
      loaded_models: ["Hermes-3-Llama-3.1-8B.Q4_K_M.gguf"],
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
): Promise<{ filename: string; saved_path: string; bytes_written: number }> {
  if (isTauriDesktop()) {
    return tauriInvoke("download_hf_model", { url, filename });
  }
  // Browser preview mock download
  await new Promise((r) => setTimeout(r, 900));
  return {
    filename,
    saved_path: `~/.scylla/models/${filename}`,
    bytes_written: 1_073_741_824,
  };
}

export async function runLocalChatCompletion(params: {
  endpoint: string;
  model: string;
  messages: Array<{ role: string; content: string }>;
  temperature?: number;
}): Promise<{
  content: string;
  reasoning?: string;
  model: string;
  tokens_per_sec?: number;
  elapsed_ms: number;
}> {
  if (isTauriDesktop()) {
    return tauriInvoke("run_chat_completion", {
      request: {
        endpoint: params.endpoint,
        model: params.model,
        messages: params.messages,
        temperature: params.temperature ?? 0.7,
        max_tokens: 2048,
      },
    });
  }
  throw new Error("LOCAL_ENGINE_PREVIEW_MODE");
}
