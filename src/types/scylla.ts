export type GpuVendor = "nvidia" | "amd" | "apple" | "intel" | "qualcomm" | "arm" | "unknown";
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
  is_mobile?: boolean;
  android_lmk_budget_gb?: number | null;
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
  mmprojFilename?: string;
  mmprojDownloadUrl?: string;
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
  mobileRecommended?: boolean;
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
  kind: "llm" | "media" | "audio";
  online: boolean;
  loaded_models: string[];
}

export type SidecarKind = "llama_server" | "mlx_server" | "comfy_ui" | "whisper_server";

export interface SidecarStatus {
  kind: SidecarKind;
  name: string;
  supported: boolean;
  installed: boolean;
  running: boolean;
  version: string | null;
  binary_path: string | null;
  endpoint: string;
  pid: number | null;
  active_model: string | null;
  recommended_backend: string;
  detail: string;
}

export interface SidecarProgressEvent {
  kind: SidecarKind;
  stage: string;
  percent: number | null;
  detail: string;
}

export interface DownloadProgressEvent {
  filename: string;
  downloaded: number;
  total: number | null;
}

export interface LocalModelFile {
  filename: string;
  path: string;
  size_gb: number;
  format: string;
}

export interface OpenAiToolFunction {
  name: string;
  arguments: string;
}

export interface OpenAiToolCall {
  id: string;
  type: "function";
  function: OpenAiToolFunction;
}

export interface ImageAttachment {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  sizeBytes: number;
}

export type ChatMessageContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "auto" | "low" | "high" } };

export type ChatMessageContent = string | ChatMessageContentPart[];

export interface ChatMessagePayload {
  role: "system" | "user" | "assistant" | "tool";
  content: ChatMessageContent;
  tool_call_id?: string;
  name?: string;
  tool_calls?: OpenAiToolCall[];
}

export interface StreamChunkEvent {
  request_id: string;
  kind: "token" | "reasoning" | "done" | "error";
  delta: string;
  tokens_per_sec: number | null;
  elapsed_ms: number;
  tool_calls: OpenAiToolCall[];
}

export interface WorkspaceEntry {
  path: string;
  is_dir: boolean;
  size_bytes: number;
}

export interface SearchMatch {
  path: string;
  line_number: number;
  line_text: string;
}

export interface FileDiffPreview {
  path: string;
  is_new_file: boolean;
  unified_diff: string;
  additions: number;
  deletions: number;
}

export interface ShellRunResult {
  exit_code: number;
  stdout: string;
  stderr: string;
  timed_out: boolean;
}

export type McpTransport = "stdio" | "http";

export interface McpServerConfig {
  id: string;
  name: string;
  transport: McpTransport;
  command?: string | null;
  args: string[];
  env: Record<string, string>;
  url?: string | null;
  enabled: boolean;
}

export interface McpToolInfo {
  server_id: string;
  server_name: string;
  name: string;
  qualified_name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface McpToolCallResult {
  server_id: string;
  tool_name: string;
  is_error: boolean;
  content: string;
}

export interface AgentActionStep {
  id: string;
  toolCallId?: string;
  tool:
    | "read_file"
    | "write_file"
    | "list_dir"
    | "search_files"
    | "run_shell"
    | "mcp_tool"
    | "generate_media";
  title: string;
  target: string;
  status: "pending_approval" | "running" | "completed" | "rejected" | "error";
  diffPreview?: string;
  output?: string;
  rawArgs?: Record<string, unknown>;
  mcpServerId?: string;
  mcpToolName?: string;
}

export interface RagCitation {
  filePath: string;
  startLine: number;
  endLine: number;
  score: number;
  sourceName: string;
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
  streaming?: boolean;
  requestId?: string;
  agentSteps?: AgentActionStep[];
  attachments?: ImageAttachment[];
  ragCitations?: RagCitation[];
  audioMeta?: {
    engine?: string;
    language?: string | null;
    elapsedMs?: number;
  };
  mediaPreview?: {
    kind: "image" | "video";
    prompt: string;
    aspect: string;
    steps: number;
    seed: number;
    status: "queued" | "rendering" | "ready" | "error";
    dataUrl?: string;
    errorText?: string;
  };
}

export interface PersonaPreset {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  temperature: number;
  pinned: boolean;
  isBuiltin: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface RagSourceSummary {
  id: string;
  name: string;
  kind: string;
  sourcePath: string | null;
  chunkCount: number;
  embeddingModel: string;
  updatedAt: number;
}

export interface RagSearchHit {
  chunkId: string;
  sourceId: string;
  sourceName: string;
  filePath: string;
  startLine: number;
  endLine: number;
  content: string;
  score: number;
  vectorScore: number;
  lexicalScore: number;
}

export interface RagIndexResult {
  source: RagSourceSummary;
  filesIndexed: number;
  chunksIndexed: number;
  elapsedMs: number;
}

export interface TelemetrySample {
  timestampMs: number;
  cpuUsagePct: number;
  ramUsedGb: number;
  ramTotalGb: number;
  ramUsagePct: number;
  gpuName: string | null;
  gpuUsagePct: number | null;
  vramUsedGb: number | null;
  vramTotalGb: number | null;
  vramUsagePct: number | null;
  gpuTempC: number | null;
  isUnifiedMemory: boolean;
  backend: string;
}

export interface StudioThread {
  id: string;
  title: string;
  mode: "chat" | "coding" | "agentic" | "image" | "video";
  modelId: string;
  uncensoredMode: boolean;
  workspacePath: string;
  personaId?: string | null;
  ragEnabled?: boolean;
  messages: StudioMessage[];
  updatedAt: number;
  createdAt?: number;
}

export interface ConversationSearchHit {
  threadId: string;
  threadTitle: string;
  mode: string;
  messageId: string;
  role: string;
  snippet: string;
  updatedAt: number;
}

export interface SessionSnapshot {
  threads: StudioThread[];
  personas: PersonaPreset[];
  activeThreadId: string | null;
  updateChannel: UpdateChannel;
  dbPath: string;
}

export type ExportFormat = "markdown" | "json";

export interface ExportedThread {
  threadId: string;
  filename: string;
  mimeType: string;
  content: string;
}

export interface AudioTranscriptionResult {
  text: string;
  language: string | null;
  elapsedMs: number;
  engine: string;
}

export interface LocalTtsResult {
  audioDataUrl: string | null;
  mimeType: string;
  engine: string;
  elapsedMs: number;
}

export interface TranscriptHistoryItem {
  id: string;
  sourceName: string;
  text: string;
  language: string | null;
  engine: string;
  elapsedMs: number;
  createdAt: number;
}

export type UpdateChannel = "stable" | "beta";

export interface UpdaterConfigInfo {
  currentVersion: string;
  channel: UpdateChannel;
  stableEndpoint: string;
  betaEndpoint: string;
  platformTarget: string;
  signingConfigured: boolean;
  inAppInstallReady: boolean;
  detail: string;
}

export interface UpdateProgressEvent {
  stage: "checking" | "downloading" | "verifying" | "installing" | "ready" | string;
  version: string;
  downloaded: number;
  total: number | null;
  percent: number | null;
  detail: string;
}

export interface UpdateInstallResult {
  installed: boolean;
  version: string;
  channel: UpdateChannel;
  needsRelaunch: boolean;
  detail: string;
}

export interface UpdateCheckResult {
  channel: UpdateChannel;
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  prerelease: boolean;
  releaseNotes: string | null;
  releaseUrl: string | null;
  downloadUrl: string | null;
  signaturePresent: boolean;
  source: string;
  publishedAt: string | null;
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

export interface NativeMobileEngineStatus {
  supported: boolean;
  loaded: boolean;
  modelPath: string | null;
  modelName: string | null;
  mmprojLoaded: boolean;
  contextSize: number;
  gpuLayers: number;
  backend: string;
  detail: string;
}

export interface CompanionHostStatus {
  running: boolean;
  port: number;
  bindAddresses: string[];
  pairingToken: string;
  pairingUri: string | null;
  detail: string;
}

export interface CompanionClientConfig {
  enabled: boolean;
  host: string;
  token: string;
  autoFallback: boolean;
}

export interface CompanionRemoteStatus {
  reachable: boolean;
  authenticated: boolean;
  version: string | null;
  desktopOs: string | null;
  desktopGpu: string | null;
  loadedLlmModels: string[];
  comfyuiOnline: boolean;
  whisperOnline: boolean;
  latencyMs: number | null;
  detail: string;
}
