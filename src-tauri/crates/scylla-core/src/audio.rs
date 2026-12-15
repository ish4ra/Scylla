use crate::sidecars::DEFAULT_WHISPER_PORT;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tokio::process::Command;

pub const DEFAULT_TTS_ENDPOINT: &str = "http://127.0.0.1:8880";
pub const MAX_AUDIO_UPLOAD_BYTES: usize = 50 * 1024 * 1024; // 50 MB

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioTranscriptionRequest {
    pub audio_base64: String,
    pub mime_type: String,
    pub filename: String,
    #[serde(default)]
    pub whisper_endpoint: Option<String>,
    #[serde(default)]
    pub language: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioTranscriptionResult {
    pub text: String,
    pub language: Option<String>,
    pub elapsed_ms: u64,
    pub engine: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalTtsRequest {
    pub text: String,
    #[serde(default)]
    pub voice: Option<String>,
    #[serde(default)]
    pub rate: Option<f32>,
    #[serde(default)]
    pub tts_endpoint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalTtsResult {
    pub audio_data_url: Option<String>,
    pub mime_type: String,
    pub engine: String,
    pub elapsed_ms: u64,
}

/// Strip an optional `data:audio/...;base64,` prefix and decode raw audio bytes safely.
pub fn decode_audio_base64(raw: &str) -> Result<Vec<u8>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Audio payload is empty.".to_string());
    }
    let b64 = match trimmed.find("base64,") {
        Some(idx) if trimmed.starts_with("data:") => &trimmed[idx + "base64,".len()..],
        _ => trimmed,
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| format!("Invalid base64 audio payload: {}", e))?;
    if bytes.is_empty() {
        return Err("Decoded audio file is empty.".to_string());
    }
    if bytes.len() > MAX_AUDIO_UPLOAD_BYTES {
        return Err(format!(
            "Audio file exceeds 50 MB limit ({:.1} MB).",
            bytes.len() as f64 / 1_048_576.0
        ));
    }
    Ok(bytes)
}

/// Parse text from either `whisper.cpp` (`/inference`) or OpenAI (`/v1/audio/transcriptions`) JSON responses.
pub fn parse_whisper_json_response(body: &str) -> Result<(String, Option<String>), String> {
    if let Ok(json) = serde_json::from_str::<serde_json::Value>(body) {
        if let Some(err) = json["error"].as_str() {
            return Err(format!("Whisper error: {}", err));
        }
        if let Some(err_msg) = json["error"]["message"].as_str() {
            return Err(format!("Whisper error: {}", err_msg));
        }
        let text = json["text"]
            .as_str()
            .unwrap_or("")
            .trim()
            .to_string();
        let lang = json["language"].as_str().map(|s| s.to_string());
        return Ok((text, lang));
    }
    let plain = body.trim().to_string();
    if plain.is_empty() {
        return Err("Whisper returned an empty transcript.".to_string());
    }
    Ok((plain, None))
}

/// Transcribe push-to-talk audio or an uploaded audio file via Scylla's local Whisper sidecar
/// (`http://127.0.0.1:11441/inference` with automatic fallback to `/v1/audio/transcriptions`).
pub async fn transcribe_audio(
    req: AudioTranscriptionRequest,
) -> Result<AudioTranscriptionResult, String> {
    let started = std::time::Instant::now();
    let audio_bytes = decode_audio_base64(&req.audio_base64)?;

    let endpoint = req
        .whisper_endpoint
        .as_deref()
        .unwrap_or(&format!("http://127.0.0.1:{}", DEFAULT_WHISPER_PORT))
        .trim_end_matches('/')
        .to_string();

    if !is_local_http_endpoint(&endpoint) {
        return Err(format!(
            "Blocked non-local Whisper endpoint '{}'. Scylla keeps voice transcription 100% local.",
            endpoint
        ));
    }

    let safe_filename = sanitize_audio_filename(&req.filename, &req.mime_type);
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    // 1. Primary: whisper.cpp `whisper-server` (`POST /inference`)
    let inference_url = format!("{}/inference", endpoint);
    let form = build_whisper_multipart(
        audio_bytes.clone(),
        &safe_filename,
        &req.mime_type,
        req.language.as_deref(),
        false,
    )?;

    let first_attempt = client.post(&inference_url).multipart(form).send().await;
    match first_attempt {
        Ok(resp) if resp.status().is_success() => {
            let body = resp
                .text()
                .await
                .map_err(|e| format!("Failed reading Whisper response: {}", e))?;
            let (text, lang) = parse_whisper_json_response(&body)?;
            return Ok(AudioTranscriptionResult {
                text,
                language: lang.or(req.language),
                elapsed_ms: started.elapsed().as_millis() as u64,
                engine: "whisper-server (local)".to_string(),
            });
        }
        Ok(resp) if resp.status().as_u16() == 404 => {
            // Fall through to OpenAI-compatible `/v1/audio/transcriptions`
        }
        Ok(resp) => {
            let status = resp.status();
            let err_body = resp.text().await.unwrap_or_default();
            return Err(format!("Whisper sidecar HTTP {}: {}", status, err_body));
        }
        Err(e) => {
            return Err(format!(
                "Local Whisper sidecar is offline at {} ({}). Click 'Auto-Install' and 'Start Whisper' in Audio Studio or Customize.",
                endpoint, e
            ));
        }
    }

    // 2. Fallback: OpenAI-compatible local STT (`POST /v1/audio/transcriptions`)
    let oai_url = format!("{}/v1/audio/transcriptions", endpoint);
    let oai_form = build_whisper_multipart(
        audio_bytes,
        &safe_filename,
        &req.mime_type,
        req.language.as_deref(),
        true,
    )?;
    let resp = client
        .post(&oai_url)
        .multipart(oai_form)
        .send()
        .await
        .map_err(|e| format!("Failed reaching local OpenAI STT endpoint {}: {}", oai_url, e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let err_body = resp.text().await.unwrap_or_default();
        return Err(format!("Local STT HTTP {}: {}", status, err_body));
    }

    let body = resp
        .text()
        .await
        .map_err(|e| format!("Failed reading STT response: {}", e))?;
    let (text, lang) = parse_whisper_json_response(&body)?;
    Ok(AudioTranscriptionResult {
        text,
        language: lang.or(req.language),
        elapsed_ms: started.elapsed().as_millis() as u64,
        engine: "local-openai-stt".to_string(),
    })
}

fn build_whisper_multipart(
    bytes: Vec<u8>,
    filename: &str,
    mime_type: &str,
    language: Option<&str>,
    openai_compat: bool,
) -> Result<reqwest::multipart::Form, String> {
    let mime_clean = mime_type.trim();
    let file_part = if !mime_clean.is_empty() {
        reqwest::multipart::Part::bytes(bytes.clone())
            .file_name(filename.to_string())
            .mime_str(mime_clean)
            .unwrap_or_else(|_| {
                reqwest::multipart::Part::bytes(bytes).file_name(filename.to_string())
            })
    } else {
        reqwest::multipart::Part::bytes(bytes).file_name(filename.to_string())
    };
    let mut form = reqwest::multipart::Form::new()
        .part("file", file_part)
        .text("response_format", "json")
        .text("temperature", "0.0");

    if openai_compat {
        form = form.text("model", "whisper-1");
    }
    if let Some(lang) = language {
        let cleaned = lang.trim();
        if !cleaned.is_empty() && cleaned != "auto" {
            form = form.text("language", cleaned.to_string());
        }
    }
    Ok(form)
}

/// Synthesize local speech audio (`data:audio/wav;base64,...` or `audio/mpeg`) using:
/// 1. Local OpenAI-compatible TTS server (Kokoro-FastAPI / Piper HTTP at `127.0.0.1:8880`), or
/// 2. Native OS offline speech synthesizer (`say` on macOS, `System.Speech` on Windows, `espeak-ng` on Linux).
/// Returns `audio_data_url: None` with `engine: "browser-speech"` if no native backend is present,
/// allowing the UI to fall back seamlessly to instant Web Speech API playback.
pub async fn synthesize_local_tts(req: LocalTtsRequest) -> Result<LocalTtsResult, String> {
    let started = std::time::Instant::now();
    let text: String = req.text.trim().chars().take(4000).collect();
    if text.is_empty() {
        return Err("TTS text cannot be empty.".to_string());
    }

    let endpoint = req
        .tts_endpoint
        .as_deref()
        .unwrap_or(DEFAULT_TTS_ENDPOINT)
        .trim_end_matches('/');

    // 1. Try local OpenAI-compatible TTS server (e.g., Kokoro / Piper HTTP)
    if is_local_http_endpoint(endpoint) {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        let body = serde_json::json!({
            "model": "kokoro",
            "input": text,
            "voice": req.voice.as_deref().unwrap_or("af_bella"),
            "speed": req.rate.unwrap_or(1.0).clamp(0.5, 2.0),
            "response_format": "wav"
        });
        if let Ok(resp) = client
            .post(format!("{}/v1/audio/speech", endpoint))
            .json(&body)
            .send()
            .await
        {
            if resp.status().is_success() {
                let mime = resp
                    .headers()
                    .get(reqwest::header::CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("audio/wav")
                    .split(';')
                    .next()
                    .unwrap_or("audio/wav")
                    .to_string();
                if let Ok(bytes) = resp.bytes().await {
                    if !bytes.is_empty() {
                        let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
                        return Ok(LocalTtsResult {
                            audio_data_url: Some(format!("data:{};base64,{}", mime, encoded)),
                            mime_type: mime,
                            engine: "local-tts-server".to_string(),
                            elapsed_ms: started.elapsed().as_millis() as u64,
                        });
                    }
                }
            }
        }
    }

    // 2. Try native OS offline TTS synthesis to a temp WAV file
    let safe_voice = req.voice.as_deref().and_then(sanitize_voice_name);
    let rate = req.rate.unwrap_or(1.0).clamp(0.5, 2.0);
    if let Some((wav_bytes, engine_name)) =
        synthesize_os_native_wav(&text, safe_voice.as_deref(), rate).await
    {
        let encoded = base64::engine::general_purpose::STANDARD.encode(&wav_bytes);
        return Ok(LocalTtsResult {
            audio_data_url: Some(format!("data:audio/wav;base64,{}", encoded)),
            mime_type: "audio/wav".to_string(),
            engine: engine_name,
            elapsed_ms: started.elapsed().as_millis() as u64,
        });
    }

    // 3. Signal graceful Web Speech API fallback in the frontend
    Ok(LocalTtsResult {
        audio_data_url: None,
        mime_type: "audio/wav".to_string(),
        engine: "browser-speech".to_string(),
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

async fn synthesize_os_native_wav(
    text: &str,
    voice: Option<&str>,
    rate: f32,
) -> Option<(Vec<u8>, String)> {
    let tmp_wav = std::env::temp_dir().join(format!("scylla-tts-{}.wav", uuid::Uuid::new_v4()));

    #[cfg(target_os = "macos")]
    {
        let mut cmd = Command::new("say");
        cmd.arg("-o")
            .arg(&tmp_wav)
            .arg("--data-format=LEI16@22050")
            .arg("-r")
            .arg(((175.0 * rate).round() as u32).to_string());
        if let Some(v) = voice {
            cmd.arg("-v").arg(v);
        }
        cmd.arg("--").arg(text);
        let ok = cmd
            .output()
            .await
            .map(|o| o.status.success())
            .unwrap_or(false);
        if ok {
            if let Ok(bytes) = tokio::fs::read(&tmp_wav).await {
                let _ = tokio::fs::remove_file(&tmp_wav).await;
                if !bytes.is_empty() {
                    return Some((bytes, "macos-say-native".to_string()));
                }
            }
        }
        let _ = tokio::fs::remove_file(&tmp_wav).await;
        None
    }

    #[cfg(target_os = "windows")]
    {
        // Pass text & output path via environment variables to avoid PowerShell injection
        let ps_rate = ((rate - 1.0) * 6.0).round().clamp(-5.0, 5.0) as i32;
        let script = r#"
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synth.Rate = [int]$env:SCYLLA_TTS_RATE
if ($env:SCYLLA_TTS_VOICE) {
  try { $synth.SelectVoice($env:SCYLLA_TTS_VOICE) } catch {}
}
$synth.SetOutputToWaveFile($env:SCYLLA_TTS_OUT)
$synth.Speak($env:SCYLLA_TTS_TEXT)
$synth.Dispose()
"#;
        let mut cmd = Command::new("powershell");
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env("SCYLLA_TTS_TEXT", text)
            .env("SCYLLA_TTS_OUT", tmp_wav.to_string_lossy().to_string())
            .env("SCYLLA_TTS_RATE", ps_rate.to_string())
            .env("SCYLLA_TTS_VOICE", voice.unwrap_or(""));
        let ok = cmd
            .output()
            .await
            .map(|o| o.status.success())
            .unwrap_or(false);
        if ok {
            if let Ok(bytes) = tokio::fs::read(&tmp_wav).await {
                let _ = tokio::fs::remove_file(&tmp_wav).await;
                if !bytes.is_empty() {
                    return Some((bytes, "windows-sapi-native".to_string()));
                }
            }
        }
        let _ = tokio::fs::remove_file(&tmp_wav).await;
        None
    }

    #[cfg(target_os = "android")]
    {
        let _ = (text, voice, rate, tmp_wav);
        None
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows"), not(target_os = "android")))]
    {
        let wpm = ((165.0 * rate).round() as u32).clamp(80, 320);
        let mut cmd = Command::new("espeak-ng");
        cmd.arg("-s").arg(wpm.to_string()).arg("-w").arg(&tmp_wav);
        if let Some(v) = voice {
            cmd.arg("-v").arg(v);
        }
        cmd.arg("--").arg(text);
        let ok = cmd
            .output()
            .await
            .map(|o| o.status.success())
            .unwrap_or(false);
        if ok {
            if let Ok(bytes) = tokio::fs::read(&tmp_wav).await {
                let _ = tokio::fs::remove_file(&tmp_wav).await;
                if !bytes.is_empty() {
                    return Some((bytes, "espeak-ng-native".to_string()));
                }
            }
        }
        let _ = tokio::fs::remove_file(&tmp_wav).await;
        None
    }
}

pub fn is_local_http_endpoint(url: &str) -> bool {
    let lower = url.trim().to_lowercase();
    lower.starts_with("http://127.0.0.1")
        || lower.starts_with("http://localhost")
        || lower.starts_with("http://[::1]")
}

pub fn sanitize_voice_name(raw: &str) -> Option<String> {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.'))
        .take(64)
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn sanitize_audio_filename(raw: &str, mime_type: &str) -> String {
    let base: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .take(64)
        .collect();
    if !base.is_empty() && base.contains('.') {
        return base;
    }
    let ext = if mime_type.contains("wav") {
        "wav"
    } else if mime_type.contains("mpeg") || mime_type.contains("mp3") {
        "mp3"
    } else if mime_type.contains("ogg") {
        "ogg"
    } else if mime_type.contains("mp4") || mime_type.contains("m4a") {
        "m4a"
    } else {
        "webm"
    };
    format!("recording.{}", ext)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_raw_and_data_url_audio_base64() {
        let raw = base64::engine::general_purpose::STANDARD.encode(b"RIFF....WAVE");
        assert_eq!(decode_audio_base64(&raw).expect("raw decode"), b"RIFF....WAVE");

        let data_url = format!("data:audio/wav;base64,{}", raw);
        assert_eq!(
            decode_audio_base64(&data_url).expect("data url decode"),
            b"RIFF....WAVE"
        );
    }

    #[test]
    fn rejects_empty_or_invalid_audio_payloads() {
        assert!(decode_audio_base64("").is_err());
        assert!(decode_audio_base64("not!!valid!!base64").is_err());
    }

    #[test]
    fn parses_whisper_and_openai_json_responses() {
        let (text, lang) =
            parse_whisper_json_response(r#"{"text": "  Hello from local Whisper  ", "language": "en"}"#)
                .expect("valid json");
        assert_eq!(text, "Hello from local Whisper");
        assert_eq!(lang.as_deref(), Some("en"));

        assert!(parse_whisper_json_response(r#"{"error": "model not loaded"}"#).is_err());
    }

    #[test]
    fn enforces_local_only_audio_endpoints_and_voice_sanitization() {
        assert!(is_local_http_endpoint("http://127.0.0.1:11441"));
        assert!(is_local_http_endpoint("http://localhost:8880"));
        assert!(!is_local_http_endpoint("https://api.openai.com"));
        assert_eq!(
            sanitize_voice_name("Samantha; rm -rf /"),
            Some("Samantha rm -rf".to_string())
        );
    }
}
