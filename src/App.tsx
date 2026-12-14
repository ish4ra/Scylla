import { useEffect } from "react";
import { AudioStudioView } from "./components/AudioStudioView";
import { ModelHubView } from "./components/ModelHubView";
import { SettingsCustomizerView } from "./components/SettingsCustomizerView";
import { Sidebar } from "./components/Sidebar";
import { WorkspaceView } from "./components/WorkspaceView";
import { useStudioStore } from "./stores/useStudioStore";

export function App() {
  const activeNav = useStudioStore((s) => s.activeNav);
  const bootstrap = useStudioStore((s) => s.bootstrap);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  return (
    <div
      className="h-screen w-screen flex overflow-hidden"
      style={{
        backgroundColor: "var(--scylla-canvas)",
        color: "var(--scylla-text)",
      }}
    >
      <Sidebar />
      <main className="flex-1 min-w-0 h-full overflow-hidden">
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
