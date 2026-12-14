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
    if let Ok(out) = Command::new("nvidia-smi")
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
        if let Ok(out) = Command::new("rocm-smi")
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
        if let Ok(out) = Command::new("powershell")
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
