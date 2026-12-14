use crate::hardware::{ComputeBackend, HardwareProfile};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ModelCategory {
    Chat,
    Coding,
    Agentic,
    Vision,
    Image,
    Video,
    Audio,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum EligibilityTier {
    Smooth,
    Shape,
    TooHeavy,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ExecutionMode {
    FullGpu,
    UnifiedMemory,
    HybridOffload,
    CpuOnly,
    Insufficient,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelSpec {
    pub id: String,
    pub name: String,
    pub category: ModelCategory,
    pub size_gb: f64,
    pub params_b: Option<f64>,
    pub context_length: Option<u32>,
    pub min_vram_gb: Option<f64>,
    pub comfort_vram_gb: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EligibilityResult {
    pub tier: EligibilityTier,
    pub execution_mode: ExecutionMode,
    pub required_memory_gb: f64,
    pub estimated_speed_label: String,
    pub estimated_tps: Option<f64>,
    pub recommended_gpu_layers: i32,
    pub recommended_quant: String,
    pub summary: String,
}

pub fn evaluate_eligibility(hw: &HardwareProfile, model: &ModelSpec) -> EligibilityResult {
    match model.category {
        ModelCategory::Image | ModelCategory::Video => evaluate_media_model(hw, model),
        _ => evaluate_llm_model(hw, model),
    }
}

fn evaluate_llm_model(hw: &HardwareProfile, model: &ModelSpec) -> EligibilityResult {
    let ctx = model.context_length.unwrap_or(8192) as f64;
    let params_b = model.params_b.unwrap_or((model.size_gb * 1.45).max(1.0));

    // KV cache + runtime scratchpad estimate (GB)
    let kv_cache_gb = ((ctx / 4096.0) * (params_b * 0.045)).clamp(0.35, 3.2);
    let runtime_overhead_gb = 0.65;
    let required_gb = round2(model.size_gb + kv_cache_gb + runtime_overhead_gb);

    let usable_ram = (hw.total_ram_gb * 0.78).max(hw.available_ram_gb);

    // 1. Apple Silicon Unified Memory path (Metal / MLX)
    if hw.is_apple_silicon {
        let unified_budget = hw.unified_memory_gb.unwrap_or(hw.total_ram_gb) * 0.74;
        if required_gb <= unified_budget * 0.85 {
            let tps = round1((105.0 / model.size_gb.max(1.2)).clamp(14.0, 95.0));
            return EligibilityResult {
                tier: EligibilityTier::Smooth,
                execution_mode: ExecutionMode::UnifiedMemory,
                required_memory_gb: required_gb,
                estimated_speed_label: format!("~{} tok/s", tps),
                estimated_tps: Some(tps),
                recommended_gpu_layers: -1,
                recommended_quant: recommend_quant(hw, params_b),
                summary: format!(
                    "Fits cleanly in Apple Silicon Unified Memory ({:.1} GB needed / {:.1} GB budget).",
                    required_gb, unified_budget
                ),
            };
        }
        if required_gb <= unified_budget * 1.08 {
            let tps = round1((65.0 / model.size_gb.max(1.5)).clamp(7.0, 28.0));
            return EligibilityResult {
                tier: EligibilityTier::Shape,
                execution_mode: ExecutionMode::UnifiedMemory,
                required_memory_gb: required_gb,
                estimated_speed_label: format!("~{} tok/s", tps),
                estimated_tps: Some(tps),
                recommended_gpu_layers: -1,
                recommended_quant: "MLX 4-bit".to_string(),
                summary: format!(
                    "Tight fit in Unified Memory ({:.1} GB needed). Close heavy apps for steady generation.",
                    required_gb
                ),
            };
        }
        return EligibilityResult {
            tier: EligibilityTier::TooHeavy,
            execution_mode: ExecutionMode::Insufficient,
            required_memory_gb: required_gb,
            estimated_speed_label: "Too heavy".to_string(),
            estimated_tps: None,
            recommended_gpu_layers: 0,
            recommended_quant: "MLX 4-bit (smaller model)".to_string(),
            summary: format!(
                "Needs ~{:.1} GB, exceeding safe Unified Memory headroom ({:.1} GB).",
                required_gb, unified_budget
            ),
        };
    }

    // 2. Dedicated GPU full fit (CUDA / ROCm / Vulkan)
    let vram = hw.primary_vram_gb;
    let usable_vram = (vram - 0.55).max(0.0);
    if vram >= 2.0 && required_gb <= usable_vram {
        let backend_mult = match hw.recommended_backend {
            ComputeBackend::Cuda => 1.25,
            ComputeBackend::Rocm => 1.05,
            _ => 0.85,
        };
        let tps = round1(((140.0 * backend_mult) / model.size_gb.max(1.2)).clamp(20.0, 140.0));
        return EligibilityResult {
            tier: EligibilityTier::Smooth,
            execution_mode: ExecutionMode::FullGpu,
            required_memory_gb: required_gb,
            estimated_speed_label: format!("~{} tok/s", tps),
            estimated_tps: Some(tps),
            recommended_gpu_layers: -1,
            recommended_quant: recommend_quant(hw, params_b),
            summary: format!(
                "100% GPU accelerated ({:.1} GB needed / {:.1} GB VRAM).",
                required_gb, vram
            ),
        };
    }

    // 3. Hybrid GPU + System RAM partial offload (e.g., 4GB GTX 1650 Super + 32GB RAM!)
    let combined_budget = usable_vram + usable_ram;
    if vram >= 2.0 && required_gb <= combined_budget {
        let gpu_ratio = (usable_vram / required_gb).clamp(0.08, 0.92);
        let approx_layers = (gpu_ratio * 36.0).round() as i32;
        let tps = round1((7.0 + gpu_ratio * 24.0 + (hw.physical_cores as f64 * 0.45) - model.size_gb * 0.45).clamp(4.5, 32.0));
        let tier = if gpu_ratio >= 0.65 && tps >= 18.0 {
            EligibilityTier::Smooth
        } else if tps >= 5.5 && required_gb <= usable_ram + usable_vram * 0.95 {
            EligibilityTier::Shape
        } else {
            EligibilityTier::TooHeavy
        };

        return EligibilityResult {
            tier,
            execution_mode: ExecutionMode::HybridOffload,
            required_memory_gb: required_gb,
            estimated_speed_label: format!("~{} tok/s (hybrid)", tps),
            estimated_tps: Some(tps),
            recommended_gpu_layers: approx_layers.max(4),
            recommended_quant: recommend_quant(hw, params_b),
            summary: format!(
                "Hybrid GPU+RAM offload ({:.0}% GPU / {:.0}% RAM, -ngl {}). Playable on {:.0} GB VRAM + {:.0} GB RAM.",
                gpu_ratio * 100.0,
                (1.0 - gpu_ratio) * 100.0,
                approx_layers.max(4),
                vram,
                hw.total_ram_gb
            ),
        };
    }

    // 4. CPU-only fallback
    if required_gb <= usable_ram {
        let tps = round1(((hw.physical_cores as f64 * 2.2) / model.size_gb.max(1.2)).clamp(2.0, 22.0));
        let tier = if tps >= 12.0 {
            EligibilityTier::Smooth
        } else if tps >= 4.5 {
            EligibilityTier::Shape
        } else {
            EligibilityTier::TooHeavy
        };
        return EligibilityResult {
            tier,
            execution_mode: ExecutionMode::CpuOnly,
            required_memory_gb: required_gb,
            estimated_speed_label: format!("~{} tok/s (CPU)", tps),
            estimated_tps: Some(tps),
            recommended_gpu_layers: 0,
            recommended_quant: "Q4_K_M".to_string(),
            summary: format!(
                "Runs on CPU + System RAM ({:.1} GB needed / {:.1} GB RAM).",
                required_gb, hw.total_ram_gb
            ),
        };
    }

    EligibilityResult {
        tier: EligibilityTier::TooHeavy,
        execution_mode: ExecutionMode::Insufficient,
        required_memory_gb: required_gb,
        estimated_speed_label: "Exceeds memory".to_string(),
        estimated_tps: None,
        recommended_gpu_layers: 0,
        recommended_quant: "Q4_K_M (smaller model)".to_string(),
        summary: format!(
            "Needs ~{:.1} GB total memory, which exceeds available GPU + RAM.",
            required_gb
        ),
    }
}

fn evaluate_media_model(hw: &HardwareProfile, model: &ModelSpec) -> EligibilityResult {
    let min_vram = model.min_vram_gb.unwrap_or((model.size_gb * 0.85).max(4.0));
    let comfort_vram = model.comfort_vram_gb.unwrap_or(model.size_gb + 2.0);
    let effective_vram = if hw.is_apple_silicon {
        hw.unified_memory_gb.unwrap_or(hw.total_ram_gb) * 0.72
    } else {
        hw.primary_vram_gb
    };

    if effective_vram >= comfort_vram {
        return EligibilityResult {
            tier: EligibilityTier::Smooth,
            execution_mode: if hw.is_apple_silicon {
                ExecutionMode::UnifiedMemory
            } else {
                ExecutionMode::FullGpu
            },
            required_memory_gb: round2(comfort_vram),
            estimated_speed_label: if model.category == ModelCategory::Video {
                "~25-60s / clip".to_string()
            } else {
                "~4-12s / image".to_string()
            },
            estimated_tps: None,
            recommended_gpu_layers: -1,
            recommended_quant: if hw.is_apple_silicon { "4-bit mflux" } else { "FP8 / Q8" }.to_string(),
            summary: format!(
                "Comfortably fits graphics memory ({:.1} GB comfort / {:.1} GB available).",
                comfort_vram, effective_vram
            ),
        };
    }

    // Tight / RAM-offloadable diffusion (e.g. ComfyUI --lowvram with 32GB system RAM!)
    if effective_vram >= min_vram || (effective_vram >= 4.0 && hw.total_ram_gb >= 16.0 && min_vram <= 8.0) {
        return EligibilityResult {
            tier: EligibilityTier::Shape,
            execution_mode: ExecutionMode::HybridOffload,
            required_memory_gb: round2(min_vram),
            estimated_speed_label: if model.category == ModelCategory::Video {
                "~1.5-4m / clip (lowvram)".to_string()
            } else {
                "~18-45s / image (lowvram)".to_string()
            },
            estimated_tps: None,
            recommended_gpu_layers: 0,
            recommended_quant: "GGUF Q4 / NF4 + lowvram".to_string(),
            summary: format!(
                "Runs via auto --lowvram RAM offload ({:.1} GB VRAM + {:.0} GB RAM). Slower load, works cleanly.",
                effective_vram, hw.total_ram_gb
            ),
        };
    }

    EligibilityResult {
        tier: EligibilityTier::TooHeavy,
        execution_mode: ExecutionMode::Insufficient,
        required_memory_gb: round2(min_vram),
        estimated_speed_label: format!("Needs {:.0}+ GB VRAM", min_vram),
        estimated_tps: None,
        recommended_gpu_layers: 0,
        recommended_quant: "NF4 / Q4 (lighter model)".to_string(),
        summary: format!(
            "Requires at least {:.1} GB VRAM; current device has {:.1} GB.",
            min_vram, effective_vram
        ),
    }
}

fn recommend_quant(hw: &HardwareProfile, params_b: f64) -> String {
    if hw.is_apple_silicon {
        let mem = hw.unified_memory_gb.unwrap_or(hw.total_ram_gb);
        if params_b * 1.1 <= mem * 0.65 {
            "MLX 8-bit".to_string()
        } else {
            "MLX 4-bit".to_string()
        }
    } else if hw.primary_vram_gb >= params_b * 1.05 {
        "Q8_0".to_string()
    } else if hw.primary_vram_gb >= params_b * 0.78 {
        "Q6_K".to_string()
    } else {
        "Q4_K_M".to_string()
    }
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hardware::{DetectedGpu, GpuVendor};

    fn win_1650s_32gb() -> HardwareProfile {
        HardwareProfile {
            os: "windows".into(),
            arch: "x86_64".into(),
            cpu_brand: "Intel Core i5-10400F".into(),
            physical_cores: 6,
            logical_cores: 12,
            total_ram_gb: 32.0,
            available_ram_gb: 24.0,
            gpus: vec![DetectedGpu {
                name: "NVIDIA GeForce GTX 1650 SUPER".into(),
                vendor: GpuVendor::Nvidia,
                vram_gb: 4.0,
                is_unified: false,
                source: "nvidia-smi".into(),
            }],
            primary_vram_gb: 4.0,
            is_apple_silicon: false,
            unified_memory_gb: None,
            recommended_backend: ComputeBackend::Cuda,
            free_disk_gb: 200.0,
            models_dir: "C:\\Users\\user\\.scylla\\models".into(),
        }
    }

    fn m1_16gb() -> HardwareProfile {
        HardwareProfile {
            os: "macos".into(),
            arch: "aarch64".into(),
            cpu_brand: "Apple M1".into(),
            physical_cores: 8,
            logical_cores: 8,
            total_ram_gb: 16.0,
            available_ram_gb: 11.0,
            gpus: vec![DetectedGpu {
                name: "Apple M1".into(),
                vendor: GpuVendor::Apple,
                vram_gb: 12.0,
                is_unified: true,
                source: "macos_unified".into(),
            }],
            primary_vram_gb: 12.0,
            is_apple_silicon: true,
            unified_memory_gb: Some(16.0),
            recommended_backend: ComputeBackend::MetalMlx,
            free_disk_gb: 150.0,
            models_dir: "/Users/user/.scylla/models".into(),
        }
    }

    #[test]
    fn small_3b_runs_smooth_on_gtx1650_super() {
        let hw = win_1650s_32gb();
        let model = ModelSpec {
            id: "qwen2.5-3b".into(),
            name: "Qwen 2.5 3B".into(),
            category: ModelCategory::Chat,
            size_gb: 2.0,
            params_b: Some(3.0),
            context_length: Some(8192),
            min_vram_gb: None,
            comfort_vram_gb: None,
        };
        let res = evaluate_eligibility(&hw, &model);
        assert_eq!(res.tier, EligibilityTier::Smooth);
        assert_eq!(res.execution_mode, ExecutionMode::FullGpu);
    }

    #[test]
    fn medium_8b_runs_shape_hybrid_on_4gb_vram_32gb_ram() {
        let hw = win_1650s_32gb();
        let model = ModelSpec {
            id: "hermes-3-8b".into(),
            name: "Hermes 3 8B Uncensored".into(),
            category: ModelCategory::Agentic,
            size_gb: 4.9,
            params_b: Some(8.0),
            context_length: Some(8192),
            min_vram_gb: None,
            comfort_vram_gb: None,
        };
        let res = evaluate_eligibility(&hw, &model);
        assert_eq!(res.tier, EligibilityTier::Shape);
        assert_eq!(res.execution_mode, ExecutionMode::HybridOffload);
        assert!(res.recommended_gpu_layers > 0);
    }

    #[test]
    fn medium_8b_runs_smooth_on_m1_16gb() {
        let hw = m1_16gb();
        let model = ModelSpec {
            id: "qwen3-coder-8b".into(),
            name: "Qwen3 Coder 8B".into(),
            category: ModelCategory::Coding,
            size_gb: 4.9,
            params_b: Some(8.0),
            context_length: Some(8192),
            min_vram_gb: None,
            comfort_vram_gb: None,
        };
        let res = evaluate_eligibility(&hw, &model);
        assert_eq!(res.tier, EligibilityTier::Smooth);
        assert_eq!(res.execution_mode, ExecutionMode::UnifiedMemory);
    }

    #[test]
    fn huge_70b_is_too_heavy_on_m1_16gb() {
        let hw = m1_16gb();
        let model = ModelSpec {
            id: "llama3.3-70b".into(),
            name: "Llama 3.3 70B".into(),
            category: ModelCategory::Chat,
            size_gb: 42.0,
            params_b: Some(70.0),
            context_length: Some(8192),
            min_vram_gb: None,
            comfort_vram_gb: None,
        };
        let res = evaluate_eligibility(&hw, &model);
        assert_eq!(res.tier, EligibilityTier::TooHeavy);
    }

    #[test]
    fn sdxl_runs_shape_lowvram_on_4gb_32gb_windows() {
        let hw = win_1650s_32gb();
        let model = ModelSpec {
            id: "juggernaut-xl".into(),
            name: "Juggernaut XL V9".into(),
            category: ModelCategory::Image,
            size_gb: 6.6,
            params_b: None,
            context_length: None,
            min_vram_gb: Some(6.0),
            comfort_vram_gb: Some(8.0),
        };
        let res = evaluate_eligibility(&hw, &model);
        assert_eq!(res.tier, EligibilityTier::Shape);
    }
}
