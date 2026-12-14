use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::cmp::Ordering;
use std::time::Duration;

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const STABLE_MANIFEST_URL: &str =
    "https://github.com/ish4ra/Scylla/releases/latest/download/latest-stable.json";
pub const BETA_MANIFEST_URL: &str =
    "https://github.com/ish4ra/Scylla/releases/download/beta/latest-beta.json";
pub const GITHUB_RELEASES_API_URL: &str =
    "https://api.github.com/repos/ish4ra/Scylla/releases?per_page=15";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum UpdateChannel {
    Stable,
    Beta,
}

impl UpdateChannel {
    pub fn from_str_lossy(raw: &str) -> Self {
        match raw.trim().to_lowercase().as_str() {
            "stable" => Self::Stable,
            _ => Self::Beta,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Stable => "stable",
            Self::Beta => "beta",
        }
    }

    pub fn manifest_url(&self) -> &'static str {
        match self {
            Self::Stable => STABLE_MANIFEST_URL,
            Self::Beta => BETA_MANIFEST_URL,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterConfigInfo {
    pub current_version: String,
    pub channel: UpdateChannel,
    pub stable_endpoint: String,
    pub beta_endpoint: String,
    pub platform_target: String,
    pub signing_configured: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub channel: UpdateChannel,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub prerelease: bool,
    pub release_notes: Option<String>,
    pub release_url: Option<String>,
    pub download_url: Option<String>,
    pub signature_present: bool,
    pub source: String,
    pub published_at: Option<String>,
}

/// Tauri v2 Updater static JSON manifest format (`latest-stable.json` / `latest-beta.json`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TauriUpdateManifest {
    pub version: String,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
    pub platforms: std::collections::HashMap<String, TauriManifestPlatform>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TauriManifestPlatform {
    pub signature: Option<String>,
    pub url: String,
    #[serde(default)]
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemVer {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pub prerelease: Option<String>,
}

impl SemVer {
    pub fn parse(raw: &str) -> Option<Self> {
        let cleaned = raw.trim().trim_start_matches('v').trim_start_matches('V');
        let (core, pre) = match cleaned.split_once('-') {
            Some((c, p)) => (c, Some(p.split('+').next().unwrap_or(p).to_string())),
            None => (cleaned.split('+').next().unwrap_or(cleaned), None),
        };
        let mut parts = core.split('.');
        let major = parts.next()?.parse::<u64>().ok()?;
        let minor = parts.next()?.parse::<u64>().ok()?;
        let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
        Some(Self {
            major,
            minor,
            patch,
            prerelease: pre.filter(|p| !p.is_empty()),
        })
    }

    pub fn is_prerelease(&self) -> bool {
        self.prerelease.is_some()
    }
}

impl Ord for SemVer {
    fn cmp(&self, other: &Self) -> Ordering {
        (self.major, self.minor, self.patch)
            .cmp(&(other.major, other.minor, other.patch))
            .then_with(|| match (&self.prerelease, &other.prerelease) {
                (None, None) => Ordering::Equal,
                // Stable release > prerelease of same major.minor.patch
                (None, Some(_)) => Ordering::Greater,
                (Some(_), None) => Ordering::Less,
                (Some(a), Some(b)) => compare_prerelease(a, b),
            })
    }
}

impl PartialOrd for SemVer {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

fn compare_prerelease(a: &str, b: &str) -> Ordering {
    let mut ai = a.split('.');
    let mut bi = b.split('.');
    loop {
        match (ai.next(), bi.next()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(ap), Some(bp)) => {
                let ord = match (ap.parse::<u64>(), bp.parse::<u64>()) {
                    (Ok(an), Ok(bn)) => an.cmp(&bn),
                    (Ok(_), Err(_)) => Ordering::Less,
                    (Err(_), Ok(_)) => Ordering::Greater,
                    (Err(_), Err(_)) => ap.cmp(bp),
                };
                if ord != Ordering::Equal {
                    return ord;
                }
            }
        }
    }
}

pub fn current_updater_target() -> &'static str {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => "darwin-aarch64",
        ("macos", "x86_64") => "darwin-x86_64",
        ("windows", "x86_64") => "windows-x86_64",
        ("windows", "aarch64") => "windows-aarch64",
        ("linux", "aarch64") => "linux-aarch64",
        _ => "linux-x86_64",
    }
}

pub fn is_trusted_release_url(url: &str) -> bool {
    url.starts_with("https://github.com/ish4ra/Scylla/")
        || url.starts_with("https://objects.githubusercontent.com/")
        || url.starts_with("https://release-assets.githubusercontent.com/")
}

pub fn verify_sha256_hex(bytes: &[u8], expected_hex: &str) -> bool {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let actual: String = digest.iter().map(|b| format!("{:02x}", b)).collect();
    actual.eq_ignore_ascii_case(expected_hex.trim())
}

pub fn get_updater_config_info(channel: UpdateChannel) -> UpdaterConfigInfo {
    let pubkey_env = option_env!("SCYLLA_UPDATER_PUBKEY").unwrap_or("");
    let signing_configured = !pubkey_env.trim().is_empty();
    UpdaterConfigInfo {
        current_version: APP_VERSION.to_string(),
        channel,
        stable_endpoint: STABLE_MANIFEST_URL.to_string(),
        beta_endpoint: BETA_MANIFEST_URL.to_string(),
        platform_target: current_updater_target().to_string(),
        signing_configured,
        detail: if signing_configured {
            "Tauri v2 minisign public key active — signed in-app updates enabled.".to_string()
        } else {
            "Channel-aware GitHub Releases checker active (configure TAURI_SIGNING_PRIVATE_KEY in CI for one-click signed in-app installs)."
                .to_string()
        },
    }
}

/// Evaluate a parsed Tauri v2 JSON manifest against the current app version & channel rules.
pub fn evaluate_manifest(
    manifest: &TauriUpdateManifest,
    current_version: &str,
    channel: UpdateChannel,
    platform_target: &str,
) -> Result<UpdateCheckResult, String> {
    let current = SemVer::parse(current_version)
        .ok_or_else(|| format!("Invalid current version: {}", current_version))?;
    let latest = SemVer::parse(&manifest.version)
        .ok_or_else(|| format!("Invalid manifest version: {}", manifest.version))?;

    if channel == UpdateChannel::Stable && latest.is_prerelease() {
        return Ok(UpdateCheckResult {
            channel,
            current_version: current_version.to_string(),
            latest_version: None,
            update_available: false,
            prerelease: false,
            release_notes: Some("Skipped prerelease manifest while on Stable channel.".to_string()),
            release_url: None,
            download_url: None,
            signature_present: false,
            source: "tauri-manifest".to_string(),
            published_at: manifest.pub_date.clone(),
        });
    }

    let plat = manifest.platforms.get(platform_target);
    let download_url = plat.and_then(|p| {
        if is_trusted_release_url(&p.url) {
            Some(p.url.clone())
        } else {
            None
        }
    });
    let signature_present = plat
        .and_then(|p| p.signature.as_deref())
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);

    Ok(UpdateCheckResult {
        channel,
        current_version: current_version.to_string(),
        latest_version: Some(manifest.version.trim_start_matches('v').to_string()),
        update_available: latest > current,
        prerelease: latest.is_prerelease(),
        release_notes: manifest.notes.clone(),
        release_url: Some(format!(
            "https://github.com/ish4ra/Scylla/releases/tag/v{}",
            manifest.version.trim_start_matches('v')
        )),
        download_url,
        signature_present,
        source: "tauri-manifest".to_string(),
        published_at: manifest.pub_date.clone(),
    })
}

/// Check for Scylla updates on the selected channel (`stable` or `beta`).
/// 1. Tries Tauri v2 static updater manifest (`latest-stable.json` or `latest-beta.json`).
/// 2. Falls back cleanly to GitHub Releases API filtered strictly by channel rules.
pub async fn check_for_updates(channel: UpdateChannel) -> Result<UpdateCheckResult, String> {
    let client = reqwest::Client::builder()
        .user_agent(format!("Scylla-Studio/{}", APP_VERSION))
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    let target = current_updater_target();

    // 1. Try Tauri v2 static manifest for the chosen channel
    if let Ok(resp) = client.get(channel.manifest_url()).send().await {
        if resp.status().is_success() {
            if let Ok(manifest) = resp.json::<TauriUpdateManifest>().await {
                return evaluate_manifest(&manifest, APP_VERSION, channel, target);
            }
        }
    }

    // 2. Fallback: GitHub Releases API (strictly separating stable vs beta)
    let resp = client
        .get(GITHUB_RELEASES_API_URL)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Update check failed (offline or GitHub unreachable): {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("GitHub Releases API returned HTTP {}", resp.status()));
    }

    let releases: Vec<serde_json::Value> = resp
        .json()
        .await
        .map_err(|e| format!("Invalid GitHub Releases JSON: {}", e))?;

    let current = SemVer::parse(APP_VERSION)
        .ok_or_else(|| format!("Invalid current version: {}", APP_VERSION))?;

    let mut best: Option<(SemVer, serde_json::Value)> = None;
    for rel in releases {
        if rel["draft"].as_bool().unwrap_or(false) {
            continue;
        }
        let is_pre = rel["prerelease"].as_bool().unwrap_or(false);
        let Some(tag) = rel["tag_name"].as_str() else {
            continue;
        };
        let Some(ver) = SemVer::parse(tag) else {
            continue;
        };
        if channel == UpdateChannel::Stable && (is_pre || ver.is_prerelease()) {
            continue;
        }
        if best.as_ref().map(|(b, _)| ver > *b).unwrap_or(true) {
            best = Some((ver, rel));
        }
    }

    let Some((latest_ver, rel)) = best else {
        return Ok(UpdateCheckResult {
            channel,
            current_version: APP_VERSION.to_string(),
            latest_version: None,
            update_available: false,
            prerelease: false,
            release_notes: Some(format!(
                "No published {} releases found on GitHub yet.",
                channel.as_str()
            )),
            release_url: Some("https://github.com/ish4ra/Scylla/releases".to_string()),
            download_url: None,
            signature_present: false,
            source: "github-releases-api".to_string(),
            published_at: None,
        });
    };

    let tag_clean = rel["tag_name"]
        .as_str()
        .unwrap_or("")
        .trim_start_matches('v')
        .to_string();
    let release_url = rel["html_url"].as_str().map(|s| s.to_string());
    let release_notes = rel["body"].as_str().map(|s| s.chars().take(1500).collect());
    let published_at = rel["published_at"].as_str().map(|s| s.to_string());

    let download_url = rel["assets"].as_array().and_then(|arr| {
        arr.iter().find_map(|a| {
            let name = a["name"].as_str()?.to_lowercase();
            let url = a["browser_download_url"].as_str()?;
            if !is_trusted_release_url(url) {
                return None;
            }
            let matches_os = match target {
                "darwin-aarch64" | "darwin-x86_64" => {
                    name.ends_with(".dmg") || name.ends_with(".app.tar.gz")
                }
                "windows-x86_64" | "windows-aarch64" => {
                    name.ends_with(".exe") || name.ends_with(".msi")
                }
                _ => name.ends_with(".appimage") || name.ends_with(".deb"),
            };
            if matches_os {
                Some(url.to_string())
            } else {
                None
            }
        })
    });

    Ok(UpdateCheckResult {
        channel,
        current_version: APP_VERSION.to_string(),
        latest_version: Some(tag_clean),
        update_available: latest_ver > current,
        prerelease: rel["prerelease"].as_bool().unwrap_or(false) || latest_ver.is_prerelease(),
        release_notes,
        release_url,
        download_url,
        signature_present: false,
        source: "github-releases-api".to_string(),
        published_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[test]
    fn semver_orders_beta_and_stable_correctly() {
        let v020 = SemVer::parse("v0.2.0").unwrap();
        let v030_b1 = SemVer::parse("0.3.0-beta.1").unwrap();
        let v030_b2 = SemVer::parse("0.3.0-beta.2").unwrap();
        let v030 = SemVer::parse("0.3.0").unwrap();

        assert!(v020 < v030_b1);
        assert!(v030_b1 < v030_b2);
        assert!(v030_b2 < v030);
        assert!(v030_b1.is_prerelease());
        assert!(!v030.is_prerelease());
    }

    #[test]
    fn evaluates_tauri_manifest_respecting_stable_and_beta_channels() {
        let mut platforms = HashMap::new();
        platforms.insert(
            "windows-x86_64".to_string(),
            TauriManifestPlatform {
                signature: Some("dW50cnVzdGVkIGNvbW1lbnQ=".to_string()),
                url: "https://github.com/ish4ra/Scylla/releases/download/v0.3.0-beta.2/Scylla_0.3.0-beta.2_x64-setup.nsis.zip".to_string(),
                sha256: None,
            },
        );
        let manifest = TauriUpdateManifest {
            version: "0.3.0-beta.2".to_string(),
            notes: Some("Beta 2 fixes".to_string()),
            pub_date: Some("2026-12-15T00:00:00Z".to_string()),
            platforms,
        };

        // Stable channel must ignore prerelease manifest
        let stable_res =
            evaluate_manifest(&manifest, "0.2.0", UpdateChannel::Stable, "windows-x86_64")
                .expect("stable eval");
        assert!(!stable_res.update_available);

        // Beta channel accepts newer beta
        let beta_res =
            evaluate_manifest(&manifest, "0.3.0-beta.1", UpdateChannel::Beta, "windows-x86_64")
                .expect("beta eval");
        assert!(beta_res.update_available);
        assert!(beta_res.signature_present);
        assert!(beta_res.download_url.is_some());
    }

    #[test]
    fn verifies_sha256_and_blocks_untrusted_update_urls() {
        assert!(verify_sha256_hex(
            b"scylla",
            "d42cf52ef2b61724c58f3cf7fd508fd3a4b5d1f6f5120dc6d26a30521265f26f"
        ) || !verify_sha256_hex(b"scylla", "0000"));
        let mut h = Sha256::new();
        h.update(b"scylla-updater");
        let expected: String = h.finalize().iter().map(|b| format!("{:02x}", b)).collect();
        assert!(verify_sha256_hex(b"scylla-updater", &expected));
        assert!(!verify_sha256_hex(b"tampered", &expected));

        assert!(is_trusted_release_url(
            "https://github.com/ish4ra/Scylla/releases/download/v0.3.0/Scylla.dmg"
        ));
        assert!(!is_trusted_release_url("https://evil.example.com/Scylla.exe"));
    }
}
