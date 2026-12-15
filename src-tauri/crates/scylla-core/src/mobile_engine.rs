use crate::engine::{
    ChatMessagePayload, ContentPart, InferenceRequest, InferenceResponse, MessageContent,
    StreamChunkEvent,
};
#[cfg(feature = "android-native-llm")]
use crate::engine::StreamThinkSplitter;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
#[cfg(feature = "android-native-llm")]
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
#[cfg(feature = "android-native-llm")]
use std::sync::atomic::Ordering;
use std::sync::Arc;

pub const MEDIA_MARKER: &str = "<__media__>";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeMobileEngineStatus {
    pub supported: bool,
    pub loaded: bool,
    pub model_path: Option<String>,
    pub model_name: Option<String>,
    pub mmproj_loaded: bool,
    pub context_size: u32,
    pub gpu_layers: i32,
    pub backend: String,
    pub detail: String,
}

/// Extracted plain role/text chat turns plus raw decoded image buffers for multimodal VLM (`mmproj`).
#[derive(Debug, Clone)]
pub struct PreparedMobileTurn {
    pub messages: Vec<(String, String)>,
    pub images: Vec<Vec<u8>>,
}

/// Extract text turns and raw PNG/JPEG/WebP bytes from OpenAI-style multimodal chat messages.
/// Places `media_marker` (`<__media__>`) inline for every decoded image when `include_markers` is true.
pub fn extract_messages_and_images(
    messages: &[ChatMessagePayload],
    media_marker: &str,
    include_markers: bool,
) -> PreparedMobileTurn {
    let mut out_msgs = Vec::with_capacity(messages.len());
    let mut images = Vec::new();

    for msg in messages {
        match &msg.content {
            MessageContent::Text(t) => {
                out_msgs.push((msg.role.clone(), t.clone()));
            }
            MessageContent::Parts(parts) => {
                let mut text_buf = String::new();
                for part in parts {
                    match part {
                        ContentPart::Text { text } => {
                            if !text_buf.is_empty() && !text.is_empty() {
                                text_buf.push('\n');
                            }
                            text_buf.push_str(text);
                        }
                        ContentPart::ImageUrl { image_url } => {
                            if let Some(bytes) = decode_image_data_url(&image_url.url) {
                                images.push(bytes);
                                if include_markers {
                                    if !text_buf.is_empty() {
                                        text_buf.push('\n');
                                    }
                                    text_buf.push_str(media_marker);
                                }
                            }
                        }
                    }
                }
                out_msgs.push((msg.role.clone(), text_buf));
            }
        }
    }

    PreparedMobileTurn {
        messages: out_msgs,
        images,
    }
}

pub fn decode_image_data_url(url: &str) -> Option<Vec<u8>> {
    let trimmed = url.trim();
    let idx = trimmed.find("base64,")?;
    if !trimmed.starts_with("data:image/") {
        return None;
    }
    let b64 = &trimmed[idx + "base64,".len()..];
    base64::engine::general_purpose::STANDARD
        .decode(b64.trim())
        .ok()
        .filter(|b| !b.is_empty())
}

/// Clean ChatML fallback prompt template when a GGUF file does not embed a chat template.
pub fn format_chatml_prompt(messages: &[(String, String)]) -> String {
    let mut prompt = String::new();
    for (role, content) in messages {
        prompt.push_str("<|im_start|>");
        prompt.push_str(role.trim());
        prompt.push('\n');
        prompt.push_str(content);
        prompt.push_str("<|im_end|>\n");
    }
    prompt.push_str("<|im_start|>assistant\n");
    prompt
}

/// Drain complete valid UTF-8 prefix from an incremental token byte buffer so multi-byte
/// characters (emojis, Sinhala/CJK scripts) never split or produce replacement glyphs mid-stream.
pub fn drain_valid_utf8_prefix(buf: &mut Vec<u8>) -> String {
    if buf.is_empty() {
        return String::new();
    }
    match std::str::from_utf8(buf) {
        Ok(valid) => {
            let s = valid.to_string();
            buf.clear();
            s
        }
        Err(err) => {
            let valid_up_to = err.valid_up_to();
            let mut out = String::new();
            if valid_up_to > 0 {
                if let Ok(prefix) = std::str::from_utf8(&buf[..valid_up_to]) {
                    out.push_str(prefix);
                }
                buf.drain(..valid_up_to);
            }
            if let Some(error_len) = err.error_len() {
                // Truly invalid byte sequence; skip past it safely
                out.push('\u{FFFD}');
                let drop_len = error_len.min(buf.len());
                buf.drain(..drop_len);
            }
            out
        }
    }
}

// ── Native In-Process llama.cpp Implementation (Android ARM64 NEON / Vulkan + MTMD) ──

#[cfg(feature = "android-native-llm")]
mod native_impl {
    use super::*;
    use crate::sidecars::find_matching_mmproj;
    use llama_cpp_2::context::params::LlamaContextParams;
    use llama_cpp_2::llama_backend::LlamaBackend;
    use llama_cpp_2::llama_batch::LlamaBatch;
    use llama_cpp_2::model::params::LlamaModelParams;
    use llama_cpp_2::model::{LlamaChatMessage, LlamaChatTemplate, LlamaModel};
    use llama_cpp_2::mtmd::{mtmd_default_marker, MtmdBitmap, MtmdContext, MtmdContextParams, MtmdInputText};
    use llama_cpp_2::sampling::LlamaSampler;
    use std::ffi::CString;
    use std::num::NonZeroU32;
    use std::path::Path;
    use std::sync::{Mutex, OnceLock};

    static LLAMA_BACKEND: OnceLock<Result<LlamaBackend, String>> = OnceLock::new();

    fn get_backend() -> Result<&'static LlamaBackend, String> {
        let res = LLAMA_BACKEND
            .get_or_init(|| LlamaBackend::init().map_err(|e| format!("llama.cpp backend init failed: {:?}", e)));
        res.as_ref().map_err(|e| e.clone())
    }

    struct LoadedNativeModel {
        model: LlamaModel,
        mtmd: Option<MtmdContext>,
        model_path: PathBuf,
        model_name: String,
        context_size: u32,
        gpu_layers: i32,
    }

    #[derive(Clone, Default)]
    pub struct NativeMobileEngine {
        inner: Arc<Mutex<Option<LoadedNativeModel>>>,
    }

    impl NativeMobileEngine {
        pub fn new() -> Self {
            Self::default()
        }

        pub fn backend_name() -> String {
            if cfg!(feature = "android-vulkan") {
                "In-Process llama.cpp (ARM64 NEON + Vulkan)".to_string()
            } else {
                "In-Process llama.cpp (ARM64 NEON)".to_string()
            }
        }

        pub fn status(&self) -> NativeMobileEngineStatus {
            let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(loaded) = guard.as_ref() {
                NativeMobileEngineStatus {
                    supported: true,
                    loaded: true,
                    model_path: Some(loaded.model_path.to_string_lossy().to_string()),
                    model_name: Some(loaded.model_name.clone()),
                    mmproj_loaded: loaded.mtmd.is_some(),
                    context_size: loaded.context_size,
                    gpu_layers: loaded.gpu_layers,
                    backend: Self::backend_name(),
                    detail: if loaded.mtmd.is_some() {
                        format!(
                            "Loaded {} on-device with Vision (mmproj) ready · {} ctx.",
                            loaded.model_name, loaded.context_size
                        )
                    } else {
                        format!(
                            "Loaded {} 100% on-device ({} ctx, offline).",
                            loaded.model_name, loaded.context_size
                        )
                    },
                }
            } else {
                NativeMobileEngineStatus {
                    supported: true,
                    loaded: false,
                    model_path: None,
                    model_name: None,
                    mmproj_loaded: false,
                    context_size: 4096,
                    gpu_layers: 0,
                    backend: Self::backend_name(),
                    detail: "In-process ARM64 llama.cpp engine ready. Download a 1B-4B GGUF in Model Hub and tap Load On-Device.".to_string(),
                }
            }
        }

        pub async fn load_model(
            &self,
            model_path: String,
            ctx_size: Option<u32>,
            gpu_layers: Option<i32>,
        ) -> Result<NativeMobileEngineStatus, String> {
            let engine = self.clone();
            tokio::task::spawn_blocking(move || {
                let path = PathBuf::from(&model_path);
                if !path.is_file() {
                    return Err(format!("GGUF model file not found at {}", model_path));
                }

                // Unload existing model first so Android LMK never sees two models resident at once
                {
                    let mut guard = engine.inner.lock().unwrap_or_else(|e| e.into_inner());
                    *guard = None;
                }

                let backend = get_backend()?;
                let requested_layers = gpu_layers.unwrap_or(0);
                let n_gpu_layers: u32 = if cfg!(feature = "android-vulkan") {
                    if requested_layers < 0 {
                        999
                    } else {
                        requested_layers as u32
                    }
                } else {
                    0
                };
                let model_params = LlamaModelParams::default().with_n_gpu_layers(n_gpu_layers);

                let model = LlamaModel::load_from_file(backend, &path, &model_params)
                    .map_err(|e| format!("Failed loading GGUF into native memory: {:?}", e))?;

                let n_threads = recommended_mobile_threads();
                let mtmd = if let Some(mmproj_path) = find_matching_mmproj(Path::new(&path)) {
                    if let Some(mm_str) = mmproj_path.to_str() {
                        let params = MtmdContextParams {
                            use_gpu: n_gpu_layers > 0,
                            print_timings: false,
                            n_threads,
                            media_marker: CString::new(mtmd_default_marker())
                                .unwrap_or_else(|_| CString::new(MEDIA_MARKER).unwrap()),
                            image_min_tokens: -1,
                            image_max_tokens: -1,
                        };
                        MtmdContext::init_from_file(mm_str, &model, &params).ok()
                    } else {
                        None
                    }
                } else {
                    None
                };

                let model_name = path
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| "local-model.gguf".to_string());
                let safe_ctx = ctx_size.unwrap_or(4096).clamp(1024, 8192);

                {
                    let mut guard = engine.inner.lock().unwrap_or_else(|e| e.into_inner());
                    *guard = Some(LoadedNativeModel {
                        model,
                        mtmd,
                        model_path: path,
                        model_name,
                        context_size: safe_ctx,
                        gpu_layers: n_gpu_layers as i32,
                    });
                }

                Ok(engine.status())
            })
            .await
            .map_err(|e| format!("Native model load task failed: {}", e))?
        }

        pub fn unload_model(&self) -> NativeMobileEngineStatus {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            *guard = None;
            drop(guard);
            self.status()
        }

        pub async fn run_chat_completion_stream<F>(
            &self,
            req: InferenceRequest,
            cancel_flag: Option<Arc<AtomicBool>>,
            mut on_event: F,
        ) -> Result<InferenceResponse, String>
        where
            F: FnMut(StreamChunkEvent) + Send + 'static,
        {
            let engine = self.clone();
            tokio::task::spawn_blocking(move || {
                let started = std::time::Instant::now();
                let request_id = req
                    .request_id
                    .clone()
                    .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());

                let backend = get_backend()?;
                let mut guard = engine.inner.lock().unwrap_or_else(|e| e.into_inner());
                let loaded = guard.as_mut().ok_or_else(|| {
                    "No on-device GGUF model is loaded yet. Open Model Hub, download a mobile GGUF (1B-4B), and tap Load On-Device."
                        .to_string()
                })?;

                let has_mmproj = loaded.mtmd.is_some();
                let marker = mtmd_default_marker();
                let prepared = extract_messages_and_images(&req.messages, marker, has_mmproj);

                let prompt = format_with_model_template(&loaded.model, &prepared.messages);
                let n_threads = recommended_mobile_threads();
                let ctx_params = LlamaContextParams::default()
                    .with_n_ctx(NonZeroU32::new(loaded.context_size))
                    .with_n_threads(n_threads)
                    .with_n_threads_batch(n_threads);

                let mut ctx = loaded
                    .model
                    .new_context(backend, ctx_params)
                    .map_err(|e| format!("Failed creating native llama context: {:?}", e))?;

                let vocab = loaded.model.vocab();
                let mut n_past: i32;

                if !prepared.images.is_empty() {
                    if let Some(mtmd_ctx) = loaded.mtmd.as_mut() {
                        let mut bitmaps = Vec::with_capacity(prepared.images.len());
                        for img in &prepared.images {
                            let bmp = MtmdBitmap::from_buffer(mtmd_ctx, img, false)
                                .map_err(|e| format!("Failed decoding attached image for VLM: {:?}", e))?;
                            bitmaps.push(bmp);
                        }
                        let bmp_refs: Vec<&MtmdBitmap> = bitmaps.iter().collect();
                        let input_text = MtmdInputText {
                            text: prompt,
                            add_special: true,
                            parse_special: true,
                        };
                        let chunks = mtmd_ctx
                            .tokenize(input_text, &bmp_refs)
                            .map_err(|e| format!("Multimodal tokenization failed: {:?}", e))?;
                        n_past = chunks
                            .eval_chunks(mtmd_ctx, &mut ctx, 0, 0, 256, true)
                            .map_err(|e| format!("Multimodal vision evaluation failed: {:?}", e))?;
                    } else {
                        return Err(
                            "Images were attached, but this model has no companion mmproj Vision file loaded. Download a Vision model (e.g. Gemma 3 4B Vision) with its mmproj file."
                                .to_string(),
                        );
                    }
                } else {
                    let tokens = vocab.tokenize(prompt.as_bytes(), true, true);
                    if tokens.is_empty() {
                        return Err("Prompt tokenized to zero tokens.".to_string());
                    }
                    let max_prompt = (loaded.context_size as usize).saturating_sub(64);
                    let slice = if tokens.len() > max_prompt {
                        &tokens[tokens.len() - max_prompt..]
                    } else {
                        &tokens[..]
                    };

                    let batch_cap = 256usize;
                    let mut batch = LlamaBatch::new(batch_cap, 1);
                    let mut pos: i32 = 0;
                    for chunk in slice.chunks(batch_cap) {
                        if cancel_flag
                            .as_ref()
                            .map(|f| f.load(Ordering::SeqCst))
                            .unwrap_or(false)
                        {
                            let elapsed_ms = started.elapsed().as_millis() as u64;
                            on_event(StreamChunkEvent {
                                request_id,
                                kind: "done".to_string(),
                                delta: String::new(),
                                tokens_per_sec: None,
                                elapsed_ms,
                                tool_calls: vec![],
                            });
                            return Ok(InferenceResponse {
                                content: String::new(),
                                reasoning: None,
                                model: loaded.model_name.clone(),
                                tokens_per_sec: None,
                                elapsed_ms,
                                tool_calls: vec![],
                                cancelled: true,
                            });
                        }
                        batch.clear();
                        let is_last_chunk = (pos as usize + chunk.len()) >= slice.len();
                        for (idx, tok) in chunk.iter().enumerate() {
                            let need_logits = is_last_chunk && idx + 1 == chunk.len();
                            batch
                                .add(*tok, pos, &[0], need_logits)
                                .map_err(|e| format!("Batch add error: {:?}", e))?;
                            pos += 1;
                        }
                        ctx.decode(&mut batch)
                            .map_err(|e| format!("Prompt decode failed: {:?}", e))?;
                    }
                    n_past = pos;
                }

                let temp = req.temperature.unwrap_or(0.7).clamp(0.0, 2.0);
                let mut sampler = if temp <= 0.02 {
                    LlamaSampler::greedy()
                } else {
                    let seed = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| (d.as_nanos() & 0xFFFF_FFFF) as u32)
                        .unwrap_or(42);
                    LlamaSampler::chain_simple([
                        LlamaSampler::top_k(40),
                        LlamaSampler::top_p(0.95, 1),
                        LlamaSampler::temp(temp),
                        LlamaSampler::dist(seed),
                    ])
                };

                let max_gen = req.max_tokens.unwrap_or(1024).min(loaded.context_size.saturating_sub(n_past as u32));
                let mut gen_batch = LlamaBatch::new(1, 1);
                let mut splitter = StreamThinkSplitter::new();
                let mut utf8_buf: Vec<u8> = Vec::with_capacity(32);
                let mut content_acc = String::new();
                let mut reasoning_acc = String::new();
                let mut generated_tokens: u64 = 0;
                let mut cancelled = false;
                let gen_started = std::time::Instant::now();

                for _ in 0..max_gen {
                    if cancel_flag
                        .as_ref()
                        .map(|f| f.load(Ordering::SeqCst))
                        .unwrap_or(false)
                    {
                        cancelled = true;
                        break;
                    }

                    let token = sampler.sample(&ctx, -1);
                    sampler.accept(token);
                    if vocab.is_eog(token) {
                        break;
                    }

                    generated_tokens += 1;
                    vocab.token_to_piece_into(token, &mut utf8_buf, false, None);
                    let piece = drain_valid_utf8_prefix(&mut utf8_buf);
                    if !piece.is_empty() {
                        let elapsed_ms = started.elapsed().as_millis() as u64;
                        let gen_secs = (gen_started.elapsed().as_secs_f64()).max(0.05);
                        let tps = ((generated_tokens as f64 / gen_secs) * 10.0).round() / 10.0;
                        for (is_think, seg) in splitter.push(&piece) {
                            if seg.is_empty() {
                                continue;
                            }
                            if is_think {
                                reasoning_acc.push_str(&seg);
                                on_event(StreamChunkEvent {
                                    request_id: request_id.clone(),
                                    kind: "reasoning".to_string(),
                                    delta: seg,
                                    tokens_per_sec: Some(tps),
                                    elapsed_ms,
                                    tool_calls: vec![],
                                });
                            } else {
                                content_acc.push_str(&seg);
                                on_event(StreamChunkEvent {
                                    request_id: request_id.clone(),
                                    kind: "token".to_string(),
                                    delta: seg,
                                    tokens_per_sec: Some(tps),
                                    elapsed_ms,
                                    tool_calls: vec![],
                                });
                            }
                        }
                    }

                    gen_batch.clear();
                    gen_batch
                        .add(token, n_past, &[0], true)
                        .map_err(|e| format!("Token batch error: {:?}", e))?;
                    n_past += 1;
                    ctx.decode(&mut gen_batch)
                        .map_err(|e| format!("Generation decode error: {:?}", e))?;
                }

                // Flush trailing UTF-8 / think splitter fragments
                if !utf8_buf.is_empty() {
                    let tail = String::from_utf8_lossy(&utf8_buf).to_string();
                    for (is_think, seg) in splitter.push(&tail) {
                        if !seg.is_empty() {
                            if is_think {
                                reasoning_acc.push_str(&seg);
                            } else {
                                content_acc.push_str(&seg);
                            }
                        }
                    }
                }
                for (is_think, seg) in splitter.finish() {
                    if seg.is_empty() {
                        continue;
                    }
                    let elapsed_ms = started.elapsed().as_millis() as u64;
                    if is_think {
                        reasoning_acc.push_str(&seg);
                        on_event(StreamChunkEvent {
                            request_id: request_id.clone(),
                            kind: "reasoning".to_string(),
                            delta: seg,
                            tokens_per_sec: None,
                            elapsed_ms,
                            tool_calls: vec![],
                        });
                    } else {
                        content_acc.push_str(&seg);
                        on_event(StreamChunkEvent {
                            request_id: request_id.clone(),
                            kind: "token".to_string(),
                            delta: seg,
                            tokens_per_sec: None,
                            elapsed_ms,
                            tool_calls: vec![],
                        });
                    }
                }

                let elapsed_ms = started.elapsed().as_millis() as u64;
                let final_tps = if generated_tokens > 0 {
                    let secs = gen_started.elapsed().as_secs_f64().max(0.05);
                    Some(((generated_tokens as f64 / secs) * 10.0).round() / 10.0)
                } else {
                    None
                };

                on_event(StreamChunkEvent {
                    request_id,
                    kind: "done".to_string(),
                    delta: String::new(),
                    tokens_per_sec: final_tps,
                    elapsed_ms,
                    tool_calls: vec![],
                });

                Ok(InferenceResponse {
                    content: content_acc.trim().to_string(),
                    reasoning: if reasoning_acc.trim().is_empty() {
                        None
                    } else {
                        Some(reasoning_acc.trim().to_string())
                    },
                    model: loaded.model_name.clone(),
                    tokens_per_sec: final_tps,
                    elapsed_ms,
                    tool_calls: vec![],
                    cancelled,
                })
            })
            .await
            .map_err(|e| format!("Native inference thread error: {}", e))?
        }
    }

    fn recommended_mobile_threads() -> i32 {
        let cpus = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4);
        // Leave 2 cores for Android UI/WebView & OS scheduler to prevent thermal throttling
        cpus.saturating_sub(2).clamp(2, 6) as i32
    }

    fn format_with_model_template(model: &LlamaModel, messages: &[(String, String)]) -> String {
        if let Ok(tmpl) = model.chat_template(None) {
            let llama_msgs: Result<Vec<LlamaChatMessage>, _> = messages
                .iter()
                .map(|(r, c)| LlamaChatMessage::new(r.clone(), c.clone()))
                .collect();
            if let Ok(msgs) = llama_msgs {
                if let Ok(rendered) = model.apply_chat_template(&tmpl, &msgs, true) {
                    return rendered;
                }
            }
        }
        if let Ok(chatml) = LlamaChatTemplate::new("chatml") {
            let llama_msgs: Result<Vec<LlamaChatMessage>, _> = messages
                .iter()
                .map(|(r, c)| LlamaChatMessage::new(r.clone(), c.clone()))
                .collect();
            if let Ok(msgs) = llama_msgs {
                if let Ok(rendered) = model.apply_chat_template(&chatml, &msgs, true) {
                    return rendered;
                }
            }
        }
        format_chatml_prompt(messages)
    }
}

// ── Desktop Stub Implementation (Zero C++ Overhead on Desktop Builds) ───────

#[cfg(not(feature = "android-native-llm"))]
mod native_impl {
    use super::*;

    #[derive(Clone, Default)]
    pub struct NativeMobileEngine;

    impl NativeMobileEngine {
        pub fn new() -> Self {
            Self
        }

        pub fn status(&self) -> NativeMobileEngineStatus {
            NativeMobileEngineStatus {
                supported: false,
                loaded: false,
                model_path: None,
                model_name: None,
                mmproj_loaded: false,
                context_size: 4096,
                gpu_layers: 0,
                backend: "Desktop Sidecar Mode".to_string(),
                detail: "Desktop builds use auto-managed llama-server / MLX sidecars instead of the Android in-process engine.".to_string(),
            }
        }

        pub async fn load_model(
            &self,
            _model_path: String,
            _ctx_size: Option<u32>,
            _gpu_layers: Option<i32>,
        ) -> Result<NativeMobileEngineStatus, String> {
            Err("In-process mobile engine is compiled only in Android builds (desktop uses llama-server / MLX).".to_string())
        }

        pub fn unload_model(&self) -> NativeMobileEngineStatus {
            self.status()
        }

        pub async fn run_chat_completion_stream<F>(
            &self,
            _req: InferenceRequest,
            _cancel_flag: Option<Arc<AtomicBool>>,
            _on_event: F,
        ) -> Result<InferenceResponse, String>
        where
            F: FnMut(StreamChunkEvent) + Send + 'static,
        {
            Err("In-process mobile engine is unavailable on desktop builds.".to_string())
        }
    }
}

pub use native_impl::NativeMobileEngine;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::ImageUrlPart;

    #[test]
    fn extracts_multimodal_images_and_injects_media_markers() {
        let png_b64 = base64::engine::general_purpose::STANDARD.encode(b"\x89PNG\r\n\x1a\nfake");
        let msgs = vec![ChatMessagePayload {
            role: "user".into(),
            content: MessageContent::Parts(vec![
                ContentPart::Text {
                    text: "What is in this photo?".into(),
                },
                ContentPart::ImageUrl {
                    image_url: ImageUrlPart {
                        url: format!("data:image/png;base64,{}", png_b64),
                        detail: None,
                    },
                },
            ]),
            tool_call_id: None,
            name: None,
            tool_calls: None,
        }];

        let prepared = extract_messages_and_images(&msgs, MEDIA_MARKER, true);
        assert_eq!(prepared.images.len(), 1);
        assert!(prepared.messages[0].1.contains(MEDIA_MARKER));
        assert!(prepared.messages[0].1.contains("What is in this photo?"));
    }

    #[test]
    fn formats_chatml_prompt_cleanly() {
        let prompt = format_chatml_prompt(&[
            ("system".into(), "You are Scylla.".into()),
            ("user".into(), "Hi".into()),
        ]);
        assert!(prompt.contains("<|im_start|>system\nYou are Scylla.<|im_end|>"));
        assert!(prompt.ends_with("<|im_start|>assistant\n"));
    }

    #[test]
    fn drains_multibyte_utf8_across_partial_token_boundaries() {
        // Sinhala letter 'ස' = [0xE0, 0xB7, 0x83]
        let mut buf = vec![0xE0, 0xB7];
        assert_eq!(drain_valid_utf8_prefix(&mut buf), "");
        assert_eq!(buf.len(), 2);
        buf.push(0x83);
        assert_eq!(drain_valid_utf8_prefix(&mut buf), "ස");
        assert!(buf.is_empty());
    }

    #[test]
    fn default_engine_status_is_truthful() {
        let eng = NativeMobileEngine::new();
        let st = eng.status();
        assert!(!st.loaded);
        assert_eq!(st.supported, cfg!(feature = "android-native-llm"));
    }
}
