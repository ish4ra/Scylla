import { useEffect } from "react";
import { Menu, Plus, Wifi, Cpu } from "lucide-react";
import { AudioStudioView } from "./components/AudioStudioView";
import { ModelHubView } from "./components/ModelHubView";
import { SettingsCustomizerView } from "./components/SettingsCustomizerView";
import { Sidebar } from "./components/Sidebar";
import { WorkspaceView } from "./components/WorkspaceView";
import { isAndroidHardware } from "./lib/tauriBridge";
import { useStudioStore } from "./stores/useStudioStore";

const NAV_TITLES: Record<string, string> = {
  chat: "Chat",
  coding: "Code",
  agentic: "Agent",
  image: "Image",
  video: "Video",
  audio: "Voice & Audio",
  hub: "Model Hub",
  settings: "Customize",
};

export function App() {
  const {
    activeNav,
    bootstrap,
    mobileDrawerOpen,
    setMobileDrawerOpen,
    createThread,
    hardware,
    mobileEngine,
    companionConfig,
    companionRemote,
  } = useStudioStore();

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const isMobileHw = isAndroidHardware(hardware);
  const companionLive = Boolean(
    companionConfig.enabled && companionRemote?.reachable && companionRemote?.authenticated
  );

  return (
    <div
      className="h-screen w-screen flex flex-col md:flex-row overflow-hidden"
      style={{
        backgroundColor: "var(--scylla-canvas)",
        color: "var(--scylla-text)",
      }}
    >
      {/* Mobile / Narrow-Viewport Top App Bar (Hidden on Desktop >= 768px) */}
      <header
        className="md:hidden scylla-safe-top scylla-safe-x shrink-0 flex items-center justify-between gap-2 px-3 py-2.5 border-b"
        style={{
          backgroundColor: "var(--scylla-sidebar)",
          borderColor: "var(--scylla-border)",
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <button
            onClick={() => setMobileDrawerOpen(true)}
            aria-label="Open navigation menu"
            className="p-2 rounded-lg border active:scale-95 transition"
            style={{
              backgroundColor: "var(--scylla-surface)",
              borderColor: "var(--scylla-border)",
              color: "var(--scylla-text)",
            }}
          >
            <Menu className="w-4 h-4" />
          </button>
          <div className="w-7 h-7 rounded-lg bg-black border border-white/10 flex items-center justify-center p-1 shrink-0">
            <img
              src="/brand/scylla-mark.png"
              alt="Scylla"
              className="w-full h-full object-contain"
            />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold leading-none truncate">
              Scylla · {NAV_TITLES[activeNav] ?? "Studio"}
            </div>
            <div
              className="text-[10px] font-mono mt-1 flex items-center gap-1 truncate"
              style={{ color: "var(--scylla-muted)" }}
            >
              {companionLive ? (
                <>
                  <Wifi className="w-2.5 h-2.5 text-[#2A89A0] shrink-0" />
                  <span className="text-[#2A89A0] truncate">Desktop LAN</span>
                </>
              ) : isMobileHw ? (
                <>
                  <Cpu className="w-2.5 h-2.5 text-[#A688F3] shrink-0" />
                  <span className="truncate">
                    {mobileEngine?.loaded
                      ? mobileEngine.modelName
                      : `Offline · ${hardware.total_ram_gb}GB`}
                  </span>
                </>
              ) : (
                <span className="truncate">100% Local</span>
              )}
            </div>
          </div>
        </div>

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
          aria-label="New session"
          className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs font-medium border shrink-0 active:scale-95 transition"
          style={{
            backgroundColor: "var(--scylla-surface)",
            borderColor: "var(--scylla-border)",
            color: "var(--scylla-text)",
          }}
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New</span>
        </button>
      </header>

      {/* Desktop Fixed Sidebar (100% unchanged on md+ screens) */}
      <div className="hidden md:flex shrink-0 h-full">
        <Sidebar />
      </div>

      {/* Mobile Collapsible Slide-Over Drawer */}
      {mobileDrawerOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <div className="relative z-10 h-full max-w-[82vw] flex shadow-2xl scylla-safe-top scylla-safe-bottom">
            <Sidebar onCloseMobile={() => setMobileDrawerOpen(false)} />
          </div>
        </div>
      )}

      <main className="flex-1 min-w-0 min-h-0 h-full overflow-hidden">
        {activeNav === "hub" ? (
          <ModelHubView />
        ) : activeNav === "audio" ? (
          <AudioStudioView />
        ) : activeNav === "settings" ? (
          <SettingsCustomizerView />
        ) : (
          <WorkspaceView />
        )}
      </main>
    </div>
  );
}

export default App;
