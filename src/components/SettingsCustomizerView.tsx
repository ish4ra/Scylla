import { useState } from "react";
import {
  ArrowUpCircle,
  Check,
  Cpu,
  Database,
  Download,
  ExternalLink,
  Loader2,
  Monitor,
  Palette,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Square,
  Trash2,
} from "lucide-react";
import { SCYLLA_AURORA_TOKENS, THEME_PRESETS } from "../lib/themes";
import { isTauriDesktop, SIMULATION_PROFILES } from "../lib/tauriBridge";
import { useStudioStore } from "../stores/useStudioStore";
import type { McpTransport, ThemePresetId, UpdateChannel } from "../types/scylla";

const QUICK_ACCENTS = [
  { label: "Default", value: null },
  { label: "Aurora Violet", value: SCYLLA_AURORA_TOKENS.violetFrontStrands },
  { label: "Violet Glow", value: SCYLLA_AURORA_TOKENS.violetHighlight },
  { label: "Aurora Teal", value: SCYLLA_AURORA_TOKENS.tealBlueTransition },
  { label: "Indigo", value: SCYLLA_AURORA_TOKENS.indigoTransition },
  { label: "Silver", value: "#E4E4E7" },
];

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
    mcpServers,
    mcpTools,
    mcpBusy,
    mcpError,
    dbPath,
    threads,
    updaterConfig,
    updateCheck,
    checkingUpdates,
    updateError,
    rescanHardware,
    applySimulatedHardware,
    provisionSidecar,
    launchComfyUi,
    launchMlxWithModel,
    launchWhisperServer,
    stopSidecar,
    saveMcpServer,
    deleteMcpServer,
    discoverMcpTools,
    changeUpdateChannel,
    checkForAppUpdates,
  } = useStudioStore();

  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<McpTransport>("stdio");
  const [mcpCommand, setMcpCommand] = useState("npx");
  const [mcpArgs, setMcpArgs] = useState("-y @modelcontextprotocol/server-filesystem .");
  const [mcpUrl, setMcpUrl] = useState("http://127.0.0.1:3001/mcp");
  const [mlxModelRef, setMlxModelRef] = useState("mlx-community/Qwen2.5-Coder-7B-Instruct-4bit");
  const [whisperModelRef, setWhisperModelRef] = useState("ggml-base.en.bin");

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

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">
            Customize Studio, Sidecars, Updates &amp; MCP
          </h1>
          <p className="text-xs mt-1" style={{ color: "var(--scylla-muted)" }}>
            Manage zero-setup local runtimes (llama-server, Apple Silicon MLX, ComfyUI, Whisper),
            configure safe Stable/Beta updates, connect MCP tool servers, and tune Scylla&apos;s
            Stealth UI theme.
          </p>
        </div>

        {/* Auto-Managed Zero-Setup Sidecars */}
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

        {/* Safe Tauri v2 In-App Updater & Local SQLite Storage */}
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
                App Updates (Stable / Beta Channels) &amp; Local SQLite Storage
              </div>
              <p className="text-xs mt-0.5" style={{ color: "var(--scylla-muted)" }}>
                Distinct Tauri v2 updater channels keep <code>stable</code> and <code>beta</code>{" "}
                builds isolated with GitHub Releases SHA-256 verification.
              </p>
            </div>
            <button
              onClick={() => void checkForAppUpdates()}
              disabled={checkingUpdates}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50"
              style={{
                backgroundColor: "var(--scylla-accent)",
                color: "var(--scylla-accent-text)",
              }}
            >
              {checkingUpdates ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              Check for Updates
            </button>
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
                  v{updaterConfig?.currentVersion ?? "0.3.0-beta.1"} ·{" "}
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
                      className="px-3 py-2 rounded-lg text-xs font-medium border transition cursor-pointer text-left space-y-0.5"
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
                        {ch === "stable" ? "Verified releases only" : "Includes v0.3.0-beta.*"}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="text-[11px] font-mono flex items-center gap-1.5 text-zinc-400">
                <ShieldCheck className="w-3.5 h-3.5 text-[#2A89A0] shrink-0" />
                <span className="truncate">
                  {updaterConfig?.detail ?? "Channel-aware GitHub Releases checker ready."}
                </span>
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
                {threads.length} saved session(s) · WAL journal mode · FTS5 full-text search index
                active across restarts.
              </div>
            </div>
          </div>

          {updateError && (
            <div className="text-xs font-mono text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
              {updateError}
            </div>
          )}

          {updateCheck && (
            <div
              className="rounded-xl p-3.5 border space-y-2"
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
              {(updateCheck.downloadUrl || updateCheck.releaseUrl) && (
                <a
                  href={updateCheck.downloadUrl || updateCheck.releaseUrl || "#"}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2A89A0] hover:underline"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  {updateCheck.updateAvailable
                    ? "Open Verified GitHub Release Asset"
                    : "View GitHub Releases"}
                </a>
              )}
            </div>
          )}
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

        {/* Hardware Scanner Diagnostics */}
        <section
          className="rounded-2xl border p-5 space-y-4"
          style={{
            backgroundColor: "var(--scylla-surface)",
            borderColor: "var(--scylla-border)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Cpu className="w-4 h-4" />
              Scanned Device Specifications
            </div>
            <button
              onClick={() => void rescanHardware()}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs border cursor-pointer"
              style={{ borderColor: "var(--scylla-border)" }}
            >
              <RefreshCw className="w-3 h-3" /> Rescan
            </button>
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
