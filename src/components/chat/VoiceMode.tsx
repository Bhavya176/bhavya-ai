// Full voice conversation mode: full-screen interactive voice overlay.
// Real-time streaming sentence-by-sentence TTS (ultra-low latency),
// natural neural voice selection, multilingual support (Gujarati, Hindi, English),
// and real-time audio waveform visualization.

import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import {
  X,
  Mic,
  MicOff,
  Send,
  Square,
  Volume2,
  VolumeX,
  Globe,
  Settings2,
  Play,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  useSpeechRecognition,
  useAudioVisualizer,
  useStreamingSpeechSynthesis,
  useSpeechSynthesis,
  getVoicesForLanguage,
  SUPPORTED_VOICE_LANGUAGES,
} from "@/lib/voice";
import { streamChat } from "@/lib/streamChat";
import { useResolveModel } from "@/lib/dynamicModels";
import { useSettingsStore } from "@/lib/settingsStore";
import { useChatStore, newMessageId } from "@/lib/chatStore";
import { ModelSelector } from "./ModelSelector";
import type { ChatMessage } from "@/lib/types";

interface VoiceModeProps {
  modelId: string;
  conversationId: string;
  history: ChatMessage[];
  onExit: () => void;
  onModelChange?: (newModelId: string) => void;
}

export function VoiceMode({
  modelId,
  conversationId,
  history,
  onExit,
  onModelChange,
}: VoiceModeProps) {
  const [currentModelId, setCurrentModelId] = useState(modelId);
  const resolveModel = useResolveModel();
  const model = resolveModel(currentModelId);
  const apiKeys = useSettingsStore((s) => s.apiKeys);
  const defaultSystemPrompt = useSettingsStore((s) => s.defaultSystemPrompt);
  const defaultTemperature = useSettingsStore((s) => s.defaultTemperature);
  const defaultMaxTokens = useSettingsStore((s) => s.defaultMaxTokens);
  const addMessage = useChatStore((s) => s.addMessage);
  const appendToMessage = useChatStore((s) => s.appendToMessage);

  const [phase, setPhase] = useState<"idle" | "listening" | "thinking" | "speaking">("idle");
  const [transcript, setTranscript] = useState("");
  const [aiResponse, setAiResponse] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Voice Language & Preferences
  const [voiceLang, setVoiceLang] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("bhavya:voice-lang") || "en-US";
    }
    return "en-US";
  });

  const [speechRate, setSpeechRate] = useState<number>(() => {
    if (typeof window !== "undefined") {
      const stored = localStorage.getItem("bhavya:voice-rate");
      return stored ? parseFloat(stored) : 1.1;
    }
    return 1.1;
  });

  const [selectedVoiceName, setSelectedVoiceName] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("bhavya:voice-name") || "";
    }
    return "";
  });

  const abortRef = useRef<AbortController | null>(null);
  const silenceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const latestTranscriptRef = useRef("");

  const { voices, speak: testSpeak } = useSpeechSynthesis();

  // Filter available high-quality voices for current language
  const availableVoices = useMemo(() => {
    return getVoicesForLanguage(voices, voiceLang);
  }, [voices, voiceLang]);

  // Selected or best default voice object
  const activeVoice = useMemo(() => {
    if (selectedVoiceName) {
      const found = availableVoices.find((v) => v.name === selectedVoiceName);
      if (found) return found;
    }
    return availableVoices[0] || null;
  }, [availableVoices, selectedVoiceName]);

  // Streaming Sentence-by-Sentence TTS
  const {
    feedChunk,
    finish: finishTTS,
    cancel: cancelTTS,
  } = useStreamingSpeechSynthesis({
    lang: voiceLang,
    voice: activeVoice || undefined,
    rate: speechRate,
    onSentenceStart: () => {
      setPhase("speaking");
    },
    onAllDone: () => {
      setPhase("idle");
    },
  });

  const visualizerFrequencies = useAudioVisualizer(phase === "listening", 13);

  const handleSendPrompt = useCallback(
    async (textToSend: string) => {
      const trimmed = textToSend.trim();
      if (!trimmed) {
        setPhase("idle");
        return;
      }

      if (silenceTimerRef.current) {
        clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = null;
      }

      // Interrupt any current speech
      cancelTTS();

      setPhase("thinking");
      setAiResponse("");
      setError(null);

      const userMsg: ChatMessage = {
        id: newMessageId(),
        role: "user",
        content: trimmed,
        createdAt: Date.now(),
      };
      addMessage(conversationId, userMsg);
      const newHistory = [...history, userMsg];

      const assistantId = newMessageId();
      const assistantMsg: ChatMessage = {
        id: assistantId,
        role: "assistant",
        content: "",
        modelId: model.id,
        modelLabel: model.label,
        createdAt: Date.now(),
      };
      addMessage(conversationId, assistantMsg);

      const ctrl = new AbortController();
      abortRef.current = ctrl;
      let fullText = "";

      // Ultra-concise voice prompt for low-latency & natural spoken cadence
      const langInstruction =
        voiceLang === "gu-IN"
          ? "The user is speaking Gujarati. Reply in natural, spoken Gujarati."
          : voiceLang === "hi-IN"
            ? "The user is speaking Hindi. Reply in natural, spoken Hindi."
            : "The user is speaking English. Reply in natural, spoken English.";

      const voiceSystemPrompt = [
        "You are Bhavya AI in a real-time conversational voice call.",
        langInstruction,
        "VOICE RULES:",
        "- Keep your answer short, concise, and conversational (1 to 2 sentences max).",
        "- Be direct, warm, and natural. Do NOT output long paragraphs, disclaimers, or preambles.",
        "- NEVER use markdown formatting, asterisks, bullet points, headers, or code blocks. Speak purely in conversational sentences.",
        defaultSystemPrompt || "",
      ]
        .filter(Boolean)
        .join("\n");

      try {
        const result = await streamChat({
          provider: model.provider,
          modelId: model.modelId,
          messages: newHistory,
          systemPrompt: voiceSystemPrompt,
          temperature: defaultTemperature,
          maxTokens: defaultMaxTokens || 250, // Keep token length lean for voice speed
          apiKey: apiKeys[model.provider],
          signal: ctrl.signal,
          enableTools: true,
          onDelta: (chunk) => {
            fullText += chunk;
            appendToMessage(conversationId, assistantId, chunk);
            setAiResponse(fullText);

            // Stream sentence-by-sentence TTS in real time!
            if (!muted) {
              feedChunk(chunk);
            }
          },
        });

        abortRef.current = null;

        if (!result.ok) {
          cancelTTS();
          setError(result.error || "Failed to generate response");
          setPhase("idle");
          return;
        }

        if (fullText.trim() && !muted) {
          finishTTS();
        } else {
          setPhase("idle");
        }
      } catch (err) {
        abortRef.current = null;
        cancelTTS();
        if ((err as Error).name !== "AbortError") {
          setError((err as Error).message);
        }
        setPhase("idle");
      }
    },
    [
      conversationId,
      history,
      model,
      defaultSystemPrompt,
      defaultTemperature,
      defaultMaxTokens,
      apiKeys,
      addMessage,
      appendToMessage,
      muted,
      feedChunk,
      finishTTS,
      cancelTTS,
      voiceLang,
    ],
  );

  const {
    listening: isRecognitionListening,
    supported: srOk,
    start: startSR,
    stop: stopSR,
  } = useSpeechRecognition(
    (text, isFinal) => {
      setTranscript(text);
      latestTranscriptRef.current = text;

      if (silenceTimerRef.current) {
        clearTimeout(silenceTimerRef.current);
      }

      // Fast auto-send: 650ms on final speech punctuation, 1300ms on interim pause
      const delayMs = isFinal ? 650 : 1300;
      silenceTimerRef.current = setTimeout(() => {
        if (latestTranscriptRef.current.trim()) {
          stopSR();
          const toSend = latestTranscriptRef.current;
          latestTranscriptRef.current = "";
          void handleSendPrompt(toSend);
        }
      }, delayMs);
    },
    {
      lang: voiceLang,
      continuous: true,
      autoRestart: phase === "listening",
      onError: (err) => {
        if (err.toLowerCase().includes("not-allowed")) {
          setError(
            "Microphone permission denied. Please allow microphone access in your browser settings.",
          );
          setPhase("idle");
        }
      },
    },
  );

  // Auto-listen when in idle state without active errors
  useEffect(() => {
    if (phase === "idle" && srOk && !muted && !error) {
      setPhase("listening");
      setTranscript("");
      latestTranscriptRef.current = "";
      startSR(voiceLang);
    }
  }, [phase, srOk, muted, error, startSR, voiceLang]);

  const handleInterruptOrToggle = () => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }

    if (phase === "speaking") {
      abortRef.current?.abort();
      cancelTTS();
      setPhase("listening");
      setTranscript("");
      latestTranscriptRef.current = "";
      startSR(voiceLang);
    } else if (phase === "listening") {
      stopSR();
      setPhase("idle");
    } else if (phase === "thinking") {
      abortRef.current?.abort();
      cancelTTS();
      setPhase("idle");
    } else {
      setPhase("listening");
      setTranscript("");
      latestTranscriptRef.current = "";
      startSR(voiceLang);
    }
  };

  const handleManualSend = () => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    const text = (latestTranscriptRef.current || transcript).trim();
    if (text) {
      stopSR();
      latestTranscriptRef.current = "";
      void handleSendPrompt(text);
    }
  };

  const handleExit = useCallback(() => {
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
    stopSR();
    cancelTTS();
    abortRef.current?.abort();
    onExit();
  }, [stopSR, cancelTTS, onExit]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      stopSR();
      cancelTTS();
      abortRef.current?.abort();
    };
  }, [stopSR, cancelTTS]);

  // Handle ESC key to exit
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        handleExit();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleExit]);

  const handleSelectLang = (code: string) => {
    setVoiceLang(code);
    setSelectedVoiceName(""); // Reset custom voice to pick best for new language
    try {
      localStorage.setItem("bhavya:voice-lang", code);
      localStorage.removeItem("bhavya:voice-name");
    } catch {
      /* ignore */
    }
    if (phase === "listening") {
      stopSR();
      setTranscript("");
      latestTranscriptRef.current = "";
      setTimeout(() => {
        startSR(code);
      }, 150);
    }
  };

  const handleSelectVoice = (name: string) => {
    setSelectedVoiceName(name);
    try {
      localStorage.setItem("bhavya:voice-name", name);
    } catch {
      /* ignore */
    }
  };

  const handleSelectRate = (rate: number) => {
    setSpeechRate(rate);
    try {
      localStorage.setItem("bhavya:voice-rate", rate.toString());
    } catch {
      /* ignore */
    }
  };

  const handleTestVoice = () => {
    const sample =
      voiceLang === "gu-IN"
        ? "નમસ્તે! હું ભવ્ય એઆઇ છું, આજે હું તમારી શું મદદ કરી શકું?"
        : voiceLang === "hi-IN"
          ? "नमस्ते! मैं भव्या एआई हूँ, मैं आपकी क्या मदद कर सकता हूँ?"
          : "Hello! I am Bhavya AI, ready to assist you!";

    testSpeak("test", sample, {
      lang: voiceLang,
      voice: activeVoice || undefined,
      rate: speechRate,
    });
  };

  const activeLangDef =
    SUPPORTED_VOICE_LANGUAGES.find((l) => l.code === voiceLang) || SUPPORTED_VOICE_LANGUAGES[0];

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-background/95 backdrop-blur-2xl px-4 py-6 sm:py-8 animate-in fade-in duration-200">
      {/* Top Header: Model info, Language switcher & Exit */}
      <div className="w-full max-w-xl flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500 animate-pulse" />
          <ModelSelector
            value={currentModelId}
            onChange={(newId) => {
              setCurrentModelId(newId);
              onModelChange?.(newId);
            }}
          />
        </div>

        {/* Language Switcher Pills */}
        <div className="flex items-center gap-1 rounded-full border border-border/70 bg-card/60 p-1 backdrop-blur-md">
          <Globe className="h-3 w-3 text-muted-foreground ml-1 mr-0.5" />
          {SUPPORTED_VOICE_LANGUAGES.map((lang) => (
            <button
              key={lang.code}
              onClick={() => handleSelectLang(lang.code)}
              className={cn(
                "rounded-full px-2 py-0.5 text-[11px] font-medium transition-all",
                voiceLang === lang.code
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/50",
              )}
              title={`${lang.label} (${lang.nativeLabel})`}
            >
              <span className="mr-1">{lang.flag}</span>
              <span>{lang.nativeLabel.split(" ")[0]}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          {/* Voice Tuning Settings Button */}
          <button
            onClick={() => setSettingsOpen(!settingsOpen)}
            className={cn(
              "rounded-full p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors",
              settingsOpen && "bg-primary/10 text-primary",
            )}
            title="Voice & Speed Settings"
          >
            <Settings2 className="h-4 w-4" />
          </button>

          <button
            onClick={handleExit}
            className="rounded-full p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
            title="Exit voice mode (Esc)"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Voice Customization Settings Drawer */}
      {settingsOpen && (
        <div className="w-full max-w-md rounded-2xl border border-border bg-card/90 p-4 shadow-xl backdrop-blur-md animate-in slide-in-from-top-4 duration-200 space-y-3 z-10">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-primary" /> Voice Quality & Speed
            </h4>
            <Button
              size="sm"
              variant="ghost"
              onClick={handleTestVoice}
              className="h-7 text-[11px] gap-1 px-2.5"
            >
              <Play className="h-3 w-3" /> Test Voice
            </Button>
          </div>

          {/* Voice Dropdown */}
          <div className="space-y-1">
            <label className="text-[11px] text-muted-foreground font-medium">
              Speech Voice ({availableVoices.length} detected)
            </label>
            <select
              value={activeVoice?.name || ""}
              onChange={(e) => handleSelectVoice(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            >
              {availableVoices.length > 0 ? (
                availableVoices.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.name} {v.default ? "(System Default)" : ""}
                  </option>
                ))
              ) : (
                <option value="">Default Browser Voice</option>
              )}
            </select>
          </div>

          {/* Speed Pills */}
          <div className="space-y-1">
            <label className="text-[11px] text-muted-foreground font-medium">Speech Speed</label>
            <div className="flex items-center gap-1.5">
              {[
                { label: "Normal (1.0x)", val: 1.0 },
                { label: "Crisp (1.1x)", val: 1.1 },
                { label: "Fast (1.25x)", val: 1.25 },
              ].map((speed) => (
                <button
                  key={speed.val}
                  onClick={() => handleSelectRate(speed.val)}
                  className={cn(
                    "flex-1 rounded-lg border py-1 text-[11px] font-medium transition-all",
                    speechRate === speed.val
                      ? "border-primary bg-primary text-primary-foreground shadow-xs"
                      : "border-border bg-muted/40 text-muted-foreground hover:bg-muted",
                  )}
                >
                  {speed.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Center Interactive Orb & Real-time Waveform */}
      <div className="flex flex-1 flex-col items-center justify-center gap-6 w-full max-w-lg my-auto">
        <div className="relative flex flex-col items-center justify-center gap-5">
          <div
            onClick={handleInterruptOrToggle}
            className="relative flex h-36 w-36 items-center justify-center cursor-pointer group"
          >
            <div
              className={cn(
                "absolute inset-0 rounded-full transition-all duration-500",
                phase === "listening" && "animate-ping bg-primary/20",
                phase === "thinking" && "animate-pulse bg-amber-500/25",
                phase === "speaking" && "bg-emerald-500/25 animate-pulse",
                phase === "idle" && "bg-muted/50",
              )}
              style={{ animationDuration: phase === "listening" ? "1.5s" : "2s" }}
            />
            <div
              className={cn(
                "relative flex h-24 w-24 items-center justify-center rounded-full shadow-lg transition-all duration-300 group-hover:scale-105",
                phase === "listening"
                  ? "bg-primary text-primary-foreground scale-110 shadow-primary/30"
                  : phase === "speaking"
                    ? "bg-emerald-500 text-white shadow-emerald-500/30"
                    : phase === "thinking"
                      ? "bg-amber-500 text-white shadow-amber-500/30"
                      : "bg-muted text-muted-foreground",
              )}
            >
              {muted ? (
                <MicOff className="h-10 w-10" />
              ) : phase === "thinking" ? (
                <Square className="h-8 w-8 animate-spin fill-current" />
              ) : phase === "speaking" ? (
                <Volume2 className="h-10 w-10 animate-pulse" />
              ) : (
                <Mic className={cn("h-10 w-10", isRecognitionListening && "animate-pulse")} />
              )}
            </div>
          </div>

          {/* Dynamic Audio Waveform Visualizer (Real-time Web Audio API reacting to mic & TTS) */}
          <div className="flex items-center justify-center gap-1.5 h-10 px-4">
            {visualizerFrequencies.map((freq, i) => {
              const heightPx =
                phase === "listening"
                  ? Math.max(6, Math.round(freq * 36))
                  : phase === "speaking"
                    ? Math.max(8, Math.round((Math.sin(Date.now() / 200 + i) * 0.5 + 0.5) * 32))
                    : phase === "thinking"
                      ? Math.max(4, Math.round((Math.sin(Date.now() / 300 + i) * 0.4 + 0.4) * 16))
                      : 4;

              return (
                <span
                  key={i}
                  className={cn(
                    "w-1 rounded-full transition-all duration-100 ease-out",
                    phase === "listening" && "bg-primary",
                    phase === "speaking" && "bg-emerald-500 animate-bounce",
                    phase === "thinking" && "bg-amber-500 animate-pulse",
                    phase === "idle" && "bg-muted-foreground/30",
                  )}
                  style={{
                    height: `${heightPx}px`,
                    animationDelay: `${i * 60}ms`,
                  }}
                />
              );
            })}
          </div>
        </div>

        {/* Status Text with Language Indicator */}
        <div className="text-center space-y-1">
          <p className="text-base font-semibold text-foreground">
            {phase === "listening" && `Listening in ${activeLangDef.nativeLabel}…`}
            {phase === "thinking" && "Thinking & generating response…"}
            {phase === "speaking" && "Speaking response… (tap orb to interrupt)"}
            {phase === "idle" && (muted ? "Microphone muted" : "Tap orb to speak")}
          </p>
          <p className="text-xs text-muted-foreground">
            {phase === "listening"
              ? "Pause speaking to send automatically"
              : phase === "speaking"
                ? "Tap anywhere to interrupt and speak"
                : ""}
          </p>
        </div>

        {/* Live Spoken Transcript */}
        {transcript && (phase === "listening" || phase === "thinking") && (
          <div className="w-full rounded-2xl border border-border/80 bg-muted/30 px-4 py-3 text-center text-sm shadow-xs backdrop-blur-sm">
            <span className="text-muted-foreground font-medium">You: </span>
            <span className="text-foreground">{transcript}</span>
          </div>
        )}

        {/* Live AI Response Bubble (Streams sentences in real-time) */}
        {aiResponse && (phase === "thinking" || phase === "speaking") && (
          <div className="max-h-40 w-full overflow-y-auto rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3 text-left text-sm leading-relaxed shadow-xs">
            <span className="text-primary font-semibold block mb-1">Bhavya AI:</span>
            <span className="whitespace-pre-wrap text-foreground/90">{aiResponse}</span>
          </div>
        )}

        {/* Error message */}
        {error && (
          <div className="w-full rounded-xl bg-destructive/10 border border-destructive/30 px-4 py-2.5 text-center text-xs text-destructive">
            {error}
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="w-full max-w-sm flex items-center justify-center gap-3">
        <Button
          variant={muted ? "default" : "outline"}
          size="lg"
          className="h-11 rounded-full px-4 gap-2 text-xs"
          onClick={() => {
            if (!muted && phase === "speaking") cancelTTS();
            setMuted(!muted);
          }}
        >
          {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          <span>{muted ? "Unmute AI" : "Mute AI"}</span>
        </Button>

        {transcript && phase === "listening" && (
          <Button
            size="lg"
            variant="default"
            className="h-11 rounded-full px-5 gap-2 text-xs bg-primary"
            onClick={handleManualSend}
          >
            <Send className="h-4 w-4" />
            <span>Send Now</span>
          </Button>
        )}

        <Button
          size="lg"
          variant={phase === "listening" ? "secondary" : "outline"}
          className="h-11 rounded-full px-5 gap-2 text-xs"
          onClick={handleInterruptOrToggle}
        >
          {phase === "listening" ? "Pause" : "Start Speaking"}
        </Button>
      </div>
    </div>
  );
}
