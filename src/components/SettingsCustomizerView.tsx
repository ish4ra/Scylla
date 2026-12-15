import { useRef, useState } from "react";
import {
  Activity,
  ArrowUpCircle,
  BookOpen,
  Check,
  Copy,
  Cpu,
  Database,
  Download,
  ExternalLink,
  FileUp,
  FolderSearch,
  KeyRound,
  Loader2,
  Monitor,
  Palette,
  Pencil,
  Pin,
  Play,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Wifi,
} from "lucide-react";
import { SCYLLA_AURORA_TOKENS, THEME_PRESETS } from "../lib/themes";
import { isAndroidHardware, isTauriDesktop, SIMULATION_PROFILES } from "../lib/tauriBridge";
import { useStudioStore } from "../stores/useStudioStore";
import type { McpTransport, PersonaPreset, ThemePresetId, UpdateChannel } from "../types/scylla";
import { TelemetryHud } from "./TelemetryHud";

const QUICK_ACCENTS = [
  { label: "Default", value: null },
  { label: "Aurora Violet", value: SCYLLA_AURORA_TOKENS.violetFrontStrands },
  { label: "Violet Glow", value: SCYLLA_AURORA_TOKENS.violetHighlight },
  { label: "Aurora Teal", value: SCYLLA_AURORA_TOKENS.tealBlueTransition },
  { label: "Indigo", value: SCYLLA_AURORA_TOKENS.indigoTransition },
  { label: "Silver", value: "#E4E4E7" },
];

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function SettingsCustomizerView() {
  const {
    theme,
    updateTheme,
    hardware,
    runtimes,
    sidecars,
    sidecarBusy,
    sidecarProgress,
    sidecarError,
    installedModels,
    mobileEngine,
    mobileEngineBusy,
    mobileEngineError,
    companionHost,
    companionConfig,
    companionRemote,
    companionBusy,
    companionError,
    mcpServers,
    mcpTools,
    mcpBusy,
    mcpError,
    personas,
    personaError,
    ragSources,
    ragBusy,
    ragError,
    ragSearchHits,
    dbPath,
    threads,
    activeThreadId,
    updaterConfig,
    updateCheck,
    checkingUpdates,
    updateInstalling,
    updateProgress,
    updateInstallResult,
    updateError,
    rescanHardware,
    applySimulatedHardware,
    unloadOnDeviceMobileModel,
    startDesktopCompanionHost,
    stopDesktopCompanionHost,
    rotateDesktopCompanionToken,
    updateCompanionClientConfig,
    pairCompanionFromUri,
    testCompanionConnection,
    provisionSidecar,
    launchComfyUi,
    launchMlxWithModel,
    launchWhisperServer,
    stopSidecar,
    saveMcpServer,
    deleteMcpServer,
    discoverMcpTools,
    savePersona,
    pinPersona,
    removePersona,
    indexActiveWorkspaceRag,
    indexRagNoteOrFile,
    removeRagSource,
    queryRagKnowledge,
    changeUpdateChannel,
    checkForAppUpdates,
    installSelectedUpdate,
    relaunchAfterUpdate,
  } = useStudioStore();

  const isMobileHw = isAndroidHardware(hardware);
  const activeThread = threads.find((t) => t.id === activeThreadId) ?? threads[0];

  const [companionHostInput, setCompanionHostInput] = useState(companionConfig.host || "");
  const [companionTokenInput, setCompanionTokenInput] = useState(companionConfig.token || "");
  const [companionUriInput, setCompanionUriInput] = useState("");
  const [copiedPairText, setCopiedPairText] = useState<string | null>(null);

  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<McpTransport>("stdio");
  const [mcpCommand, setMcpCommand] = useState("npx");
  const [mcpArgs, setMcpArgs] = useState("-y @modelcontextprotocol/server-filesystem .");
  const [mcpUrl, setMcpUrl] = useState("http://127.0.0.1:3001/mcp");
  const [mlxModelRef, setMlxModelRef] = useState("mlx-community/Qwen2.5-Coder-7B-Instruct-4bit");
  const [whisperModelRef, setWhisperModelRef] = useState("ggml-base.en.bin");
  const [showSigningGuide, setShowSigningGuide] = useState(false);

  // Persona editor state
  const [editingPersonaId, setEditingPersonaId] = useState<string | null>(null);
  const [personaName, setPersonaName] = useState("");
  const [personaDesc, setPersonaDesc] = useState("");
  const [personaPrompt, setPersonaPrompt] = useState("");
  const [personaTemp, setPersonaTemp] = useState(0.7);
  const [personaPinned, setPersonaPinned] = useState(false);

  // Local SQLite RAG state
  const [ragFolderInput, setRagFolderInput] = useState(
    activeThread?.workspacePath ?? "~/projects/scylla"
  );
  const [ragNoteTitle, setRagNoteTitle] = useState("");
  const [ragNoteBody, setRagNoteBody] = useState("");
  const [ragTestQuery, setRagTestQuery] = useState("");
  const ragFileInputRef = useRef<HTMLInputElement | null>(null);

  const handleAddMcp = async () => {
    if (!mcpName.trim()) return;
    const id = mcpName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    await saveMcpServer({
      id: id || `mcp-${Date.now()}`,
      name: mcpName.trim(),
      transport: mcpTransport,
      command: mcpTransport === "stdio" ? mcpCommand.trim() : null,
      args: mcpTransport === "stdio" ? mcpArgs.trim().split(/\s+/).filter(Boolean) : [],
      env: {},
      url: mcpTransport === "http" ? mcpUrl.trim() : null,
      enabled: true,
    });
    setMcpName("");
  };

  const handleSavePersona = async () => {
    if (!personaName.trim() || !personaPrompt.trim()) return;
    const existing = personas.find((p) => p.id === editingPersonaId);
    const now = Date.now();
    const id =
      editingPersonaId ||
      `persona-${personaName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")}-${now.toString(36)}`;
    await savePersona({
      id,
      name: personaName.trim(),
      description: personaDesc.trim(),
      systemPrompt: personaPrompt.trim(),
      temperature: personaTemp,
      pinned: personaPinned,
      isBuiltin: existing?.isBuiltin ?? false,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
    setEditingPersonaId(null);
    setPersonaName("");
    setPersonaDesc("");
    setPersonaPrompt("");
    setPersonaTemp(0.7);
    setPersonaPinned(false);
  };

  const handleEditPersona = (preset: PersonaPreset) => {
    setEditingPersonaId(preset.id);
    setPersonaName(preset.name);
    setPersonaDesc(preset.description);
    setPersonaPrompt(preset.systemPrompt);
    setPersonaTemp(preset.temperature);
    setPersonaPinned(preset.pinned);
  };

  const handleUploadRagFiles = async (files: FileList) => {
    for (const file of Array.from(files)) {
      if (file.size > 512 * 1024) continue;
      const text = await file.text();
      if (!text.trim()) continue;
      await indexRagNoteOrFile({
        name: file.name,
        content: text,
        kind: "file",
        sourcePath: file.name,
      });
    }
  };

  const handleAddRagNote = async () => {
    if (!ragNoteTitle.trim() || !ragNoteBody.trim()) return;
    await indexRagNoteOrFile({
      name: ragNoteTitle.trim(),
      content: ragNoteBody.trim(),
      kind: "note",
      sourcePath: `notes/${ragNoteTitle.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`,
    });
    setRagNoteTitle("");
    setRagNoteBody("");
  };

  return (
    <div className="h-full overflow-y-auto p-4 md:p-6 scylla-safe-bottom">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">
            {isMobileHw
              ? "Scylla Android — On-Device AI, Companion & Studio"
              : "Customize Studio, Sidecars, Companion, Updates & MCP"}
          </h1>
          <p className="text-xs mt-1" style={{ color: "var(--scylla-muted)" }}>
            {isMobileHw
              ? "Run 100% offline on-device ARM64 GGUFs, optionally pair Desktop Companion over Wi-Fi/LAN for heavy 14B–24B & ComfyUI offload, and tune Stealth Monochrome."
              : "Manage zero-setup local runtimes (llama-server, Apple Silicon MLX, ComfyUI, Whisper), pair Scylla Android over authenticated LAN, configure Stable/Beta updates, and tune Stealth UI."}
          </p>
        </div>

        {/* Android In-Process Native LLM Engine Panel (Shown on Android) */}
        {isMobileHw && (
          <section
            className="rounded-2xl border p-4 md:p-5 space-y-3"
            style={{
              backgroundColor: "var(--scylla-surface)",
              borderColor: "var(--scylla-border)",
            }}
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Smartphone className="w-4 h-4 text-[#A688F3]" />
                  In-Process On-Device LLM Engine (ARM64 NEON)
                </div>
                <p className="text-xs mt-0.5" style={{ color: "var(--scylla-muted)" }}>
                  Bundled directly inside the APK (SELinux W^X compliant · 100% offline phone CPU/RAM).
                </p>
              </div>
              <span
                className={`text-[10px] font-mono px-2.5 py-1 rounded-full ${
                  mobileEngine?.loaded
                    ? "bg-emerald-500/15 text-emerald-400"
                    : "bg-white/5 text-zinc-400"
                }`}
              >
                {mobileEngine?.loaded ? "Loaded in RAM" : "Standby"}
              </span>
            </div>

            <div
              className="rounded-xl p-3.5 border text-xs space-y-2"
              style={{
                backgroundColor: "var(--scylla-canvas)",
                borderColor: "var(--scylla-border)",
              }}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-mono text-[11px] text-zinc-300">
                  {mobileEngine?.loaded
                    ? `${mobileEngine.modelName} (${mobileEngine.contextSize} ctx${mobileEngine.mmprojLoaded ? " · Vision mmproj" : ""})`
                    : "No GGUF loaded yet — open Model Hub and tap Load On-Device."}
                </span>
                {mobileEngine?.loaded && (
                  <button
                    onClick={() => void unloadOnDeviceMobileModel()}
                    disabled={mobileEngineBusy}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-mono border border-rose-500/40 bg-rose-500/15 text-rose-300 cursor-pointer"
                  >
                    Unload (Free RAM)
                  </button>
                )}
              </div>
              <div className="text-[11px]" style={{ color: "var(--scylla-muted)" }}>
                Safe Android LMK Budget:{" "}
                <span className="text-[#2A89A0] font-mono">
                  {hardware.android_lmk_budget_gb ?? (hardware.total_ram_gb * 0.5).toFixed(1)} GB
                </span>{" "}
                / {hardware.total_ram_gb} GB RAM · Storage free: {hardware.free_disk_gb} GB
              </div>
              {mobileEngineError && (
                <div className="text-[11px] font-mono text-rose-400">{mobileEngineError}</div>
              )}
            </div>
          </section>
        )}

        {/* Hybrid Desktop Companion Mode (Authenticated LAN Offload — Both Desktop Host & Android Client) */}
        <section
          className="rounded-2xl border p-4 md:p-5 space-y-4"
          style={{
            backgroundColor: "var(--scylla-surface)",
            borderColor: "var(--scylla-border)",
          }}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Wifi className="w-4 h-4 text-[#2A89A0]" />
                {isMobileHw
                  ? "Desktop Companion Mode (Optional LAN Offload)"
                  : "Desktop Companion Host (Pair Scylla Android over LAN)"}
              </div>
              <p className="text-xs mt-0.5" style={{ color: "var(--scylla-muted)" }}>
                {isMobileHw
                  ? "Connect over home Wi-Fi with explicit Bearer token auth to offload 14B–24B LLMs & ComfyUI to your PC/Mac — automatically falls back to 100% offline on-device phone AI when away."
                  : "Opt-in authenticated LAN bridge (OFF by default). Lets your Android phone offload heavy 14B–24B LLMs, Whisper STT, and ComfyUI jobs to this machine."}
              </p>
            </div>
            {copiedPairText && (
              <span className="text-[11px] font-mono text-emerald-400">{copiedPairText}</span>
            )}
          </div>

          {companionError && (
            <div className="text-xs font-mono text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
              {companionError}
            </div>
          )}

          {!isMobileHw ? (
            /* Desktop Companion Host Controls */
            <div
              className="rounded-xl p-4 border space-y-3"
              style={{
                backgroundColor: "var(--scylla-canvas)",
                borderColor: "var(--scylla-border)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold flex items-center gap-2">
                    <span>LAN Bridge Server</span>
                    <span
                      className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${
                        companionHost?.running
                          ? "bg-emerald-500/15 text-emerald-400"
                          : "bg-white/5 text-zinc-400"
                      }`}
                    >
                      {companionHost?.running ? `Listening :${companionHost.port}` : "Stopped (Private)"}
                    </span>
                  </div>
                  <div className="text-[11px]" style={{ color: "var(--scylla-muted)" }}>
                    {companionHost?.detail ?? "Mandatory 256-bit Bearer token auth on all endpoints."}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {companionHost?.running ? (
                    <button
                      onClick={() => void stopDesktopCompanionHost()}
                      disabled={companionBusy}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium border border-rose-500/40 bg-rose-500/15 text-rose-300 cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <Square className="w-3 h-3 fill-current" /> Stop Host
                    </button>
                  ) : (
                    <button
                      onClick={() => void startDesktopCompanionHost()}
                      disabled={companionBusy}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[#2A89A0]/50 bg-[#0D4A4B]/40 text-[#2A89A0] cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <Play className="w-3 h-3" /> Enable LAN Host
                    </button>
                  )}
                  <button
                    onClick={() => void rotateDesktopCompanionToken()}
                    disabled={companionBusy}
                    title="Generate a fresh pairing token (revokes old paired devices)"
                    className="px-2.5 py-1.5 rounded-lg text-xs border cursor-pointer inline-flex items-center gap-1"
                    style={{ borderColor: "var(--scylla-border)", color: "var(--scylla-muted)" }}
                  >
                    <RotateCcw className="w-3 h-3" /> Rotate Token
                  </button>
                </div>
              </div>

              {companionHost?.running && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-2 border-t text-xs" style={{ borderColor: "var(--scylla-border)" }}>
                  <div className="space-y-1">
                    <div className="text-[10px] font-mono uppercase" style={{ color: "var(--scylla-muted)" }}>
                      LAN Address
                    </div>
                    <div className="font-mono text-[11px] bg-black/30 px-2.5 py-1.5 rounded-lg border border-white/10 truncate">
                      {companionHost.bindAddresses[0] ?? `http://127.0.0.1:${companionHost.port}`}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="text-[10px] font-mono uppercase" style={{ color: "var(--scylla-muted)" }}>
                      Pairing Token (Bearer)
                    </div>
                    <div className="flex items-center gap-1.5">
                      <code className="flex-1 font-mono text-[11px] bg-black/30 px-2.5 py-1.5 rounded-lg border border-white/10 truncate">
                        {companionHost.pairingToken}
                      </code>
                      <button
                        onClick={() => {
                          const uri = companionHost.pairingUri ?? companionHost.pairingToken;
                          void navigator.clipboard?.writeText(uri);
                          setCopiedPairText("Copied Pairing URI!");
                          setTimeout(() => setCopiedPairText(null), 2200);
                        }}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] border border-[#8162E8]/40 bg-[#8162E8]/15 text-[#A688F3] cursor-pointer inline-flex items-center gap-1 shrink-0"
                      >
                        <Copy className="w-3 h-3" /> Copy Pair URI
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Android Companion Client Controls */
            <div
              className="rounded-xl p-4 border space-y-3"
              style={{
                backgroundColor: "var(--scylla-canvas)",
                borderColor: "var(--scylla-border)",
              }}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={companionConfig.enabled}
                    onChange={(e) =>
                      void updateCompanionClientConfig({
                        ...companionConfig,
                        enabled: e.target.checked,
                        host: companionHostInput || companionConfig.host,
                        token: companionTokenInput || companionConfig.token,
                      })
                    }
                    className="accent-[#8162E8] w-4 h-4"
                  />
                  <span>Enable Desktop Companion Offload (Wi-Fi/LAN)</span>
                </label>

                <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: "var(--scylla-muted)" }}>
                  <input
                    type="checkbox"
                    checked={companionConfig.autoFallback}
                    onChange={(e) =>
                      void updateCompanionClientConfig({
                        ...companionConfig,
                        autoFallback: e.target.checked,
                      })
                    }
                    className="accent-[#2A89A0] w-3.5 h-3.5"
                  />
                  <span>Auto-fallback to offline phone AI</span>
                </label>
              </div>

              <div className="space-y-2">
                <div className="flex gap-2">
                  <input
                    value={companionUriInput}
                    onChange={(e) => setCompanionUriInput(e.target.value)}
                    placeholder="Quick Pair: paste scylla://pair?host=...&token=..."
                    className="flex-1 bg-black/30 border border-white/10 rounded-lg px-3 py-1.5 text-xs font-mono outline-none"
                  />
                  <button
                    onClick={() => {
                      if (!companionUriInput.trim()) return;
                      void pairCompanionFromUri(companionUriInput.trim()).then(() => {
                        const cfg = useStudioStore.getState().companionConfig;
                        setCompanionHostInput(cfg.host);
                        setCompanionTokenInput(cfg.token);
                        setCompanionUriInput("");
                      });
                    }}
                    disabled={companionBusy || !companionUriInput.trim()}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[#8162E8]/40 bg-[#8162E8]/20 text-[#A688F3] cursor-pointer disabled:opacity-40"
                  >
                    Pair URI
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    value={companionHostInput}
                    onChange={(e) => setCompanionHostInput(e.target.value)}
                    placeholder="Desktop LAN IP (e.g. 192.168.1.50:11445)"
                    className="bg-black/30 border border-white/10 rounded-lg px-3 py-1.5 text-xs font-mono outline-none"
                  />
                  <input
                    type="password"
                    value={companionTokenInput}
                    onChange={(e) => setCompanionTokenInput(e.target.value)}
                    placeholder="Bearer Pairing Token (scylla_...)"
                    className="bg-black/30 border border-white/10 rounded-lg px-3 py-1.5 text-xs font-mono outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() =>
                      void updateCompanionClientConfig({
                        enabled: true,
                        host: companionHostInput,
                        token: companionTokenInput,
                        autoFallback: companionConfig.autoFallback,
                      })
                    }
                    disabled={companionBusy}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[#2A89A0]/50 bg-[#0D4A4B]/40 text-[#2A89A0] cursor-pointer"
                  >
                    Save &amp; Connect
                  </button>
                  <button
                    onClick={() => void testCompanionConnection()}
                    disabled={companionBusy}
                    className="px-3 py-1.5 rounded-lg text-xs border cursor-pointer"
                    style={{ borderColor: "var(--scylla-border)", color: "var(--scylla-text)" }}
                  >
                    {companionBusy ? "Testing..." : "Test Connection"}
                  </button>
                </div>
              </div>

              {companionRemote && (
                <div className="text-[11px] font-mono rounded-lg p-2.5 border border-white/10 bg-black/30 space-y-1">
                  <div
                    className={
                      companionRemote.reachable && companionRemote.authenticated
                        ? "text-emerald-400"
                        : "text-amber-300"
                    }
                  >
                    {companionRemote.detail}
                    {companionRemote.latencyMs !== null ? ` (${companionRemote.latencyMs}ms)` : ""}
                  </div>
                  {companionRemote.desktopGpu && (
                    <div style={{ color: "var(--scylla-muted)" }}>
                      Desktop: {companionRemote.desktopGpu} ·{" "}
                      {companionRemote.loadedLlmModels.length} LLM · ComfyUI{" "}
                      {companionRemote.comfyuiOnline ? "ON" : "OFF"} · Whisper{" "}
                      {companionRemote.whisperOnline ? "ON" : "OFF"}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Auto-Managed Zero-Setup Sidecars (Desktop Only — Hidden on Android SELinux builds) */}
        {!isMobileHw && (
          <section
            className="rounded-2xl border p-5 space-y-4"
            style={{
              backgroundColor: "var(--scylla-surface)",
              borderColor: "var(--scylla-border)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Server className="w-4 h-4 text-[#A688F3]" />
                  Auto-Managed Sidecar Runtimes
                </div>
                <p className="text-xs mt-0.5" style={{ color: "var(--scylla-muted)" }}>
                  One-click hardware-targeted provisioning into <code>~/.scylla/runtimes/</code> —
                  zero terminal setup required.
                </p>
              </div>
              <button
                onClick={() => void rescanHardware()}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs border cursor-pointer"
                style={{ borderColor: "var(--scylla-border)" }}
              >
                <RefreshCw className="w-3 h-3" /> Refresh
              </button>
            </div>

          {sidecarError && (
            <div className="text-xs font-mono text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
              {sidecarError}
            </div>
          )}

          <div className="space-y-3">
            {sidecars.map((sc) => {
              const busy = Boolean(sidecarBusy[sc.kind]);
              const prog = sidecarProgress[sc.kind];
              return (
                <div
                  key={sc.kind}
                  className="rounded-xl p-4 border space-y-2.5"
                  style={{
                    backgroundColor: "var(--scylla-canvas)",
                    borderColor: "var(--scylla-border)",
                  }}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold">{sc.name}</span>
                        <span
                          className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${
                            sc.running
                              ? "bg-emerald-500/15 text-emerald-400"
                              : sc.installed
                                ? "bg-[#8162E8]/20 text-[#A688F3]"
                                : "bg-white/5 text-zinc-400"
                          }`}
                        >
                          {sc.running
                            ? `Running${sc.pid ? ` · PID ${sc.pid}` : ""}`
                            : sc.installed
                              ? `Installed${sc.version ? ` (${sc.version})` : ""}`
                              : sc.supported
                                ? "Not Installed"
                                : "Unsupported OS"}
                        </span>
                        <span
                          className="text-[10px] font-mono px-1.5 py-0.5 rounded border"
                          style={{
                            borderColor: "var(--scylla-border)",
                            color: "var(--scylla-muted)",
                          }}
                        >
                          {sc.recommended_backend}
                        </span>
                      </div>
                      <div className="text-[11px]" style={{ color: "var(--scylla-muted)" }}>
                        {sc.detail}
                      </div>
                      <div
                        className="text-[11px] font-mono"
                        style={{ color: "var(--scylla-muted)" }}
                      >
                        {sc.endpoint}
                        {sc.active_model ? ` · Active: ${sc.active_model}` : ""}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {!sc.installed && sc.supported && (
                        <button
                          onClick={() => void provisionSidecar(sc.kind)}
                          disabled={busy}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50"
                          style={{
                            backgroundColor: "var(--scylla-accent)",
                            color: "var(--scylla-accent-text)",
                          }}
                        >
                          {busy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          Auto-Install
                        </button>
                      )}

                      {sc.installed && sc.kind === "comfy_ui" && !sc.running && (
                        <button
                          onClick={() => void launchComfyUi()}
                          disabled={busy}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 transition disabled:opacity-50"
                        >
                          <Play className="w-3 h-3" /> Start Headless
                        </button>
                      )}

                      {sc.installed && sc.kind === "mlx_server" && !sc.running && (
                        <button
                          onClick={() => void launchMlxWithModel(mlxModelRef)}
                          disabled={busy}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 transition disabled:opacity-50"
                        >
                          <Play className="w-3 h-3" /> Launch MLX
                        </button>
                      )}

                      {sc.installed && sc.kind === "whisper_server" && !sc.running && (
                        <button
                          onClick={() => void launchWhisperServer(whisperModelRef)}
                          disabled={busy}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 transition disabled:opacity-50"
                        >
                          <Play className="w-3 h-3" /> Start Whisper
                        </button>
                      )}

                      {sc.running && (
                        <button
                          onClick={() => void stopSidecar(sc.kind)}
                          disabled={busy}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer border border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 transition disabled:opacity-50"
                        >
                          <Square className="w-3 h-3 fill-current" /> Stop
                        </button>
                      )}
                    </div>
                  </div>

                  {sc.kind === "mlx_server" && sc.installed && (
                    <div className="flex items-center gap-2 pt-1">
                      <span className="text-[11px] font-mono text-zinc-400">MLX Repo:</span>
                      <input
                        value={mlxModelRef}
                        onChange={(e) => setMlxModelRef(e.target.value)}
                        className="flex-1 bg-black/30 border border-white/10 rounded-lg px-2.5 py-1 text-xs font-mono outline-none"
                      />
                    </div>
                  )}

                  {sc.kind === "whisper_server" && sc.installed && (
                    <div className="flex items-center gap-2 pt-1">
                      <span className="text-[11px] font-mono text-zinc-400">Whisper Model:</span>
                      <input
                        value={whisperModelRef}
                        onChange={(e) => setWhisperModelRef(e.target.value)}
                        className="flex-1 bg-black/30 border border-white/10 rounded-lg px-2.5 py-1 text-xs font-mono outline-none"
                      />
                    </div>
                  )}

                  {sc.kind === "llama_server" && sc.installed && !sc.running && (
                    <div className="text-[11px] font-mono text-zinc-400">
                      {installedModels.length > 0
                        ? `Tip: Click "Load" on any installed GGUF in Model Hub to start llama-server with auto -ngl GPU offload & VLM --mmproj detection.`
                        : "Download a GGUF model in Model Hub to launch llama-server automatically."}
                    </div>
                  )}

                  {busy && prog && (
                    <div className="space-y-1 pt-1">
                      <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-[#8162E8] transition-all"
                          style={{ width: `${Math.round(prog.percent ?? 25)}%` }}
                        />
                      </div>
                      <div className="text-[11px] font-mono text-[#A688F3]">{prog.detail}</div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
        )}

        {/* True One-Click Tauri v2 In-App Updater & Local SQLite Storage */}
        <section
          className="rounded-2xl border p-5 space-y-4"
          style={{
            backgroundColor: "var(--scylla-surface)",
            borderColor: "var(--scylla-border)",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold">
                <ArrowUpCircle className="w-4 h-4 text-[#2A89A0]" />
                Native In-App Updates (Stable / Beta) &amp; Local SQLite Storage
              </div>
              <p className="text-xs mt-0.5" style={{ color: "var(--scylla-muted)" }}>
                Native Tauri v2 updater with minisign signature verification, live download
                progress, clean sidecar shutdown, and automatic relaunch.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => void checkForAppUpdates()}
                disabled={checkingUpdates || updateInstalling}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer disabled:opacity-50"
                style={{ borderColor: "var(--scylla-border)" }}
              >
                {checkingUpdates ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                Check for Updates
              </button>
              {updateCheck?.updateAvailable && (
                <button
                  onClick={() => void installSelectedUpdate()}
                  disabled={updateInstalling}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--scylla-accent)",
                    color: "var(--scylla-accent-text)",
                  }}
                >
                  {updateInstalling ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  {updateInstalling
                    ? "Installing..."
                    : `Install v${updateCheck.latestVersion} In-App`}
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div
              className="rounded-xl p-3.5 border space-y-2.5"
              style={{
                backgroundColor: "var(--scylla-canvas)",
                borderColor: "var(--scylla-border)",
              }}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">Release Channel</span>
                <span className="text-[11px] font-mono text-[#A688F3]">
                  v{updaterConfig?.currentVersion ?? "0.5.0-beta.1"} ·{" "}
                  {updaterConfig?.platformTarget ?? "desktop"}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(["stable", "beta"] as UpdateChannel[]).map((ch) => {
                  const active = (updaterConfig?.channel ?? "beta") === ch;
                  return (
                    <button
                      key={ch}
                      onClick={() => void changeUpdateChannel(ch)}
                      disabled={updateInstalling}
                      className="px-3 py-2 rounded-lg text-xs font-medium border transition cursor-pointer text-left space-y-0.5 disabled:opacity-50"
                      style={{
                        borderColor: active ? "#8162E8" : "var(--scylla-border)",
                        backgroundColor: active ? "rgba(129, 98, 232, 0.16)" : "transparent",
                      }}
                    >
                      <div className="flex items-center justify-between">
                        <span className="capitalize">{ch}</span>
                        {active && <Check className="w-3.5 h-3.5 text-[#A688F3]" />}
                      </div>
                      <div className="text-[10px] font-mono text-zinc-400">
                        {ch === "stable" ? "Verified stable only" : "Includes beta builds"}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-zinc-400">
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <ShieldCheck
                    className={`w-3.5 h-3.5 shrink-0 ${
                      updaterConfig?.signingConfigured ? "text-emerald-400" : "text-[#2A89A0]"
                    }`}
                  />
                  <span className="truncate">
                    {updaterConfig?.signingConfigured
                      ? "Minisign public key verified · One-click updates active"
                      : "Signing key pending CI setup"}
                  </span>
                </span>
                {!updaterConfig?.signingConfigured && (
                  <button
                    onClick={() => setShowSigningGuide((v) => !v)}
                    className="text-[10px] text-[#A688F3] hover:underline shrink-0 cursor-pointer inline-flex items-center gap-1"
                  >
                    <KeyRound className="w-3 h-3" />
                    {showSigningGuide ? "Hide Setup" : "Setup"}
                  </button>
                )}
              </div>
            </div>

            <div
              className="rounded-xl p-3.5 border space-y-2"
              style={{
                backgroundColor: "var(--scylla-canvas)",
                borderColor: "var(--scylla-border)",
              }}
            >
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Database className="w-3.5 h-3.5 text-[#2A89A0]" />
                Persistent Local SQLite Store
              </div>
              <div className="text-[11px] font-mono break-all text-zinc-300">{dbPath}</div>
              <div className="text-[11px]" style={{ color: "var(--scylla-muted)" }}>
                {threads.length} session(s) · {personas.length} persona(s) · {ragSources.length} RAG
                source(s) · WAL + FTS5 active.
              </div>
            </div>
          </div>

          {showSigningGuide && !updaterConfig?.signingConfigured && (
            <div
              className="rounded-xl p-3.5 border text-[11px] space-y-2"
              style={{
                backgroundColor: "var(--scylla-canvas)",
                borderColor: "rgba(42, 137, 160, 0.45)",
              }}
            >
              <div className="font-semibold text-[#2A89A0] flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5" />
                One-Time Signed In-App Update Setup (Zero Secrets in Git)
              </div>
              <ol className="list-decimal list-inside space-y-1 text-zinc-300">
                <li>
                  Generate a minisign keypair locally once:{" "}
                  <code className="text-[#A688F3]">
                    npx @tauri-apps/cli signer generate -w ~/.tauri/scylla.key
                  </code>
                </li>
                <li>
                  Add GitHub Repository Secret{" "}
                  <code className="text-[#A688F3]">TAURI_SIGNING_PRIVATE_KEY</code> (contents of{" "}
                  <code>scylla.key</code>) and optional{" "}
                  <code className="text-[#A688F3]">TAURI_SIGNING_PRIVATE_KEY_PASSWORD</code>.
                </li>
                <li>
                  Add GitHub Repository Variable{" "}
                  <code className="text-[#A688F3]">SCYLLA_UPDATER_PUBKEY</code> (contents of{" "}
                  <code>scylla.key.pub</code>). Future CI builds sign Windows NSIS + macOS{" "}
                  <code>.app.tar.gz</code> automatically for 100% in-app updates.
                </li>
              </ol>
            </div>
          )}

          {/* Live In-App Download / Verification / Install Progress Bar */}
          {updateProgress && (
            <div
              className="rounded-xl p-3.5 border space-y-2"
              style={{
                backgroundColor: "var(--scylla-canvas)",
                borderColor: "#8162E8",
              }}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium flex items-center gap-1.5">
                  <Loader2
                    className={`w-3.5 h-3.5 text-[#A688F3] ${
                      updateProgress.stage === "ready" ? "hidden" : "animate-spin"
                    }`}
                  />
                  {updateProgress.detail}
                </span>
                <span className="text-[11px] font-mono text-[#A688F3]">
                  {updateProgress.percent !== null ? `${Math.round(updateProgress.percent)}%` : ""}
                  {updateProgress.downloaded > 0
                    ? ` · ${formatMb(updateProgress.downloaded)}${
                        updateProgress.total ? ` / ${formatMb(updateProgress.total)}` : ""
                      }`
                    : ""}
                </span>
              </div>
              <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full transition-all duration-200 rounded-full"
                  style={{
                    width: `${Math.max(6, Math.min(100, Math.round(updateProgress.percent ?? 15)))}%`,
                    background:
                      "linear-gradient(90deg, #0D4A4B 0%, #2A89A0 42%, #8162E8 80%, #A688F3 100%)",
                  }}
                />
              </div>
            </div>
          )}

          {updateInstallResult?.installed && (
            <div className="rounded-xl p-3.5 border border-emerald-500/40 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="text-emerald-300 font-medium">
                Scylla v{updateInstallResult.version} verified &amp; installed!{" "}
                {updateInstallResult.needsRelaunch
                  ? "Relaunching automatically..."
                  : "Installer is finalizing update..."}
              </span>
              {updateInstallResult.needsRelaunch && (
                <button
                  onClick={() => void relaunchAfterUpdate()}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/30 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Restart Now
                </button>
              )}
            </div>
          )}

          {updateError && (
            <div className="text-xs font-mono text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
              {updateError}
            </div>
          )}

          {updateCheck && (
            <div
              className="rounded-xl p-3.5 border space-y-2.5"
              style={{
                backgroundColor: "var(--scylla-canvas)",
                borderColor: updateCheck.updateAvailable ? "#8162E8" : "var(--scylla-border)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold">
                  {updateCheck.updateAvailable
                    ? `Update Available: v${updateCheck.latestVersion} (${updateCheck.channel})`
                    : `Up to date on ${updateCheck.channel} channel (v${updateCheck.currentVersion})`}
                </span>
                <span className="text-[10px] font-mono text-zinc-400">
                  Source: {updateCheck.source}
                  {updateCheck.signaturePresent ? " · Signed" : ""}
                </span>
              </div>
              {updateCheck.releaseNotes && (
                <p
                  className="text-[11px] leading-relaxed whitespace-pre-wrap"
                  style={{ color: "var(--scylla-muted)" }}
                >
                  {updateCheck.releaseNotes}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-3">
                {updateCheck.updateAvailable && (
                  <button
                    onClick={() => void installSelectedUpdate()}
                    disabled={updateInstalling}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50"
                    style={{
                      backgroundColor: "var(--scylla-accent)",
                      color: "var(--scylla-accent-text)",
                    }}
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download, Verify &amp; Install
                  </button>
                )}
                {(updateCheck.downloadUrl || updateCheck.releaseUrl) && (
                  <a
                    href={updateCheck.downloadUrl || updateCheck.releaseUrl || "#"}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2A89A0] hover:underline"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    {updateCheck.updateAvailable
                      ? "Fallback: Open GitHub Release Asset"
                      : "View GitHub Releases"}
                  </a>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Local SQLite RAG / Document & Codebase Embeddings Index */}
        <section
          className="rounded-2xl border p-5 space-y-4"
          style={{
            backgroundColor: "var(--scylla-surface)",
            borderColor: "var(--scylla-border)",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold">
                <BookOpen className="w-4 h-4 text-[#2A89A0]" />
                Local RAG Knowledge &amp; Codebase Index (SQLite)
              </div>
              <p className="text-xs mt-0.5" style={{ color: "var(--scylla-muted)" }}>
                Embed local repositories, Markdown docs, or notes into{" "}
                <code>~/.scylla/scylla.db</code> for instant hybrid vector + FTS5 context injection
                during Chat, Coding &amp; Agent turns.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={ragFileInputRef}
                type="file"
                accept=".md,.txt,.rs,.ts,.tsx,.js,.jsx,.py,.json,.toml,.yaml,.yml,.sql,.html,.css,.sh"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) void handleUploadRagFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                onClick={() => ragFileInputRef.current?.click()}
                disabled={ragBusy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border cursor-pointer hover:bg-white/5 disabled:opacity-50"
                style={{ borderColor: "var(--scylla-border)" }}
              >
                <FileUp className="w-3.5 h-3.5" /> Upload Docs
              </button>
            </div>
          </div>

          {ragError && (
            <div className="text-xs font-mono text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
              {ragError}
            </div>
          )}

          {/* Index Local Workspace Folder */}
          <div
            className="rounded-xl p-3.5 border flex flex-wrap items-center gap-2"
            style={{
              backgroundColor: "var(--scylla-canvas)",
              borderColor: "var(--scylla-border)",
            }}
          >
            <FolderSearch className="w-4 h-4 text-[#A688F3] shrink-0" />
            <input
              value={ragFolderInput}
              onChange={(e) => setRagFolderInput(e.target.value)}
              placeholder="~/projects/my-repo"
              className="flex-1 min-w-48 bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono outline-none"
            />
            <button
              onClick={() => void indexActiveWorkspaceRag(ragFolderInput)}
              disabled={ragBusy || !ragFolderInput.trim()}
              className="px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              style={{
                backgroundColor: "var(--scylla-accent)",
                color: "var(--scylla-accent-text)",
              }}
            >
              {ragBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Database className="w-3.5 h-3.5" />
              )}
              Index Folder
            </button>
          </div>

          {/* Add Custom Knowledge Note */}
          <div
            className="rounded-xl p-3.5 border space-y-2"
            style={{
              backgroundColor: "var(--scylla-canvas)",
              borderColor: "var(--scylla-border)",
            }}
          >
            <div className="flex flex-wrap gap-2">
              <input
                value={ragNoteTitle}
                onChange={(e) => setRagNoteTitle(e.target.value)}
                placeholder="Note or Doc Title (e.g. API Architecture Spec)"
                className="flex-1 min-w-48 bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs outline-none"
              />
              <button
                onClick={() => void handleAddRagNote()}
                disabled={ragBusy || !ragNoteTitle.trim() || !ragNoteBody.trim()}
                className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[#2A89A0]/50 bg-[#2A89A0]/15 text-[#2A89A0] hover:bg-[#2A89A0]/25 cursor-pointer disabled:opacity-40 inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Embed Note
              </button>
            </div>
            <textarea
              rows={2}
              value={ragNoteBody}
              onChange={(e) => setRagNoteBody(e.target.value)}
              placeholder="Paste reference documentation, architecture notes, or snippets to store as local 256-dim embeddings + FTS5 chunks..."
              className="w-full bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs outline-none resize-y"
            />
          </div>

          {/* Indexed Sources List */}
          {ragSources.length > 0 && (
            <div className="space-y-2">
              {ragSources.map((src) => (
                <div
                  key={src.id}
                  className="rounded-xl p-3 border flex items-center justify-between gap-3"
                  style={{
                    backgroundColor: "var(--scylla-canvas)",
                    borderColor: "var(--scylla-border)",
                  }}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium flex items-center gap-2 flex-wrap">
                      <span>{src.name}</span>
                      <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-[#2A89A0]/15 text-[#2A89A0]">
                        {src.chunkCount} chunks
                      </span>
                      <span className="text-[10px] font-mono text-zinc-500">
                        {src.embeddingModel}
                      </span>
                    </div>
                    {src.sourcePath && (
                      <div
                        className="text-[11px] font-mono truncate"
                        style={{ color: "var(--scylla-muted)" }}
                      >
                        {src.sourcePath}
                      </div>
                    )}
                  </div>
                  <button
                    onClick={() => void removeRagSource(src.id)}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0"
                    title="Remove source from SQLite RAG index"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}

              {/* Live Retrieval Test Bar */}
              <div className="pt-1 space-y-2">
                <div className="flex items-center gap-2">
                  <div className="flex-1 flex items-center gap-1.5 bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5">
                    <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    <input
                      value={ragTestQuery}
                      onChange={(e) => setRagTestQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void queryRagKnowledge(ragTestQuery);
                      }}
                      placeholder="Test instant semantic + FTS5 chunk retrieval..."
                      className="w-full bg-transparent text-xs outline-none"
                    />
                  </div>
                  <button
                    onClick={() => void queryRagKnowledge(ragTestQuery)}
                    disabled={ragBusy || !ragTestQuery.trim()}
                    className="px-3 py-1.5 rounded-lg text-xs border border-white/10 hover:bg-white/5 cursor-pointer disabled:opacity-40"
                  >
                    Search Index
                  </button>
                </div>

                {ragSearchHits.length > 0 && (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {ragSearchHits.map((hit) => (
                      <div
                        key={hit.chunkId}
                        className="rounded-lg p-2.5 border bg-black/30 space-y-1"
                        style={{ borderColor: "var(--scylla-border)" }}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                          <span className="text-[#A688F3] truncate">
                            {hit.filePath}:{hit.startLine}-{hit.endLine}
                          </span>
                          <span className="text-[#2A89A0] shrink-0">
                            score {hit.score.toFixed(2)}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-300 line-clamp-2 whitespace-pre-wrap">
                          {hit.content}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Custom Persona / System-Prompt Presets Manager */}
        <section
          className="rounded-2xl border p-5 space-y-4"
          style={{
            backgroundColor: "var(--scylla-surface)",
            borderColor: "var(--scylla-border)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Sparkles className="w-4 h-4 text-[#A688F3]" />
                Persona &amp; System-Prompt Presets ({personas.length})
              </div>
              <p className="text-xs mt-0.5" style={{ color: "var(--scylla-muted)" }}>
                Create, edit, and pin reusable personas stored in SQLite. Switch personas per thread
                directly from the Workspace bar.
              </p>
            </div>
          </div>

          {personaError && (
            <div className="text-xs font-mono text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
              {personaError}
            </div>
          )}

          {/* Create / Edit Persona Form */}
          <div
            className="rounded-xl p-3.5 border space-y-2.5"
            style={{
              backgroundColor: "var(--scylla-canvas)",
              borderColor: "var(--scylla-border)",
            }}
          >
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
              <input
                value={personaName}
                onChange={(e) => setPersonaName(e.target.value)}
                placeholder="Persona Name (e.g. Rust Performance Engineer)"
                className="md:col-span-4 bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs outline-none"
              />
              <input
                value={personaDesc}
                onChange={(e) => setPersonaDesc(e.target.value)}
                placeholder="Short description"
                className="md:col-span-5 bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs outline-none"
              />
              <div className="md:col-span-3 flex items-center gap-2 text-[11px] font-mono text-zinc-400">
                <span>Temp {personaTemp.toFixed(2)}</span>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={personaTemp}
                  onChange={(e) => setPersonaTemp(Number(e.target.value))}
                  className="flex-1 accent-[#8162E8]"
                />
              </div>
            </div>
            <textarea
              rows={2}
              value={personaPrompt}
              onChange={(e) => setPersonaPrompt(e.target.value)}
              placeholder="System prompt instructions injected at the start of every turn using this persona..."
              className="w-full bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs outline-none resize-y"
            />
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs text-zinc-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={personaPinned}
                  onChange={(e) => setPersonaPinned(e.target.checked)}
                  className="accent-[#8162E8]"
                />
                Pin to top of Workspace quick switcher
              </label>
              <div className="flex items-center gap-2">
                {editingPersonaId && (
                  <button
                    onClick={() => {
                      setEditingPersonaId(null);
                      setPersonaName("");
                      setPersonaDesc("");
                      setPersonaPrompt("");
                      setPersonaTemp(0.7);
                      setPersonaPinned(false);
                    }}
                    className="px-2.5 py-1.5 rounded-lg text-xs border border-white/10 text-zinc-400 hover:text-zinc-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
                <button
                  onClick={() => void handleSavePersona()}
                  disabled={!personaName.trim() || !personaPrompt.trim()}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                  style={{
                    backgroundColor: "var(--scylla-accent)",
                    color: "var(--scylla-accent-text)",
                  }}
                >
                  <Plus className="w-3.5 h-3.5" />
                  {editingPersonaId ? "Update Persona" : "Save Persona"}
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {personas.map((preset) => (
              <div
                key={preset.id}
                className="rounded-xl p-3 border space-y-1.5"
                style={{
                  backgroundColor: "var(--scylla-canvas)",
                  borderColor: preset.pinned ? "rgba(129, 98, 232, 0.45)" : "var(--scylla-border)",
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold flex items-center gap-1.5 flex-wrap">
                      <span className="truncate">{preset.name}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/5 text-zinc-400">
                        T={preset.temperature.toFixed(2)}
                      </span>
                      {preset.pinned && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#8162E8]/20 text-[#A688F3]">
                          Pinned
                        </span>
                      )}
                    </div>
                    {preset.description && (
                      <div
                        className="text-[11px] truncate mt-0.5"
                        style={{ color: "var(--scylla-muted)" }}
                      >
                        {preset.description}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => void pinPersona(preset.id)}
                      title={preset.pinned ? "Unpin persona" : "Pin persona"}
                      className={`p-1.5 rounded-lg cursor-pointer transition ${
                        preset.pinned
                          ? "text-[#A688F3] bg-[#8162E8]/15"
                          : "text-zinc-400 hover:bg-white/5"
                      }`}
                    >
                      <Pin className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleEditPersona(preset)}
                      title="Edit persona"
                      className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/5 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    {!preset.isBuiltin && (
                      <button
                        onClick={() => void removePersona(preset.id)}
                        title="Delete custom persona"
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-[11px] font-mono text-zinc-400 line-clamp-2">
                  {preset.systemPrompt}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* MCP (Model Context Protocol) Tool Servers */}
        <section
          className="rounded-2xl border p-5 space-y-4"
          style={{
            backgroundColor: "var(--scylla-surface)",
            borderColor: "var(--scylla-border)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Plug className="w-4 h-4 text-[#A688F3]" />
                MCP Tool Servers (Model Context Protocol)
              </div>
              <p className="text-xs mt-0.5" style={{ color: "var(--scylla-muted)" }}>
                Connect local stdio or HTTP MCP servers to expose real external tools to Scylla&apos;s
                Coding &amp; Autonomous Agent loop.
              </p>
            </div>
            <button
              onClick={() => void discoverMcpTools()}
              disabled={mcpBusy || mcpServers.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs border cursor-pointer disabled:opacity-40"
              style={{ borderColor: "var(--scylla-border)" }}
            >
              {mcpBusy ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <RefreshCw className="w-3 h-3" />
              )}
              Discover Tools ({mcpTools.length})
            </button>
          </div>

          {mcpError && (
            <div className="text-xs font-mono text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
              {mcpError}
            </div>
          )}

          {/* Add MCP Server Form */}
          <div
            className="rounded-xl p-3.5 border grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end"
            style={{
              backgroundColor: "var(--scylla-canvas)",
              borderColor: "var(--scylla-border)",
            }}
          >
            <div className="md:col-span-3 space-y-1">
              <label className="text-[10px] font-mono uppercase text-zinc-400">Server Name</label>
              <input
                value={mcpName}
                onChange={(e) => setMcpName(e.target.value)}
                placeholder="e.g. Filesystem / GitHub"
                className="w-full bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs outline-none"
              />
            </div>
            <div className="md:col-span-2 space-y-1">
              <label className="text-[10px] font-mono uppercase text-zinc-400">Transport</label>
              <select
                value={mcpTransport}
                onChange={(e) => setMcpTransport(e.target.value as McpTransport)}
                className="w-full bg-black/30 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white"
              >
                <option value="stdio">stdio</option>
                <option value="http">HTTP</option>
              </select>
            </div>
            {mcpTransport === "stdio" ? (
              <>
                <div className="md:col-span-2 space-y-1">
                  <label className="text-[10px] font-mono uppercase text-zinc-400">Command</label>
                  <input
                    value={mcpCommand}
                    onChange={(e) => setMcpCommand(e.target.value)}
                    placeholder="npx"
                    className="w-full bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono outline-none"
                  />
                </div>
                <div className="md:col-span-3 space-y-1">
                  <label className="text-[10px] font-mono uppercase text-zinc-400">Arguments</label>
                  <input
                    value={mcpArgs}
                    onChange={(e) => setMcpArgs(e.target.value)}
                    className="w-full bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono outline-none"
                  />
                </div>
              </>
            ) : (
              <div className="md:col-span-5 space-y-1">
                <label className="text-[10px] font-mono uppercase text-zinc-400">Endpoint URL</label>
                <input
                  value={mcpUrl}
                  onChange={(e) => setMcpUrl(e.target.value)}
                  className="w-full bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono outline-none"
                />
              </div>
            )}
            <div className="md:col-span-2">
              <button
                onClick={() => void handleAddMcp()}
                disabled={!mcpName.trim() || mcpBusy}
                className="w-full px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40"
                style={{
                  backgroundColor: "var(--scylla-accent)",
                  color: "var(--scylla-accent-text)",
                }}
              >
                <Plus className="w-3.5 h-3.5" /> Add
              </button>
            </div>
          </div>

          {mcpServers.length > 0 && (
            <div className="space-y-2">
              {mcpServers.map((srv) => {
                const srvTools = mcpTools.filter((t) => t.server_id === srv.id);
                return (
                  <div
                    key={srv.id}
                    className="rounded-xl p-3 border flex flex-wrap items-center justify-between gap-2"
                    style={{
                      backgroundColor: "var(--scylla-canvas)",
                      borderColor: "var(--scylla-border)",
                    }}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium flex items-center gap-2">
                        <span>{srv.name}</span>
                        <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-white/5 text-zinc-400">
                          {srv.transport}
                        </span>
                        {srvTools.length > 0 && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400">
                            {srvTools.length} tools
                          </span>
                        )}
                      </div>
                      <div
                        className="text-[11px] font-mono truncate"
                        style={{ color: "var(--scylla-muted)" }}
                      >
                        {srv.transport === "stdio"
                          ? `${srv.command ?? ""} ${srv.args.join(" ")}`
                          : srv.url}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => void discoverMcpTools(srv)}
                        disabled={mcpBusy}
                        className="px-2.5 py-1 rounded-lg text-xs border border-white/10 hover:bg-white/5 cursor-pointer"
                      >
                        Probe Tools
                      </button>
                      <button
                        onClick={() => void deleteMcpServer(srv.id)}
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                        title="Remove MCP Server"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Theme Presets */}
        <section
          className="rounded-2xl border p-5 space-y-4"
          style={{
            backgroundColor: "var(--scylla-surface)",
            borderColor: "var(--scylla-border)",
          }}
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Palette className="w-4 h-4" />
            UI Theme Presets
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {(Object.keys(THEME_PRESETS) as ThemePresetId[]).map((presetId) => {
              const p = THEME_PRESETS[presetId];
              const active = theme.preset === presetId;
              return (
                <button
                  key={presetId}
                  onClick={() => updateTheme({ preset: presetId, customAccent: null })}
                  className="text-left rounded-xl p-3.5 border transition cursor-pointer space-y-2.5"
                  style={{
                    backgroundColor: p.canvas,
                    borderColor: active ? p.accent : p.border,
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold" style={{ color: p.text }}>
                      {p.name}
                    </span>
                    {active && <Check className="w-3.5 h-3.5" style={{ color: p.accent }} />}
                  </div>
                  <div className="text-[11px]" style={{ color: p.muted }}>
                    {p.subtitle}
                  </div>
                  <div className="flex items-center gap-1.5 pt-1">
                    <span
                      className="w-4 h-4 rounded-full border border-white/15"
                      style={{ backgroundColor: p.canvas }}
                    />
                    <span
                      className="w-4 h-4 rounded-full border border-white/15"
                      style={{ backgroundColor: p.surface }}
                    />
                    <span
                      className="w-4 h-4 rounded-full border border-white/15"
                      style={{ backgroundColor: p.accent }}
                    />
                  </div>
                </button>
              );
            })}
          </div>

          {/* Custom Accent & Layout Controls */}
          <div
            className="pt-4 border-t flex flex-wrap items-center justify-between gap-4"
            style={{ borderColor: "var(--scylla-border)" }}
          >
            <div className="space-y-1.5">
              <div className="text-xs font-medium">Custom Accent Override</div>
              <div className="flex flex-wrap items-center gap-2">
                {QUICK_ACCENTS.map((item) => {
                  const selected = theme.customAccent === item.value;
                  return (
                    <button
                      key={item.label}
                      onClick={() => updateTheme({ customAccent: item.value })}
                      className="px-2.5 py-1 rounded-lg text-xs border transition cursor-pointer inline-flex items-center gap-1.5"
                      style={{
                        borderColor: selected ? "var(--scylla-accent)" : "var(--scylla-border)",
                        backgroundColor: selected ? "var(--scylla-accent-soft)" : "transparent",
                      }}
                    >
                      {item.value && (
                        <span
                          className="w-2.5 h-2.5 rounded-full"
                          style={{ backgroundColor: item.value }}
                        />
                      )}
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={theme.showInspector}
                onChange={(e) => updateTheme({ showInspector: e.target.checked })}
                className="accent-[#8162E8]"
              />
              Show Right Eligibility Inspector
            </label>
          </div>

          {/* Exact Scylla Aurora Brand Token Reference */}
          <div
            className="pt-3 border-t flex flex-wrap items-center gap-2 text-[11px] font-mono"
            style={{ borderColor: "var(--scylla-border)", color: "var(--scylla-muted)" }}
          >
            <span>Scylla Aurora Palette:</span>
            {[
              SCYLLA_AURORA_TOKENS.deepTealShadow,
              SCYLLA_AURORA_TOKENS.tealBackStrands,
              SCYLLA_AURORA_TOKENS.tealBlueTransition,
              SCYLLA_AURORA_TOKENS.indigoTransition,
              SCYLLA_AURORA_TOKENS.violetFrontStrands,
              SCYLLA_AURORA_TOKENS.violetHighlight,
            ].map((hex) => (
              <span
                key={hex}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-black/30 border border-white/10"
              >
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: hex }} />
                {hex}
              </span>
            ))}
          </div>
        </section>

        {/* Live Hardware & GPU/VRAM Telemetry HUD + Scanner Diagnostics */}
        <section
          className="rounded-2xl border p-5 space-y-4"
          style={{
            backgroundColor: "var(--scylla-surface)",
            borderColor: "var(--scylla-border)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Activity className="w-4 h-4 text-[#2A89A0]" />
                Live Hardware Telemetry &amp; Scanned Specifications
              </div>
              <p className="text-xs mt-0.5" style={{ color: "var(--scylla-muted)" }}>
                Real-time CPU, RAM, GPU/VRAM utilization, temperature, and streaming tokens/sec
                sparklines.
              </p>
            </div>
            <button
              onClick={() => void rescanHardware()}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs border cursor-pointer"
              style={{ borderColor: "var(--scylla-border)" }}
            >
              <RefreshCw className="w-3 h-3" /> Rescan
            </button>
          </div>

          <TelemetryHud variant="expanded" />

          <div
            className="pt-2 border-t flex items-center gap-2 text-xs font-medium"
            style={{ borderColor: "var(--scylla-border)", color: "var(--scylla-muted)" }}
          >
            <Cpu className="w-3.5 h-3.5" /> Static Hardware Profile
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <SpecCard
              label="CPU"
              value={hardware.cpu_brand}
              sub={`${hardware.physical_cores}C / ${hardware.logical_cores}T`}
            />
            <SpecCard
              label="Graphics / Memory"
              value={hardware.gpus[0]?.name ?? "CPU Fallback"}
              sub={
                hardware.is_apple_silicon
                  ? `Unified ${hardware.total_ram_gb} GB`
                  : `${hardware.primary_vram_gb} GB VRAM`
              }
            />
            <SpecCard
              label="System RAM"
              value={`${hardware.total_ram_gb} GB`}
              sub={`${hardware.available_ram_gb} GB free`}
            />
            <SpecCard
              label="Auto Backend"
              value={hardware.recommended_backend.toUpperCase()}
              sub={`${hardware.free_disk_gb} GB disk free`}
            />
          </div>

          {/* Hardware Simulator for Browser Preview / Testing Different Machines */}
          {!isTauriDesktop() && (
            <div
              className="pt-3 border-t flex flex-wrap items-center justify-between gap-3"
              style={{ borderColor: "var(--scylla-border)" }}
            >
              <div
                className="text-xs flex items-center gap-1.5"
                style={{ color: "var(--scylla-muted)" }}
              >
                <Monitor className="w-3.5 h-3.5" />
                Browser Preview Hardware Simulator:
              </div>
              <div className="flex flex-wrap gap-2">
                {Object.entries(SIMULATION_PROFILES).map(([key, prof]) => (
                  <button
                    key={key}
                    onClick={() => applySimulatedHardware(key)}
                    className="px-2.5 py-1 rounded-lg text-xs border cursor-pointer"
                    style={{
                      borderColor:
                        hardware.cpu_brand === prof.cpu_brand
                          ? "var(--scylla-accent)"
                          : "var(--scylla-border)",
                      backgroundColor:
                        hardware.cpu_brand === prof.cpu_brand
                          ? "var(--scylla-accent-soft)"
                          : "transparent",
                    }}
                  >
                    {prof.is_apple_silicon
                      ? "M1 Mac 16GB"
                      : prof.os === "android"
                        ? `Android ${prof.total_ram_gb}GB (${prof.android_lmk_budget_gb}GB LMK)`
                        : `${prof.gpus[0]?.name.replace("NVIDIA GeForce ", "")} + ${prof.total_ram_gb}GB`}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Zero-Setup Auto-Detected Local Endpoints */}
        <section
          className="rounded-2xl border p-5 space-y-3"
          style={{
            backgroundColor: "var(--scylla-surface)",
            borderColor: "var(--scylla-border)",
          }}
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Server className="w-4 h-4" />
            Detected Local API Endpoints
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {runtimes.map((rt) => (
              <div
                key={rt.id}
                className="rounded-xl p-3 border flex items-center justify-between"
                style={{
                  backgroundColor: "var(--scylla-canvas)",
                  borderColor: "var(--scylla-border)",
                }}
              >
                <div>
                  <div className="text-xs font-medium">{rt.name}</div>
                  <div className="text-[11px] font-mono" style={{ color: "var(--scylla-muted)" }}>
                    {rt.endpoint}
                  </div>
                </div>
                <span
                  className={`text-[11px] font-mono px-2 py-0.5 rounded-full ${
                    rt.online
                      ? "bg-emerald-500/15 text-emerald-400"
                      : "bg-white/5 text-zinc-500"
                  }`}
                >
                  {rt.online ? "Online" : "Standby"}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function SpecCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div
      className="rounded-xl p-3 border space-y-1"
      style={{
        backgroundColor: "var(--scylla-canvas)",
        borderColor: "var(--scylla-border)",
      }}
    >
      <div className="text-[10px] font-mono uppercase" style={{ color: "var(--scylla-muted)" }}>
        {label}
      </div>
      <div className="text-xs font-semibold truncate" title={value}>
        {value}
      </div>
      <div className="text-[11px] font-mono" style={{ color: "var(--scylla-muted)" }}>
        {sub}
      </div>
    </div>
  );
}
