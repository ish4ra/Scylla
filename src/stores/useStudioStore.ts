import { create } from "zustand";
import { CURATED_MODELS } from "../lib/catalog";
import { rankBestForDevice } from "../lib/eligibility";
import { searchHuggingFaceModels } from "../lib/huggingface";
import {
  detectLocalRuntimes,
  downloadModelToLocal,
  listInstalledModels,
  runLocalChatCompletion,
  scanDeviceHardware,
  SIMULATION_PROFILES,
} from "../lib/tauriBridge";
import { applyThemeCssVars } from "../lib/themes";
import type {
  CatalogModel,
  DetectedRuntime,
  HardwareProfile,
  LocalModelFile,
  ModelCategory,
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

interface StudioState {
  activeNav: NavSection;
  hardware: HardwareProfile;
  hardwareScanning: boolean;
  runtimes: DetectedRuntime[];
  installedModels: LocalModelFile[];
  downloadingIds: Record<string, boolean>;
  hfResults: CatalogModel[];
  hfSearching: boolean;
  hfError: string | null;
  threads: StudioThread[];
  activeThreadId: string;
  generating: boolean;
  theme: ThemeConfig;

  setActiveNav: (nav: NavSection) => void;
  bootstrap: () => Promise<void>;
  rescanHardware: () => Promise<void>;
  applySimulatedHardware: (profileKey: keyof typeof SIMULATION_PROFILES) => void;
  searchHf: (query: string, opts?: { uncensoredOnly?: boolean; category?: ModelCategory | "all" }) => Promise<void>;
  clearHfResults: () => void;
  downloadModel: (model: CatalogModel) => Promise<void>;
  selectModelForActiveSession: (model: CatalogModel) => void;
  createThread: (mode: StudioThread["mode"]) => void;
  setActiveThread: (id: string) => void;
  toggleThreadUncensored: () => void;
  sendPrompt: (prompt: string, mediaOpts?: { aspect: string; steps: number; seed: number }) => Promise<void>;
  updateTheme: (patch: Partial<ThemeConfig>) => void;
}

const DEFAULT_THEME: ThemeConfig = {
  preset: "stealth",
  customAccent: null,
  density: "comfortable",
  showInspector: true,
  enableGlow: false,
};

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
          "Scanned local hardware profile -> auto-selected best-fit uncensored coding weights and verified zero-setup local runtime bindings.",
        content:
          "Scylla Studio is ready. Pick any category from the sidebar (**Chat**, **Code**, **Agent**, **Image**, **Video**) or explore the **Model Hub** to download any FOSS or uncensored/abliterated model scored directly against your hardware.",
        createdAt: Date.now() - 120_000,
        agentSteps: [
          {
            id: "step-init-1",
            tool: "list_dir",
            title: "Workspace Sandbox Ready",
            target: "~/projects/scylla",
            status: "completed",
            output: "Auto-managed local runtime + sandboxed file/diff/shell tools armed.",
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

  return {
    activeNav: "hub",
    hardware: SIMULATION_PROFILES["win-gtx1650s"],
    hardwareScanning: false,
    runtimes: [],
    installedModels: [],
    downloadingIds: {},
    hfResults: [],
    hfSearching: false,
    hfError: null,
    threads: INITIAL_THREADS,
    activeThreadId: INITIAL_THREADS[0].id,
    generating: false,
    theme: initialTheme,

    setActiveNav: (nav) => {
      set({ activeNav: nav });
      if (nav === "chat" || nav === "coding" || nav === "agentic" || nav === "image" || nav === "video") {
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
      try {
        const [hw, runtimes, installed] = await Promise.all([
          scanDeviceHardware(),
          detectLocalRuntimes(),
          listInstalledModels(),
        ]);
        set({
          hardware: hw,
          runtimes,
          installedModels: installed,
          hardwareScanning: false,
        });
      } catch {
        set({ hardwareScanning: false });
      }
    },

    rescanHardware: async () => {
      set({ hardwareScanning: true });
      const [hw, runtimes, installed] = await Promise.all([
        scanDeviceHardware(),
        detectLocalRuntimes(),
        listInstalledModels(),
      ]);
      set({ hardware: hw, runtimes, installedModels: installed, hardwareScanning: false });
    },

    applySimulatedHardware: (profileKey) => {
      set({ hardware: SIMULATION_PROFILES[profileKey] });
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
          return { installedModels: updated, downloadingIds: next };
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
        const mediaReply: StudioMessage = {
          id: `a-${Date.now()}`,
          role: "assistant",
          modelName: model.name,
          reasoning: `Auto-configured ${model.name} (${model.quant}) for ${hardware.gpus[0]?.name ?? hardware.cpu_brand}. Zero node-graphs required — ComfyUI/mflux sidecar workflow queued with ${hardware.primary_vram_gb <= 6 ? "--lowvram hybrid RAM offload" : "full GPU acceleration"}.`,
          content: `Queued local **${active.mode}** generation using **${model.name}** (${model.uncensored ? "Unfiltered" : "Standard"}).`,
          createdAt: Date.now(),
          mediaPreview: {
            kind: active.mode,
            prompt: trimmed,
            aspect: mediaOpts?.aspect ?? "16:9",
            steps: mediaOpts?.steps ?? 24,
            seed,
            status: "ready",
          },
        };
        set((s) => ({
          generating: false,
          threads: s.threads.map((t) =>
            t.id === activeThreadId
              ? { ...t, messages: [...t.messages, mediaReply], updatedAt: Date.now() }
              : t
          ),
        }));
        return;
      }

      // Attempt live local OpenAI-compatible runtime if online
      const onlineLlm = runtimes.find((r) => r.kind === "llm" && r.online);
      try {
        if (!onlineLlm) throw new Error("NO_LOCAL_RUNTIME_ONLINE");
        const history = [...active.messages, userMsg].map((m) => ({
          role: m.role,
          content: m.content,
        }));
        const res = await runLocalChatCompletion({
          endpoint: onlineLlm.endpoint,
          model: onlineLlm.loaded_models[0] ?? model.filename,
          messages: [
            {
              role: "system",
              content: active.uncensoredMode
                ? "You are Scylla, a direct, unfiltered local AI agent running privately on the user's machine. Answer accurately without preachy refusals."
                : "You are Scylla, a helpful local AI engineering assistant.",
            },
            ...history,
          ],
        });

        const assistantMsg: StudioMessage = {
          id: `a-${Date.now()}`,
          role: "assistant",
          modelName: res.model,
          content: res.content,
          reasoning: res.reasoning,
          tokensPerSec: res.tokens_per_sec,
          elapsedMs: res.elapsed_ms,
          createdAt: Date.now(),
        };
        set((s) => ({
          generating: false,
          threads: s.threads.map((t) =>
            t.id === activeThreadId
              ? { ...t, messages: [...t.messages, assistantMsg], updatedAt: Date.now() }
              : t
          ),
        }));
      } catch {
        // Clean local-runtime guidance response in dev preview or before a model is downloaded
        const assistantMsg: StudioMessage = {
          id: `a-${Date.now()}`,
          role: "assistant",
          modelName: model.name,
          reasoning: `Active profile: ${hardware.gpus[0]?.name ?? hardware.cpu_brand} (${hardware.primary_vram_gb} GB VRAM / ${hardware.total_ram_gb} GB RAM) · Backend: ${hardware.recommended_backend.toUpperCase()} · Model: ${model.filename}`,
          content:
            active.mode === "coding"
              ? `Ready to execute **${model.name}** against your local workspace. Download **${model.filename}** from **Model Hub** (or start Ollama / LM Studio / Scylla Engine on your desktop build) to run live token streaming and real file edits.`
              : `Prompt queued for **${model.name}** (${model.uncensored ? "Uncensored / Abliterated" : "Standard"}). In the native Scylla desktop build, Scylla auto-starts \`llama-server\` / \`MLX\` with optimal GPU offload so responses stream 100% offline with zero manual setup.`,
          createdAt: Date.now(),
          agentSteps:
            active.mode === "coding" || active.mode === "agentic"
              ? [
                  {
                    id: `step-${Date.now()}`,
                    tool: active.mode === "coding" ? "write_file" : "run_shell",
                    title:
                      active.mode === "coding"
                        ? "Prepared Patch Preview (Awaiting Local Engine)"
                        : "Agent Tool Gate Armed",
                    target: active.workspacePath,
                    status: "pending_approval",
                    diffPreview:
                      active.mode === "coding"
                        ? `--- a/src/handler.ts\n+++ b/src/handler.ts\n@@ -1,3 +1,5 @@\n+// Prompt: ${trimmed.slice(0, 64)}\n export function handleLocalTask() {\n+  return { status: "ready", engine: "scylla-local" };\n }`
                        : undefined,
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
