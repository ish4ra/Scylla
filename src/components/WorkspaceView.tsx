import { useRef, useState } from "react";
import {
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  Database,
  Download,
  Flame,
  FolderGit2,
  ImagePlus,
  Loader2,
  Mic,
  Pin,
  Plug,
  Send,
  Sparkles,
  Square,
  Terminal,
  Volume2,
  X,
} from "lucide-react";
import { CURATED_MODELS } from "../lib/catalog";
import { evaluateEligibility, rankBestForDevice } from "../lib/eligibility";
import { isAndroidHardware } from "../lib/tauriBridge";
import {
  fileToImageAttachment,
  formatBytesCompact,
  readFileAsDataUrl,
  validateImageFile,
} from "../lib/vision";
import { useStudioStore } from "../stores/useStudioStore";
import type { ExportFormat, ImageAttachment } from "../types/scylla";
import { TierBadge } from "./ModelHubView";
import { TelemetryHud } from "./TelemetryHud";

export function WorkspaceView() {
  const {
    threads,
    activeThreadId,
    hardware,
    installedModels,
    mobileEngine,
    mobileEngineBusy,
    companionConfig,
    companionRemote,
    hfResults,
    mcpTools,
    personas,
    ragSources,
    ragBusy,
    generating,
    activeStreamRequestId,
    theme,
    setActiveNav,
    sendPrompt,
    stopGeneration,
    approveAgentStep,
    rejectAgentStep,
    setThreadWorkspacePath,
    setThreadPersona,
    selectModelForActiveSession,
    loadOnDeviceMobileModel,
    toggleThreadUncensored,
    toggleThreadRag,
    indexActiveWorkspaceRag,
    exportActiveThread,
    transcribeAudioBlob,
    speakLocalText,
  } = useStudioStore();

  const [prompt, setPrompt] = useState("");
  const [aspect, setAspect] = useState("16:9");
  const [steps, setSteps] = useState(24);
  const [expandedThink, setExpandedThink] = useState<Record<string, boolean>>({});
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [personaPickerOpen, setPersonaPickerOpen] = useState(false);
  const [editingWorkspace, setEditingWorkspace] = useState(false);

  // Vision / multimodal attachments state
  const [attachments, setAttachments] = useState<ImageAttachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<ImageAttachment | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  // Export feedback state
  const [exportBanner, setExportBanner] = useState<string | null>(null);

  // Quick inline voice dictation & TTS read-aloud state
  const [dictating, setDictating] = useState(false);
  const [transcribingMic, setTranscribingMic] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const micRecorderRef = useRef<MediaRecorder | null>(null);
  const micChunksRef = useRef<Blob[]>([]);
  const micStreamRef = useRef<MediaStream | null>(null);
  const ttsPlayerRef = useRef<HTMLAudioElement | null>(null);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);

  const isMobileHw = isAndroidHardware(hardware);
  const companionLive = Boolean(
    companionConfig.enabled && companionRemote?.reachable && companionRemote?.authenticated
  );

  const thread = threads.find((t) => t.id === activeThreadId) ?? threads[0];
  const activePersona = personas.find((p) => p.id === thread.personaId) ?? null;
  const ragEnabled = thread.ragEnabled ?? true;
  const totalRagChunks = ragSources.reduce((sum, src) => sum + src.chunkCount, 0);
  const allModels = [...CURATED_MODELS, ...hfResults];
  const categoryModels = rankBestForDevice(
    hardware,
    allModels.filter(
      (m) =>
        m.category === thread.mode ||
        m.secondaryCategories?.includes(thread.mode) ||
        (thread.mode === "chat" && m.category === "vision")
    )
  );
  const activeModel =
    allModels.find((m) => m.id === thread.modelId) ??
    categoryModels[0]?.model ??
    CURATED_MODELS[0];
  const activeEligibility = evaluateEligibility(hardware, activeModel);

  const isMedia = thread.mode === "image" || thread.mode === "video";
  const isAgentic = thread.mode === "coding" || thread.mode === "agentic";

  const ingestImageFiles = async (fileList: File[] | FileList) => {
    setAttachError(null);
    const incoming = Array.from(fileList);
    const added: ImageAttachment[] = [];
    let currentCount = attachments.length;

    for (const file of incoming) {
      const check = validateImageFile(file, currentCount);
      if (!check.ok) {
        setAttachError(check.error ?? "Invalid image file.");
        break;
      }
      try {
        const att = await fileToImageAttachment(file);
        added.push(att);
        currentCount += 1;
      } catch (err) {
        setAttachError(err instanceof Error ? err.message : "Failed reading image.");
      }
    }
    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added]);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (isMedia) return;
    const items = Array.from(e.clipboardData?.items ?? []);
    const imageFiles: File[] = [];
    for (const item of items) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const f = item.getAsFile();
        if (f) imageFiles.push(f);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void ingestImageFiles(imageFiles);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (isMedia) return;
    const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith("image/"));
    if (files.length > 0) {
      void ingestImageFiles(files);
    }
  };

  const handleExport = async (format: ExportFormat) => {
    const exported = await exportActiveThread(format);
    if (!exported) return;
    const blob = new Blob([exported.content], { type: exported.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = exported.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setExportBanner(`Exported ${exported.filename}`);
    setTimeout(() => setExportBanner(null), 2500);
  };

  const stopQuickDictation = () => {
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // ignore
      }
      speechRecRef.current = null;
    }
    if (micRecorderRef.current && micRecorderRef.current.state !== "inactive") {
      micRecorderRef.current.stop();
    }
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    setDictating(false);
  };

  const startQuickDictation = async () => {
    setAttachError(null);
    if (dictating) return;

    // On Android (when Desktop Companion Whisper isn't active), prefer native Android offline SpeechRecognition
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: ((ev: { error?: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: ((ev: { error?: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };
    const SpeechRecCtor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (isMobileHw && !companionRemote?.whisperOnline && SpeechRecCtor) {
      try {
        const rec = new SpeechRecCtor();
        rec.lang = "en-US";
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        rec.onresult = (ev) => {
          const text = ev.results?.[0]?.[0]?.transcript?.trim();
          if (text) {
            setPrompt((prev) => (prev ? `${prev.trim()} ${text}` : text));
          }
        };
        rec.onerror = (ev) => {
          if (ev.error && ev.error !== "aborted") {
            setAttachError(`Voice input error: ${ev.error}`);
          }
          setDictating(false);
        };
        rec.onend = () => {
          speechRecRef.current = null;
          setDictating(false);
        };
        speechRecRef.current = rec;
        rec.start();
        setDictating(true);
        return;
      } catch {
        // fall through to MediaRecorder
      }
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setAttachError("Microphone unavailable in this environment.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      micChunksRef.current = [];
      recorder.ondataavailable = (evt) => {
        if (evt.data.size > 0) micChunksRef.current.push(evt.data);
      };
      recorder.onstop = async () => {
        const mime = recorder.mimeType || "audio/webm";
        const blob = new Blob(micChunksRef.current, { type: mime });
        if (blob.size < 256) return;
        setTranscribingMic(true);
        try {
          const dataUrl = await readFileAsDataUrl(blob);
          const res = await transcribeAudioBlob({
            audioBase64: dataUrl,
            mimeType: mime.split(";")[0],
            filename: `voice-prompt-${Date.now()}.webm`,
          });
          if (res?.text) {
            setPrompt((prev) => (prev ? `${prev.trim()} ${res.text}` : res.text));
          }
        } catch (err) {
          setAttachError(err instanceof Error ? err.message : String(err));
        } finally {
          setTranscribingMic(false);
        }
      };
      recorder.start();
      micRecorderRef.current = recorder;
      setDictating(true);
    } catch (err) {
      setAttachError(err instanceof Error ? err.message : "Microphone permission denied.");
    }
  };

  const toggleQuickDictation = async () => {
    if (dictating) {
      stopQuickDictation();
    } else {
      await startQuickDictation();
    }
  };

  const handleToggleReadAloud = async (msgId: string, text: string) => {
    if (speakingMsgId === msgId) {
      ttsPlayerRef.current?.pause();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      setSpeakingMsgId(null);
      return;
    }
    setSpeakingMsgId(msgId);
    const res = await speakLocalText({ text });
    if (res?.audioDataUrl) {
      const audio = new Audio(res.audioDataUrl);
      ttsPlayerRef.current = audio;
      audio.onended = () => setSpeakingMsgId(null);
      audio.onerror = () => setSpeakingMsgId(null);
      await audio.play().catch(() => setSpeakingMsgId(null));
      return;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.onend = () => setSpeakingMsgId(null);
      utter.onerror = () => setSpeakingMsgId(null);
      window.speechSynthesis.speak(utter);
    } else {
      setSpeakingMsgId(null);
    }
  };

  const handleSubmit = async () => {
    if ((!prompt.trim() && attachments.length === 0) || generating) return;
    const text = prompt;
    const pendingImages = attachments;
    setPrompt("");
    setAttachments([]);
    setAttachError(null);
    await sendPrompt(text, {
      ...(isMedia ? { aspect, steps, seed: Math.floor(Math.random() * 9999999) } : {}),
      attachments: pendingImages.length > 0 ? pendingImages : undefined,
    });
  };

  return (
    <div
      className="h-full flex overflow-hidden relative"
      onDragOver={(e) => {
        if (!isMedia) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={handleDrop}
    >
      {/* Drag-and-Drop Vision Overlay */}
      {dragOver && !isMedia && (
        <div className="absolute inset-0 z-40 bg-[#0C0D10]/85 backdrop-blur-xs border-2 border-dashed border-[#8162E8] flex flex-col items-center justify-center gap-2 pointer-events-none">
          <ImagePlus className="w-10 h-10 text-[#A688F3]" />
          <div className="text-sm font-semibold">Drop images for Local Vision (VLM)</div>
          <div className="text-xs font-mono text-[#2A89A0]">
            PNG, JPEG, WebP, GIF · Base64 OpenAI multimodal payload
          </div>
        </div>
      )}

      {/* Lightbox Zoom Modal */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-6 cursor-zoom-out"
        >
          <div className="max-w-4xl max-h-[85vh] space-y-2 text-center">
            <img
              src={lightboxImage.dataUrl}
              alt={lightboxImage.name}
              className="max-h-[78vh] rounded-xl border border-white/15 object-contain mx-auto"
            />
            <div className="text-xs font-mono text-zinc-400">
              {lightboxImage.name} · {formatBytesCompact(lightboxImage.sizeBytes)}
            </div>
          </div>
        </div>
      )}

      {/* Main Studio Pane */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Session Header */}
        <header
          className="px-5 py-3 border-b flex items-center justify-between gap-3 relative"
          style={{ borderColor: "var(--scylla-border)" }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              className="text-[11px] font-mono uppercase px-2 py-0.5 rounded border"
              style={{
                backgroundColor: "var(--scylla-surface)",
                borderColor: "var(--scylla-border)",
                color: "var(--scylla-muted)",
              }}
            >
              {thread.mode}
            </span>
            <h2 className="text-sm font-medium truncate">{thread.title}</h2>
            {exportBanner && (
              <span className="text-[11px] font-mono text-emerald-400 shrink-0">
                {exportBanner}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Export Thread (.md / .json) */}
            <button
              onClick={() => void handleExport("markdown")}
              title="Export thread as Markdown (.md)"
              className="hidden sm:inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-mono border cursor-pointer hover:bg-white/5 transition"
              style={{
                borderColor: "var(--scylla-border)",
                color: "var(--scylla-muted)",
              }}
            >
              <Download className="w-3 h-3" /> .md
            </button>
            <button
              onClick={() => void handleExport("json")}
              title="Export thread as JSON (.json)"
              className="hidden sm:inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-mono border cursor-pointer hover:bg-white/5 transition"
              style={{
                borderColor: "var(--scylla-border)",
                color: "var(--scylla-muted)",
              }}
            >
              <Download className="w-3 h-3" /> .json
            </button>

            {/* Persona Quick Switcher Pill */}
            {!isMedia && (
              <div className="relative">
                <button
                  onClick={() => {
                    setPersonaPickerOpen((o) => !o);
                    setModelPickerOpen(false);
                  }}
                  title="Switch active Persona / System Prompt preset for this thread"
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border cursor-pointer transition hover:bg-white/5"
                  style={{
                    backgroundColor: "var(--scylla-surface)",
                    borderColor: activePersona ? "rgba(129, 98, 232, 0.45)" : "var(--scylla-border)",
                  }}
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#A688F3] shrink-0" />
                  <span className="max-w-32 truncate">
                    {activePersona?.name ?? "Default Prompt"}
                  </span>
                  <ChevronDown className="w-3 h-3 opacity-60" />
                </button>

                {personaPickerOpen && (
                  <div
                    className="absolute right-0 mt-2 w-72 max-h-80 overflow-y-auto rounded-xl border shadow-2xl p-1.5 z-30 space-y-0.5"
                    style={{
                      backgroundColor: "var(--scylla-surface)",
                      borderColor: "var(--scylla-border)",
                    }}
                  >
                    <div className="px-2.5 py-1.5 flex items-center justify-between text-[10px] font-mono uppercase tracking-wider">
                      <span style={{ color: "var(--scylla-muted)" }}>Thread Persona</span>
                      <button
                        onClick={() => {
                          setPersonaPickerOpen(false);
                          setActiveNav("settings");
                        }}
                        className="text-[#A688F3] hover:underline cursor-pointer normal-case"
                      >
                        Manage Presets
                      </button>
                    </div>
                    <button
                      onClick={() => {
                        setThreadPersona(null);
                        setPersonaPickerOpen(false);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-white/5 transition flex items-center justify-between text-xs cursor-pointer"
                    >
                      <span>Auto Default (Mode Prompt)</span>
                      {!thread.personaId && <Check className="w-3.5 h-3.5 text-[#A688F3]" />}
                    </button>
                    {personas.map((preset) => (
                      <button
                        key={preset.id}
                        onClick={() => {
                          setThreadPersona(preset.id);
                          setPersonaPickerOpen(false);
                        }}
                        className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-white/5 transition flex items-start justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium flex items-center gap-1.5">
                            {preset.pinned && (
                              <Pin className="w-3 h-3 text-[#A688F3] shrink-0" />
                            )}
                            <span className="truncate">{preset.name}</span>
                          </div>
                          {preset.description && (
                            <div
                              className="text-[10px] truncate"
                              style={{ color: "var(--scylla-muted)" }}
                            >
                              {preset.description}
                            </div>
                          )}
                        </div>
                        {thread.personaId === preset.id && (
                          <Check className="w-3.5 h-3.5 text-[#A688F3] shrink-0 mt-0.5" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Model Quick Switcher Pill */}
            <div className="relative">
              <button
                onClick={() => {
                  setModelPickerOpen((o) => !o);
                  setPersonaPickerOpen(false);
                }}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs border cursor-pointer transition"
                style={{
                  backgroundColor: "var(--scylla-surface)",
                  borderColor: "var(--scylla-border)",
                }}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    activeEligibility.tier === "smooth"
                      ? "bg-emerald-400"
                      : activeEligibility.tier === "shape"
                        ? "bg-amber-400"
                        : "bg-rose-500"
                  }`}
                />
                <span className="font-medium max-w-44 truncate">{activeModel.name}</span>
                {activeModel.uncensored && (
                  <span className="text-[10px] font-mono text-[#A688F3]">UNC</span>
                )}
                <ChevronDown className="w-3.5 h-3.5 opacity-60" />
              </button>

              {modelPickerOpen && (
                <>
                  <div
                    className="md:hidden fixed inset-0 z-40 bg-black/70 backdrop-blur-xs"
                    onClick={() => setModelPickerOpen(false)}
                  />
                  <div
                    className="fixed inset-x-0 bottom-0 z-50 rounded-t-2xl max-h-[75vh] scylla-safe-bottom md:absolute md:inset-auto md:right-0 md:mt-2 md:w-80 md:max-h-80 md:rounded-xl overflow-y-auto border shadow-2xl p-2 md:p-1.5"
                    style={{
                      backgroundColor: "var(--scylla-surface)",
                      borderColor: "var(--scylla-border)",
                    }}
                  >
                    <div className="md:hidden w-10 h-1 rounded-full bg-white/20 mx-auto mb-2" />
                    <div className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                      <span
                        className="text-[10px] font-mono uppercase tracking-wider"
                        style={{ color: "var(--scylla-muted)" }}
                      >
                        {isMobileHw
                          ? `On-Device & Companion (${hardware.android_lmk_budget_gb ?? "?"}GB LMK)`
                          : `Best ${thread.mode} & Vision models for your device`}
                      </span>
                      <button
                        onClick={() => setModelPickerOpen(false)}
                        className="md:hidden p-1 rounded text-zinc-400 hover:text-white"
                        aria-label="Close model sheet"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    {categoryModels.map(({ model, eligibility }) => {
                      const isInstalled = installedModels.some(
                        (f) => f.filename === model.filename
                      );
                      const isLoadedOnPhone =
                        isMobileHw && mobileEngine?.loaded && mobileEngine.modelName === model.filename;
                      return (
                        <div
                          key={model.id}
                          className="w-full px-2.5 py-2 rounded-lg hover:bg-white/5 transition flex items-center justify-between gap-2"
                        >
                          <button
                            onClick={() => {
                              selectModelForActiveSession(model);
                              setModelPickerOpen(false);
                            }}
                            className="flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <div className="text-xs font-medium truncate flex items-center gap-1.5">
                              {model.name}
                              {model.category === "vision" && (
                                <span className="text-[9px] font-mono px-1 rounded bg-[#2A89A0]/25 text-[#2A89A0]">
                                  VLM
                                </span>
                              )}
                              {model.uncensored && (
                                <span className="text-[9px] font-mono px-1 rounded bg-[#8162E8]/25 text-[#A688F3]">
                                  UNC
                                </span>
                              )}
                              {isLoadedOnPhone && (
                                <span className="text-[9px] font-mono px-1 rounded bg-emerald-500/20 text-emerald-300">
                                  LOADED
                                </span>
                              )}
                            </div>
                            <div
                              className="text-[11px] font-mono"
                              style={{ color: "var(--scylla-muted)" }}
                            >
                              {model.quant} · {eligibility.estimated_speed_label}
                            </div>
                          </button>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {isMobileHw && isInstalled && !isLoadedOnPhone && (
                              <button
                                onClick={() => {
                                  selectModelForActiveSession(model);
                                  void loadOnDeviceMobileModel(model);
                                  setModelPickerOpen(false);
                                }}
                                disabled={mobileEngineBusy}
                                className="text-[10px] font-mono px-2 py-1 rounded bg-[#8162E8]/20 text-[#A688F3] border border-[#8162E8]/40 cursor-pointer"
                              >
                                Load
                              </button>
                            )}
                            <span
                              className={`text-[10px] font-mono px-1.5 py-0.5 rounded shrink-0 ${
                                eligibility.tier === "smooth"
                                  ? "bg-emerald-500/15 text-emerald-400"
                                  : eligibility.tier === "shape"
                                    ? "bg-amber-500/15 text-amber-300"
                                    : "bg-rose-500/15 text-rose-400"
                              }`}
                            >
                              {eligibility.tier === "too_heavy" ? "Heavy" : eligibility.tier}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Messages & Artifacts Stream */}
        <div className="flex-1 overflow-y-auto px-5 py-6">
          <div className="max-w-3xl mx-auto space-y-5">
            {thread.messages.length === 0 ? (
              <div className="py-16 text-center space-y-3">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-black border border-white/10 p-2 flex items-center justify-center">
                  <img
                    src="/brand/scylla-mark.png"
                    alt="Scylla"
                    className="w-full h-full object-contain"
                  />
                </div>
                <h3 className="text-base font-semibold tracking-tight">
                  Scylla {thread.mode.charAt(0).toUpperCase() + thread.mode.slice(1)} Studio
                </h3>
                <p className="text-xs max-w-md mx-auto" style={{ color: "var(--scylla-muted)" }}>
                  Zero setup. Active model:{" "}
                  <span className="text-white/90 font-medium">{activeModel.name}</span> (
                  {activeEligibility.estimated_speed_label}). Type a prompt, paste/drop images for
                  Vision VLMs, or click the mic to dictate locally.
                </p>
              </div>
            ) : (
              thread.messages.map((msg) => (
                <div
                  key={msg.id}
                  className={msg.role === "user" ? "flex justify-end" : "space-y-2.5"}
                >
                  {msg.role === "user" ? (
                    <div
                      className="max-w-[82%] rounded-2xl px-4 py-2.5 text-sm border space-y-2"
                      style={{
                        backgroundColor: "var(--scylla-surface)",
                        borderColor: "var(--scylla-border)",
                      }}
                    >
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {msg.attachments.map((img) => (
                            <button
                              key={img.id}
                              onClick={() => setLightboxImage(img)}
                              className="group relative rounded-lg overflow-hidden border border-white/15 cursor-zoom-in"
                              title={`Inspect ${img.name}`}
                            >
                              <img
                                src={img.dataUrl}
                                alt={img.name}
                                className="h-24 w-28 object-cover"
                              />
                              <span className="absolute bottom-0 inset-x-0 bg-black/70 text-[10px] font-mono px-1.5 py-0.5 truncate text-zinc-200">
                                {img.name}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="whitespace-pre-wrap">{msg.content}</div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2 text-xs">
                        <img
                          src="/brand/scylla-mark.png"
                          alt=""
                          className="w-4 h-4 object-contain"
                        />
                        <span className="font-medium">{msg.modelName ?? "Scylla"}</span>
                        {msg.streaming && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[#A688F3]">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#A688F3] animate-pulse" />
                            streaming
                          </span>
                        )}
                        {msg.tokensPerSec && (
                          <span
                            className="font-mono text-[11px]"
                            style={{ color: "var(--scylla-muted)" }}
                          >
                            {msg.tokensPerSec} tok/s
                          </span>
                        )}
                        {msg.content && !msg.streaming && (
                          <button
                            onClick={() => void handleToggleReadAloud(msg.id, msg.content)}
                            title={speakingMsgId === msg.id ? "Stop reading" : "Read aloud locally"}
                            className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] hover:bg-white/5 cursor-pointer transition"
                            style={{ color: "var(--scylla-muted)" }}
                          >
                            {speakingMsgId === msg.id ? (
                              <>
                                <Square className="w-3 h-3 fill-current text-[#A688F3]" /> Stop
                              </>
                            ) : (
                              <>
                                <Volume2 className="w-3 h-3" /> Read
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {/* Retrieved Local SQLite RAG Citations */}
                      {msg.ragCitations && msg.ragCitations.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className="text-[10px] font-mono uppercase inline-flex items-center gap-1"
                            style={{ color: "var(--scylla-muted)" }}
                          >
                            <BookOpen className="w-3 h-3 text-[#2A89A0]" /> RAG Context:
                          </span>
                          {msg.ragCitations.map((cit, idx) => (
                            <span
                              key={`${cit.filePath}-${cit.startLine}-${idx}`}
                              className="text-[10px] font-mono px-2 py-0.5 rounded-md border bg-[#0D4A4B]/25 border-[#2A89A0]/40 text-[#2A89A0]"
                              title={`${cit.sourceName} · hybrid score ${cit.score.toFixed(2)}`}
                            >
                              {cit.filePath}:{cit.startLine}-{cit.endLine}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Collapsible Thinking Trace */}
                      {msg.reasoning && (
                        <div
                          className="rounded-xl border overflow-hidden"
                          style={{
                            backgroundColor: "var(--scylla-surface)",
                            borderColor: "var(--scylla-border)",
                          }}
                        >
                          <button
                            onClick={() =>
                              setExpandedThink((s) => ({ ...s, [msg.id]: !s[msg.id] }))
                            }
                            className="w-full px-3 py-2 flex items-center gap-2 text-xs cursor-pointer"
                            style={{ color: "var(--scylla-muted)" }}
                          >
                            {expandedThink[msg.id] || msg.streaming ? (
                              <ChevronDown className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5" />
                            )}
                            <Sparkles className="w-3.5 h-3.5 text-[#A688F3]" />
                            <span>Reasoning & Hardware Routing</span>
                          </button>
                          {(expandedThink[msg.id] || msg.streaming) && (
                            <div
                              className="px-3.5 pb-3 text-xs font-mono leading-relaxed border-t pt-2.5 whitespace-pre-wrap"
                              style={{
                                borderColor: "var(--scylla-border)",
                                color: "var(--scylla-muted)",
                              }}
                            >
                              {msg.reasoning}
                            </div>
                          )}
                        </div>
                      )}

                      {(msg.content || msg.streaming) && (
                        <div className="text-sm leading-relaxed whitespace-pre-wrap">
                          {msg.content}
                          {msg.streaming && (
                            <span className="inline-block w-2 h-4 ml-0.5 align-middle bg-[#A688F3] animate-pulse" />
                          )}
                        </div>
                      )}

                      {/* Agent / Coding Diff & MCP Tool Approval Cards */}
                      {msg.agentSteps?.map((step) => (
                        <div
                          key={step.id}
                          className="rounded-xl border overflow-hidden"
                          style={{
                            backgroundColor: "var(--scylla-surface)",
                            borderColor: "var(--scylla-border)",
                          }}
                        >
                          <div
                            className="px-3.5 py-2 border-b flex items-center justify-between gap-2 text-xs"
                            style={{ borderColor: "var(--scylla-border)" }}
                          >
                            <div className="flex items-center gap-2 font-mono min-w-0">
                              <Terminal className="w-3.5 h-3.5 text-[#A688F3] shrink-0" />
                              <span className="truncate">{step.title}</span>
                              <span
                                className="truncate"
                                style={{ color: "var(--scylla-muted)" }}
                              >
                                · {step.target}
                              </span>
                            </div>
                            {step.status === "pending_approval" ? (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  onClick={() => void approveAgentStep(msg.id, step.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 border border-emerald-500/35 cursor-pointer transition"
                                >
                                  <Check className="w-3 h-3" /> Approve
                                </button>
                                <button
                                  onClick={() => void rejectAgentStep(msg.id, step.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white/5 hover:bg-rose-500/15 text-zinc-300 hover:text-rose-300 border border-white/10 cursor-pointer transition"
                                >
                                  <X className="w-3 h-3" /> Reject
                                </button>
                              </div>
                            ) : (
                              <span
                                className={`text-[10px] font-mono px-2 py-0.5 rounded uppercase shrink-0 ${
                                  step.status === "completed"
                                    ? "bg-emerald-500/15 text-emerald-400"
                                    : step.status === "running"
                                      ? "bg-[#8162E8]/20 text-[#A688F3]"
                                      : step.status === "rejected"
                                        ? "bg-amber-500/15 text-amber-300"
                                        : "bg-rose-500/15 text-rose-400"
                                }`}
                              >
                                {step.status}
                              </span>
                            )}
                          </div>
                          {step.diffPreview && (
                            <pre className="p-3 text-xs font-mono overflow-x-auto leading-relaxed bg-black/35">
                              {step.diffPreview.split("\n").map((line, i) => (
                                <div
                                  key={i}
                                  className={
                                    line.startsWith("+") && !line.startsWith("+++")
                                      ? "text-emerald-400"
                                      : line.startsWith("-") && !line.startsWith("---")
                                        ? "text-rose-400"
                                        : line.startsWith("@@")
                                          ? "text-cyan-400"
                                          : "text-zinc-300"
                                  }
                                >
                                  {line}
                                </div>
                              ))}
                            </pre>
                          )}
                          {step.output && (
                            <pre
                              className="px-3.5 py-2.5 text-xs font-mono whitespace-pre-wrap border-t max-h-56 overflow-y-auto"
                              style={{
                                borderColor: "var(--scylla-border)",
                                color: "var(--scylla-muted)",
                              }}
                            >
                              {step.output}
                            </pre>
                          )}
                        </div>
                      ))}

                      {/* Zero-Node-Graph Image / Video Output Card */}
                      {msg.mediaPreview && (
                        <div
                          className="rounded-xl border p-4 space-y-3"
                          style={{
                            backgroundColor: "var(--scylla-surface)",
                            borderColor: "var(--scylla-border)",
                          }}
                        >
                          {msg.mediaPreview.dataUrl ? (
                            <div className="space-y-2">
                              <img
                                src={msg.mediaPreview.dataUrl}
                                alt={msg.mediaPreview.prompt}
                                className="w-full rounded-lg border border-white/10"
                              />
                              <p className="text-[11px] font-mono text-zinc-400">
                                Aspect {msg.mediaPreview.aspect} · {msg.mediaPreview.steps} steps · Seed{" "}
                                {msg.mediaPreview.seed}
                              </p>
                            </div>
                          ) : (
                            <div className="aspect-video rounded-lg bg-gradient-to-br from-[#0D4A4B]/65 via-[#10131C] to-[#544BC8]/30 border border-[#205E73]/50 flex flex-col items-center justify-center p-6 text-center gap-2">
                              <span className="text-xs font-mono uppercase tracking-wider text-[#A688F3]">
                                {msg.mediaPreview.status === "rendering"
                                  ? `Rendering ${msg.mediaPreview.kind} locally via ComfyUI...`
                                  : `Auto-Managed ${msg.mediaPreview.kind} Pipeline · Zero Node-Graphs`}
                              </span>
                              <p className="text-sm font-medium max-w-md">
                                &ldquo;{msg.mediaPreview.prompt}&rdquo;
                              </p>
                              <p className="text-[11px] font-mono text-zinc-400">
                                Aspect {msg.mediaPreview.aspect} · {msg.mediaPreview.steps} steps · Seed{" "}
                                {msg.mediaPreview.seed}
                              </p>
                              {msg.mediaPreview.errorText && (
                                <p className="text-[11px] font-mono text-amber-400 max-w-md">
                                  {msg.mediaPreview.errorText}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Bottom Prompt Composer */}
        <div className="px-3 pb-3 md:px-5 md:pb-5 pt-2 scylla-safe-bottom">
          <div
            className="max-w-3xl mx-auto rounded-2xl border p-3 space-y-2.5"
            style={{
              backgroundColor: "var(--scylla-surface)",
              borderColor: "var(--scylla-border)",
            }}
          >
            {isMedia && (
              <div
                className="flex flex-wrap items-center gap-3 pb-2 border-b text-xs"
                style={{ borderColor: "var(--scylla-border)", color: "var(--scylla-muted)" }}
              >
                <label className="flex items-center gap-1.5">
                  Aspect
                  <select
                    value={aspect}
                    onChange={(e) => setAspect(e.target.value)}
                    className="bg-black/30 border border-white/10 rounded px-2 py-0.5 text-xs text-white"
                  >
                    <option value="16:9">16:9</option>
                    <option value="1:1">1:1</option>
                    <option value="9:16">9:16</option>
                    <option value="4:3">4:3</option>
                  </select>
                </label>
                <label className="flex items-center gap-1.5">
                  Steps
                  <input
                    type="number"
                    min={4}
                    max={50}
                    value={steps}
                    onChange={(e) => setSteps(Number(e.target.value))}
                    className="w-14 bg-black/30 border border-white/10 rounded px-2 py-0.5 text-xs text-white"
                  />
                </label>
                <span className="font-mono text-[11px] ml-auto">
                  {isMobileHw ? "Desktop Companion ComfyUI" : "Auto ComfyUI / mflux Sidecar"}
                </span>
              </div>
            )}

            {/* Attached Vision Image Thumbnail Strip */}
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 pb-1">
                {attachments.map((img) => (
                  <div
                    key={img.id}
                    className="relative group rounded-lg overflow-hidden border border-[#205E73] bg-black/40 flex items-center gap-2 pr-2"
                  >
                    <img
                      src={img.dataUrl}
                      alt={img.name}
                      className="w-11 h-11 object-cover shrink-0"
                    />
                    <div className="min-w-0 max-w-36">
                      <div className="text-[11px] font-medium truncate">{img.name}</div>
                      <div className="text-[10px] font-mono text-zinc-400">
                        {formatBytesCompact(img.sizeBytes)}
                      </div>
                    </div>
                    <button
                      onClick={() =>
                        setAttachments((prev) => prev.filter((item) => item.id !== img.id))
                      }
                      title="Remove attachment"
                      className="p-0.5 rounded hover:bg-white/10 text-zinc-400 hover:text-rose-300 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {attachError && (
              <div className="text-[11px] font-mono text-amber-300 px-1">{attachError}</div>
            )}

            <textarea
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder={
                isMedia
                  ? `Describe the ${thread.mode} you want to generate locally...`
                  : isMobileHw
                    ? companionLive
                      ? "Message Scylla (Desktop Companion LAN active — auto-falls back to on-device)..."
                      : "Message Scylla 100% offline on-device — attach photos or hold Mic to speak..."
                    : thread.mode === "coding"
                      ? "Ask Scylla to inspect files, refactor code, drop/paste screenshots, or run tests..."
                      : "Message Scylla locally — paste or drop images for Vision VLMs (Shift+Enter for new line)..."
              }
              className="w-full bg-transparent text-sm outline-none resize-none placeholder:text-zinc-500"
            />

            <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
              <div className="flex items-center gap-1.5 md:gap-2 flex-wrap">
                {!isMedia && (
                  <>
                    <input
                      ref={imageInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files) void ingestImageFiles(e.target.files);
                        e.target.value = "";
                      }}
                    />
                    <input
                      ref={cameraInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files) void ingestImageFiles(e.target.files);
                        e.target.value = "";
                      }}
                    />
                    <button
                      onClick={() => imageInputRef.current?.click()}
                      title="Attach image(s) for local Vision VLM (or drag-and-drop / Ctrl+V paste)"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 md:py-1 rounded-lg text-xs border transition cursor-pointer hover:bg-white/5"
                      style={{
                        borderColor:
                          attachments.length > 0 ? "#2A89A0" : "var(--scylla-border)",
                        color: attachments.length > 0 ? "#2A89A0" : "var(--scylla-muted)",
                      }}
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      {attachments.length > 0 ? `${attachments.length} img` : "Vision"}
                    </button>

                    <button
                      onClick={() => cameraInputRef.current?.click()}
                      title="Take photo with camera for Vision VLM"
                      className="md:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs border transition active:scale-95"
                      style={{
                        borderColor: "var(--scylla-border)",
                        color: "var(--scylla-muted)",
                      }}
                    >
                      <Camera className="w-3.5 h-3.5" />
                    </button>

                    <button
                      onClick={() => {
                        if (!isMobileHw) void toggleQuickDictation();
                      }}
                      onPointerDown={(e) => {
                        if (isMobileHw || e.pointerType === "touch") {
                          void startQuickDictation();
                        }
                      }}
                      onPointerUp={(e) => {
                        if (isMobileHw || e.pointerType === "touch") {
                          stopQuickDictation();
                        }
                      }}
                      onPointerCancel={() => {
                        if (dictating) stopQuickDictation();
                      }}
                      disabled={transcribingMic}
                      title={
                        isMobileHw
                          ? "Hold to talk (on-device offline voice input)"
                          : "Push-to-talk dictation via local Whisper sidecar"
                      }
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 md:py-1 rounded-lg text-xs border transition cursor-pointer select-none ${
                        dictating
                          ? "bg-rose-500/20 border-rose-500/50 text-rose-300 animate-pulse"
                          : "hover:bg-white/5"
                      }`}
                      style={
                        dictating
                          ? undefined
                          : {
                              borderColor: "var(--scylla-border)",
                              color: "var(--scylla-muted)",
                            }
                      }
                    >
                      {transcribingMic ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : dictating ? (
                        <Square className="w-3 h-3 fill-current" />
                      ) : (
                        <Mic className="w-3.5 h-3.5" />
                      )}
                      {dictating
                        ? isMobileHw
                          ? "Release"
                          : "Stop Mic"
                        : transcribingMic
                          ? "STT..."
                          : isMobileHw
                            ? "Hold Mic"
                            : "Voice"}
                    </button>
                  </>
                )}

                <button
                  onClick={toggleThreadUncensored}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 md:py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${
                    thread.uncensoredMode
                      ? "bg-[#8162E8]/20 border-[#8162E8]/50 text-[#A688F3]"
                      : "border-white/10 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Flame className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Uncensored</span>{" "}
                  {thread.uncensoredMode ? "ON" : "OFF"}
                </button>

                {!isMedia && (
                  <button
                    onClick={toggleThreadRag}
                    title="Toggle local SQLite RAG chunk retrieval & context injection for this thread"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 md:py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${
                      ragEnabled && ragSources.length > 0
                        ? "bg-[#0D4A4B]/40 border-[#2A89A0]/50 text-[#2A89A0]"
                        : "border-white/10 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    RAG {ragEnabled ? `ON${ragSources.length > 0 ? ` (${ragSources.length})` : ""}` : "OFF"}
                  </button>
                )}

                {!isMobileHw &&
                  isAgentic &&
                  (editingWorkspace ? (
                    <input
                      autoFocus
                      value={thread.workspacePath}
                      onChange={(e) => setThreadWorkspacePath(e.target.value)}
                      onBlur={() => setEditingWorkspace(false)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === "Escape") setEditingWorkspace(false);
                      }}
                      className="text-[11px] font-mono px-2 py-1 rounded-lg border bg-black/40 text-white outline-none w-56"
                      style={{ borderColor: "var(--scylla-accent)" }}
                    />
                  ) : (
                    <button
                      onClick={() => setEditingWorkspace(true)}
                      title="Click to change active local workspace directory"
                      className="inline-flex items-center gap-1 text-[11px] font-mono px-2 py-1 rounded-lg border cursor-pointer hover:bg-white/5"
                      style={{
                        borderColor: "var(--scylla-border)",
                        color: "var(--scylla-muted)",
                      }}
                    >
                      <FolderGit2 className="w-3 h-3" />
                      {thread.workspacePath}
                    </button>
                  ))}

                {!isMobileHw && isAgentic && mcpTools.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono px-2 py-1 rounded-lg bg-[#8162E8]/15 text-[#A688F3] border border-[#8162E8]/30">
                    <Plug className="w-3 h-3" />
                    {mcpTools.length} MCP tools
                  </span>
                )}
              </div>

              {generating && activeStreamRequestId ? (
                <button
                  onClick={() => void stopGeneration()}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30"
                >
                  <Square className="w-3 h-3 fill-current" />
                  Stop
                </button>
              ) : (
                <button
                  onClick={() => void handleSubmit()}
                  disabled={generating || (!prompt.trim() && attachments.length === 0)}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-40"
                  style={{
                    backgroundColor: "var(--scylla-accent)",
                    color: "var(--scylla-accent-text)",
                  }}
                >
                  {generating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  {isMobileHw ? (companionLive ? "Send LAN" : "Run") : "Run Local"}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Optional Right Hardware & Model Inspector Pane */}
      {theme.showInspector && (
        <aside
          className="hidden lg:flex w-72 shrink-0 border-l flex-col p-4 space-y-4 overflow-y-auto"
          style={{
            backgroundColor: "var(--scylla-sidebar)",
            borderColor: "var(--scylla-border)",
          }}
        >
          {/* Live Hardware & GPU/VRAM Telemetry HUD */}
          <TelemetryHud variant="compact" />

          {/* Quick Local RAG Knowledge Card */}
          {!isMedia && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span
                  className="text-[11px] font-mono uppercase tracking-wider flex items-center gap-1.5"
                  style={{ color: "var(--scylla-muted)" }}
                >
                  <Database className="w-3.5 h-3.5 text-[#2A89A0]" /> Local RAG
                </span>
                <button
                  onClick={() => setActiveNav("settings")}
                  className="text-[10px] font-mono text-[#A688F3] hover:underline cursor-pointer"
                >
                  Manage
                </button>
              </div>
              <div
                className="rounded-xl p-3 border space-y-2"
                style={{
                  backgroundColor: "var(--scylla-surface)",
                  borderColor: "var(--scylla-border)",
                }}
              >
                <div className="text-[11px] flex items-center justify-between">
                  <span style={{ color: "var(--scylla-muted)" }}>Indexed in SQLite</span>
                  <span className="font-mono text-[#2A89A0]">
                    {ragSources.length} src · {totalRagChunks} chunks
                  </span>
                </div>
                <button
                  onClick={() => void indexActiveWorkspaceRag()}
                  disabled={ragBusy}
                  className="w-full px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-[#2A89A0]/40 bg-[#0D4A4B]/30 text-[#2A89A0] hover:bg-[#0D4A4B]/50 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition"
                >
                  {ragBusy ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <BookOpen className="w-3 h-3" />
                  )}
                  Index Active Workspace
                </button>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div
              className="text-[11px] font-mono uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: "var(--scylla-muted)" }}
            >
              <Cpu className="w-3.5 h-3.5" /> Active Eligibility
            </div>
            <div
              className="rounded-xl p-3 border space-y-2"
              style={{
                backgroundColor: "var(--scylla-surface)",
                borderColor: "var(--scylla-border)",
              }}
            >
              <div className="text-xs font-semibold">{activeModel.name}</div>
              <TierBadge
                tier={activeEligibility.tier}
                mode={activeEligibility.execution_mode}
              />
              <div
                className="text-[11px] leading-relaxed"
                style={{ color: "var(--scylla-muted)" }}
              >
                {activeEligibility.summary}
              </div>
              <div className="text-[11px] font-mono pt-1 border-t border-white/5 flex justify-between">
                <span style={{ color: "var(--scylla-muted)" }}>Est. Speed</span>
                <span>{activeEligibility.estimated_speed_label}</span>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div
              className="text-[11px] font-mono uppercase tracking-wider"
              style={{ color: "var(--scylla-muted)" }}
            >
              Best {thread.mode} Picks
            </div>
            <div className="space-y-1.5">
              {categoryModels.slice(0, 4).map(({ model, eligibility }) => (
                <button
                  key={model.id}
                  onClick={() => selectModelForActiveSession(model)}
                  className="w-full text-left p-2.5 rounded-xl border transition cursor-pointer"
                  style={{
                    backgroundColor:
                      model.id === activeModel.id
                        ? "var(--scylla-accent-soft)"
                        : "var(--scylla-surface)",
                    borderColor:
                      model.id === activeModel.id
                        ? "var(--scylla-accent)"
                        : "var(--scylla-border)",
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium truncate">{model.name}</span>
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        eligibility.tier === "smooth"
                          ? "bg-emerald-400"
                          : eligibility.tier === "shape"
                            ? "bg-amber-400"
                            : "bg-rose-500"
                      }`}
                    />
                  </div>
                  <div
                    className="text-[11px] font-mono mt-1 flex items-center justify-between"
                    style={{ color: "var(--scylla-muted)" }}
                  >
                    <span>{eligibility.estimated_speed_label}</span>
                    {model.uncensored && <span className="text-[#A688F3]">Uncensored</span>}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}
