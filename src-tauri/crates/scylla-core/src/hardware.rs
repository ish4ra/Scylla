use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::Command;
use sysinfo::{Disks, System};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum GpuVendor {
    Nvidia,
    Amd,
    Apple,
    Intel,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ComputeBackend {
    MetalMlx,
    Cuda,
    Rocm,
    Vulkan,
    Cpu,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DetectedGpu {
    pub name: String,
    pub vendor: GpuVendor,
    pub vram_gb: f64,
    pub is_unified: bool,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HardwareProfile {
    pub os: String,
    pub arch: String,
    pub cpu_brand: String,
    pub physical_cores: usize,
    pub logical_cores: usize,
    pub total_ram_gb: f64,
    pub available_ram_gb: f64,
    pub gpus: Vec<DetectedGpu>,
    pub primary_vram_gb: f64,
    pub is_apple_silicon: bool,
    pub unified_memory_gb: Option<f64>,
    pub recommended_backend: ComputeBackend,
    pub free_disk_gb: f64,
    pub models_dir: String,
}

pub fn default_models_dir() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".scylla")
        .join("models")
}

pub fn scan_hardware() -> HardwareProfile {
    let mut sys = System::new_all();
    sys.refresh_all();

    let os = std::env::consts::OS.to_string();
    let arch = std::env::consts::ARCH.to_string();
    let cpu_brand = sys
        .cpus()
        .first()
        .map(|c| c.brand().trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("{} CPU", arch));

    let physical_cores = sys.physical_core_count().unwrap_or(1);
    let logical_cores = sys.cpus().len().max(1);
    let total_ram_gb = round2(sys.total_memory() as f64 / 1_073_741_824.0);
    let available_ram_gb = round2(sys.available_memory() as f64 / 1_073_741_824.0);

    let is_apple_silicon = os == "macos" && arch == "aarch64";
    let mut gpus = detect_gpus(is_apple_silicon, total_ram_gb, &cpu_brand);

    if gpus.is_empty() && is_apple_silicon {
        gpus.push(DetectedGpu {
            name: format!("{} Integrated GPU", cpu_brand),
            vendor: GpuVendor::Apple,
            vram_gb: round2(total_ram_gb * 0.75),
            is_unified: true,
            source: "apple_unified".to_string(),
        });
    }

    let primary_vram_gb = gpus
        .iter()
        .map(|g| g.vram_gb)
        .fold(0.0_f64, f64::max);

    let unified_memory_gb = if is_apple_silicon {
        Some(total_ram_gb)
    } else {
        None
    };

    let recommended_backend = choose_backend(&gpus, is_apple_silicon);
    let models_dir_path = default_models_dir();
    let free_disk_gb = detect_free_disk_gb(&models_dir_path);

    HardwareProfile {
        os,
        arch,
        cpu_brand,
        physical_cores,
        logical_cores,
        total_ram_gb,
        available_ram_gb,
        gpus,
        primary_vram_gb: round2(primary_vram_gb),
        is_apple_silicon,
        unified_memory_gb,
        recommended_backend,
        free_disk_gb: round2(free_disk_gb),
        models_dir: models_dir_path.to_string_lossy().to_string(),
    }
}

fn choose_backend(gpus: &[DetectedGpu], is_apple_silicon: bool) -> ComputeBackend {
    if is_apple_silicon {
        return ComputeBackend::MetalMlx;
    }
    if gpus.iter().any(|g| g.vendor == GpuVendor::Nvidia && g.vram_gb >= 2.0) {
        return ComputeBackend::Cuda;
    }
    if gpus.iter().any(|g| g.vendor == GpuVendor::Amd && g.vram_gb >= 4.0) {
        return if cfg!(target_os = "linux") {
            ComputeBackend::Rocm
        } else {
            ComputeBackend::Vulkan
        };
    }
    if gpus.iter().any(|g| g.vram_gb >= 2.0) {
        return ComputeBackend::Vulkan;
    }
    ComputeBackend::Cpu
}

fn detect_gpus(is_apple_silicon: bool, total_ram_gb: f64, cpu_brand: &str) -> Vec<DetectedGpu> {
    let mut result = Vec::new();

    if is_apple_silicon {
        result.push(DetectedGpu {
            name: format!("Apple Silicon ({})", cpu_brand),
            vendor: GpuVendor::Apple,
            vram_gb: round2(total_ram_gb * 0.75),
            is_unified: true,
            source: "macos_unified".to_string(),
        });
        return result;
    }

    // 1. NVIDIA via nvidia-smi (Windows & Linux)
    if let Ok(out) = quiet_command("nvidia-smi")
        .args([
            "--query-gpu=name,memory.total",
            "--format=csv,noheader,nounits",
        ])
        .output()
    {
        if out.status.success() {
            let stdout = String::from_utf8_lossy(&out.stdout);
            for line in stdout.lines() {
                let parts: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
                if parts.len() >= 2 {
                    if let Ok(mib) = parts[1].parse::<f64>() {
                        result.push(DetectedGpu {
                            name: parts[0].to_string(),
                            vendor: GpuVendor::Nvidia,
                            vram_gb: round2(mib / 1024.0),
                            is_unified: false,
                            source: "nvidia-smi".to_string(),
                        });
                    }
                }
            }
        }
    }

    // 2. AMD via rocm-smi on Linux
    if result.is_empty() && cfg!(target_os = "linux") {
        if let Ok(out) = quiet_command("rocm-smi")
            .args(["--showmeminfo", "vram", "--csv"])
            .output()
        {
            if out.status.success() {
                let stdout = String::from_utf8_lossy(&out.stdout);
                for line in stdout.lines().skip(1) {
                    let parts: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
                    if parts.len() >= 2 {
                        if let Ok(bytes) = parts[1].parse::<f64>() {
                            result.push(DetectedGpu {
                                name: "AMD Radeon GPU".to_string(),
                                vendor: GpuVendor::Amd,
                                vram_gb: round2(bytes / 1_073_741_824.0),
                                is_unified: false,
                                source: "rocm-smi".to_string(),
                            });
                        }
                    }
                }
            }
        }
    }

    // 3. Windows fallback via PowerShell CIM Win32_VideoController
    if result.is_empty() && cfg!(target_os = "windows") {
        if let Ok(out) = quiet_command("powershell")
            .args([
                "-NoProfile",
                "-Command",
                "Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json -Compress",
            ])
            .output()
        {
            if out.status.success() {
                if let Ok(val) = serde_json::from_slice::<serde_json::Value>(&out.stdout) {
                    let entries = match val {
                        serde_json::Value::Array(arr) => arr,
                        obj @ serde_json::Value::Object(_) => vec![obj],
                        _ => vec![],
                    };
                    for item in entries {
                        let name = item["Name"].as_str().unwrap_or("GPU").to_string();
                        let ram_bytes = item["AdapterRAM"].as_f64().unwrap_or(0.0);
                        if ram_bytes <= 0.0 {
                            continue;
                        }
                        let lower = name.to_lowercase();
                        let vendor = if lower.contains("nvidia") || lower.contains("geforce") || lower.contains("rtx") || lower.contains("gtx") {
                            GpuVendor::Nvidia
                        } else if lower.contains("amd") || lower.contains("radeon") {
                            GpuVendor::Amd
                        } else if lower.contains("intel") {
                            GpuVendor::Intel
                        } else {
                            GpuVendor::Unknown
                        };
                        result.push(DetectedGpu {
                            name,
                            vendor,
                            vram_gb: round2(ram_bytes / 1_073_741_824.0),
                            is_unified: false,
                            source: "win32_cim".to_string(),
                        });
                    }
                }
            }
        }
    }

    result
}

fn quiet_command(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn detect_free_disk_gb(target: &PathBuf) -> f64 {
    let disks = Disks::new_with_refreshed_list();
    let probe = if target.exists() {
        target.clone()
    } else {
        dirs::home_dir().unwrap_or_else(|| PathBuf::from("/"))
    };

    let mut best_match_len = 0usize;
    let mut best_avail = 0u64;
    for disk in disks.list() {
        let mount = disk.mount_point();
        if probe.starts_with(mount) {
            let len = mount.as_os_str().len();
            if len >= best_match_len {
                best_match_len = len;
                best_avail = disk.available_space();
            }
        }
    }
    best_avail as f64 / 1_073_741_824.0
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

// ── Live Hardware & GPU/VRAM Telemetry HUD ──────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetrySample {
    pub timestamp_ms: i64,
    pub cpu_usage_pct: f64,
    pub ram_used_gb: f64,
    pub ram_total_gb: f64,
    pub ram_usage_pct: f64,
    pub gpu_name: Option<String>,
    pub gpu_usage_pct: Option<f64>,
    pub vram_used_gb: Option<f64>,
    pub vram_total_gb: Option<f64>,
    pub vram_usage_pct: Option<f64>,
    pub gpu_temp_c: Option<f64>,
    pub is_unified_memory: bool,
    pub backend: String,
}

#[derive(Debug, Clone)]
struct LiveGpuMetrics {
    name: String,
    usage_pct: Option<f64>,
    vram_used_gb: Option<f64>,
    vram_total_gb: Option<f64>,
    temp_c: Option<f64>,
}

/// Stateful lightweight hardware telemetry sampler for real-time CPU, RAM, GPU, and VRAM metrics.
pub struct TelemetryMonitor {
    sys: std::sync::Mutex<System>,
    is_apple_silicon: bool,
    cpu_brand: String,
    backend_label: String,
}

impl Default for TelemetryMonitor {
    fn default() -> Self {
        Self::new()
    }
}

impl TelemetryMonitor {
    pub fn new() -> Self {
        let mut sys = System::new();
        sys.refresh_cpu_usage();
        sys.refresh_memory();
        let os = std::env::consts::OS;
        let arch = std::env::consts::ARCH;
        let is_apple_silicon = os == "macos" && arch == "aarch64";
        let cpu_brand = sys
            .cpus()
            .first()
            .map(|c| c.brand().trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("{} CPU", arch));
        let backend_label = if is_apple_silicon {
            "METAL_MLX".to_string()
        } else if query_nvidia_telemetry().is_some() {
            "CUDA".to_string()
        } else {
            "CPU".to_string()
        };
        Self {
            sys: std::sync::Mutex::new(sys),
            is_apple_silicon,
            cpu_brand,
            backend_label,
        }
    }

    pub fn sample(&self) -> TelemetrySample {
        let (cpu_usage_pct, ram_used_gb, ram_total_gb, ram_usage_pct) = {
            let mut guard = self.sys.lock().unwrap_or_else(|e| e.into_inner());
            guard.refresh_cpu_usage();
            guard.refresh_memory();

            let total_bytes = guard.total_memory().max(1);
            let avail_bytes = guard.available_memory().min(total_bytes);
            let used_bytes = total_bytes.saturating_sub(avail_bytes);
            let total_gb = round2(total_bytes as f64 / 1_073_741_824.0);
            let used_gb = round2(used_bytes as f64 / 1_073_741_824.0);
            let ram_pct = round1((used_bytes as f64 / total_bytes as f64) * 100.0).clamp(0.0, 100.0);
            let cpu_pct = round1(guard.global_cpu_usage() as f64).clamp(0.0, 100.0);
            (cpu_pct, used_gb, total_gb, ram_pct)
        };

        let timestamp_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);

        if self.is_apple_silicon {
            let unified_budget = round2(ram_total_gb * 0.75);
            let unified_pct = if unified_budget > 0.0 {
                round1(((ram_used_gb / unified_budget) * 100.0).clamp(0.0, 100.0))
            } else {
                ram_usage_pct
            };
            return TelemetrySample {
                timestamp_ms,
                cpu_usage_pct,
                ram_used_gb,
                ram_total_gb,
                ram_usage_pct,
                gpu_name: Some(format!("Apple Silicon ({})", self.cpu_brand)),
                gpu_usage_pct: None,
                vram_used_gb: Some(ram_used_gb),
                vram_total_gb: Some(unified_budget),
                vram_usage_pct: Some(unified_pct),
                gpu_temp_c: None,
                is_unified_memory: true,
                backend: self.backend_label.clone(),
            };
        }

        if let Some(gpu) = query_nvidia_telemetry() {
            let vram_pct = match (gpu.vram_used_gb, gpu.vram_total_gb) {
                (Some(used), Some(total)) if total > 0.0 => {
                    Some(round1(((used / total) * 100.0).clamp(0.0, 100.0)))
                }
                _ => None,
            };
            return TelemetrySample {
                timestamp_ms,
                cpu_usage_pct,
                ram_used_gb,
                ram_total_gb,
                ram_usage_pct,
                gpu_name: Some(gpu.name),
                gpu_usage_pct: gpu.usage_pct,
                vram_used_gb: gpu.vram_used_gb,
                vram_total_gb: gpu.vram_total_gb,
                vram_usage_pct: vram_pct,
                gpu_temp_c: gpu.temp_c,
                is_unified_memory: false,
                backend: "CUDA".to_string(),
            };
        }

        TelemetrySample {
            timestamp_ms,
            cpu_usage_pct,
            ram_used_gb,
            ram_total_gb,
            ram_usage_pct,
            gpu_name: None,
            gpu_usage_pct: None,
            vram_used_gb: None,
            vram_total_gb: None,
            vram_usage_pct: None,
            gpu_temp_c: None,
            is_unified_memory: false,
            backend: self.backend_label.clone(),
        }
    }
}

fn query_nvidia_telemetry() -> Option<LiveGpuMetrics> {
    let out = quiet_command("nvidia-smi")
        .args([
            "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
            "--format=csv,noheader,nounits",
        ])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    let line = stdout.lines().next()?.trim();
    if line.is_empty() {
        return None;
    }
    let parts: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
    if parts.len() < 4 {
        return None;
    }
    let name = parts[0].to_string();
    let usage_pct = parts[1].parse::<f64>().ok().map(|v| round1(v.clamp(0.0, 100.0)));
    let vram_used_gb = parts[2].parse::<f64>().ok().map(|mib| round2(mib / 1024.0));
    let vram_total_gb = parts[3].parse::<f64>().ok().map(|mib| round2(mib / 1024.0));
    let temp_c = parts
        .get(4)
        .and_then(|s| s.parse::<f64>().ok())
        .map(round1);
    Some(LiveGpuMetrics {
        name,
        usage_pct,
        vram_used_gb,
        vram_total_gb,
        temp_c,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn telemetry_monitor_samples_valid_system_metrics() {
        let monitor = TelemetryMonitor::new();
        let sample = monitor.sample();
        assert!(sample.timestamp_ms > 0);
        assert!(sample.ram_total_gb > 0.0);
        assert!(sample.ram_usage_pct >= 0.0 && sample.ram_usage_pct <= 100.0);
        assert!(sample.cpu_usage_pct >= 0.0 && sample.cpu_usage_pct <= 100.0);
    }
}
