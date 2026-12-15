import { create } from "zustand";
import {
  aspectToDimensions,
  buildCombinedToolSchemas,
  isReadOnlyWorkspaceTool,
  parseToolArguments,
} from "../lib/agentLoop";
import { CURATED_MODELS } from "../lib/catalog";
import { evaluateEligibility, rankBestForDevice } from "../lib/eligibility";
import { searchHuggingFaceModels } from "../lib/huggingface";
import { composeTurnSystemPrompt, ragHitsToCitations } from "../lib/rag";
import {
  callMcpTool,
  cancelLocalChatStream,
  checkAppUpdates,
  deletePersona,
  deleteRagSource,
  deleteThreadFromDb,
  detectLocalRuntimes,
  downloadModelToLocal,
  exportThreadFromDb,
  getCompanionClientConfig,
  getCompanionHostStatus,
  getMobileEngineStatus,
  getUpdaterConfig,
  indexRagDocument,
  indexRagWorkspace,
  inspectManagedSidecars,
  installAppUpdate,
  isAndroidHardware,
  isTauriDesktop,
  listInstalledModels,
  listMcpServers,
  listMcpServerTools,
  listPersonas,
  listRagSources,
  listenTauriEvent,
  listWorkspaceFiles,
  loadMobileModel,
  loadSessionState,
  parseCompanionPairingUri,
  previewWorkspaceFileDiff,
  probeCompanionHost,
  provisionManagedSidecar,
  readWorkspaceFile,
  relaunchApp,
  removeMcpServer,
  rotateCompanionToken,
  runComfyUiMedia,
  runCompanionMedia,
  runLocalChatStream,
  runWorkspaceShellCommand,
  sampleHardwareTelemetry,
  saveCompanionClientConfig,
  saveThreadToDb,
  scanDeviceHardware,
  searchConversations,
  searchRagKnowledge,
  searchWorkspaceFiles,
  setAppSetting,
  setUpdateChannel,
  SIMULATION_PROFILES,
  startCompanionHost,
  startManagedComfyUi,
  startManagedLlamaServer,
  startManagedMlxServer,
  startManagedWhisperServer,
  stopCompanionHost,
  stopManagedSidecar,
  synthesizeLocalTts,
  togglePersonaPin,
  transcribeLocalAudio,
  transcribeViaCompanion,
  unloadMobileModel,
  upsertMcpServer,
  upsertPersona,
  writeWorkspaceFile,
} from "../lib/tauriBridge";
import { applyThemeCssVars } from "../lib/themes";
import { buildMultimodalMessageContent } from "../lib/vision";
import type {
  AgentActionStep,
  AudioTranscriptionResult,
  CatalogModel,
  ChatMessagePayload,
  CompanionClientConfig,
  CompanionHostStatus,
  CompanionRemoteStatus,
  ConversationSearchHit,
  DetectedRuntime,
  DownloadProgressEvent,
  ExportedThread,
  ExportFormat,
  HardwareProfile,
  ImageAttachment,
  LocalModelFile,
  LocalTtsResult,
  McpServerConfig,
  McpToolInfo,
  ModelCategory,
  NativeMobileEngineStatus,
  OpenAiToolCall,
  PersonaPreset,
  RagSearchHit,
  RagSourceSummary,
  SidecarKind,
  SidecarProgressEvent,
  SidecarStatus,
  StreamChunkEvent,
  StudioMessage,
  StudioThread,
  TelemetrySample,
  ThemeConfig,
  TranscriptHistoryItem,
  UpdateChannel,
  UpdateCheckResult,
  UpdateInstallResult,
  UpdateProgressEvent,
  UpdaterConfigInfo,
} from "../types/scylla";

export type NavSection =
  | "chat"
  | "coding"
  | "agentic"
  | "image"
  | "video"
  | "audio"
  | "hub"
  | "settings";

interface PendingAgentContinuation {
  threadId: string;
  messageId: string;
  stepId: string;
  endpoint: string;
  modelName: string;
  workspacePath: string;
  messages: ChatMessagePayload[];
  temperature?: number;
  toolCall: OpenAiToolCall;
  iteration: number;
}

interface StudioState {
  activeNav: NavSection;
  hardware: HardwareProfile;
  hardwareScanning: boolean;
  telemetryHistory: TelemetrySample[];
  tpsHistory: number[];
  runtimes: DetectedRuntime[];
  sidecars: SidecarStatus[];
  sidecarBusy: Partial<Record<SidecarKind, boolean>>;
  sidecarProgress: Partial<Record<SidecarKind, SidecarProgressEvent>>;
  sidecarError: string | null;
  installedModels: LocalModelFile[];
  downloadingIds: Record<string, boolean>;
  downloadProgress: Record<string, { downloaded: number; total: number | null }>;
  hfResults: CatalogModel[];
  hfSearching: boolean;
  hfError: string | null;
  mcpServers: McpServerConfig[];
  mcpTools: McpToolInfo[];
  mcpBusy: boolean;
  mcpError: string | null;
  personas: PersonaPreset[];
  personaError: string | null;
  ragSources: RagSourceSummary[];
  ragBusy: boolean;
  ragError: string | null;
  ragSearchHits: RagSearchHit[];
  threads: StudioThread[];
  activeThreadId: string;
  dbPath: string;
  searchQuery: string;
  searchHits: ConversationSearchHit[];
  searchingThreads: boolean;
  generating: boolean;
  activeStreamRequestId: string | null;
  pendingContinuations: Record<string, PendingAgentContinuation>;
  transcripts: TranscriptHistoryItem[];
  audioBusy: boolean;
  audioError: string | null;
  updaterConfig: UpdaterConfigInfo | null;
  updateCheck: UpdateCheckResult | null;
  checkingUpdates: boolean;
  updateInstalling: boolean;
  updateProgress: UpdateProgressEvent | null;
  updateInstallResult: UpdateInstallResult | null;
  updateError: string | null;
  mobileDrawerOpen: boolean;
  mobileEngine: NativeMobileEngineStatus | null;
  mobileEngineBusy: boolean;
  mobileEngineError: string | null;
  companionHost: CompanionHostStatus | null;
  companionConfig: CompanionClientConfig;
  companionRemote: CompanionRemoteStatus | null;
  companionBusy: boolean;
  companionError: string | null;
  theme: ThemeConfig;

  setActiveNav: (nav: NavSection) => void;
  setMobileDrawerOpen: (open: boolean) => void;
  bootstrap: () => Promise<void>;
  rescanHardware: () => Promise<void>;
  pollHardwareTelemetry: () => Promise<void>;
  applySimulatedHardware: (profileKey: keyof typeof SIMULATION_PROFILES) => void;
  refreshMobileEngine: () => Promise<void>;
  loadOnDeviceMobileModel: (model: CatalogModel) => Promise<void>;
  unloadOnDeviceMobileModel: () => Promise<void>;
  startDesktopCompanionHost: (port?: number) => Promise<void>;
  stopDesktopCompanionHost: () => Promise<void>;
  rotateDesktopCompanionToken: () => Promise<void>;
  updateCompanionClientConfig: (config: CompanionClientConfig) => Promise<void>;
  pairCompanionFromUri: (uri: string) => Promise<void>;
  testCompanionConnection: () => Promise<CompanionRemoteStatus | null>;
  provisionSidecar: (kind: SidecarKind) => Promise<void>;
  launchLlamaWithModel: (model: CatalogModel) => Promise<void>;
  launchMlxWithModel: (modelRef: string) => Promise<void>;
  launchComfyUi: () => Promise<void>;
  launchWhisperServer: (modelRef?: string) => Promise<void>;
  stopSidecar: (kind: SidecarKind) => Promise<void>;
  searchHf: (
    query: string,
    opts?: { uncensoredOnly?: boolean; category?: ModelCategory | "all" }
  ) => Promise<void>;
  clearHfResults: () => void;
  downloadModel: (model: CatalogModel) => Promise<void>;
  selectModelForActiveSession: (model: CatalogModel) => void;
  createThread: (mode: StudioThread["mode"]) => void;
  deleteThread: (id: string) => Promise<void>;
  setActiveThread: (id: string) => void;
  setThreadWorkspacePath: (path: string) => void;
  setThreadPersona: (personaId: string | null) => void;
  toggleThreadUncensored: () => void;
  toggleThreadRag: () => void;
  searchThreads: (query: string) => Promise<void>;
  exportActiveThread: (format: ExportFormat) => Promise<ExportedThread | null>;
  sendPrompt: (
    prompt: string,
    opts?: {
      aspect?: string;
      steps?: number;
      seed?: number;
      attachments?: ImageAttachment[];
    }
  ) => Promise<void>;
  stopGeneration: () => Promise<void>;
  approveAgentStep: (messageId: string, stepId: string) => Promise<void>;
  rejectAgentStep: (messageId: string, stepId: string) => Promise<void>;
  transcribeAudioBlob: (params: {
    audioBase64: string;
    mimeType: string;
    filename: string;
    language?: string;
  }) => Promise<AudioTranscriptionResult | null>;
  appendLocalTranscript: (item: {
    sourceName: string;
    text: string;
    language?: string | null;
    engine: string;
    elapsedMs: number;
  }) => void;
  speakLocalText: (params: {
    text: string;
    voice?: string;
    rate?: number;
  }) => Promise<LocalTtsResult | null>;
  sendTranscriptToChat: (text: string) => Promise<void>;
  savePersona: (persona: PersonaPreset) => Promise<void>;
  pinPersona: (personaId: string) => Promise<void>;
  removePersona: (personaId: string) => Promise<void>;
  indexActiveWorkspaceRag: (customPath?: string) => Promise<void>;
  indexRagNoteOrFile: (params: {
    name: string;
    content: string;
    kind?: string;
    sourcePath?: string | null;
  }) => Promise<void>;
  removeRagSource: (sourceId: string) => Promise<void>;
  queryRagKnowledge: (query: string) => Promise<void>;
  saveMcpServer: (server: McpServerConfig) => Promise<void>;
  deleteMcpServer: (serverId: string) => Promise<void>;
  discoverMcpTools: (server?: McpServerConfig) => Promise<void>;
  changeUpdateChannel: (channel: UpdateChannel) => Promise<void>;
  checkForAppUpdates: () => Promise<void>;
  installSelectedUpdate: () => Promise<void>;
  relaunchAfterUpdate: () => Promise<void>;
  updateTheme: (patch: Partial<ThemeConfig>) => void;
}

const DEFAULT_THEME: ThemeConfig = {
  preset: "stealth",
  customAccent: null,
  density: "comfortable",
  showInspector: true,
  enableGlow: false,
};

let eventsWired = false;

function loadSavedTheme(): ThemeConfig {
  try {
    const raw = localStorage.getItem("scylla.theme.v1");
    if (!raw) return DEFAULT_THEME;
    return { ...DEFAULT_THEME, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_THEME;
  }
}

const INITIAL_THREADS: StudioThread[] = [
  {
    id: "thread-agent-1",
    title: "Local Agentic Coding Session",
    mode: "coding",
    modelId: "qwen2.5-coder-7b-abliterated",
    uncensoredMode: true,
    workspacePath: "~/projects/scylla",
    personaId: "persona-scylla-unfiltered",
    ragEnabled: true,
    updatedAt: Date.now() - 120_000,
    messages: [
      {
        id: "msg-welcome-1",
        role: "assistant",
        modelName: "Qwen 2.5 Coder 7B Abliterated",
        reasoning:
          "Scanned local hardware profile -> armed native Tauri v2 in-app updater, SQLite RAG embeddings index, custom Persona presets, live GPU/VRAM telemetry HUD, Vision attachments, Whisper Voice Studio, and MCP tool bridge.",
        content:
          "Scylla Studio **Phase 4** is ready. Conversations, Persona presets, and local RAG embeddings persist in `~/.scylla/scylla.db`, live CPU/RAM/GPU/VRAM + tok/s telemetry streams in the Inspector, and native signed in-app updates support distinct `stable` & `beta` channels.",
        createdAt: Date.now() - 120_000,
        agentSteps: [
          {
            id: "step-init-1",
            tool: "list_dir",
            title: "Phase 4 Local RAG, Personas, Telemetry HUD & Native Updater Armed",
            target: "~/projects/scylla",
            status: "completed",
            output:
              "SQLite RAG index, switchable Persona presets, live Hardware/VRAM sparklines, and native Tauri v2 in-app updater ready.",
          },
        ],
      },
    ],
  },
];

export const useStudioStore = create<StudioState>((set, get) => {
  const initialTheme = typeof window !== "undefined" ? loadSavedTheme() : DEFAULT_THEME;
  if (typeof document !== "undefined") {
    applyThemeCssVars(initialTheme);
  }

  /** Persist a single thread to `~/.scylla/scylla.db` cleanly without blocking UI */
  const persistThread = (threadId: string) => {
    const thread = get().threads.find((t) => t.id === threadId);
    if (!thread) return;
    // Strip transient streaming flag before storing on disk
    const snapshot: StudioThread = {
      ...thread,
      messages: thread.messages.map(({ streaming: _s, requestId: _r, ...rest }) => rest),
    };
    void saveThreadToDb(snapshot).catch(() => {
      // ignore persistence errors during transient state
    });
  };

  /** Helper: update a single assistant message inside a thread */
  const patchMessage = (
    threadId: string,
    messageId: string,
    updater: (msg: StudioMessage) => StudioMessage
  ) => {
    set((s) => ({
      threads: s.threads.map((t) =>
        t.id === threadId
          ? {
              ...t,
              updatedAt: Date.now(),
              messages: t.messages.map((m) => (m.id === messageId ? updater(m) : m)),
            }
          : t
      ),
    }));
  };

  /** Core streaming + multi-turn tool loop executor */
  const runAgentTurn = async (params: {
    threadId: string;
    messageId: string;
    endpoint: string;
    modelName: string;
    workspacePath: string;
    messages: ChatMessagePayload[];
    temperature?: number;
    allowTools: boolean;
    iteration: number;
  }): Promise<void> => {
    const {
      threadId,
      messageId,
      endpoint,
      modelName,
      workspacePath,
      messages,
      temperature,
      allowTools,
      iteration,
    } = params;

    if (iteration > 8) {
      patchMessage(threadId, messageId, (m) => ({
        ...m,
        streaming: false,
        content:
          (m.content ? `${m.content}\n\n` : "") +
          "_Reached maximum automatic tool-loop steps (8)._",
      }));
      set({ generating: false, activeStreamRequestId: null });
      persistThread(threadId);
      return;
    }

    const reqId = `stream-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set({ generating: true, activeStreamRequestId: reqId });

    patchMessage(threadId, messageId, (m) => ({
      ...m,
      streaming: true,
      requestId: reqId,
    }));

    const tools = allowTools ? buildCombinedToolSchemas(get().mcpTools) : undefined;

    const res = await runLocalChatStream({
      endpoint,
      model: modelName,
      messages,
      temperature,
      tools,
      requestId: reqId,
    });

    patchMessage(threadId, messageId, (m) => ({
      ...m,
      streaming: false,
      modelName: res.model || m.modelName,
      content: res.content || m.content,
      reasoning: res.reasoning ?? m.reasoning,
      tokensPerSec: res.tokens_per_sec ?? m.tokensPerSec,
      elapsedMs: res.elapsed_ms,
    }));

    // If no tool calls or cancelled, turn is complete!
    if (!allowTools || res.cancelled || !res.tool_calls || res.tool_calls.length === 0) {
      set({ generating: false, activeStreamRequestId: null });
      persistThread(threadId);
      return;
    }

    const assistantTurn: ChatMessagePayload = {
      role: "assistant",
      content: res.content || "",
      tool_calls: res.tool_calls,
    };
    const nextHistory: ChatMessagePayload[] = [...messages, assistantTurn];

    for (const tc of res.tool_calls) {
      const fnName = tc.function.name;
      const args = parseToolArguments(tc.function.arguments);
      const stepId = `step-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      if (isReadOnlyWorkspaceTool(fnName)) {
        const runningStep: AgentActionStep = {
          id: stepId,
          toolCallId: tc.id,
          tool:
            fnName === "read_file"
              ? "read_file"
              : fnName === "search_files"
                ? "search_files"
                : "list_dir",
          title:
            fnName === "read_file"
              ? "Read Workspace File"
              : fnName === "search_files"
                ? "Search Workspace"
                : "List Workspace Files",
          target: String(args.path ?? args.query ?? workspacePath),
          status: "running",
          rawArgs: args,
        };

        patchMessage(threadId, messageId, (m) => ({
          ...m,
          agentSteps: [...(m.agentSteps ?? []), runningStep],
        }));

        let toolOutput = "";
        let failed = false;
        try {
          if (fnName === "list_files") {
            const entries = await listWorkspaceFiles(workspacePath);
            toolOutput = entries
              .slice(0, 120)
              .map((e) => `${e.is_dir ? "[dir] " : ""}${e.path}`)
              .join("\n");
          } else if (fnName === "read_file") {
            const rel = String(args.path ?? "");
            toolOutput = await readWorkspaceFile(workspacePath, rel);
          } else if (fnName === "search_files") {
            const q = String(args.query ?? "");
            const matches = await searchWorkspaceFiles(workspacePath, q);
            toolOutput =
              matches.length > 0
                ? matches.map((m) => `${m.path}:${m.line_number}: ${m.line_text}`).join("\n")
                : `No matches found for "${q}".`;
          }
        } catch (err) {
          failed = true;
          toolOutput = `Error: ${err instanceof Error ? err.message : String(err)}`;
        }

        patchMessage(threadId, messageId, (m) => ({
          ...m,
          agentSteps: (m.agentSteps ?? []).map((st) =>
            st.id === stepId
              ? {
                  ...st,
                  status: failed ? "error" : "completed",
                  output: toolOutput.slice(0, 1200),
                }
              : st
          ),
        }));

        nextHistory.push({
          role: "tool",
          tool_call_id: tc.id,
          name: fnName,
          content: toolOutput.slice(0, 8000),
        });
      } else {
        let diffPreview: string | undefined;
        let title = "Approve Tool Action";
        let target = workspacePath;
        let stepTool: AgentActionStep["tool"] = "run_shell";
        let mcpServerId: string | undefined;
        let mcpToolName: string | undefined;

        if (fnName === "write_file") {
          stepTool = "write_file";
          const relPath = String(args.path ?? "");
          const content = String(args.content ?? "");
          target = relPath || workspacePath;
          try {
            const diff = await previewWorkspaceFileDiff(workspacePath, relPath, content);
            title = diff.is_new_file
              ? `Create File (+${diff.additions})`
              : `Edit File (+${diff.additions} / -${diff.deletions})`;
            diffPreview = diff.unified_diff;
          } catch (err) {
            title = "Write File (Diff Unavailable)";
            diffPreview = `Preview error: ${err instanceof Error ? err.message : String(err)}`;
          }
        } else if (fnName === "run_shell") {
          stepTool = "run_shell";
          const cmd = String(args.command ?? "");
          title = "Run Shell Command";
          target = workspacePath;
          diffPreview = `$ ${cmd}`;
        } else {
          stepTool = "mcp_tool";
          const matchedMcp = get().mcpTools.find((t) => t.qualified_name === fnName);
          mcpServerId = matchedMcp?.server_id;
          mcpToolName = matchedMcp?.name ?? fnName;
          title = matchedMcp
            ? `MCP Tool · ${matchedMcp.server_name} / ${matchedMcp.name}`
            : `MCP Tool · ${fnName}`;
          target = matchedMcp?.server_name ?? "MCP";
          diffPreview = JSON.stringify(args, null, 2);
        }

        const gatedStep: AgentActionStep = {
          id: stepId,
          toolCallId: tc.id,
          tool: stepTool,
          title,
          target,
          status: "pending_approval",
          diffPreview,
          rawArgs: args,
          mcpServerId,
          mcpToolName,
        };

        patchMessage(threadId, messageId, (m) => ({
          ...m,
          agentSteps: [...(m.agentSteps ?? []), gatedStep],
        }));

        set((s) => ({
          generating: false,
          activeStreamRequestId: null,
          pendingContinuations: {
            ...s.pendingContinuations,
            [stepId]: {
              threadId,
              messageId,
              stepId,
              endpoint,
              modelName,
              workspacePath,
              messages: nextHistory,
              toolCall: tc,
              iteration: iteration + 1,
            },
          },
        }));
        persistThread(threadId);
        return;
      }
    }

    await runAgentTurn({
      threadId,
      messageId,
      endpoint,
      modelName,
      workspacePath,
      messages: nextHistory,
      temperature,
      allowTools,
      iteration: iteration + 1,
    });
  };

  return {
    activeNav: "hub",
    hardware: SIMULATION_PROFILES["win-gtx1650s"],
    hardwareScanning: false,
    telemetryHistory: [],
    tpsHistory: [],
    runtimes: [],
    sidecars: [],
    sidecarBusy: {},
    sidecarProgress: {},
    sidecarError: null,
    installedModels: [],
    downloadingIds: {},
    downloadProgress: {},
    hfResults: [],
    hfSearching: false,
    hfError: null,
    mcpServers: [],
    mcpTools: [],
    mcpBusy: false,
    mcpError: null,
    personas: [],
    personaError: null,
    ragSources: [],
    ragBusy: false,
    ragError: null,
    ragSearchHits: [],
    threads: INITIAL_THREADS,
    activeThreadId: INITIAL_THREADS[0].id,
    dbPath: "~/.scylla/scylla.db",
    searchQuery: "",
    searchHits: [],
    searchingThreads: false,
    generating: false,
    activeStreamRequestId: null,
    pendingContinuations: {},
    transcripts: [],
    audioBusy: false,
    audioError: null,
    updaterConfig: null,
    updateCheck: null,
    checkingUpdates: false,
    updateInstalling: false,
    updateProgress: null,
    updateInstallResult: null,
    updateError: null,
    mobileDrawerOpen: false,
    mobileEngine: null,
    mobileEngineBusy: false,
    mobileEngineError: null,
    companionHost: null,
    companionConfig: { enabled: false, host: "", token: "", autoFallback: true },
    companionRemote: null,
    companionBusy: false,
    companionError: null,
    theme: initialTheme,

    setMobileDrawerOpen: (open) => set({ mobileDrawerOpen: open }),

    setActiveNav: (nav) => {
      set({ activeNav: nav, mobileDrawerOpen: false });
      if (
        nav === "chat" ||
        nav === "coding" ||
        nav === "agentic" ||
        nav === "image" ||
        nav === "video"
      ) {
        const { threads, activeThreadId, hardware, personas } = get();
        const current = threads.find((t) => t.id === activeThreadId);
        if (!current || current.mode !== nav) {
          const existing = threads.find((t) => t.mode === nav);
          if (existing) {
            set({ activeThreadId: existing.id });
            void setAppSetting("active_thread_id", existing.id);
          } else {
            const best = pickBestModelForMode(hardware, nav, true);
            const defaultPersona = personas.find((p) => p.pinned) ?? personas[0];
            const newThread: StudioThread = {
              id: `thread-${nav}-${Date.now()}`,
              title: `${nav.charAt(0).toUpperCase() + nav.slice(1)} Studio`,
              mode: nav,
              modelId: best.id,
              uncensoredMode: true,
              workspacePath: "~/workspace",
              personaId: defaultPersona?.id ?? null,
              ragEnabled: true,
              messages: [],
              createdAt: Date.now(),
              updatedAt: Date.now(),
            };
            set({
              threads: [newThread, ...threads],
              activeThreadId: newThread.id,
            });
            persistThread(newThread.id);
            void setAppSetting("active_thread_id", newThread.id);
          }
        }
      }
    },

    bootstrap: async () => {
      set({ hardwareScanning: true });

      if (!eventsWired && isTauriDesktop()) {
        eventsWired = true;
        void listenTauriEvent<DownloadProgressEvent>("scylla://download-progress", (evt) => {
          set((s) => ({
            downloadProgress: {
              ...s.downloadProgress,
              [evt.filename]: { downloaded: evt.downloaded, total: evt.total },
            },
          }));
        });

        void listenTauriEvent<SidecarProgressEvent>("scylla://sidecar-progress", (evt) => {
          set((s) => ({
            sidecarProgress: {
              ...s.sidecarProgress,
              [evt.kind]: evt,
            },
          }));
        });

        void listenTauriEvent<UpdateProgressEvent>("scylla://update-progress", (evt) => {
          set({ updateProgress: evt });
        });

        void listenTauriEvent<StreamChunkEvent>("scylla://chat-stream", (evt) => {
          set((s) => {
            const nextTps =
              typeof evt.tokens_per_sec === "number" && evt.tokens_per_sec > 0
                ? [...s.tpsHistory, evt.tokens_per_sec].slice(-24)
                : s.tpsHistory;
            return {
              tpsHistory: nextTps,
              threads: s.threads.map((t) => ({
                ...t,
                messages: t.messages.map((m) => {
                  if (m.requestId !== evt.request_id) return m;
                  if (evt.kind === "token") {
                    return {
                      ...m,
                      content: m.content + evt.delta,
                      tokensPerSec: evt.tokens_per_sec ?? m.tokensPerSec,
                      elapsedMs: evt.elapsed_ms,
                    };
                  }
                  if (evt.kind === "reasoning") {
                    return {
                      ...m,
                      reasoning: (m.reasoning ?? "") + evt.delta,
                      tokensPerSec: evt.tokens_per_sec ?? m.tokensPerSec,
                      elapsedMs: evt.elapsed_ms,
                    };
                  }
                  if (evt.kind === "done") {
                    return {
                      ...m,
                      streaming: false,
                      tokensPerSec: evt.tokens_per_sec ?? m.tokensPerSec,
                      elapsedMs: evt.elapsed_ms,
                    };
                  }
                  return m;
                }),
              })),
            };
          });
        });
      }

      try {
        const hw = await scanDeviceHardware();
        const [
          runtimes,
          installed,
          sidecars,
          mcpServers,
          sessionSnap,
          updaterConfig,
          ragSources,
          initialTelemetry,
          mobileEngine,
          companionHost,
          companionConfig,
        ] = await Promise.all([
          detectLocalRuntimes(),
          listInstalledModels(),
          inspectManagedSidecars(hw),
          listMcpServers(),
          loadSessionState(),
          getUpdaterConfig(),
          listRagSources(),
          sampleHardwareTelemetry(hw),
          getMobileEngineStatus(),
          getCompanionHostStatus(),
          getCompanionClientConfig(),
        ]);

        let companionRemote: CompanionRemoteStatus | null = null;
        if (companionConfig.enabled && companionConfig.host && companionConfig.token) {
          companionRemote = await probeCompanionHost(
            companionConfig.host,
            companionConfig.token
          ).catch(() => null);
        }

        const personas =
          sessionSnap.personas && sessionSnap.personas.length > 0
            ? sessionSnap.personas
            : await listPersonas();

        let restoredThreads = sessionSnap.threads;
        if (restoredThreads.length === 0) {
          const isMobile = isAndroidHardware(hw);
          const defaultModel = pickBestModelForMode(hw, isMobile ? "chat" : "coding", true);
          const seedThread: StudioThread = isMobile
            ? {
                id: "thread-mobile-1",
                title: "On-Device Mobile Chat",
                mode: "chat",
                modelId: defaultModel.id,
                uncensoredMode: true,
                workspacePath: hw.models_dir,
                personaId: "persona-scylla-unfiltered",
                ragEnabled: true,
                updatedAt: Date.now(),
                messages: [
                  {
                    id: "msg-mobile-welcome",
                    role: "assistant",
                    modelName: defaultModel.name,
                    reasoning: `Detected Android ARM64 (${hw.cpu_brand}, ${hw.total_ram_gb} GB RAM, LMK-safe budget ${hw.android_lmk_budget_gb ?? "?"} GB). In-process llama.cpp ready for 100% offline phone inference.`,
                    content:
                      "Scylla Android is ready. Download a mobile-first GGUF (`Qwen3 1.7B`, `Qwen3 4B Abliterated`, or `Gemma 3 4B Vision`) in **Model Hub** and tap **Load On-Device** to run 100% offline — or pair **Desktop Companion** in **Customize** to offload heavy 14B–24B & ComfyUI jobs over Wi-Fi.",
                    createdAt: Date.now(),
                  },
                ],
              }
            : INITIAL_THREADS[0];
          restoredThreads = [seedThread];
          void saveThreadToDb(seedThread);
        }
        const restoredActiveId =
          sessionSnap.activeThreadId &&
          restoredThreads.some((t) => t.id === sessionSnap.activeThreadId)
            ? sessionSnap.activeThreadId
            : restoredThreads[0].id;

        set({
          hardware: hw,
          telemetryHistory: [initialTelemetry],
          runtimes,
          installedModels: installed,
          sidecars,
          mcpServers,
          personas,
          ragSources,
          threads: restoredThreads,
          activeThreadId: restoredActiveId,
          activeNav: isAndroidHardware(hw) ? "chat" : get().activeNav,
          dbPath: sessionSnap.dbPath,
          updaterConfig,
          mobileEngine,
          companionHost,
          companionConfig,
          companionRemote,
          hardwareScanning: false,
        });
      } catch {
        set({ hardwareScanning: false });
      }
    },

    rescanHardware: async () => {
      set({ hardwareScanning: true });
      const hw = await scanDeviceHardware();
      const [runtimes, installed, sidecars, sample] = await Promise.all([
        detectLocalRuntimes(),
        listInstalledModels(),
        inspectManagedSidecars(hw),
        sampleHardwareTelemetry(hw),
      ]);
      set((s) => ({
        hardware: hw,
        telemetryHistory: [...s.telemetryHistory, sample].slice(-24),
        runtimes,
        installedModels: installed,
        sidecars,
        hardwareScanning: false,
      }));
    },

    pollHardwareTelemetry: async () => {
      try {
        const sample = await sampleHardwareTelemetry(get().hardware);
        set((s) => ({
          telemetryHistory: [...s.telemetryHistory, sample].slice(-24),
        }));
      } catch {
        // ignore transient polling errors
      }
    },

    applySimulatedHardware: (profileKey) => {
      const hw = SIMULATION_PROFILES[profileKey];
      set({ hardware: hw, telemetryHistory: [] });
      void inspectManagedSidecars(hw).then((sidecars) => set({ sidecars }));
      void sampleHardwareTelemetry(hw).then((sample) => set({ telemetryHistory: [sample] }));
    },

    provisionSidecar: async (kind) => {
      set((s) => ({
        sidecarBusy: { ...s.sidecarBusy, [kind]: true },
        sidecarError: null,
      }));
      try {
        await provisionManagedSidecar(kind, get().hardware);
        const [sidecars, runtimes] = await Promise.all([
          inspectManagedSidecars(get().hardware),
          detectLocalRuntimes(),
        ]);
        set((s) => ({
          sidecars,
          runtimes,
          sidecarBusy: { ...s.sidecarBusy, [kind]: false },
        }));
      } catch (err) {
        set((s) => ({
          sidecarBusy: { ...s.sidecarBusy, [kind]: false },
          sidecarError: err instanceof Error ? err.message : String(err),
        }));
      }
    },

    launchLlamaWithModel: async (model) => {
      const { hardware, installedModels } = get();
      const local = installedModels.find((f) => f.filename === model.filename);
      if (!local) {
        set({ sidecarError: `Download ${model.filename} from Model Hub before loading.` });
        return;
      }
      const elig = evaluateEligibility(hardware, model);
      set((s) => ({
        sidecarBusy: { ...s.sidecarBusy, llama_server: true },
        sidecarError: null,
      }));
      try {
        await startManagedLlamaServer({
          modelPath: local.path,
          gpuLayers: elig.recommended_gpu_layers,
          ctxSize: Math.min(model.contextLength ?? 8192, 16384),
          hw: hardware,
        });
        const [sidecars, runtimes] = await Promise.all([
          inspectManagedSidecars(hardware),
          detectLocalRuntimes(),
        ]);
        set((s) => ({
          sidecars,
          runtimes,
          sidecarBusy: { ...s.sidecarBusy, llama_server: false },
        }));
      } catch (err) {
        set((s) => ({
          sidecarBusy: { ...s.sidecarBusy, llama_server: false },
          sidecarError: err instanceof Error ? err.message : String(err),
        }));
      }
    },

    launchMlxWithModel: async (modelRef) => {
      const { hardware } = get();
      set((s) => ({
        sidecarBusy: { ...s.sidecarBusy, mlx_server: true },
        sidecarError: null,
      }));
      try {
        await startManagedMlxServer(modelRef, hardware);
        const [sidecars, runtimes] = await Promise.all([
          inspectManagedSidecars(hardware),
          detectLocalRuntimes(),
        ]);
        set((s) => ({
          sidecars,
          runtimes,
          sidecarBusy: { ...s.sidecarBusy, mlx_server: false },
        }));
      } catch (err) {
        set((s) => ({
          sidecarBusy: { ...s.sidecarBusy, mlx_server: false },
          sidecarError: err instanceof Error ? err.message : String(err),
        }));
      }
    },

    launchComfyUi: async () => {
      const { hardware } = get();
      set((s) => ({
        sidecarBusy: { ...s.sidecarBusy, comfy_ui: true },
        sidecarError: null,
      }));
      try {
        await startManagedComfyUi(hardware);
        const [sidecars, runtimes] = await Promise.all([
          inspectManagedSidecars(hardware),
          detectLocalRuntimes(),
        ]);
        set((s) => ({
          sidecars,
          runtimes,
          sidecarBusy: { ...s.sidecarBusy, comfy_ui: false },
        }));
      } catch (err) {
        set((s) => ({
          sidecarBusy: { ...s.sidecarBusy, comfy_ui: false },
          sidecarError: err instanceof Error ? err.message : String(err),
        }));
      }
    },

    launchWhisperServer: async (modelRef) => {
      const { hardware } = get();
      set((s) => ({
        sidecarBusy: { ...s.sidecarBusy, whisper_server: true },
        sidecarError: null,
        audioError: null,
      }));
      try {
        await startManagedWhisperServer(modelRef, hardware);
        const [sidecars, runtimes] = await Promise.all([
          inspectManagedSidecars(hardware),
          detectLocalRuntimes(),
        ]);
        set((s) => ({
          sidecars,
          runtimes,
          sidecarBusy: { ...s.sidecarBusy, whisper_server: false },
        }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        set((s) => ({
          sidecarBusy: { ...s.sidecarBusy, whisper_server: false },
          sidecarError: msg,
          audioError: msg,
        }));
      }
    },

    stopSidecar: async (kind) => {
      set((s) => ({
        sidecarBusy: { ...s.sidecarBusy, [kind]: true },
        sidecarError: null,
      }));
      try {
        await stopManagedSidecar(kind);
        const [sidecars, runtimes] = await Promise.all([
          inspectManagedSidecars(get().hardware),
          detectLocalRuntimes(),
        ]);
        set((s) => ({
          sidecars,
          runtimes,
          sidecarBusy: { ...s.sidecarBusy, [kind]: false },
        }));
      } catch (err) {
        set((s) => ({
          sidecarBusy: { ...s.sidecarBusy, [kind]: false },
          sidecarError: err instanceof Error ? err.message : String(err),
        }));
      }
    },

    searchHf: async (query, opts) => {
      set({ hfSearching: true, hfError: null });
      try {
        const results = await searchHuggingFaceModels(query, opts);
        set({ hfResults: results, hfSearching: false });
      } catch (err) {
        set({
          hfSearching: false,
          hfError: err instanceof Error ? err.message : "HuggingFace search failed",
        });
      }
    },

    clearHfResults: () => set({ hfResults: [], hfError: null }),

    downloadModel: async (model) => {
      set((s) => ({
        downloadingIds: { ...s.downloadingIds, [model.id]: true },
        mobileEngineError: null,
      }));
      try {
        await downloadModelToLocal(model.downloadUrl, model.filename);
        if (model.mmprojDownloadUrl && model.mmprojFilename) {
          await downloadModelToLocal(model.mmprojDownloadUrl, model.mmprojFilename);
        }
        const installed = await listInstalledModels();
        const exists = installed.some((f) => f.filename === model.filename);
        const updated = exists
          ? installed
          : [
              ...installed,
              {
                filename: model.filename,
                path: `${get().hardware.models_dir}/${model.filename}`,
                size_gb: model.sizeGb,
                format: model.filename.endsWith(".safetensors")
                  ? "safetensors"
                  : model.filename.endsWith(".bin")
                    ? "ggml"
                    : "gguf",
              },
            ];
        set((s) => {
          const next = { ...s.downloadingIds };
          delete next[model.id];
          const nextProg = { ...s.downloadProgress };
          delete nextProg[model.filename];
          if (model.mmprojFilename) delete nextProg[model.mmprojFilename];
          return { installedModels: updated, downloadingIds: next, downloadProgress: nextProg };
        });
      } catch (err) {
        set((s) => {
          const next = { ...s.downloadingIds };
          delete next[model.id];
          return {
            downloadingIds: next,
            mobileEngineError: err instanceof Error ? err.message : String(err),
          };
        });
      }
    },

    selectModelForActiveSession: (model) => {
      if (model.category === "audio") {
        set({ activeNav: "audio" });
        return;
      }
      const targetMode: StudioThread["mode"] =
        model.category === "image"
          ? "image"
          : model.category === "video"
            ? "video"
            : model.category === "coding"
              ? "coding"
              : model.category === "agentic"
                ? "agentic"
                : "chat";

      const { threads } = get();
      const existing = threads.find((t) => t.mode === targetMode);
      if (existing) {
        set({
          activeNav: targetMode,
          activeThreadId: existing.id,
          threads: threads.map((t) =>
            t.id === existing.id
              ? { ...t, modelId: model.id, uncensoredMode: model.uncensored, updatedAt: Date.now() }
              : t
          ),
        });
        persistThread(existing.id);
        void setAppSetting("active_thread_id", existing.id);
      } else {
        const created: StudioThread = {
          id: `thread-${targetMode}-${Date.now()}`,
          title: `${model.name}`,
          mode: targetMode,
          modelId: model.id,
          uncensoredMode: model.uncensored,
          workspacePath: "~/workspace",
          messages: [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        set({
          activeNav: targetMode,
          activeThreadId: created.id,
          threads: [created, ...threads],
        });
        persistThread(created.id);
        void setAppSetting("active_thread_id", created.id);
      }
    },

    createThread: (mode) => {
      const { hardware, personas } = get();
      const best = pickBestModelForMode(hardware, mode, true);
      const defaultPersona = personas.find((p) => p.pinned) ?? personas[0];
      const created: StudioThread = {
        id: `thread-${mode}-${Date.now()}`,
        title: `New ${mode.charAt(0).toUpperCase() + mode.slice(1)} Session`,
        mode,
        modelId: best.id,
        uncensoredMode: true,
        workspacePath: "~/workspace",
        personaId: defaultPersona?.id ?? null,
        ragEnabled: true,
        messages: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      set((s) => ({
        activeNav: mode,
        activeThreadId: created.id,
        threads: [created, ...s.threads],
      }));
      persistThread(created.id);
      void setAppSetting("active_thread_id", created.id);
    },

    deleteThread: async (id) => {
      await deleteThreadFromDb(id);
      const { threads, activeThreadId, hardware, personas } = get();
      const remaining = threads.filter((t) => t.id !== id);
      if (remaining.length === 0) {
        const best = pickBestModelForMode(hardware, "chat", true);
        const defaultPersona = personas.find((p) => p.pinned) ?? personas[0];
        const fresh: StudioThread = {
          id: `thread-chat-${Date.now()}`,
          title: "New Chat Session",
          mode: "chat",
          modelId: best.id,
          uncensoredMode: true,
          workspacePath: "~/workspace",
          personaId: defaultPersona?.id ?? null,
          ragEnabled: true,
          messages: [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        set({ threads: [fresh], activeThreadId: fresh.id });
        persistThread(fresh.id);
        void setAppSetting("active_thread_id", fresh.id);
        return;
      }
      const nextActive = activeThreadId === id ? remaining[0].id : activeThreadId;
      set({ threads: remaining, activeThreadId: nextActive });
      void setAppSetting("active_thread_id", nextActive);
    },

    setActiveThread: (id) => {
      const found = get().threads.find((t) => t.id === id);
      if (found) {
        set({ activeThreadId: id, activeNav: found.mode, searchQuery: "", searchHits: [] });
        void setAppSetting("active_thread_id", id);
      }
    },

    setThreadWorkspacePath: (path) => {
      const { activeThreadId, threads } = get();
      set({
        threads: threads.map((t) =>
          t.id === activeThreadId ? { ...t, workspacePath: path, updatedAt: Date.now() } : t
        ),
      });
      persistThread(activeThreadId);
    },

    setThreadPersona: (personaId) => {
      const { activeThreadId, threads } = get();
      set({
        threads: threads.map((t) =>
          t.id === activeThreadId ? { ...t, personaId, updatedAt: Date.now() } : t
        ),
      });
      persistThread(activeThreadId);
    },

    toggleThreadUncensored: () => {
      const { threads, activeThreadId, hardware } = get();
      const active = threads.find((t) => t.id === activeThreadId);
      if (!active) return;
      const nextUncensored = !active.uncensoredMode;
      const best = pickBestModelForMode(hardware, active.mode, nextUncensored);
      set({
        threads: threads.map((t) =>
          t.id === activeThreadId
            ? { ...t, uncensoredMode: nextUncensored, modelId: best.id, updatedAt: Date.now() }
            : t
        ),
      });
      persistThread(activeThreadId);
    },

    toggleThreadRag: () => {
      const { threads, activeThreadId } = get();
      set({
        threads: threads.map((t) =>
          t.id === activeThreadId
            ? { ...t, ragEnabled: !(t.ragEnabled ?? true), updatedAt: Date.now() }
            : t
        ),
      });
      persistThread(activeThreadId);
    },

    searchThreads: async (query) => {
      set({ searchQuery: query });
      if (!query.trim()) {
        set({ searchHits: [], searchingThreads: false });
        return;
      }
      set({ searchingThreads: true });
      try {
        const hits = await searchConversations(query, 20);
        if (get().searchQuery === query) {
          set({ searchHits: hits, searchingThreads: false });
        }
      } catch {
        set({ searchingThreads: false });
      }
    },

    exportActiveThread: async (format) => {
      const { activeThreadId } = get();
      persistThread(activeThreadId);
      try {
        const exported = await exportThreadFromDb(activeThreadId, format);
        return exported;
      } catch {
        return null;
      }
    },

    sendPrompt: async (prompt, opts) => {
      const trimmed = prompt.trim();
      const attachments = opts?.attachments ?? [];
      if (!trimmed && attachments.length === 0) return;

      const { threads, activeThreadId, runtimes, hfResults, hardware, personas, ragSources } =
        get();
      const active = threads.find((t) => t.id === activeThreadId);
      if (!active) return;

      const allModels = [...CURATED_MODELS, ...hfResults];
      const model =
        allModels.find((m) => m.id === active.modelId) ??
        pickBestModelForMode(hardware, active.mode, active.uncensoredMode);
      const activePersona = personas.find((p) => p.id === active.personaId) ?? null;

      const displayPrompt =
        trimmed ||
        (attachments.length === 1
          ? `Analyze attached image: ${attachments[0].name}`
          : `Analyze ${attachments.length} attached images`);

      const userMsg: StudioMessage = {
        id: `u-${Date.now()}`,
        role: "user",
        content: displayPrompt,
        attachments: attachments.length > 0 ? attachments : undefined,
        createdAt: Date.now(),
      };

      const nextTitle =
        active.messages.length === 0
          ? displayPrompt.slice(0, 40) + (displayPrompt.length > 40 ? "…" : "")
          : active.title;

      set({
        generating: true,
        threads: threads.map((t) =>
          t.id === activeThreadId
            ? { ...t, title: nextTitle, updatedAt: Date.now(), messages: [...t.messages, userMsg] }
            : t
        ),
      });
      persistThread(activeThreadId);

      // Handle Image / Video lane cleanly without exposing node graphs
      if (active.mode === "image" || active.mode === "video") {
        const seed = opts?.seed ?? Math.floor(Math.random() * 9_999_999);
        const aspect = opts?.aspect ?? "16:9";
        const steps = opts?.steps ?? 24;
        const msgId = `a-${Date.now()}`;
        const comfyOnline = runtimes.find((r) => r.kind === "media" && r.online);

        const initialMediaMsg: StudioMessage = {
          id: msgId,
          role: "assistant",
          modelName: model.name,
          reasoning: `Auto-configured ${model.name} (${model.quant}) for ${hardware.gpus[0]?.name ?? hardware.cpu_brand}. Zero node-graphs required — ComfyUI headless workflow ${hardware.primary_vram_gb <= 6 ? "(--lowvram hybrid RAM offload)" : "(full GPU)"}.`,
          content: comfyOnline
            ? `Rendering local **${active.mode}** via ComfyUI sidecar (**${model.name}**)...`
            : `Queued local **${active.mode}** generation using **${model.name}** (${model.uncensored ? "Unfiltered" : "Standard"}). Start the ComfyUI sidecar in **Customize** to render pixels locally.`,
          createdAt: Date.now(),
          mediaPreview: {
            kind: active.mode,
            prompt: displayPrompt,
            aspect,
            steps,
            seed,
            status: comfyOnline ? "rendering" : "ready",
          },
        };

        set((s) => ({
          threads: s.threads.map((t) =>
            t.id === activeThreadId
              ? { ...t, messages: [...t.messages, initialMediaMsg], updatedAt: Date.now() }
              : t
          ),
        }));

        const companionComfy =
          isAndroidHardware(hardware) &&
          get().companionConfig.enabled &&
          Boolean(get().companionRemote?.reachable && get().companionRemote?.authenticated && get().companionRemote?.comfyuiOnline);

        if ((comfyOnline || companionComfy) && isTauriDesktop()) {
          try {
            const dims = aspectToDimensions(aspect);
            const rendered = companionComfy
              ? await runCompanionMedia({
                  prompt: displayPrompt,
                  width: dims.width,
                  height: dims.height,
                  steps,
                  seed,
                  kind: active.mode,
                })
              : await runComfyUiMedia({
                  comfyEndpoint: comfyOnline!.endpoint,
                  prompt: displayPrompt,
                  width: dims.width,
                  height: dims.height,
                  steps,
                  seed,
                  kind: active.mode,
                });
            patchMessage(activeThreadId, msgId, (m) => ({
              ...m,
              elapsedMs: rendered.elapsed_ms,
              content: companionComfy
                ? `Rendered **${rendered.filename}** via Desktop Companion LAN in ${(rendered.elapsed_ms / 1000).toFixed(1)}s.`
                : `Rendered **${rendered.filename}** locally in ${(rendered.elapsed_ms / 1000).toFixed(1)}s.`,
              mediaPreview: m.mediaPreview
                ? { ...m.mediaPreview, status: "ready", dataUrl: rendered.data_url }
                : undefined,
            }));
          } catch (err) {
            const errText = err instanceof Error ? err.message : String(err);
            patchMessage(activeThreadId, msgId, (m) => ({
              ...m,
              content: `ComfyUI render note: ${errText}`,
              mediaPreview: m.mediaPreview
                ? { ...m.mediaPreview, status: "error", errorText: errText }
                : undefined,
            }));
          }
        }
        set({ generating: false });
        persistThread(activeThreadId);
        return;
      }

      // Retrieve local SQLite RAG chunks when enabled and sources are indexed
      let ragHits: RagSearchHit[] = [];
      if ((active.ragEnabled ?? true) && ragSources.length > 0 && trimmed.length >= 2) {
        try {
          ragHits = await searchRagKnowledge(displayPrompt, 4);
        } catch {
          ragHits = [];
        }
      }
      const ragCitations = ragHits.length > 0 ? ragHitsToCitations(ragHits) : undefined;

      // Resolve execution backend:
      // - On Android: Hybrid Desktop Companion over LAN (if enabled & reachable), automatically
      //   falling back to 100% offline in-process phone inference (`in-process://llama-cpp`) when away.
      // - On Desktop: 100% unchanged local OpenAI-compatible sidecar/runtime routing.
      let resolvedEndpoint: string | null = null;
      let resolvedModelName: string = model.filename;
      let resolvedDisplayName: string = model.name;
      const isMobile = isAndroidHardware(hardware);
      const { companionConfig, mobileEngine } = get();

      if (isMobile && isTauriDesktop()) {
        let companionReady = false;
        if (companionConfig.enabled && companionConfig.host && companionConfig.token) {
          const probe = await probeCompanionHost(
            companionConfig.host,
            companionConfig.token
          ).catch(() => null);
          set({ companionRemote: probe });
          if (probe?.reachable && probe.authenticated && probe.loadedLlmModels.length > 0) {
            companionReady = true;
            resolvedEndpoint = "companion://desktop";
            resolvedModelName = probe.loadedLlmModels[0] ?? "companion-auto";
            resolvedDisplayName = `${resolvedModelName} (Desktop Companion)`;
          }
        }
        if (!companionReady && (companionConfig.autoFallback || !companionConfig.enabled)) {
          if (mobileEngine?.loaded) {
            resolvedEndpoint = "in-process://llama-cpp";
            resolvedModelName = mobileEngine.modelName ?? model.filename;
            resolvedDisplayName = `${mobileEngine.modelName ?? model.name} (On-Device)`;
          }
        }
      } else {
        const onlineLlm = runtimes.find((r) => r.kind === "llm" && r.online);
        if (onlineLlm && isTauriDesktop()) {
          resolvedEndpoint = onlineLlm.endpoint;
          resolvedModelName = onlineLlm.loaded_models[0] ?? model.filename;
          resolvedDisplayName = onlineLlm.loaded_models[0] ?? model.name;
        }
      }

      const allowTools =
        !isMobile && (active.mode === "coding" || active.mode === "agentic");
      const assistantMsgId = `a-${Date.now()}`;

      if (resolvedEndpoint && isTauriDesktop()) {
        const placeholder: StudioMessage = {
          id: assistantMsgId,
          role: "assistant",
          modelName: resolvedDisplayName,
          content: "",
          ragCitations,
          createdAt: Date.now(),
          streaming: true,
        };

        set((s) => ({
          threads: s.threads.map((t) =>
            t.id === activeThreadId
              ? { ...t, messages: [...t.messages, placeholder], updatedAt: Date.now() }
              : t
          ),
        }));

        const systemPrompt = composeTurnSystemPrompt({
          persona: activePersona,
          uncensoredMode: active.uncensoredMode,
          allowTools,
          workspacePath: active.workspacePath,
          ragHits,
        });

        const protocolHistory: ChatMessagePayload[] = [
          { role: "system", content: systemPrompt },
          ...[...active.messages, userMsg].map((m) => ({
            role: m.role,
            content:
              m.role === "user"
                ? buildMultimodalMessageContent(m.content, m.attachments)
                : m.content,
          })),
        ];

        try {
          await runAgentTurn({
            threadId: activeThreadId,
            messageId: assistantMsgId,
            endpoint: resolvedEndpoint,
            modelName: resolvedModelName,
            workspacePath: active.workspacePath,
            messages: protocolHistory,
            temperature: activePersona?.temperature,
            allowTools,
            iteration: 0,
          });
          return;
        } catch (err) {
          patchMessage(activeThreadId, assistantMsgId, (m) => ({
            ...m,
            streaming: false,
            content:
              m.content ||
              `Local engine stream error: ${err instanceof Error ? err.message : String(err)}`,
          }));
          set({ generating: false, activeStreamRequestId: null });
          persistThread(activeThreadId);
          return;
        }
      }

      // Clean preview / offline guidance response before a local sidecar is started
      const previewStepId = `step-${Date.now()}`;
      const visionNote =
        attachments.length > 0
          ? `\n\n_Prepared OpenAI base64 multimodal payload with ${attachments.length} image(s) (${attachments.map((a) => a.name).join(", ")}) for local VLMs such as **Qwen2.5-VL 7B**, **Pixtral 12B**, or **Gemma 3 Vision**._`
          : "";
      const ragNote =
        ragHits.length > 0
          ? `\n\n_Retrieved ${ragHits.length} local SQLite RAG chunk(s) (${ragHits.map((h) => `\`${h.filePath}:${h.startLine}-${h.endLine}\``).join(", ")}) ready for context injection._`
          : "";
      const personaLabel = activePersona ? ` · Persona: ${activePersona.name}` : "";
      const assistantMsg: StudioMessage = {
        id: assistantMsgId,
        role: "assistant",
        modelName: model.name,
        ragCitations,
        reasoning: `Active profile: ${hardware.gpus[0]?.name ?? hardware.cpu_brand} (${hardware.primary_vram_gb} GB VRAM / ${hardware.total_ram_gb} GB RAM) · Backend: ${hardware.recommended_backend.toUpperCase()} · Model: ${model.filename}${personaLabel}${ragHits.length > 0 ? ` · RAG chunks: ${ragHits.length}` : ""}${attachments.length > 0 ? ` · Vision attachments: ${attachments.length}` : ""}`,
        content:
          (allowTools
            ? `Ready to execute **${model.name}** with live SSE streaming & real workspace tools against \`${active.workspacePath}\`. Provision **llama-server** (or **MLX** on Apple Silicon) in **Customize** and load **${model.filename}** from **Model Hub** to run live edits & terminal commands.`
            : `Prompt queued for **${model.name}** (${model.uncensored ? "Uncensored / Abliterated" : "Standard"}). Provision **llama-server** / **MLX** in **Customize** (or start Ollama / LM Studio) to stream tokens 100% locally.`) +
          visionNote +
          ragNote,
        createdAt: Date.now(),
        agentSteps: allowTools
          ? [
              {
                id: previewStepId,
                tool: active.mode === "coding" ? "write_file" : "run_shell",
                title:
                  active.mode === "coding"
                    ? "Preview Patch Gate (Awaiting Live Engine)"
                    : "Agent Shell Gate (Preview)",
                target: active.workspacePath,
                status: "pending_approval",
                diffPreview:
                  active.mode === "coding"
                    ? `--- a/src/handler.ts\n+++ b/src/handler.ts\n@@ -1,3 +1,5 @@\n+// Prompt: ${displayPrompt.slice(0, 64)}\n export function handleLocalTask() {\n+  return { status: "ready", engine: "scylla-local" };\n }`
                    : `$ echo "Scylla workspace agent ready"`,
              },
            ]
          : undefined,
      };
      set((s) => ({
        generating: false,
        threads: s.threads.map((t) =>
          t.id === activeThreadId
            ? { ...t, messages: [...t.messages, assistantMsg], updatedAt: Date.now() }
            : t
        ),
      }));
      persistThread(activeThreadId);
    },

    stopGeneration: async () => {
      const reqId = get().activeStreamRequestId;
      if (reqId) {
        await cancelLocalChatStream(reqId);
      }
      set({ generating: false, activeStreamRequestId: null });
      persistThread(get().activeThreadId);
    },

    approveAgentStep: async (messageId, stepId) => {
      const cont = get().pendingContinuations[stepId];
      const { activeThreadId, threads, mcpServers } = get();
      const targetThreadId = cont?.threadId ?? activeThreadId;
      const thread = threads.find((t) => t.id === targetThreadId);
      const msg = thread?.messages.find((m) => m.id === messageId);
      const step = msg?.agentSteps?.find((st) => st.id === stepId);
      if (!step) return;

      patchMessage(targetThreadId, messageId, (m) => ({
        ...m,
        agentSteps: (m.agentSteps ?? []).map((st) =>
          st.id === stepId ? { ...st, status: "running" } : st
        ),
      }));

      let output = "";
      let failed = false;
      const workspacePath = cont?.workspacePath ?? thread?.workspacePath ?? "~/workspace";
      const args = step.rawArgs ?? {};

      try {
        if (!cont && !isTauriDesktop()) {
          output = "Approved in preview mode (no local disk changes made outside desktop build).";
        } else if (step.tool === "write_file") {
          const relPath = String(args.path ?? step.target);
          const content = String(args.content ?? "");
          await writeWorkspaceFile(workspacePath, relPath, content);
          output = `Successfully wrote ${relPath} (${content.length} bytes).`;
        } else if (step.tool === "run_shell") {
          const cmd = String(args.command ?? "");
          const shellRes = await runWorkspaceShellCommand(workspacePath, cmd);
          output = [
            `exit_code=${shellRes.exit_code}${shellRes.timed_out ? " (timed out)" : ""}`,
            shellRes.stdout ? `stdout:\n${shellRes.stdout}` : "",
            shellRes.stderr ? `stderr:\n${shellRes.stderr}` : "",
          ]
            .filter(Boolean)
            .join("\n");
          failed = shellRes.exit_code !== 0;
        } else if (step.tool === "mcp_tool") {
          const srv = mcpServers.find((s) => s.id === step.mcpServerId);
          if (!srv) throw new Error(`MCP server '${step.mcpServerId ?? "unknown"}' not found`);
          const res = await callMcpTool(srv, step.mcpToolName ?? "", args);
          output = res.content;
          failed = res.is_error;
        }
      } catch (err) {
        failed = true;
        output = `Execution failed: ${err instanceof Error ? err.message : String(err)}`;
      }

      patchMessage(targetThreadId, messageId, (m) => ({
        ...m,
        agentSteps: (m.agentSteps ?? []).map((st) =>
          st.id === stepId
            ? { ...st, status: failed ? "error" : "completed", output: output.slice(0, 2000) }
            : st
        ),
      }));
      persistThread(targetThreadId);

      if (cont) {
        set((s) => {
          const next = { ...s.pendingContinuations };
          delete next[stepId];
          return { pendingContinuations: next };
        });

        const nextHistory: ChatMessagePayload[] = [
          ...cont.messages,
          {
            role: "tool",
            tool_call_id: cont.toolCall.id,
            name: cont.toolCall.function.name,
            content: output.slice(0, 8000),
          },
        ];

        try {
          await runAgentTurn({
            threadId: cont.threadId,
            messageId: cont.messageId,
            endpoint: cont.endpoint,
            modelName: cont.modelName,
            workspacePath: cont.workspacePath,
            messages: nextHistory,
            allowTools: true,
            iteration: cont.iteration,
          });
        } catch (err) {
          patchMessage(cont.threadId, cont.messageId, (m) => ({
            ...m,
            streaming: false,
            content:
              (m.content ? `${m.content}\n\n` : "") +
              `Agent continuation error: ${err instanceof Error ? err.message : String(err)}`,
          }));
          set({ generating: false, activeStreamRequestId: null });
          persistThread(cont.threadId);
        }
      }
    },

    rejectAgentStep: async (messageId, stepId) => {
      const cont = get().pendingContinuations[stepId];
      const targetThreadId = cont?.threadId ?? get().activeThreadId;

      patchMessage(targetThreadId, messageId, (m) => ({
        ...m,
        agentSteps: (m.agentSteps ?? []).map((st) =>
          st.id === stepId
            ? { ...st, status: "rejected", output: "Rejected by user." }
            : st
        ),
      }));
      persistThread(targetThreadId);

      if (cont) {
        set((s) => {
          const next = { ...s.pendingContinuations };
          delete next[stepId];
          return { pendingContinuations: next };
        });

        const nextHistory: ChatMessagePayload[] = [
          ...cont.messages,
          {
            role: "tool",
            tool_call_id: cont.toolCall.id,
            name: cont.toolCall.function.name,
            content:
              "User rejected this tool execution. Do not retry the same action; summarize or ask how to proceed.",
          },
        ];

        try {
          await runAgentTurn({
            threadId: cont.threadId,
            messageId: cont.messageId,
            endpoint: cont.endpoint,
            modelName: cont.modelName,
            workspacePath: cont.workspacePath,
            messages: nextHistory,
            allowTools: true,
            iteration: cont.iteration,
          });
        } catch {
          set({ generating: false, activeStreamRequestId: null });
          persistThread(cont.threadId);
        }
      }
    },

    transcribeAudioBlob: async (params) => {
      set({ audioBusy: true, audioError: null });
      const { sidecars, hardware, companionConfig, companionRemote } = get();
      const whisperSidecar = sidecars.find((s) => s.kind === "whisper_server");
      const useCompanionWhisper =
        isAndroidHardware(hardware) &&
        companionConfig.enabled &&
        Boolean(companionRemote?.reachable && companionRemote?.authenticated && companionRemote?.whisperOnline);
      try {
        const res = useCompanionWhisper
          ? await transcribeViaCompanion(params)
          : await transcribeLocalAudio({
              ...params,
              whisperEndpoint: whisperSidecar?.endpoint,
            });
        const item: TranscriptHistoryItem = {
          id: `tr-${Date.now()}`,
          sourceName: params.filename,
          text: res.text,
          language: res.language,
          engine: res.engine,
          elapsedMs: res.elapsedMs,
          createdAt: Date.now(),
        };
        set((s) => ({
          audioBusy: false,
          transcripts: [item, ...s.transcripts].slice(0, 30),
        }));
        return res;
      } catch (err) {
        set({
          audioBusy: false,
          audioError: err instanceof Error ? err.message : String(err),
        });
        return null;
      }
    },

    appendLocalTranscript: (params) => {
      const cleaned = params.text.trim();
      if (!cleaned) return;
      const item: TranscriptHistoryItem = {
        id: `tr-${Date.now()}`,
        sourceName: params.sourceName,
        text: cleaned,
        language: params.language ?? null,
        engine: params.engine,
        elapsedMs: params.elapsedMs,
        createdAt: Date.now(),
      };
      set((s) => ({
        audioError: null,
        transcripts: [item, ...s.transcripts].slice(0, 30),
      }));
    },

    speakLocalText: async (params) => {
      set({ audioError: null });
      try {
        return await synthesizeLocalTts(params);
      } catch (err) {
        set({ audioError: err instanceof Error ? err.message : String(err) });
        return null;
      }
    },

    sendTranscriptToChat: async (text) => {
      const cleaned = text.trim();
      if (!cleaned) return;
      get().setActiveNav("chat");
      await get().sendPrompt(cleaned);
    },

    saveMcpServer: async (server) => {
      set({ mcpBusy: true, mcpError: null });
      try {
        const list = await upsertMcpServer(server);
        set({ mcpServers: list, mcpBusy: false });
      } catch (err) {
        set({
          mcpBusy: false,
          mcpError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    deleteMcpServer: async (serverId) => {
      set({ mcpBusy: true, mcpError: null });
      try {
        const list = await removeMcpServer(serverId);
        set((s) => ({
          mcpServers: list,
          mcpTools: s.mcpTools.filter((t) => t.server_id !== serverId),
          mcpBusy: false,
        }));
      } catch (err) {
        set({
          mcpBusy: false,
          mcpError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    discoverMcpTools: async (server) => {
      set({ mcpBusy: true, mcpError: null });
      try {
        const targets = server
          ? [server]
          : get().mcpServers.filter((s) => s.enabled);
        const discovered: McpToolInfo[] = [];
        for (const srv of targets) {
          const tools = await listMcpServerTools(srv);
          discovered.push(...tools);
        }
        set((s) => ({
          mcpTools: server
            ? [...s.mcpTools.filter((t) => t.server_id !== server.id), ...discovered]
            : discovered,
          mcpBusy: false,
        }));
      } catch (err) {
        set({
          mcpBusy: false,
          mcpError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    savePersona: async (persona) => {
      set({ personaError: null });
      try {
        const list = await upsertPersona(persona);
        set({ personas: list });
      } catch (err) {
        set({ personaError: err instanceof Error ? err.message : String(err) });
      }
    },

    pinPersona: async (personaId) => {
      set({ personaError: null });
      try {
        const list = await togglePersonaPin(personaId);
        set({ personas: list });
      } catch (err) {
        set({ personaError: err instanceof Error ? err.message : String(err) });
      }
    },

    removePersona: async (personaId) => {
      set({ personaError: null });
      try {
        const list = await deletePersona(personaId);
        set((s) => ({
          personas: list,
          threads: s.threads.map((t) => (t.personaId === personaId ? { ...t, personaId: null } : t)),
        }));
      } catch (err) {
        set({ personaError: err instanceof Error ? err.message : String(err) });
      }
    },

    indexActiveWorkspaceRag: async (customPath) => {
      const active = get().threads.find((t) => t.id === get().activeThreadId);
      const targetPath = (customPath ?? active?.workspacePath ?? "").trim();
      if (!targetPath) {
        set({ ragError: "Specify a workspace folder path to index." });
        return;
      }
      set({ ragBusy: true, ragError: null });
      try {
        await indexRagWorkspace(targetPath);
        const sources = await listRagSources();
        set({ ragSources: sources, ragBusy: false });
      } catch (err) {
        set({
          ragBusy: false,
          ragError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    indexRagNoteOrFile: async (params) => {
      set({ ragBusy: true, ragError: null });
      try {
        await indexRagDocument(params);
        const sources = await listRagSources();
        set({ ragSources: sources, ragBusy: false });
      } catch (err) {
        set({
          ragBusy: false,
          ragError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    removeRagSource: async (sourceId) => {
      set({ ragBusy: true, ragError: null });
      try {
        const sources = await deleteRagSource(sourceId);
        set((s) => ({
          ragSources: sources,
          ragSearchHits: s.ragSearchHits.filter((h) => h.sourceId !== sourceId),
          ragBusy: false,
        }));
      } catch (err) {
        set({
          ragBusy: false,
          ragError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    queryRagKnowledge: async (query) => {
      if (!query.trim()) {
        set({ ragSearchHits: [], ragError: null });
        return;
      }
      set({ ragBusy: true, ragError: null });
      try {
        const hits = await searchRagKnowledge(query, 6);
        set({ ragSearchHits: hits, ragBusy: false });
      } catch (err) {
        set({
          ragBusy: false,
          ragError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    changeUpdateChannel: async (channel) => {
      set({ updateError: null, updateProgress: null, updateInstallResult: null });
      try {
        const cfg = await setUpdateChannel(channel);
        set({ updaterConfig: cfg, updateCheck: null });
      } catch (err) {
        set({ updateError: err instanceof Error ? err.message : String(err) });
      }
    },

    checkForAppUpdates: async () => {
      const channel = get().updaterConfig?.channel ?? "beta";
      set({ checkingUpdates: true, updateError: null });
      try {
        const res = await checkAppUpdates(channel);
        set({ updateCheck: res, checkingUpdates: false });
      } catch (err) {
        set({
          checkingUpdates: false,
          updateError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    installSelectedUpdate: async () => {
      const channel = get().updaterConfig?.channel ?? "beta";
      set({
        updateInstalling: true,
        updateError: null,
        updateInstallResult: null,
        updateProgress: {
          stage: "checking",
          version: get().updateCheck?.latestVersion ?? "latest",
          downloaded: 0,
          total: null,
          percent: 5,
          detail: `Preparing signed ${channel} update...`,
        },
      });
      try {
        const result = await installAppUpdate(channel);
        set({
          updateInstalling: false,
          updateInstallResult: result,
        });
        if (result.installed && result.needsRelaunch) {
          setTimeout(() => {
            void relaunchApp();
          }, 1200);
        }
      } catch (err) {
        set({
          updateInstalling: false,
          updateProgress: null,
          updateError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    relaunchAfterUpdate: async () => {
      try {
        await relaunchApp();
      } catch (err) {
        set({ updateError: err instanceof Error ? err.message : String(err) });
      }
    },

    refreshMobileEngine: async () => {
      try {
        const [mobileEngine, runtimes] = await Promise.all([
          getMobileEngineStatus(),
          detectLocalRuntimes(),
        ]);
        set({ mobileEngine, runtimes });
      } catch {
        // ignore transient refresh failures
      }
    },

    loadOnDeviceMobileModel: async (model) => {
      const { hardware, installedModels } = get();
      const local = installedModels.find((f) => f.filename === model.filename);
      if (!local) {
        set({
          mobileEngineError: `Download ${model.filename} from Model Hub first before loading on-device.`,
        });
        return;
      }
      const elig = evaluateEligibility(hardware, model);
      set({ mobileEngineBusy: true, mobileEngineError: null });
      try {
        const mobileEngine = await loadMobileModel({
          modelPath: local.path,
          ctxSize: Math.min(model.contextLength ?? 4096, 4096),
          gpuLayers: elig.recommended_gpu_layers,
        });
        const runtimes = await detectLocalRuntimes();
        set({ mobileEngine, runtimes, mobileEngineBusy: false });
      } catch (err) {
        set({
          mobileEngineBusy: false,
          mobileEngineError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    unloadOnDeviceMobileModel: async () => {
      set({ mobileEngineBusy: true, mobileEngineError: null });
      try {
        const mobileEngine = await unloadMobileModel();
        const runtimes = await detectLocalRuntimes();
        set({ mobileEngine, runtimes, mobileEngineBusy: false });
      } catch (err) {
        set({
          mobileEngineBusy: false,
          mobileEngineError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    startDesktopCompanionHost: async (port) => {
      set({ companionBusy: true, companionError: null });
      try {
        const companionHost = await startCompanionHost(port);
        set({ companionHost, companionBusy: false });
      } catch (err) {
        set({
          companionBusy: false,
          companionError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    stopDesktopCompanionHost: async () => {
      set({ companionBusy: true, companionError: null });
      try {
        const companionHost = await stopCompanionHost();
        set({ companionHost, companionBusy: false });
      } catch (err) {
        set({
          companionBusy: false,
          companionError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    rotateDesktopCompanionToken: async () => {
      set({ companionBusy: true, companionError: null });
      try {
        const companionHost = await rotateCompanionToken();
        set({ companionHost, companionBusy: false });
      } catch (err) {
        set({
          companionBusy: false,
          companionError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    updateCompanionClientConfig: async (config) => {
      set({ companionBusy: true, companionError: null });
      try {
        const saved = await saveCompanionClientConfig(config);
        let companionRemote: CompanionRemoteStatus | null = null;
        if (saved.enabled && saved.host && saved.token) {
          companionRemote = await probeCompanionHost(saved.host, saved.token);
        }
        set({ companionConfig: saved, companionRemote, companionBusy: false });
      } catch (err) {
        set({
          companionBusy: false,
          companionError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    pairCompanionFromUri: async (uri) => {
      set({ companionBusy: true, companionError: null });
      try {
        const parsed = await parseCompanionPairingUri(uri);
        const saved = await saveCompanionClientConfig(parsed);
        const companionRemote = await probeCompanionHost(saved.host, saved.token);
        set({ companionConfig: saved, companionRemote, companionBusy: false });
      } catch (err) {
        set({
          companionBusy: false,
          companionError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    testCompanionConnection: async () => {
      const { companionConfig } = get();
      if (!companionConfig.host || !companionConfig.token) {
        set({
          companionError: "Enter Desktop LAN Host & Bearer Token (or paste a Pairing URI) first.",
        });
        return null;
      }
      set({ companionBusy: true, companionError: null });
      try {
        const remote = await probeCompanionHost(companionConfig.host, companionConfig.token);
        set({ companionRemote: remote, companionBusy: false });
        return remote;
      } catch (err) {
        set({
          companionBusy: false,
          companionError: err instanceof Error ? err.message : String(err),
        });
        return null;
      }
    },

    updateTheme: (patch) => {
      const next = { ...get().theme, ...patch };
      applyThemeCssVars(next);
      try {
        localStorage.setItem("scylla.theme.v1", JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      set({ theme: next });
    },
  };
});

function pickBestModelForMode(
  hw: HardwareProfile,
  mode: StudioThread["mode"],
  uncensoredOnly: boolean
): CatalogModel {
  const categoryMatches = CURATED_MODELS.filter(
    (m) =>
      (m.category === mode || m.secondaryCategories?.includes(mode)) &&
      (!uncensoredOnly || m.uncensored)
  );
  const pool = categoryMatches.length > 0 ? categoryMatches : CURATED_MODELS;
  const ranked = rankBestForDevice(hw, pool);
  return ranked[0]?.model ?? CURATED_MODELS[0];
}
