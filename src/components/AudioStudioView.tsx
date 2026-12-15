import { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  Check,
  Copy,
  Download,
  FileAudio,
  Loader2,
  Mic,
  Play,
  Send,
  Smartphone,
  Square,
  Upload,
  Volume2,
  Wifi,
} from "lucide-react";
import { isAndroidHardware } from "../lib/tauriBridge";
import { readFileAsDataUrl } from "../lib/vision";
import { useStudioStore } from "../stores/useStudioStore";

const LANGUAGES = [
  { code: "auto", label: "Auto Detect" },
  { code: "en", label: "English" },
  { code: "si", label: "Sinhala (si)" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "ja", label: "Japanese" },
  { code: "zh", label: "Chinese" },
];

const WHISPER_MODELS = [
  "ggml-base.en.bin",
  "ggml-large-v3-turbo-q5_0.bin",
  "base.en",
  "small",
  "large-v3-turbo",
];

export function AudioStudioView() {
  const {
    hardware,
    companionConfig,
    companionRemote,
    sidecars,
    sidecarBusy,
    sidecarProgress,
    transcripts,
    audioBusy,
    audioError,
    provisionSidecar,
    launchWhisperServer,
    stopSidecar,
    transcribeAudioBlob,
    appendLocalTranscript,
    speakLocalText,
    sendTranscriptToChat,
  } = useStudioStore();

  const isAndroid = isAndroidHardware(hardware);
  const companionWhisperLive =
    isAndroid &&
    companionConfig.enabled &&
    Boolean(
      companionRemote?.reachable &&
        companionRemote?.authenticated &&
        companionRemote?.whisperOnline
    );
  const whisperSidecar = sidecars.find((s) => s.kind === "whisper_server");
  const whisperBusy = Boolean(sidecarBusy.whisper_server);
  const whisperProg = sidecarProgress.whisper_server;

  const [selectedModel, setSelectedModel] = useState(WHISPER_MODELS[0]);
  const [language, setLanguage] = useState("auto");
  const [recording, setRecording] = useState(false);
  const [recordSecs, setRecordSecs] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(20).fill(12));
  const [micError, setMicError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Local TTS state
  const [ttsText, setTtsText] = useState(
    "Scylla Local Audio Studio is running privately on your device with Whisper speech recognition and offline voice playback."
  );
  const [ttsVoice, setTtsVoice] = useState("");
  const [ttsRate, setTtsRate] = useState(1.0);
  const [ttsSpeaking, setTtsSpeaking] = useState(false);
  const [ttsAudioUrl, setTtsAudioUrl] = useState<string | null>(null);
  const [ttsEngineLabel, setTtsEngineLabel] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);
  const speechStartMsRef = useRef<number>(0);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const timerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      speechRecRef.current?.stop();
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (timerRef.current) window.clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      void audioCtxRef.current?.close();
    };
  }, []);

  const stopRecording = () => {
    if (speechRecRef.current) {
      speechRecRef.current.stop();
      speechRecRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (timerRef.current) window.clearInterval(timerRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void audioCtxRef.current?.close();
    audioCtxRef.current = null;
    setRecording(false);
    setLevels(Array(20).fill(12));
  };

  const startRecording = async () => {
    setMicError(null);

    // On Android without LAN Companion Whisper, use native Android WebView offline SpeechRecognition
    if (isAndroid && !companionWhisperLive) {
      const SpeechRecCtor =
        typeof window !== "undefined"
          ? ((window as unknown as Record<string, unknown>).SpeechRecognition ??
              (window as unknown as Record<string, unknown>).webkitSpeechRecognition)
          : null;
      if (typeof SpeechRecCtor === "function") {
        try {
          const rec = new (SpeechRecCtor as new () => {
            lang: string;
            continuous: boolean;
            interimResults: boolean;
            onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
            onerror: ((ev: { error?: string }) => void) | null;
            onend: (() => void) | null;
            start: () => void;
            stop: () => void;
          })();
          rec.lang = language === "auto" ? "en-US" : language;
          rec.continuous = true;
          rec.interimResults = false;
          speechStartMsRef.current = Date.now();
          let collected = "";
          rec.onresult = (ev) => {
            const parts: string[] = [];
            for (let i = 0; i < ev.results.length; i += 1) {
              const alt = ev.results[i]?.[0]?.transcript;
              if (alt) parts.push(alt.trim());
            }
            collected = parts.join(" ").trim();
          };
          rec.onerror = (ev) => {
            if (ev.error && ev.error !== "no-speech" && ev.error !== "aborted") {
              setMicError(`Android speech recognition error: ${ev.error}`);
            }
          };
          rec.onend = () => {
            speechRecRef.current = null;
            if (timerRef.current) window.clearInterval(timerRef.current);
            setRecording(false);
            setLevels(Array(20).fill(12));
            if (collected) {
              appendLocalTranscript({
                sourceName: `android-ptt-${new Date().toLocaleTimeString()}`,
                text: collected,
                language: language === "auto" ? null : language,
                engine: "android-offline-speech",
                elapsedMs: Math.max(100, Date.now() - speechStartMsRef.current),
              });
            }
          };
          speechRecRef.current = rec;
          setRecordSecs(0);
          setRecording(true);
          setLevels(Array.from({ length: 20 }, (_, i) => 28 + ((i * 19) % 45)));
          timerRef.current = window.setInterval(() => {
            setRecordSecs((s) => s + 1);
            setLevels(Array.from({ length: 20 }, () => 18 + Math.round(Math.random() * 64)));
          }, 400);
          rec.start();
          return;
        } catch (err) {
          setMicError(
            err instanceof Error
              ? err.message
              : "Android speech recognition could not start. Check microphone permission."
          );
          return;
        }
      }
      setMicError(
        "On-device Android WebView SpeechRecognition is unavailable on this ROM. Enable Desktop Companion Whisper in Settings to offload audio transcription over LAN."
      );
      return;
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setMicError("Microphone capture is unavailable in this environment.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const preferredMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (evt) => {
        if (evt.data.size > 0) chunksRef.current.push(evt.data);
      };
      recorder.onstop = async () => {
        const mime = recorder.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: mime });
        if (blob.size < 256) return;
        try {
          const dataUrl = await readFileAsDataUrl(blob);
          const ext = mime.includes("ogg") ? "ogg" : mime.includes("mp4") ? "m4a" : "webm";
          await transcribeAudioBlob({
            audioBase64: dataUrl,
            mimeType: mime.split(";")[0],
            filename: `ptt-${Date.now()}.${ext}`,
            language,
          });
        } catch (err) {
          setMicError(err instanceof Error ? err.message : String(err));
        }
      };

      // Live Web Audio waveform visualization
      try {
        const AudioCtx = window.AudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          src.connect(analyser);
          const freqData = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            analyser.getByteFrequencyData(freqData);
            const bars = Array.from({ length: 20 }, (_, i) => {
              const val = freqData[i % freqData.length] ?? 0;
              return Math.max(10, Math.round((val / 255) * 100));
            });
            setLevels(bars);
            rafRef.current = requestAnimationFrame(tick);
          };
          tick();
        }
      } catch {
        // Waveform visualization is optional
      }

      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecordSecs(0);
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        setRecordSecs((s) => s + 1);
      }, 1000);
    } catch (err) {
      setMicError(
        err instanceof Error
          ? err.message
          : "Microphone access denied. Check OS microphone permissions for Scylla."
      );
    }
  };

  const handleAudioFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setMicError(null);
    const file = files[0];
    try {
      const dataUrl = await readFileAsDataUrl(file);
      await transcribeAudioBlob({
        audioBase64: dataUrl,
        mimeType: file.type || "audio/wav",
        filename: file.name,
        language,
      });
    } catch (err) {
      setMicError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSpeakTts = async () => {
    if (!ttsText.trim()) return;
    setTtsSpeaking(true);
    setTtsAudioUrl(null);
    const res = await speakLocalText({
      text: ttsText,
      voice: ttsVoice.trim() || undefined,
      rate: ttsRate,
    });
    if (res?.audioDataUrl) {
      setTtsAudioUrl(res.audioDataUrl);
      setTtsEngineLabel(res.engine);
      setTtsSpeaking(false);
      setTimeout(() => {
        void audioElRef.current?.play().catch(() => {});
      }, 50);
      return;
    }

    // Instant zero-setup browser Web Speech API fallback
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(ttsText);
      utter.rate = ttsRate;
      if (ttsVoice.trim()) {
        const match = window.speechSynthesis
          .getVoices()
          .find((v) => v.name.toLowerCase().includes(ttsVoice.trim().toLowerCase()));
        if (match) utter.voice = match;
      }
      utter.onend = () => setTtsSpeaking(false);
      utter.onerror = () => setTtsSpeaking(false);
      setTtsEngineLabel("browser-speech (local OS voices)");
      window.speechSynthesis.speak(utter);
    } else {
      setTtsSpeaking(false);
    }
  };

  const handleStopTts = () => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setTtsSpeaking(false);
  };

  const handleCopy = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  };

  const formatDuration = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  return (
    <div className="h-full overflow-y-auto p-4 md:p-6 scylla-safe-bottom">
      <div className="max-w-4xl mx-auto space-y-5 md:space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-lg font-semibold tracking-tight">Local Voice &amp; Audio Studio</h1>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#2A89A0]/20 text-[#2A89A0] border border-[#2A89A0]/40">
                100% Offline STT + TTS
              </span>
            </div>
            <p className="text-xs mt-1" style={{ color: "var(--scylla-muted)" }}>
              {isAndroid
                ? "On-device Android offline speech dictation & native TTS playback, with optional Desktop Companion Whisper offload over local Wi-Fi."
                : "Push-to-talk dictation & audio file transcription via Scylla's local Whisper sidecar plus offline native/local TTS voice playback."}
            </p>
          </div>
        </div>

        {/* Voice Engine / Whisper Sidecar Control Strip */}
        {isAndroid ? (
          <section
            className="rounded-2xl border p-4 space-y-2"
            style={{
              backgroundColor: "var(--scylla-surface)",
              borderColor: "var(--scylla-border)",
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {companionWhisperLive ? (
                  <Wifi className="w-4 h-4 text-emerald-400" />
                ) : (
                  <Smartphone className="w-4 h-4 text-[#A688F3]" />
                )}
                <span className="text-xs font-semibold">
                  {companionWhisperLive
                    ? "Desktop Companion Whisper Offload"
                    : "Android Native Offline Voice Engine"}
                </span>
              </div>
              <span
                className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${
                  companionWhisperLive
                    ? "bg-emerald-500/15 text-emerald-400"
                    : "bg-[#2A89A0]/20 text-[#2A89A0]"
                }`}
              >
                {companionWhisperLive
                  ? `LAN Whisper · ${companionRemote?.desktopOs ?? "Desktop"}`
                  : "100% On-Device"}
              </span>
            </div>
            <p className="text-[11px]" style={{ color: "var(--scylla-muted)" }}>
              {companionWhisperLive
                ? "Audio recordings and uploaded clips are transcribed securely by your paired Scylla Desktop Whisper sidecar over LAN."
                : "Push-to-talk uses Android's built-in offline speech recognition and native offline TTS voices. Pair Desktop Companion in Settings to transcribe audio files with Whisper."}
            </p>
          </section>
        ) : (
          <section
            className="rounded-2xl border p-4 space-y-3"
            style={{
              backgroundColor: "var(--scylla-surface)",
              borderColor: "var(--scylla-border)",
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <AudioLines className="w-4 h-4 text-[#A688F3]" />
                  <span className="text-xs font-semibold">Whisper Speech-to-Text Sidecar</span>
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${
                      whisperSidecar?.running
                        ? "bg-emerald-500/15 text-emerald-400"
                        : whisperSidecar?.installed
                          ? "bg-[#8162E8]/20 text-[#A688F3]"
                          : "bg-white/5 text-zinc-400"
                    }`}
                  >
                    {whisperSidecar?.running
                      ? `Running · ${whisperSidecar.active_model ?? "ready"}`
                      : whisperSidecar?.installed
                        ? "Installed · Standby"
                        : "Not Installed"}
                  </span>
                </div>
                <div className="text-[11px] font-mono" style={{ color: "var(--scylla-muted)" }}>
                  {whisperSidecar?.endpoint ?? "http://127.0.0.1:11441"} ·{" "}
                  {whisperSidecar?.recommended_backend ?? "whisper.cpp / faster-whisper"}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  className="bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                >
                  {WHISPER_MODELS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>

                {!whisperSidecar?.installed ? (
                  <button
                    onClick={() => void provisionSidecar("whisper_server")}
                    disabled={whisperBusy}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    style={{
                      backgroundColor: "var(--scylla-accent)",
                      color: "var(--scylla-accent-text)",
                    }}
                  >
                    {whisperBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    Auto-Install Whisper
                  </button>
                ) : whisperSidecar.running ? (
                  <button
                    onClick={() => void stopSidecar("whisper_server")}
                    disabled={whisperBusy}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer border border-rose-500/40 bg-rose-500/15 text-rose-300"
                  >
                    <Square className="w-3 h-3 fill-current" /> Stop Whisper
                  </button>
                ) : (
                  <button
                    onClick={() => void launchWhisperServer(selectedModel)}
                    disabled={whisperBusy}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer border border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  >
                    {whisperBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3 h-3" />
                    )}
                    Start Whisper
                  </button>
                )}
              </div>
            </div>

            {whisperBusy && whisperProg && (
              <div className="space-y-1">
                <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-[#8162E8] transition-all"
                    style={{ width: `${Math.round(whisperProg.percent ?? 25)}%` }}
                  />
                </div>
                <div className="text-[11px] font-mono text-[#A688F3]">{whisperProg.detail}</div>
              </div>
            )}
          </section>
        )}

        {(micError || audioError) && (
          <div className="text-xs font-mono text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3.5 py-2.5">
            {micError || audioError}
          </div>
        )}

        {/* Two-Column Studio Grid: Push-to-Talk / File STT + Local TTS */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Speech-to-Text Capture Card */}
          <section
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              void handleAudioFiles(e.dataTransfer.files);
            }}
            className="rounded-2xl border p-5 space-y-4 transition"
            style={{
              backgroundColor: "var(--scylla-surface)",
              borderColor: dragOver ? "#8162E8" : "var(--scylla-border)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Mic className="w-4 h-4 text-[#2A89A0]" />
                Push-to-Talk &amp; File Transcription
              </div>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="bg-black/30 border border-white/10 rounded-lg px-2 py-1 text-[11px] font-mono text-white"
              >
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Aurora Live Waveform Bar Visualizer */}
            <div
              className="h-24 rounded-xl border px-4 flex items-center justify-center gap-1.5"
              style={{
                backgroundColor: "var(--scylla-canvas)",
                borderColor: recording ? "#8162E8" : "var(--scylla-border)",
              }}
            >
              {levels.map((lvl, idx) => (
                <div
                  key={idx}
                  className="w-2 rounded-full transition-all duration-75"
                  style={{
                    height: `${Math.min(84, Math.max(10, lvl))}%`,
                    background:
                      idx < 7
                        ? "#2A89A0"
                        : idx < 13
                          ? "#544BC8"
                          : "#A688F3",
                    opacity: recording ? 0.95 : 0.35,
                  }}
                />
              ))}
            </div>

            <div className="flex items-center justify-between gap-2">
              {recording ? (
                <button
                  onClick={stopRecording}
                  className="flex-1 px-4 py-2.5 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30 transition"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Stop &amp; Transcribe ({formatDuration(recordSecs)})
                </button>
              ) : (
                <button
                  onClick={() => void startRecording()}
                  disabled={audioBusy}
                  className="flex-1 px-4 py-2.5 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer transition disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--scylla-accent)",
                    color: "var(--scylla-accent-text)",
                  }}
                >
                  {audioBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Mic className="w-3.5 h-3.5" />
                  )}
                  {audioBusy ? "Transcribing locally..." : "Record Microphone (Push-to-Talk)"}
                </button>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => {
                  void handleAudioFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={audioBusy || recording}
                className="px-3.5 py-2.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border cursor-pointer hover:bg-white/5 disabled:opacity-40"
                style={{ borderColor: "var(--scylla-border)" }}
              >
                <Upload className="w-3.5 h-3.5" />
                Audio File
              </button>
            </div>

            <div className="text-[11px] text-center" style={{ color: "var(--scylla-muted)" }}>
              Drag &amp; drop <code>.wav</code>, <code>.mp3</code>, <code>.m4a</code>,{" "}
              <code>.ogg</code>, or <code>.webm</code> files directly onto this card.
            </div>
          </section>

          {/* Local TTS Playback Card */}
          <section
            className="rounded-2xl border p-5 space-y-4"
            style={{
              backgroundColor: "var(--scylla-surface)",
              borderColor: "var(--scylla-border)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Volume2 className="w-4 h-4 text-[#A688F3]" />
                Local TTS Voice Playback
              </div>
              {ttsEngineLabel && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#8162E8]/20 text-[#A688F3]">
                  {ttsEngineLabel}
                </span>
              )}
            </div>

            <textarea
              rows={4}
              value={ttsText}
              onChange={(e) => setTtsText(e.target.value)}
              placeholder="Enter text to speak locally using Kokoro/Piper HTTP (127.0.0.1:8880) or native OS offline voices..."
              className="w-full rounded-xl border p-3 text-xs bg-black/30 outline-none resize-none"
              style={{ borderColor: "var(--scylla-border)" }}
            />

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-[10px] font-mono uppercase text-zinc-400">
                  Voice (Optional)
                </label>
                <input
                  value={ttsVoice}
                  onChange={(e) => setTtsVoice(e.target.value)}
                  placeholder="Auto (e.g. Samantha / af_bella)"
                  className="w-full bg-black/30 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-mono uppercase text-zinc-400">
                  Speed ({ttsRate.toFixed(1)}x)
                </label>
                <input
                  type="range"
                  min={0.7}
                  max={1.6}
                  step={0.1}
                  value={ttsRate}
                  onChange={(e) => setTtsRate(Number(e.target.value))}
                  className="w-full accent-[#8162E8] mt-1.5"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => void handleSpeakTts()}
                disabled={!ttsText.trim() || ttsSpeaking}
                className="flex-1 px-4 py-2 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer transition disabled:opacity-50"
                style={{
                  backgroundColor: "var(--scylla-accent)",
                  color: "var(--scylla-accent-text)",
                }}
              >
                {ttsSpeaking ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
                Speak Locally
              </button>
              <button
                onClick={handleStopTts}
                className="px-3.5 py-2 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border cursor-pointer hover:bg-white/5"
                style={{ borderColor: "var(--scylla-border)" }}
              >
                <Square className="w-3 h-3 fill-current" />
                Stop
              </button>
            </div>

            {ttsAudioUrl && (
              <div className="space-y-2 pt-1">
                <audio ref={audioElRef} controls src={ttsAudioUrl} className="w-full h-9" />
                <a
                  href={ttsAudioUrl}
                  download={`scylla-tts-${Date.now()}.wav`}
                  className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#2A89A0] hover:underline"
                >
                  <Download className="w-3 h-3" /> Download local WAV
                </a>
              </div>
            )}
          </section>
        </div>

        {/* Recent Local Transcripts */}
        <section
          className="rounded-2xl border p-5 space-y-3"
          style={{
            backgroundColor: "var(--scylla-surface)",
            borderColor: "var(--scylla-border)",
          }}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <FileAudio className="w-4 h-4 text-[#2A89A0]" />
              Recent Local Transcripts ({transcripts.length})
            </div>
          </div>

          {transcripts.length === 0 ? (
            <p className="text-xs py-4 text-center" style={{ color: "var(--scylla-muted)" }}>
              Record with Push-to-Talk or drop an audio file above to transcribe locally with
              Whisper.
            </p>
          ) : (
            <div className="space-y-2.5">
              {transcripts.map((tr) => (
                <div
                  key={tr.id}
                  className="rounded-xl p-3.5 border space-y-2"
                  style={{
                    backgroundColor: "var(--scylla-canvas)",
                    borderColor: "var(--scylla-border)",
                  }}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span style={{ color: "var(--scylla-muted)" }}>
                      {tr.sourceName} · {tr.engine} · {(tr.elapsedMs / 1000).toFixed(2)}s
                      {tr.language ? ` · ${tr.language}` : ""}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => handleCopy(tr.id, tr.text)}
                        className="px-2 py-0.5 rounded border border-white/10 hover:bg-white/5 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedId === tr.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-400" /> Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" /> Copy
                          </>
                        )}
                      </button>
                      <button
                        onClick={() => void sendTranscriptToChat(tr.text)}
                        className="px-2 py-0.5 rounded bg-[#8162E8]/20 text-[#A688F3] border border-[#8162E8]/40 hover:bg-[#8162E8]/30 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Send className="w-3 h-3" /> Send to Chat
                      </button>
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed whitespace-pre-wrap">{tr.text}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
