import { useMemo, useState } from "react";
import {
  Check,
  Cpu,
  Download,
  Flame,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Server,
  Smartphone,
  Sparkles,
} from "lucide-react";
import { CURATED_MODELS } from "../lib/catalog";
import { evaluateEligibility, tierRank } from "../lib/eligibility";
import { isAndroidHardware } from "../lib/tauriBridge";
import { useStudioStore } from "../stores/useStudioStore";
import type { EligibilityTier, ModelCategory } from "../types/scylla";

const CATEGORIES: Array<{ id: ModelCategory | "all"; label: string }> = [
  { id: "all", label: "All Categories" },
  { id: "chat", label: "Chat" },
  { id: "coding", label: "Coding" },
  { id: "agentic", label: "Agentic" },
  { id: "image", label: "Image" },
  { id: "video", label: "Video" },
  { id: "vision", label: "Vision" },
  { id: "audio", label: "Audio" },
];

export function ModelHubView() {
  const {
    hardware,
    installedModels,
    downloadingIds,
    downloadProgress,
    sidecarBusy,
    mobileEngine,
    mobileEngineBusy,
    mobileEngineError,
    hfResults,
    hfSearching,
    hfError,
    searchHf,
    clearHfResults,
    downloadModel,
    launchLlamaWithModel,
    loadOnDeviceMobileModel,
    selectModelForActiveSession,
    rescanHardware,
  } = useStudioStore();

  const isMobileHw = isAndroidHardware(hardware);

  const [query, setQuery] = useState("");
  const [bestForDevice, setBestForDevice] = useState(true);
  const [mobileOnly, setMobileOnly] = useState(false);
  const [heavyOnly, setHeavyOnly] = useState(false);
  const [uncensoredOnly, setUncensoredOnly] = useState(false);
  const [tierFilter, setTierFilter] = useState<"all" | "smooth" | "runnable">("all");
  const [category, setCategory] = useState<ModelCategory | "all">("all");

  const combinedPool = useMemo(() => {
    const seen = new Set<string>();
    const merged = [...CURATED_MODELS, ...hfResults];
    return merged.filter((m) => {
      if (seen.has(m.hfRepo)) return false;
      seen.add(m.hfRepo);
      return true;
    });
  }, [hfResults]);

  const { scoredModels, hiddenHeavyCount } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const evaluated = combinedPool.map((model) => ({
      model,
      eligibility: evaluateEligibility(hardware, model),
    }));

    const baseMatched = evaluated.filter(({ model, eligibility }) => {
      if (uncensoredOnly && !model.uncensored) return false;
      if (mobileOnly && !model.mobileRecommended && !model.tags.includes("mobile")) return false;
      if (heavyOnly && (model.paramsB ?? 0) < 24 && !model.tags.includes("heavyweight")) {
        return false;
      }
      if (
        category !== "all" &&
        model.category !== category &&
        !model.secondaryCategories?.includes(category)
      ) {
        return false;
      }
      if (tierFilter === "smooth" && eligibility.tier !== "smooth") return false;
      if (tierFilter === "runnable" && eligibility.tier === "too_heavy") return false;

      if (q) {
        const hay =
          `${model.name} ${model.provider} ${model.hfRepo} ${model.description} ${model.tags.join(" ")}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });

    const hiddenCount = bestForDevice
      ? baseMatched.filter((x) => x.eligibility.tier === "too_heavy").length
      : 0;

    const list = bestForDevice
      ? baseMatched.filter((x) => x.eligibility.tier !== "too_heavy")
      : [...baseMatched];

    list.sort((a, b) => {
      if (heavyOnly) {
        return (b.model.paramsB ?? b.model.sizeGb) - (a.model.paramsB ?? a.model.sizeGb);
      }
      if (bestForDevice) {
        const td = tierRank(a.eligibility.tier) - tierRank(b.eligibility.tier);
        if (td !== 0) return td;
        const speedA = a.eligibility.estimated_tps ?? 15;
        const speedB = b.eligibility.estimated_tps ?? 15;
        return speedB - speedA;
      }
      return Number(b.model.uncensored) - Number(a.model.uncensored);
    });

    return { scoredModels: list, hiddenHeavyCount: hiddenCount };
  }, [
    combinedPool,
    hardware,
    uncensoredOnly,
    mobileOnly,
    heavyOnly,
    category,
    tierFilter,
    bestForDevice,
    query,
  ]);

  const smoothCount = scoredModels.filter((x) => x.eligibility.tier === "smooth").length;
  const shapeCount = scoredModels.filter((x) => x.eligibility.tier === "shape").length;

  const handleHfSearch = () => {
    void searchHf(query, { uncensoredOnly, category });
  };

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Header */}
      <header
        className="px-4 md:px-6 py-3.5 md:py-4 border-b flex flex-wrap items-center justify-between gap-3 md:gap-4"
        style={{ borderColor: "var(--scylla-border)" }}
      >
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-lg font-semibold tracking-tight">Model Hub</h1>
            <span
              className="text-[11px] px-2 py-0.5 rounded-md border font-mono"
              style={{
                backgroundColor: "var(--scylla-surface)",
                borderColor: "var(--scylla-border)",
                color: "var(--scylla-muted)",
              }}
            >
              {isMobileHw ? "Mobile GGUF + Live HF" : "Curated + Live HuggingFace FOSS"}
            </span>
          </div>
          <p className="text-xs mt-1" style={{ color: "var(--scylla-muted)" }}>
            Auto-scored for{" "}
            <span className="font-medium text-white/90">
              {hardware.gpus[0]?.name ?? hardware.cpu_brand}
            </span>{" "}
            ·{" "}
            {isMobileHw
              ? `${hardware.android_lmk_budget_gb ?? (hardware.total_ram_gb * 0.5).toFixed(1)} GB LMK safe / ${hardware.total_ram_gb} GB RAM`
              : `${hardware.primary_vram_gb} GB VRAM / ${hardware.total_ram_gb} GB RAM`}{" "}
            · <span className="text-emerald-400">{smoothCount} Smooth</span> ·{" "}
            <span className="text-amber-400">{shapeCount} Shape</span>
          </p>
          {mobileEngineError && (
            <div className="text-[11px] font-mono text-rose-400 mt-1">{mobileEngineError}</div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => void rescanHardware()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border transition cursor-pointer"
            style={{
              backgroundColor: "var(--scylla-surface)",
              borderColor: "var(--scylla-border)",
              color: "var(--scylla-text)",
            }}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Rescan Specs
          </button>
        </div>
      </header>

      {/* Search + Smart Hardware Filters */}
      <div
        className="px-4 md:px-6 py-3 md:py-3.5 border-b space-y-3"
        style={{ borderColor: "var(--scylla-border)" }}
      >
        <div className="flex gap-2">
          <div
            className="flex-1 flex items-center gap-2.5 px-3.5 py-2 rounded-xl border"
            style={{
              backgroundColor: "var(--scylla-surface)",
              borderColor: "var(--scylla-border)",
            }}
          >
            <Search className="w-4 h-4 shrink-0" style={{ color: "var(--scylla-muted)" }} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleHfSearch();
              }}
              placeholder="Search any FOSS or uncensored model on HuggingFace (e.g. abliterated, qwen3, gemma3, phi-4)..."
              className="w-full bg-transparent text-sm outline-none placeholder:text-zinc-500"
            />
            {hfResults.length > 0 && (
              <button
                onClick={clearHfResults}
                className="text-[11px] font-mono px-2 py-0.5 rounded border border-white/10 hover:bg-white/5 cursor-pointer"
                style={{ color: "var(--scylla-muted)" }}
              >
                Clear HF ({hfResults.length})
              </button>
            )}
          </div>
          <button
            onClick={handleHfSearch}
            disabled={hfSearching}
            className="px-3 md:px-4 py-2 rounded-xl text-xs font-medium transition cursor-pointer inline-flex items-center gap-2 shrink-0"
            style={{
              backgroundColor: "var(--scylla-accent)",
              color: "var(--scylla-accent-text)",
            }}
          >
            {hfSearching ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">Search HuggingFace</span>
            <span className="sm:hidden">Search</span>
          </button>
        </div>

        {/* Smart Filter Bar */}
        <div className="flex flex-wrap items-center gap-2">
          <FilterPill
            active={bestForDevice}
            onClick={() => setBestForDevice((v) => !v)}
            icon={<Cpu className="w-3.5 h-3.5" />}
            label="Best for My Device"
          />
          <FilterPill
            active={mobileOnly}
            onClick={() => {
              const next = !mobileOnly;
              setMobileOnly(next);
              if (next) setHeavyOnly(false);
            }}
            icon={<Smartphone className="w-3.5 h-3.5 text-[#2A89A0]" />}
            label="Mobile-First"
          />
          <FilterPill
            active={heavyOnly}
            onClick={() => {
              const next = !heavyOnly;
              setHeavyOnly(next);
              if (next) {
                setMobileOnly(false);
                setBestForDevice(false);
                setTierFilter("all");
              }
            }}
            icon={<Server className="w-3.5 h-3.5 text-[#8162E8]" />}
            label="Heavyweight (24B–72B)"
          />
          <FilterPill
            active={uncensoredOnly}
            onClick={() => setUncensoredOnly((v) => !v)}
            icon={<Flame className="w-3.5 h-3.5 text-[#A688F3]" />}
            label="Uncensored Only"
          />

          <div className="h-4 w-px mx-1" style={{ backgroundColor: "var(--scylla-border)" }} />

          <FilterPill
            active={tierFilter === "smooth"}
            onClick={() => setTierFilter(tierFilter === "smooth" ? "all" : "smooth")}
            label="Smooth Only"
            dotClass="bg-emerald-400"
          />
          <FilterPill
            active={tierFilter === "runnable"}
            onClick={() => setTierFilter(tierFilter === "runnable" ? "all" : "runnable")}
            label="Smooth + Shape"
            dotClass="bg-amber-400"
          />

          <div className="h-4 w-px mx-1" style={{ backgroundColor: "var(--scylla-border)" }} />

          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              onClick={() => setCategory(c.id)}
              className="px-2.5 py-1 rounded-full text-xs transition cursor-pointer border"
              style={{
                backgroundColor:
                  category === c.id ? "var(--scylla-accent-soft)" : "transparent",
                borderColor:
                  category === c.id ? "var(--scylla-accent)" : "var(--scylla-border)",
                color: category === c.id ? "var(--scylla-text)" : "var(--scylla-muted)",
              }}
            >
              {c.label}
            </button>
          ))}
        </div>

        {bestForDevice && hiddenHeavyCount > 0 && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs"
            style={{
              backgroundColor: "var(--scylla-surface)",
              borderColor: "var(--scylla-border)",
            }}
          >
            <span style={{ color: "var(--scylla-muted)" }}>
              <strong className="text-white/90">+{hiddenHeavyCount} larger models (up to 72B)</strong>{" "}
              hidden by &ldquo;Best for My Device&rdquo; for your current RAM/VRAM budget.
            </span>
            <button
              onClick={() => setBestForDevice(false)}
              className="px-2.5 py-1 rounded-lg text-[11px] font-medium border border-[#8162E8]/40 bg-[#8162E8]/15 text-[#A688F3] hover:bg-[#8162E8]/25 transition cursor-pointer"
            >
              Show All Models
            </button>
          </div>
        )}

        {hfError && (
          <div className="text-xs text-amber-400 font-mono">
            HuggingFace live search note: {hfError} (showing curated offline catalog).
          </div>
        )}
      </div>

      {/* 2-Column Clean Model Cards Grid */}
      <div className="flex-1 overflow-y-auto p-6">
        {scoredModels.length === 0 ? (
          <div className="h-48 flex flex-col items-center justify-center text-center gap-2">
            <p className="text-sm font-medium">No models match the active filters.</p>
            <p className="text-xs" style={{ color: "var(--scylla-muted)" }}>
              Try clicking <strong>Search HuggingFace</strong> or turning off &ldquo;Best for My
              Device&rdquo; to inspect heavier models.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {scoredModels.map(({ model, eligibility }) => {
              const isInstalled = installedModels.some((f) => f.filename === model.filename);
              const isDownloading = Boolean(downloadingIds[model.id]);
              const prog = downloadProgress[model.filename];
              const dlPct =
                prog && prog.total && prog.total > 0
                  ? Math.min(100, Math.round((prog.downloaded / prog.total) * 100))
                  : null;
              const isGguf = model.filename.toLowerCase().endsWith(".gguf");

              const budgetDenom = hardware.is_apple_silicon
                ? hardware.total_ram_gb
                : Math.max(hardware.primary_vram_gb, hardware.total_ram_gb);
              const barPct = Math.min(
                100,
                Math.round((eligibility.required_memory_gb / Math.max(budgetDenom, 1)) * 100)
              );

              return (
                <div
                  key={model.id}
                  className="rounded-xl p-4 border flex flex-col justify-between gap-3.5 transition"
                  style={{
                    backgroundColor: "var(--scylla-surface)",
                    borderColor: "var(--scylla-border)",
                  }}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-semibold truncate">{model.name}</h3>
                          {model.uncensored && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#8162E8]/20 text-[#A688F3] border border-[#8162E8]/40">
                              Uncensored
                            </span>
                          )}
                          {model.source === "huggingface" && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/5 text-zinc-400 border border-white/10">
                              HF Live
                            </span>
                          )}
                        </div>
                        <div
                          className="text-xs mt-0.5 font-mono truncate"
                          style={{ color: "var(--scylla-muted)" }}
                        >
                          {model.provider} · {model.quant} · {model.sizeGb.toFixed(1)} GB
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-xs font-mono font-semibold">
                          {eligibility.estimated_speed_label}
                        </div>
                        <span
                          className="inline-block text-[10px] uppercase font-mono mt-1 px-1.5 py-0.5 rounded border"
                          style={{
                            borderColor: "var(--scylla-border)",
                            color: "var(--scylla-muted)",
                          }}
                        >
                          {model.category}
                        </span>
                      </div>
                    </div>

                    <p
                      className="text-xs leading-relaxed line-clamp-2"
                      style={{ color: "var(--scylla-muted)" }}
                    >
                      {model.description}
                    </p>
                  </div>

                  {/* Hardware Eligibility Pill + Memory Bar + Action */}
                  <div
                    className="space-y-2.5 pt-2 border-t"
                    style={{ borderColor: "var(--scylla-border)" }}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <TierBadge tier={eligibility.tier} mode={eligibility.execution_mode} />
                      <span
                        className="text-[11px] font-mono"
                        style={{ color: "var(--scylla-muted)" }}
                      >
                        Rec: {eligibility.recommended_quant}
                        {eligibility.recommended_gpu_layers > 0
                          ? ` · -ngl ${eligibility.recommended_gpu_layers}`
                          : ""}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="h-1.5 rounded-full bg-white/8 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              isDownloading && dlPct !== null
                                ? "bg-[#8162E8]"
                                : eligibility.tier === "smooth"
                                  ? "bg-emerald-400"
                                  : eligibility.tier === "shape"
                                    ? "bg-amber-400"
                                    : "bg-rose-500"
                            }`}
                            style={{
                              width: `${isDownloading && dlPct !== null ? dlPct : barPct}%`,
                            }}
                          />
                        </div>
                        <div
                          className="text-[11px] mt-1 truncate"
                          style={{ color: "var(--scylla-muted)" }}
                        >
                          {isDownloading && dlPct !== null
                            ? `Downloading ${model.filename}: ${dlPct}%`
                            : eligibility.summary}
                        </div>
                      </div>

                      {isInstalled ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isGguf && (
                            <button
                              onClick={() =>
                                isMobileHw
                                  ? void loadOnDeviceMobileModel(model)
                                  : void launchLlamaWithModel(model)
                              }
                              disabled={
                                isMobileHw
                                  ? mobileEngineBusy
                                  : Boolean(sidecarBusy.llama_server)
                              }
                              title={
                                isMobileHw
                                  ? "Load GGUF into Scylla's in-process Android ARM64 llama.cpp engine (100% offline)"
                                  : "Start Scylla llama-server with this model and auto -ngl offload"
                              }
                              className="px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer border border-[#8162E8]/40 bg-[#8162E8]/15 text-[#A688F3] hover:bg-[#8162E8]/25 transition disabled:opacity-50"
                            >
                              {isMobileHw &&
                              mobileEngine?.loaded &&
                              mobileEngine.modelName === model.filename ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-400" />
                                  Loaded
                                </>
                              ) : isMobileHw ? (
                                <>
                                  <Smartphone className="w-3 h-3" />
                                  {mobileEngineBusy ? "Loading..." : "Load On-Device"}
                                </>
                              ) : (
                                <>
                                  <Server className="w-3 h-3" />
                                  Load
                                </>
                              )}
                            </button>
                          )}
                          <button
                            onClick={() => selectModelForActiveSession(model)}
                            className="px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 transition"
                          >
                            <Play className="w-3 h-3" />
                            Use Model
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => void downloadModel(model)}
                          disabled={isDownloading}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0 border transition"
                          style={{
                            backgroundColor: "var(--scylla-canvas)",
                            borderColor: "var(--scylla-border)",
                            color: "var(--scylla-text)",
                          }}
                        >
                          {isDownloading ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              {dlPct !== null ? `${dlPct}%` : "Downloading…"}
                            </>
                          ) : (
                            <>
                              <Download className="w-3.5 h-3.5" />
                              Download ({model.sizeGb.toFixed(1)} GB)
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function FilterPill({
  active,
  onClick,
  label,
  icon,
  dotClass,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  icon?: React.ReactNode;
  dotClass?: string;
}) {
  return (
    <button
      onClick={onClick}
      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border transition cursor-pointer"
      style={{
        backgroundColor: active ? "var(--scylla-accent-soft)" : "var(--scylla-surface)",
        borderColor: active ? "var(--scylla-accent)" : "var(--scylla-border)",
        color: active ? "var(--scylla-text)" : "var(--scylla-muted)",
      }}
    >
      {dotClass && <span className={`w-1.5 h-1.5 rounded-full ${dotClass}`} />}
      {icon}
      <span>{label}</span>
      {active && <Check className="w-3 h-3 opacity-80" />}
    </button>
  );
}

export function TierBadge({
  tier,
  mode,
}: {
  tier: EligibilityTier;
  mode: string;
}) {
  if (tier === "smooth") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-500/12 text-emerald-400 border border-emerald-500/25">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
        Smooth · {mode.replace("_", " ")}
      </span>
    );
  }
  if (tier === "shape") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium bg-amber-500/12 text-amber-300 border border-amber-500/25">
        <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
        Shape (Playable) · {mode.replace("_", " ")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium bg-rose-500/12 text-rose-400 border border-rose-500/25">
      <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
      Too Heavy
    </span>
  );
}
