import { Check, Cpu, Monitor, Palette, RefreshCw, Server } from "lucide-react";
import { SCYLLA_RIBBON_TOKENS, THEME_PRESETS } from "../lib/themes";
import { isTauriDesktop, SIMULATION_PROFILES } from "../lib/tauriBridge";
import { useStudioStore } from "../stores/useStudioStore";
import type { ThemePresetId } from "../types/scylla";

const QUICK_ACCENTS = [
  { label: "Default", value: null },
  { label: "Scylla Violet", value: SCYLLA_RIBBON_TOKENS.frontFace },
  { label: "Ribbon Highlight", value: SCYLLA_RIBBON_TOKENS.lightestHighlight },
  { label: "Electric Cyan", value: "#22D3EE" },
  { label: "Emerald", value: "#10B981" },
  { label: "Silver", value: "#E4E4E7" },
];

export function SettingsCustomizerView() {
  const {
    theme,
    updateTheme,
    hardware,
    runtimes,
    rescanHardware,
    applySimulatedHardware,
  } = useStudioStore();

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">
            Customize Studio & Hardware Scanner
          </h1>
          <p className="text-xs mt-1" style={{ color: "var(--scylla-muted)" }}>
            Stealth Monochrome is active by default — switch presets or accents anytime, and inspect your scanned device specs.
          </p>
        </div>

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
                    <span className="w-4 h-4 rounded-full border border-white/15" style={{ backgroundColor: p.canvas }} />
                    <span className="w-4 h-4 rounded-full border border-white/15" style={{ backgroundColor: p.surface }} />
                    <span className="w-4 h-4 rounded-full border border-white/15" style={{ backgroundColor: p.accent }} />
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
                className="accent-[#7440EC]"
              />
              Show Right Eligibility Inspector
            </label>
          </div>

          {/* Exact Brand Ribbon Token Reference */}
          <div
            className="pt-3 border-t flex flex-wrap items-center gap-2 text-[11px] font-mono"
            style={{ borderColor: "var(--scylla-border)", color: "var(--scylla-muted)" }}
          >
            <span>Scylla Brand Palette:</span>
            {Object.values(SCYLLA_RIBBON_TOKENS).map((hex) => (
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
            <SpecCard label="CPU" value={hardware.cpu_brand} sub={`${hardware.physical_cores}C / ${hardware.logical_cores}T`} />
            <SpecCard
              label="Graphics / Memory"
              value={hardware.gpus[0]?.name ?? "CPU Fallback"}
              sub={
                hardware.is_apple_silicon
                  ? `Unified ${hardware.total_ram_gb} GB`
                  : `${hardware.primary_vram_gb} GB VRAM`
              }
            />
            <SpecCard label="System RAM" value={`${hardware.total_ram_gb} GB`} sub={`${hardware.available_ram_gb} GB free`} />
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
              <div className="text-xs flex items-center gap-1.5" style={{ color: "var(--scylla-muted)" }}>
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

        {/* Zero-Setup Auto-Detected Local Engines */}
        <section
          className="rounded-2xl border p-5 space-y-3"
          style={{
            backgroundColor: "var(--scylla-surface)",
            borderColor: "var(--scylla-border)",
          }}
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Server className="w-4 h-4" />
            Auto-Managed & Detected Local Runtimes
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
