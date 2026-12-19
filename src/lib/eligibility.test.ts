import { describe, expect, it } from "vitest";
import { CURATED_MODELS } from "./catalog";
import { evaluateEligibility, rankBestForDevice } from "./eligibility";
import { detectCategory, detectUncensored } from "./huggingface";
import { SIMULATION_PROFILES } from "./tauriBridge";

describe("Scylla Hardware Eligibility Engine", () => {
  it("classifies 3B model as Smooth (Full GPU) and 4B 16K as Smooth on GTX 1650 Super 4GB", () => {
    const hw = SIMULATION_PROFILES["win-gtx1650s"];
    const qwen3b = CURATED_MODELS.find((m) => m.id === "qwen2.5-coder-3b-fast")!;
    const res3b = evaluateEligibility(hw, qwen3b);
    expect(res3b.tier).toBe("smooth");
    expect(res3b.execution_mode).toBe("full_gpu");

    const qwen4b = CURATED_MODELS.find((m) => m.id === "qwen3-4b-abliterated")!;
    const res4b = evaluateEligibility(hw, qwen4b);
    expect(res4b.tier).toBe("smooth");
  });

  it("classifies 8B model as Shape (Hybrid GPU+RAM offload) on 4GB VRAM + 32GB RAM", () => {
    const hw = SIMULATION_PROFILES["win-gtx1650s"];
    const hermes8b = CURATED_MODELS.find((m) => m.id === "hermes-3-llama-3.1-8b")!;
    const res = evaluateEligibility(hw, hermes8b);
    expect(res.tier).toBe("shape");
    expect(res.execution_mode).toBe("hybrid_offload");
    expect(res.recommended_gpu_layers).toBeGreaterThan(0);
  });

  it("classifies 8B model as Smooth (Unified Memory) on Apple M1 16GB", () => {
    const hw = SIMULATION_PROFILES["mac-m1-16"];
    const hermes8b = CURATED_MODELS.find((m) => m.id === "hermes-3-llama-3.1-8b")!;
    const res = evaluateEligibility(hw, hermes8b);
    expect(res.tier).toBe("smooth");
    expect(res.execution_mode).toBe("unified_memory");
  });

  it("ranks Smooth models ahead of Shape and Too Heavy for Best-for-My-Device", () => {
    const hw = SIMULATION_PROFILES["win-gtx1650s"];
    const ranked = rankBestForDevice(hw, CURATED_MODELS);
    const tiers = ranked.map((r) => r.eligibility.tier);
    const firstShape = tiers.indexOf("shape");
    const lastSmooth = tiers.lastIndexOf("smooth");
    expect(lastSmooth).toBeLessThan(firstShape);
  });

  it("detects abliterated / uncensored HuggingFace repos and categories accurately", () => {
    expect(detectUncensored("mlabonne/Qwen3-8B-abliterated-GGUF")).toBe(true);
    expect(detectUncensored("Qwen/Qwen2.5-Coder-7B-Instruct-GGUF")).toBe(false);
    expect(detectCategory("Qwen/Qwen2.5-Coder-7B-Instruct-GGUF")).toBe("coding");
    expect(detectCategory("Wan-AI/Wan2.1-T2V-1.3B", "text-to-video")).toBe("video");
  });

  it("enforces conservative LMK RAM budgets on 8 GB and 12 GB Android devices", () => {
    const android8 = SIMULATION_PROFILES["android-8gb"];
    const android12 = SIMULATION_PROFILES["android-12gb"];
    const qwen17b = CURATED_MODELS.find((m) => m.id === "qwen3-1.7b-mobile")!;
    const qwen4b = CURATED_MODELS.find((m) => m.id === "qwen3-4b-abliterated")!;
    const hermes8b = CURATED_MODELS.find((m) => m.id === "hermes-3-llama-3.1-8b")!;
    const sdxl = CURATED_MODELS.find((m) => m.id === "juggernaut-xl-v9")!;

    expect(evaluateEligibility(android8, qwen17b).tier).toBe("smooth");
    expect(evaluateEligibility(android8, qwen4b).tier).toBe("smooth");
    expect(evaluateEligibility(android8, hermes8b).tier).toBe("too_heavy");
    expect(evaluateEligibility(android8, sdxl).tier).toBe("too_heavy");

    expect(evaluateEligibility(android12, hermes8b).tier).toBe("shape");
  });

  it("maintains unique curated model IDs/repos and includes 24B-72B uncensored heavyweights", () => {
    const ids = new Set(CURATED_MODELS.map((m) => m.id));
    expect(ids.size).toBe(CURATED_MODELS.length);
    for (const m of CURATED_MODELS) {
      expect(m.downloadUrl.startsWith("https://huggingface.co/")).toBe(true);
      expect(m.downloadUrl.endsWith(`/${m.filename}`)).toBe(true);
    }
    const heavyUncensored = CURATED_MODELS.filter(
      (m) => m.uncensored && (m.paramsB ?? 0) >= 24
    );
    expect(heavyUncensored.length).toBeGreaterThanOrEqual(10);
    expect(heavyUncensored.some((m) => (m.paramsB ?? 0) >= 70)).toBe(true);
  });
});
