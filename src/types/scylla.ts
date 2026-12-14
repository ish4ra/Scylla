export type GpuVendor = "nvidia" | "amd" | "apple" | "intel" | "unknown";
export type ComputeBackend = "metal_mlx" | "cuda" | "rocm" | "vulkan" | "cpu";
export type ModelCategory =
  | "chat"
  | "coding"
  | "agentic"
  | "vision"
  | "image"
  | "video"
  | "audio";
export type EligibilityTier = "smooth" | "shape" | "too_heavy";
export type ExecutionMode =
  | "full_gpu"
  | "unified_memory"
  | "hybrid_offload"
  | "cpu_only"
  | "insufficient";

export interface DetectedGpu {
  name: string;
  vendor: GpuVendor;
  vram_gb: number;
  is_unified: boolean;
  source: string;
}

export interface HardwareProfile {
  os: string;
  arch: string;
  cpu_brand: string;
  physical_cores: number;
  logical_cores: number;
  total_ram_gb: number;
  available_ram_gb: number;
  gpus: DetectedGpu[];
  primary_vram_gb: number;
  is_apple_silicon: boolean;
  unified_memory_gb: number | null;
  recommended_backend: ComputeBackend;
  free_disk_gb: number;
  models_dir: string;
}

export interface EligibilityResult {
  tier: EligibilityTier;
  execution_mode: ExecutionMode;
  required_memory_gb: number;
  estimated_speed_label: string;
  estimated_tps: number | null;
  recommended_gpu_layers: number;
  recommended_quant: string;
  summary: string;
}

export interface CatalogModel {
  id: string;
  name: string;
  provider: string;
  hfRepo: string;
  filename: string;
  downloadUrl: string;
  category: ModelCategory;
  secondaryCategories?: ModelCategory[];
  uncensored: boolean;
  abliteratedMethod?: string;
  sizeGb: number;
  paramsB?: number;
  quant: string;
  contextLength?: number;
  minVramGb?: number;
  comfortVramGb?: number;
  supportsTools: boolean;
  supportsThinking?: boolean;
  description: string;
  tags: string[];
  source: "curated" | "huggingface";
  downloads?: number;
  likes?: number;
}

export interface DetectedRuntime {
  id: string;
  name: string;
  endpoint: string;
  kind: "llm" | "media";
  online: boolean;
  loaded_models: string[];
}

export interface LocalModelFile {
  filename: string;
  path: string;
  size_gb: number;
  format: string;
}

export interface AgentActionStep {
  id: string;
  tool: "read_file" | "write_file" | "list_dir" | "run_shell" | "generate_media";
  title: string;
  target: string;
  status: "pending_approval" | "running" | "completed" | "rejected";
  diffPreview?: string;
  output?: string;
}

export interface StudioMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  reasoning?: string;
  modelName?: string;
  tokensPerSec?: number;
  elapsedMs?: number;
  createdAt: number;
  agentSteps?: AgentActionStep[];
  mediaPreview?: {
    kind: "image" | "video";
    prompt: string;
    aspect: string;
    steps: number;
    seed: number;
    status: "queued" | "rendering" | "ready";
    dataUrl?: string;
  };
}

export interface StudioThread {
  id: string;
  title: string;
  mode: "chat" | "coding" | "agentic" | "image" | "video";
  modelId: string;
  uncensoredMode: boolean;
  workspacePath: string;
  messages: StudioMessage[];
  updatedAt: number;
}

export type ThemePresetId = "stealth" | "scylla-violet" | "obsidian-cyan";
export type DensityMode = "comfortable" | "compact";

export interface ThemeConfig {
  preset: ThemePresetId;
  customAccent: string | null;
  density: DensityMode;
  showInspector: boolean;
  enableGlow: boolean;
}
