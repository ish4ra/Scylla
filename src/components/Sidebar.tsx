import {
  Bot,
  Box,
  Code2,
  Cpu,
  Film,
  Image as ImageIcon,
  MessageSquare,
  Plus,
  SlidersHorizontal,
} from "lucide-react";
import { useStudioStore, type NavSection } from "../stores/useStudioStore";

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof MessageSquare }> = [
  { id: "chat", label: "Chat", icon: MessageSquare },
  { id: "coding", label: "Code", icon: Code2 },
  { id: "agentic", label: "Agent", icon: Bot },
  { id: "image", label: "Image", icon: ImageIcon },
  { id: "video", label: "Video", icon: Film },
  { id: "hub", label: "Model Hub", icon: Box },
  { id: "settings", label: "Customize", icon: SlidersHorizontal },
];

export function Sidebar() {
  const {
    activeNav,
    setActiveNav,
    threads,
    activeThreadId,
    setActiveThread,
    createThread,
    hardware,
    hardwareScanning,
    runtimes,
  } = useStudioStore();

  const gpuLabel = hardware.is_apple_silicon
    ? `${hardware.cpu_brand} Unified ${hardware.total_ram_gb}GB`
    : hardware.gpus[0]
      ? `${hardware.gpus[0].name.replace("NVIDIA GeForce ", "")} (${hardware.primary_vram_gb}GB)`
      : `${hardware.total_ram_gb}GB System RAM`;

  const onlineEngines = runtimes.filter((r) => r.online).length;

  return (
    <aside
      className="w-60 shrink-0 flex flex-col justify-between border-r select-none"
      style={{
        backgroundColor: "var(--scylla-sidebar)",
        borderColor: "var(--scylla-border)",
      }}
    >
      <div className="p-3.5 space-y-4 overflow-y-auto">
        {/* Scylla Brand Lockup (Exact Approved Transparent Purple Mark) */}
        <div className="flex items-center justify-between px-1.5 pt-0.5">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-black border border-white/10 flex items-center justify-center p-1 shadow-sm">
              <img
                src="/brand/scylla-mark.png"
                alt="Scylla"
                className="w-full h-full object-contain"
              />
            </div>
            <div>
              <div className="text-sm font-semibold tracking-tight leading-none">
                Scylla
              </div>
              <div
                className="text-[11px] font-mono mt-1 leading-none"
                style={{ color: "var(--scylla-muted)" }}
              >
                v0.2 · 100% local
              </div>
            </div>
          </div>
        </div>

        {/* Primary New Session CTA */}
        <button
          onClick={() =>
            createThread(
              activeNav === "coding" ||
                activeNav === "agentic" ||
                activeNav === "image" ||
                activeNav === "video"
                ? activeNav
                : "chat"
            )
          }
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border transition cursor-pointer"
          style={{
            backgroundColor: "var(--scylla-surface)",
            borderColor: "var(--scylla-border)",
            color: "var(--scylla-text)",
          }}
        >
          <Plus className="w-3.5 h-3.5" />
          New Session
        </button>

        {/* Categories Navigation */}
        <nav className="space-y-0.5">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeNav === id;
            return (
              <button
                key={id}
                onClick={() => setActiveNav(id)}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition cursor-pointer"
                style={{
                  backgroundColor: active ? "var(--scylla-accent-soft)" : "transparent",
                  color: active ? "var(--scylla-text)" : "var(--scylla-muted)",
                }}
              >
                <Icon
                  className="w-4 h-4 shrink-0"
                  style={{ color: active ? "var(--scylla-accent)" : "var(--scylla-muted)" }}
                />
                <span>{label}</span>
                {id === "hub" && (
                  <span
                    className="ml-auto text-[10px] font-mono px-1.5 py-0.5 rounded"
                    style={{
                      backgroundColor: "var(--scylla-surface)",
                      color: "var(--scylla-muted)",
                    }}
                  >
                    FOSS
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Recent Workspace Threads */}
        <div className="pt-3 border-t" style={{ borderColor: "var(--scylla-border)" }}>
          <div
            className="px-2.5 mb-2 text-[11px] font-medium uppercase tracking-wider"
            style={{ color: "var(--scylla-muted)" }}
          >
            Workspace Threads
          </div>
          <div className="space-y-0.5">
            {threads.slice(0, 8).map((t) => {
              const isCurrent = t.id === activeThreadId && activeNav !== "hub" && activeNav !== "settings";
              return (
                <button
                  key={t.id}
                  onClick={() => setActiveThread(t.id)}
                  className="w-full text-left px-2.5 py-1.5 rounded-md text-xs truncate transition cursor-pointer flex items-center justify-between gap-2"
                  style={{
                    backgroundColor: isCurrent ? "var(--scylla-surface)" : "transparent",
                    color: isCurrent ? "var(--scylla-text)" : "var(--scylla-muted)",
                  }}
                >
                  <span className="truncate">{t.title}</span>
                  <span className="text-[10px] font-mono opacity-60 uppercase shrink-0">
                    {t.mode.slice(0, 3)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bottom Live Hardware Status Pill (Stealth UI Concept 2 signature) */}
      <div className="p-3 border-t" style={{ borderColor: "var(--scylla-border)" }}>
        <button
          onClick={() => setActiveNav("settings")}
          className="w-full text-left rounded-xl p-2.5 border transition cursor-pointer"
          style={{
            backgroundColor: "var(--scylla-surface)",
            borderColor: "var(--scylla-border)",
          }}
        >
          <div className="flex items-center justify-between mb-1.5">
            <span
              className="text-[10px] font-mono uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: "var(--scylla-muted)" }}
            >
              <Cpu className="w-3 h-3" /> Hardware
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              {hardwareScanning ? "Scanning" : "Ready"}
            </span>
          </div>
          <div className="text-xs font-medium truncate">{gpuLabel}</div>
          <div
            className="text-[11px] font-mono mt-1 flex items-center justify-between"
            style={{ color: "var(--scylla-muted)" }}
          >
            <span>{hardware.total_ram_gb}GB RAM</span>
            <span>{onlineEngines > 0 ? `${onlineEngines} engine live` : hardware.recommended_backend.toUpperCase()}</span>
          </div>
        </button>
      </div>
    </aside>
  );
}
