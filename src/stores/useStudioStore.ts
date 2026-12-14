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
import {
  callMcpTool,
  cancelLocalChatStream,
  detectLocalRuntimes,
  downloadModelToLocal,
  inspectManagedSidecars,
  isTauriDesktop,
  listInstalledModels,
  listMcpServers,
  listMcpServerTools,
  listenTauriEvent,
  listWorkspaceFiles,
  previewWorkspaceFileDiff,
  provisionManagedSidecar,
  readWorkspaceFile,
  removeMcpServer,
  runComfyUiMedia,
  runLocalChatStream,
  runWorkspaceShellCommand,
  scanDeviceHardware,
  searchWorkspaceFiles,
  SIMULATION_PROFILES,
  startManagedComfyUi,
  startManagedLlamaServer,
  startManagedMlxServer,
  stopManagedSidecar,
  upsertMcpServer,
  writeWorkspaceFile,
} from "../lib/tauriBridge";
import { applyThemeCssVars } from "../lib/themes";
import type {
  AgentActionStep,
  CatalogModel,
  ChatMessagePayload,
  DetectedRuntime,
  DownloadProgressEvent,
  HardwareProfile,
  LocalModelFile,
  McpServerConfig,
  McpToolInfo,
  ModelCategory,
  OpenAiToolCall,
  SidecarKind,
  SidecarProgressEvent,
  SidecarStatus,
  StreamChunkEvent,
  StudioMessage,
  StudioThread,
  ThemeConfig,
} from "../types/scylla";

export type NavSection =
  | "chat"
  | "coding"
  | "agentic"
  | "image"
  | "video"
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
  toolCall: OpenAiToolCall;
  iteration: number;
}

interface StudioState {
  activeNav: NavSection;
  hardware: HardwareProfile;
  hardwareScanning: boolean;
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
  threads: StudioThread[];
  activeThreadId: string;
  generating: boolean;
  activeStreamRequestId: string | null;
  pendingContinuations: Record<string, PendingAgentContinuation>;
  theme: ThemeConfig;

  setActiveNav: (nav: NavSection) => void;
  bootstrap: () => Promise<void>;
  rescanHardware: () => Promise<void>;
  applySimulatedHardware: (profileKey: keyof typeof SIMULATION_PROFILES) => void;
  provisionSidecar: (kind: SidecarKind) => Promise<void>;
  launchLlamaWithModel: (model: CatalogModel) => Promise<void>;
  launchMlxWithModel: (modelRef: string) => Promise<void>;
  launchComfyUi: () => Promise<void>;
  stopSidecar: (kind: SidecarKind) => Promise<void>;
  searchHf: (
    query: string,
    opts?: { uncensoredOnly?: boolean; category?: ModelCategory | "all" }
  ) => Promise<void>;
  clearHfResults: () => void;
  downloadModel: (model: CatalogModel) => Promise<void>;
  selectModelForActiveSession: (model: CatalogModel) => void;
  createThread: (mode: StudioThread["mode"]) => void;
  setActiveThread: (id: string) => void;
  setThreadWorkspacePath: (path: string) => void;
  toggleThreadUncensored: () => void;
  sendPrompt: (
    prompt: string,
    mediaOpts?: { aspect: string; steps: number; seed: number }
  ) => Promise<void>;
  stopGeneration: () => Promise<void>;
  approveAgentStep: (messageId: string, stepId: string) => Promise<void>;
  rejectAgentStep: (messageId: string, stepId: string) => Promise<void>;
  saveMcpServer: (server: McpServerConfig) => Promise<void>;
  deleteMcpServer: (serverId: string) => Promise<void>;
  discoverMcpTools: (server?: McpServerConfig) => Promise<void>;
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
    updatedAt: Date.now() - 120_000,
    messages: [
      {
        id: "msg-welcome-1",
        role: "assistant",
        modelName: "Qwen 2.5 Coder 7B Abliterated",
        reasoning:
          "Scanned local hardware profile -> auto-selected best-fit uncensored coding weights and armed SSE token streaming, workspace diff approvals, and MCP tool bridge.",
        content:
          "Scylla Studio Phase 2 is ready. Provision **llama-server**, **MLX**, or **ComfyUI** with one click in **Customize**, download any FOSS/uncensored model in **Model Hub**, or start streaming & running workspace agent tools right here.",
        createdAt: Date.now() - 120_000,
        agentSteps: [
          {
            id: "step-init-1",
            tool: "list_dir",
            title: "Workspace Sandbox + MCP Bridge Armed",
            target: "~/projects/scylla",
            status: "completed",
            output:
              "Live SSE streaming, unified file diff approval gates, shell timeout guard, and MCP JSON-RPC client ready.",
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
      return;
    }

    // Append the assistant tool_calls turn to protocol history
    const assistantTurn: ChatMessagePayload = {
      role: "assistant",
      content: res.content || "",
      tool_calls: res.tool_calls,
    };
    const nextHistory: ChatMessagePayload[] = [...messages, assistantTurn];

    // Execute read-only tools automatically; pause on first approval-gated tool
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
        // Approval-gated tool: write_file, run_shell, or MCP tool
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
        return;
      }
    }

    // All tools in this turn were read-only: continue the agent loop automatically!
    await runAgentTurn({
      threadId,
      messageId,
      endpoint,
      modelName,
      workspacePath,
      messages: nextHistory,
      allowTools,
      iteration: iteration + 1,
    });
  };

  return {
    activeNav: "hub",
    hardware: SIMULATION_PROFILES["win-gtx1650s"],
    hardwareScanning: false,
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
    threads: INITIAL_THREADS,
    activeThreadId: INITIAL_THREADS[0].id,
    generating: false,
    activeStreamRequestId: null,
    pendingContinuations: {},
    theme: initialTheme,

    setActiveNav: (nav) => {
      set({ activeNav: nav });
      if (
        nav === "chat" ||
        nav === "coding" ||
        nav === "agentic" ||
        nav === "image" ||
        nav === "video"
      ) {
        const { threads, activeThreadId, hardware } = get();
        const current = threads.find((t) => t.id === activeThreadId);
        if (!current || current.mode !== nav) {
          const existing = threads.find((t) => t.mode === nav);
          if (existing) {
            set({ activeThreadId: existing.id });
          } else {
            const best = pickBestModelForMode(hardware, nav, true);
            const newThread: StudioThread = {
              id: `thread-${nav}-${Date.now()}`,
              title: `${nav.charAt(0).toUpperCase() + nav.slice(1)} Studio`,
              mode: nav,
              modelId: best.id,
              uncensoredMode: true,
              workspacePath: "~/workspace",
              messages: [],
              updatedAt: Date.now(),
            };
            set({
              threads: [newThread, ...threads],
              activeThreadId: newThread.id,
            });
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

        void listenTauriEvent<StreamChunkEvent>("scylla://chat-stream", (evt) => {
          set((s) => ({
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
          }));
        });
      }

      try {
        const hw = await scanDeviceHardware();
        const [runtimes, installed, sidecars, mcpServers] = await Promise.all([
          detectLocalRuntimes(),
          listInstalledModels(),
          inspectManagedSidecars(hw),
          listMcpServers(),
        ]);
        set({
          hardware: hw,
          runtimes,
          installedModels: installed,
          sidecars,
          mcpServers,
          hardwareScanning: false,
        });
      } catch {
        set({ hardwareScanning: false });
      }
    },

    rescanHardware: async () => {
      set({ hardwareScanning: true });
      const hw = await scanDeviceHardware();
      const [runtimes, installed, sidecars] = await Promise.all([
        detectLocalRuntimes(),
        listInstalledModels(),
        inspectManagedSidecars(hw),
      ]);
      set({
        hardware: hw,
        runtimes,
        installedModels: installed,
        sidecars,
        hardwareScanning: false,
      });
    },

    applySimulatedHardware: (profileKey) => {
      const hw = SIMULATION_PROFILES[profileKey];
      set({ hardware: hw });
      void inspectManagedSidecars(hw).then((sidecars) => set({ sidecars }));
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
      set((s) => ({ downloadingIds: { ...s.downloadingIds, [model.id]: true } }));
      try {
        await downloadModelToLocal(model.downloadUrl, model.filename);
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
                format: model.filename.endsWith(".safetensors") ? "safetensors" : "gguf",
              },
            ];
        set((s) => {
          const next = { ...s.downloadingIds };
          delete next[model.id];
          const nextProg = { ...s.downloadProgress };
          delete nextProg[model.filename];
          return { installedModels: updated, downloadingIds: next, downloadProgress: nextProg };
        });
      } catch {
        set((s) => {
          const next = { ...s.downloadingIds };
          delete next[model.id];
          return { downloadingIds: next };
        });
      }
    },

    selectModelForActiveSession: (model) => {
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
              ? { ...t, modelId: model.id, uncensoredMode: model.uncensored }
              : t
          ),
        });
      } else {
        const created: StudioThread = {
          id: `thread-${targetMode}-${Date.now()}`,
          title: `${model.name}`,
          mode: targetMode,
          modelId: model.id,
          uncensoredMode: model.uncensored,
          workspacePath: "~/workspace",
          messages: [],
          updatedAt: Date.now(),
        };
        set({
          activeNav: targetMode,
          activeThreadId: created.id,
          threads: [created, ...threads],
        });
      }
    },

    createThread: (mode) => {
      const best = pickBestModelForMode(get().hardware, mode, true);
      const created: StudioThread = {
        id: `thread-${mode}-${Date.now()}`,
        title: `New ${mode.charAt(0).toUpperCase() + mode.slice(1)} Session`,
        mode,
        modelId: best.id,
        uncensoredMode: true,
        workspacePath: "~/workspace",
        messages: [],
        updatedAt: Date.now(),
      };
      set((s) => ({
        activeNav: mode,
        activeThreadId: created.id,
        threads: [created, ...s.threads],
      }));
    },

    setActiveThread: (id) => {
      const found = get().threads.find((t) => t.id === id);
      if (found) {
        set({ activeThreadId: id, activeNav: found.mode });
      }
    },

    setThreadWorkspacePath: (path) => {
      const { activeThreadId, threads } = get();
      set({
        threads: threads.map((t) =>
          t.id === activeThreadId ? { ...t, workspacePath: path } : t
        ),
      });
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
            ? { ...t, uncensoredMode: nextUncensored, modelId: best.id }
            : t
        ),
      });
    },

    sendPrompt: async (prompt, mediaOpts) => {
      const trimmed = prompt.trim();
      if (!trimmed) return;
      const { threads, activeThreadId, runtimes, hfResults, hardware } = get();
      const active = threads.find((t) => t.id === activeThreadId);
      if (!active) return;

      const allModels = [...CURATED_MODELS, ...hfResults];
      const model =
        allModels.find((m) => m.id === active.modelId) ??
        pickBestModelForMode(hardware, active.mode, active.uncensoredMode);

      const userMsg: StudioMessage = {
        id: `u-${Date.now()}`,
        role: "user",
        content: trimmed,
        createdAt: Date.now(),
      };

      const nextTitle =
        active.messages.length === 0
          ? trimmed.slice(0, 40) + (trimmed.length > 40 ? "…" : "")
          : active.title;

      set({
        generating: true,
        threads: threads.map((t) =>
          t.id === activeThreadId
            ? { ...t, title: nextTitle, updatedAt: Date.now(), messages: [...t.messages, userMsg] }
            : t
        ),
      });

      // Handle Image / Video lane cleanly without exposing node graphs
      if (active.mode === "image" || active.mode === "video") {
        const seed = mediaOpts?.seed ?? Math.floor(Math.random() * 9_999_999);
        const aspect = mediaOpts?.aspect ?? "16:9";
        const steps = mediaOpts?.steps ?? 24;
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
            prompt: trimmed,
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

        if (comfyOnline && isTauriDesktop()) {
          try {
            const dims = aspectToDimensions(aspect);
            const rendered = await runComfyUiMedia({
              comfyEndpoint: comfyOnline.endpoint,
              prompt: trimmed,
              width: dims.width,
              height: dims.height,
              steps,
              seed,
              kind: active.mode,
            });
            patchMessage(activeThreadId, msgId, (m) => ({
              ...m,
              elapsedMs: rendered.elapsed_ms,
              content: `Rendered **${rendered.filename}** locally in ${(rendered.elapsed_ms / 1000).toFixed(1)}s.`,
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
        return;
      }

      // Live local OpenAI-compatible SSE streaming + agent tool loop
      const onlineLlm = runtimes.find((r) => r.kind === "llm" && r.online);
      const allowTools = active.mode === "coding" || active.mode === "agentic";
      const assistantMsgId = `a-${Date.now()}`;

      if (onlineLlm && isTauriDesktop()) {
        const placeholder: StudioMessage = {
          id: assistantMsgId,
          role: "assistant",
          modelName: onlineLlm.loaded_models[0] ?? model.name,
          content: "",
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

        const systemPrompt = active.uncensoredMode
          ? allowTools
            ? `You are Scylla, a direct, unfiltered local AI coding & autonomous agent running privately on the user's machine. Active workspace: ${active.workspacePath}. Use the provided workspace and MCP tools when helpful. Never invent file contents without reading them first.`
            : "You are Scylla, a direct, unfiltered local AI assistant running privately on the user's machine. Answer accurately without preachy refusals."
          : allowTools
            ? `You are Scylla, a helpful local AI engineering agent. Active workspace: ${active.workspacePath}. Use workspace tools carefully and inspect files before editing.`
            : "You are Scylla, a helpful local AI engineering assistant.";

        const protocolHistory: ChatMessagePayload[] = [
          { role: "system", content: systemPrompt },
          ...[...active.messages, userMsg].map((m) => ({
            role: m.role,
            content: m.content,
          })),
        ];

        try {
          await runAgentTurn({
            threadId: activeThreadId,
            messageId: assistantMsgId,
            endpoint: onlineLlm.endpoint,
            modelName: onlineLlm.loaded_models[0] ?? model.filename,
            workspacePath: active.workspacePath,
            messages: protocolHistory,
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
          return;
        }
      }

      // Clean preview / offline guidance response before a local sidecar is started
      const previewStepId = `step-${Date.now()}`;
      const assistantMsg: StudioMessage = {
        id: assistantMsgId,
        role: "assistant",
        modelName: model.name,
        reasoning: `Active profile: ${hardware.gpus[0]?.name ?? hardware.cpu_brand} (${hardware.primary_vram_gb} GB VRAM / ${hardware.total_ram_gb} GB RAM) · Backend: ${hardware.recommended_backend.toUpperCase()} · Model: ${model.filename}`,
        content: allowTools
          ? `Ready to execute **${model.name}** with live SSE streaming & real workspace tools against \`${active.workspacePath}\`. Provision **llama-server** (or **MLX** on Apple Silicon) in **Customize** and load **${model.filename}** from **Model Hub** to run live edits & terminal commands.`
          : `Prompt queued for **${model.name}** (${model.uncensored ? "Uncensored / Abliterated" : "Standard"}). Provision **llama-server** / **MLX** in **Customize** (or start Ollama / LM Studio) to stream tokens 100% locally.`,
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
                    ? `--- a/src/handler.ts\n+++ b/src/handler.ts\n@@ -1,3 +1,5 @@\n+// Prompt: ${trimmed.slice(0, 64)}\n export function handleLocalTask() {\n+  return { status: "ready", engine: "scylla-local" };\n }`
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
    },

    stopGeneration: async () => {
      const reqId = get().activeStreamRequestId;
      if (reqId) {
        await cancelLocalChatStream(reqId);
      }
      set({ generating: false, activeStreamRequestId: null });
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
            content: "User rejected this tool execution. Do not retry the same action; summarize or ask how to proceed.",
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
        }
      }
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
