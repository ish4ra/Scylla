import {
  Bot,
  Box,
  Code2,
  Cpu,
  Database,
  Film,
  Image as ImageIcon,
  MessageSquare,
  Mic,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { isAndroidHardware } from "../lib/tauriBridge";
import { useStudioStore, type NavSection } from "../stores/useStudioStore";

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof MessageSquare }> = [
  { id: "chat", label: "Chat", icon: MessageSquare },
  { id: "coding", label: "Code", icon: Code2 },
  { id: "agentic", label: "Agent", icon: Bot },
  { id: "image", label: "Image", icon: ImageIcon },
  { id: "video", label: "Video", icon: Film },
  { id: "audio", label: "Audio", icon: Mic },
  { id: "hub", label: "Model Hub", icon: Box },
  { id: "settings", label: "Customize", icon: SlidersHorizontal },
];

export function Sidebar({ onCloseMobile }: { onCloseMobile?: () => void }) {
  const {
    activeNav,
    setActiveNav,
    threads,
    activeThreadId,
    setActiveThread,
    createThread,
    deleteThread,
    searchQuery,
    searchHits,
    searchingThreads,
    searchThreads,
    hardware,
    hardwareScanning,
    runtimes,
    mobileEngine,
    companionConfig,
    companionRemote,
  } = useStudioStore();

  const isMobileHw = isAndroidHardware(hardware);
  const companionComfyOnline = Boolean(
    companionConfig.enabled &&
      companionRemote?.reachable &&
      companionRemote?.authenticated &&
      companionRemote?.comfyuiOnline
  );
  const visibleNavItems = NAV_ITEMS.filter((item) => {
    if (!isMobileHw) return true;
    // Hide desktop-only ComfyUI Image/Video lanes on Android unless Desktop Companion ComfyUI is live
    if ((item.id === "image" || item.id === "video") && !companionComfyOnline) {
      return false;
    }
    return true;
  });

  const gpuLabel = hardware.is_apple_silicon
    ? `${hardware.cpu_brand} Unified ${hardware.total_ram_gb}GB`
    : isMobileHw
      ? `${hardware.cpu_brand} (${hardware.android_lmk_budget_gb ?? (hardware.total_ram_gb * 0.5).toFixed(1)}GB LMK)`
      : hardware.gpus[0]
        ? `${hardware.gpus[0].name.replace("NVIDIA GeForce ", "")} (${hardware.primary_vram_gb}GB)`
        : `${hardware.total_ram_gb}GB System RAM`;

  const onlineEngines =
    runtimes.filter((r) => r.online).length + (isMobileHw && mobileEngine?.loaded ? 1 : 0);

  return (
    <aside
      className="w-60 shrink-0 h-full flex flex-col justify-between border-r select-none"
      style={{
        backgroundColor: "var(--scylla-sidebar)",
        borderColor: "var(--scylla-border)",
      }}
    >
      <div className="p-3.5 space-y-4 overflow-y-auto">
        {/* Scylla Brand Lockup (Exact Approved Scylla Aurora Transparent Mark) */}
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
                {isMobileHw ? "v0.5-beta · on-device" : "v0.5-beta · 100% local"}
              </div>
            </div>
          </div>
          {onCloseMobile && (
            <button
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="p-1.5 rounded-lg hover:bg-white/10 text-zinc-400 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Primary New Session CTA */}
        <button
          onClick={() => {
            createThread(
              activeNav === "coding" ||
                activeNav === "agentic" ||
                activeNav === "image" ||
                activeNav === "video"
                ? activeNav
                : "chat"
            );
            onCloseMobile?.();
          }}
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
          {visibleNavItems.map(({ id, label, icon: Icon }) => {
            const active = activeNav === id;
            return (
              <button
                key={id}
                onClick={() => {
                  setActiveNav(id);
                  onCloseMobile?.();
                }}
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

        {/* Persistent SQLite Workspace Threads + FTS5 Search */}
        <div className="pt-3 border-t space-y-2" style={{ borderColor: "var(--scylla-border)" }}>
          <div className="px-2 flex items-center justify-between">
            <span
              className="text-[11px] font-medium uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: "var(--scylla-muted)" }}
            >
              <Database className="w-3 h-3 text-[#2A89A0]" />
              Threads ({threads.length})
            </span>
          </div>

          {/* Instant FTS5 Full-Text Search Bar */}
          <div
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border"
            style={{
              backgroundColor: "var(--scylla-surface)",
              borderColor: "var(--scylla-border)",
            }}
          >
            <Search className="w-3 h-3 shrink-0" style={{ color: "var(--scylla-muted)" }} />
            <input
              value={searchQuery}
              onChange={(e) => void searchThreads(e.target.value)}
              placeholder="Search SQLite FTS5..."
              className="w-full bg-transparent text-[11px] outline-none placeholder:text-zinc-500"
            />
            {searchQuery && (
              <button
                onClick={() => void searchThreads("")}
                className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
                title="Clear search"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {searchQuery.trim() ? (
            <div className="space-y-1 max-h-56 overflow-y-auto">
              {searchingThreads ? (
                <div className="px-2 py-2 text-[11px] font-mono text-zinc-500">Searching...</div>
              ) : searchHits.length === 0 ? (
                <div className="px-2 py-2 text-[11px] text-zinc-500">No matches in SQLite.</div>
              ) : (
                searchHits.map((hit) => (
                  <button
                    key={`${hit.threadId}-${hit.messageId}`}
                    onClick={() => {
                      setActiveThread(hit.threadId);
                      onCloseMobile?.();
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-md hover:bg-white/5 transition cursor-pointer space-y-0.5"
                  >
                    <div className="text-[11px] font-medium truncate">{hit.threadTitle}</div>
                    <div
                      className="text-[10px] font-mono line-clamp-2"
                      style={{ color: "var(--scylla-muted)" }}
                    >
                      {hit.snippet}
                    </div>
                  </button>
                ))
              )}
            </div>
          ) : (
            <div className="space-y-0.5 max-h-56 overflow-y-auto">
              {threads.slice(0, 20).map((t) => {
                const isCurrent =
                  t.id === activeThreadId &&
                  activeNav !== "hub" &&
                  activeNav !== "settings" &&
                  activeNav !== "audio";
                return (
                  <div
                    key={t.id}
                    className="group flex items-center gap-1 rounded-md transition"
                    style={{
                      backgroundColor: isCurrent ? "var(--scylla-surface)" : "transparent",
                    }}
                  >
                    <button
                      onClick={() => {
                        setActiveThread(t.id);
                        onCloseMobile?.();
                      }}
                      className="flex-1 min-w-0 text-left px-2.5 py-1.5 text-xs truncate cursor-pointer flex items-center justify-between gap-2"
                      style={{
                        color: isCurrent ? "var(--scylla-text)" : "var(--scylla-muted)",
                      }}
                    >
                      <span className="truncate">{t.title}</span>
                      <span className="text-[10px] font-mono opacity-60 uppercase shrink-0">
                        {t.mode.slice(0, 3)}
                      </span>
                    </button>
                    {threads.length > 1 && (
                      <button
                        onClick={() => void deleteThread(t.id)}
                        title="Delete thread from SQLite"
                        className="opacity-0 group-hover:opacity-100 p-1 mr-1 rounded text-zinc-500 hover:text-rose-400 cursor-pointer transition"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Live Hardware Status Pill (Stealth UI Concept 2 signature) */}
      <div className="p-3 border-t" style={{ borderColor: "var(--scylla-border)" }}>
        <button
          onClick={() => {
            setActiveNav("settings");
            onCloseMobile?.();
          }}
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
            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#2A89A0]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#2A89A0]" />
              {hardwareScanning ? "Scanning" : "Ready"}
            </span>
          </div>
          <div className="text-xs font-medium truncate">{gpuLabel}</div>
          <div
            className="text-[11px] font-mono mt-1 flex items-center justify-between"
            style={{ color: "var(--scylla-muted)" }}
          >
            <span>{hardware.total_ram_gb}GB RAM</span>
            <span>
              {onlineEngines > 0
                ? `${onlineEngines} engine live`
                : hardware.recommended_backend.toUpperCase()}
            </span>
          </div>
        </button>
      </div>
    </aside>
  );
}
