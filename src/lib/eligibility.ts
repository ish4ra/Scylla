import type {
  CatalogModel,
  EligibilityResult,
  EligibilityTier,
  HardwareProfile,
} from "../types/scylla";

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function recommendQuant(hw: HardwareProfile, paramsB: number): string {
  if (hw.is_apple_silicon) {
    const mem = hw.unified_memory_gb ?? hw.total_ram_gb;
    return paramsB * 1.1 <= mem * 0.65 ? "MLX 8-bit" : "MLX 4-bit";
  }
  if (hw.primary_vram_gb >= paramsB * 1.05) return "Q8_0";
  if (hw.primary_vram_gb >= paramsB * 0.78) return "Q6_K";
  return "Q4_K_M";
}

export function evaluateEligibility(
  hw: HardwareProfile,
  model: CatalogModel
): EligibilityResult {
  if (model.category === "image" || model.category === "video") {
    return evaluateMediaModel(hw, model);
  }
  return evaluateLlmModel(hw, model);
}

function evaluateLlmModel(
  hw: HardwareProfile,
  model: CatalogModel
): EligibilityResult {
  const ctx = model.contextLength ?? 8192;
  const paramsB = model.paramsB ?? Math.max(model.sizeGb * 1.45, 1.0);
  const kvCacheGb = clamp((ctx / 4096) * (paramsB * 0.045), 0.35, 3.2);
  const runtimeOverheadGb = 0.65;
  const requiredGb = round2(model.sizeGb + kvCacheGb + runtimeOverheadGb);
  const usableRam = Math.max(hw.total_ram_gb * 0.78, hw.available_ram_gb);

  if (hw.is_apple_silicon) {
    const unifiedBudget = (hw.unified_memory_gb ?? hw.total_ram_gb) * 0.74;
    if (requiredGb <= unifiedBudget * 0.85) {
      const tps = round1(clamp(105 / Math.max(model.sizeGb, 1.2), 14, 95));
      return {
        tier: "smooth",
        execution_mode: "unified_memory",
        required_memory_gb: requiredGb,
        estimated_speed_label: `~${tps} tok/s`,
        estimated_tps: tps,
        recommended_gpu_layers: -1,
        recommended_quant: recommendQuant(hw, paramsB),
        summary: `Fits cleanly in Apple Silicon Unified Memory (${requiredGb.toFixed(1)} GB / ${unifiedBudget.toFixed(1)} GB budget).`,
      };
    }
    if (requiredGb <= unifiedBudget * 1.08) {
      const tps = round1(clamp(65 / Math.max(model.sizeGb, 1.5), 7, 28));
      return {
        tier: "shape",
        execution_mode: "unified_memory",
        required_memory_gb: requiredGb,
        estimated_speed_label: `~${tps} tok/s`,
        estimated_tps: tps,
        recommended_gpu_layers: -1,
        recommended_quant: "MLX 4-bit",
        summary: `Tight Unified Memory fit (${requiredGb.toFixed(1)} GB). Shape to run with light background apps.`,
      };
    }
    return {
      tier: "too_heavy",
      execution_mode: "insufficient",
      required_memory_gb: requiredGb,
      estimated_speed_label: "Too heavy",
      estimated_tps: null,
      recommended_gpu_layers: 0,
      recommended_quant: "MLX 4-bit (smaller)",
      summary: `Needs ~${requiredGb.toFixed(1)} GB, exceeding safe Unified Memory headroom (${unifiedBudget.toFixed(1)} GB).`,
    };
  }

  const vram = hw.primary_vram_gb;
  const usableVram = Math.max(vram - 0.55, 0);

  if (vram >= 2 && requiredGb <= usableVram) {
    const mult =
      hw.recommended_backend === "cuda"
        ? 1.25
        : hw.recommended_backend === "rocm"
          ? 1.05
          : 0.85;
    const tps = round1(clamp((140 * mult) / Math.max(model.sizeGb, 1.2), 20, 140));
    return {
      tier: "smooth",
      execution_mode: "full_gpu",
      required_memory_gb: requiredGb,
      estimated_speed_label: `~${tps} tok/s`,
      estimated_tps: tps,
      recommended_gpu_layers: -1,
      recommended_quant: recommendQuant(hw, paramsB),
      summary: `100% GPU accelerated (${requiredGb.toFixed(1)} GB / ${vram.toFixed(1)} GB VRAM).`,
    };
  }

  const combinedBudget = usableVram + usableRam;
  if (vram >= 2 && requiredGb <= combinedBudget) {
    const gpuRatio = clamp(usableVram / requiredGb, 0.08, 0.92);
    const layers = Math.max(Math.round(gpuRatio * 36), 4);
    const tps = round1(
      clamp(
        7.0 + gpuRatio * 24.0 + hw.physical_cores * 0.45 - model.sizeGb * 0.45,
        4.5,
        32.0
      )
    );
    const tier: EligibilityTier =
      gpuRatio >= 0.65 && tps >= 18
        ? "smooth"
        : tps >= 5.5 && requiredGb <= usableRam + usableVram * 0.95
          ? "shape"
          : "too_heavy";
    return {
      tier,
      execution_mode: "hybrid_offload",
      required_memory_gb: requiredGb,
      estimated_speed_label: `~${tps} tok/s (hybrid)`,
      estimated_tps: tps,
      recommended_gpu_layers: layers,
      recommended_quant: recommendQuant(hw, paramsB),
      summary: `Hybrid GPU+RAM offload (${Math.round(gpuRatio * 100)}% GPU / ${Math.round((1 - gpuRatio) * 100)}% RAM, -ngl ${layers}). Playable on ${vram.toFixed(0)} GB VRAM + ${hw.total_ram_gb.toFixed(0)} GB RAM.`,
    };
  }

  if (requiredGb <= usableRam) {
    const tps = round1(clamp((hw.physical_cores * 2.2) / Math.max(model.sizeGb, 1.2), 2, 22));
    const tier: EligibilityTier =
      tps >= 12 ? "smooth" : tps >= 4.5 ? "shape" : "too_heavy";
    return {
      tier,
      execution_mode: "cpu_only",
      required_memory_gb: requiredGb,
      estimated_speed_label: `~${tps} tok/s (CPU)`,
      estimated_tps: tps,
      recommended_gpu_layers: 0,
      recommended_quant: "Q4_K_M",
      summary: `Runs via CPU + System RAM (${requiredGb.toFixed(1)} GB / ${hw.total_ram_gb.toFixed(0)} GB RAM).`,
    };
  }

  return {
    tier: "too_heavy",
    execution_mode: "insufficient",
    required_memory_gb: requiredGb,
    estimated_speed_label: "Exceeds memory",
    estimated_tps: null,
    recommended_gpu_layers: 0,
    recommended_quant: "Q4_K_M (smaller)",
    summary: `Needs ~${requiredGb.toFixed(1)} GB total memory, exceeding GPU + RAM capacity.`,
  };
}

function evaluateMediaModel(
  hw: HardwareProfile,
  model: CatalogModel
): EligibilityResult {
  const minVram = model.minVramGb ?? Math.max(model.sizeGb * 0.85, 4);
  const comfortVram = model.comfortVramGb ?? model.sizeGb + 2;
  const effectiveVram = hw.is_apple_silicon
    ? (hw.unified_memory_gb ?? hw.total_ram_gb) * 0.72
    : hw.primary_vram_gb;

  if (effectiveVram >= comfortVram) {
    return {
      tier: "smooth",
      execution_mode: hw.is_apple_silicon ? "unified_memory" : "full_gpu",
      required_memory_gb: round2(comfortVram),
      estimated_speed_label:
        model.category === "video" ? "~25-60s / clip" : "~4-12s / image",
      estimated_tps: null,
      recommended_gpu_layers: -1,
      recommended_quant: hw.is_apple_silicon ? "4-bit mflux" : "FP8 / Q8",
      summary: `Smooth media generation (${comfortVram.toFixed(1)} GB comfort / ${effectiveVram.toFixed(1)} GB available).`,
    };
  }

  if (
    effectiveVram >= minVram ||
    (effectiveVram >= 4 && hw.total_ram_gb >= 16 && minVram <= 8)
  ) {
    return {
      tier: "shape",
      execution_mode: "hybrid_offload",
      required_memory_gb: round2(minVram),
      estimated_speed_label:
        model.category === "video"
          ? "~1.5-4m / clip (lowvram)"
          : "~18-45s / image (lowvram)",
      estimated_tps: null,
      recommended_gpu_layers: 0,
      recommended_quant: "GGUF Q4 / NF4 + lowvram",
      summary: `Shape to run via auto --lowvram RAM offload (${effectiveVram.toFixed(1)} GB VRAM + ${hw.total_ram_gb.toFixed(0)} GB RAM).`,
    };
  }

  return {
    tier: "too_heavy",
    execution_mode: "insufficient",
    required_memory_gb: round2(minVram),
    estimated_speed_label: `Needs ${Math.ceil(minVram)}+ GB VRAM`,
    estimated_tps: null,
    recommended_gpu_layers: 0,
    recommended_quant: "NF4 / lighter checkpoint",
    summary: `Requires at least ${minVram.toFixed(1)} GB VRAM; detected ${effectiveVram.toFixed(1)} GB.`,
  };
}

export function tierRank(tier: EligibilityTier): number {
  if (tier === "smooth") return 0;
  if (tier === "shape") return 1;
  return 2;
}

export function rankBestForDevice(
  hw: HardwareProfile,
  models: CatalogModel[]
): Array<{ model: CatalogModel; eligibility: EligibilityResult }> {
  return models
    .map((model) => ({ model, eligibility: evaluateEligibility(hw, model) }))
    .sort((a, b) => {
      const tierDiff = tierRank(a.eligibility.tier) - tierRank(b.eligibility.tier);
      if (tierDiff !== 0) return tierDiff;
      // Within same eligibility tier, prefer stronger/larger parameter count that still fits, then uncensored
      const paramDiff = (b.model.paramsB ?? b.model.sizeGb) - (a.model.paramsB ?? a.model.sizeGb);
      if (Math.abs(paramDiff) > 0.5) return paramDiff;
      return Number(b.model.uncensored) - Number(a.model.uncensored);
    });
}
