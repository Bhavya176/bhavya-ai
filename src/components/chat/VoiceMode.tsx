// Full voice conversation mode: full-screen interactive voice overlay.
// Real-time streaming sentence-by-sentence TTS (ultra-low latency),
// natural neural voice selection, multilingual support (Gujarati, Hindi, English),
// and real-time audio waveform visualization.

import { useEffect, useRef, useState, useCallback, useMemo, memo, lazy, Suspense } from "react";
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
  PanelRight,
  Maximize2,
  Eye,
  Code2,
  Radio,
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
import { useArtifactsStore } from "@/lib/artifactsStore";
import { buildHtmlSandboxHtml, buildReactSandboxHtml, withPreviewCsp } from "@/lib/artifactSandbox";
import { createVoiceCanvasFilter, type LiveVoiceCanvasArtifact } from "@/lib/voiceCanvasFilter";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { ModelSelector } from "./ModelSelector";
import type { ChatMessage } from "@/lib/types";
import {
  DEFAULT_GEMINI_LIVE_MODEL_ID,
  GEMINI_LIVE_MODELS,
  GEMINI_LIVE_VOICES,
  type GeminiLiveVoiceName,
} from "@/lib/geminiLive";
import { GeminiLiveAudioSession } from "@/lib/geminiLiveSession";

const MermaidRenderer = lazy(() =>
  import("./MermaidRenderer").then((m) => ({ default: m.MermaidRenderer })),
);

interface VoiceModeProps {
  modelId: string;
  conversationId: string;
  history: ChatMessage[];
  onExit: () => void;
  onModelChange?: (newModelId: string) => void;
}

const VoiceWaveform = memo(function VoiceWaveform({
  phase,
  micMuted,
}: {
  phase: "idle" | "listening" | "thinking" | "speaking";
  micMuted: boolean;
}) {
  const visualizerFrequencies = useAudioVisualizer(phase === "listening" && !micMuted, 13);
  const [pulsePhase, setPulsePhase] = useState(0);

  useEffect(() => {
    if (phase !== "speaking" && phase !== "thinking") return;
    const id = setInterval(() => {
      setPulsePhase((p) => (p + 1) % 360);
    }, 90);
    return () => clearInterval(id);
  }, [phase]);

  return (
    <div className="flex items-center justify-center gap-1.5 h-10 px-4">
      {visualizerFrequencies.map((freq, i) => {
        const heightPx =
          phase === "listening" && !micMuted
            ? Math.max(6, Math.round(freq * 36))
            : phase === "speaking"
              ? Math.max(8, Math.round((Math.sin(pulsePhase * 0.4 + i) * 0.5 + 0.5) * 32))
              : phase === "thinking"
                ? Math.max(4, Math.round((Math.sin(pulsePhase * 0.25 + i) * 0.4 + 0.4) * 16))
                : 4;

        return (
          <span
            key={i}
            className={cn(
              "w-1 rounded-full transition-all duration-100 ease-out",
              phase === "listening" && !micMuted && "bg-primary",
              phase === "speaking" && "bg-emerald-500 animate-bounce",
              phase === "thinking" && "bg-amber-500 animate-pulse",
              (phase === "idle" || (phase === "listening" && micMuted)) && "bg-muted-foreground/30",
            )}
            style={{
              height: `${heightPx}px`,
              animationDelay: `${i * 60}ms`,
            }}
          />
        );
      })}
    </div>
  );
});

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
  const appendToReasoning = useChatStore((s) => s.appendToReasoning);

  const [phase, setPhase] = useState<"idle" | "listening" | "thinking" | "speaking">("idle");
  const [transcript, setTranscript] = useState("");
  const [aiResponse, setAiResponse] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [splitCanvasOpen, setSplitCanvasOpen] = useState(false);
  const [liveArtifact, setLiveArtifact] = useState<LiveVoiceCanvasArtifact | null>(null);
  const [canvasTab, setCanvasTab] = useState<"preview" | "code">("preview");
  const [runPreviewArtifactId, setRunPreviewArtifactId] = useState<string | null>(null);

  // Voice Engine: Classic (STT + Chat + Browser TTS) vs. Gemini Live Native Audio (WebSocket PCM)
  const [voiceEngine, setVoiceEngine] = useState<"classic" | "gemini-live">(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("bhavya:voice-engine") === "gemini-live"
        ? "gemini-live"
        : "classic";
    }
    return "classic";
  });
  const [liveModelId, setLiveModelId] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("bhavya:gemini-live-model") || DEFAULT_GEMINI_LIVE_MODEL_ID;
    }
    return DEFAULT_GEMINI_LIVE_MODEL_ID;
  });
  const [liveVoiceName, setLiveVoiceName] = useState<GeminiLiveVoiceName>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("bhavya:gemini-live-voice") as GeminiLiveVoiceName | null;
      if (saved && GEMINI_LIVE_VOICES.includes(saved)) return saved;
    }
    return "Kore";
  });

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
      const parsed = stored ? parseFloat(stored) : NaN;
      return Number.isFinite(parsed) && parsed >= 0.5 && parsed <= 2.5 ? parsed : 1.1;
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
  const speakerMutedRef = useRef(speakerMuted);
  speakerMutedRef.current = speakerMuted;
  const splitCanvasOpenRef = useRef(splitCanvasOpen);
  splitCanvasOpenRef.current = splitCanvasOpen;
  const liveSessionRef = useRef<GeminiLiveAudioSession | null>(null);
  const liveInputAccRef = useRef("");
  const liveOutputAccRef = useRef("");
  const liveAssistantIdRef = useRef<string | null>(null);
  const liveUserCommittedRef = useRef(false);
  const langRestartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveCanvasFilterRef = useRef<ReturnType<typeof createVoiceCanvasFilter> | null>(null);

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
      const canvasFilter = createVoiceCanvasFilter();

      // Bilingual voice prompt with optional Live Split Canvas support
      const langInstruction =
        voiceLang === "gu-IN"
          ? "The user is speaking Gujarati. Reply in natural, spoken Gujarati."
          : voiceLang === "hi-IN"
            ? "The user is speaking Hindi. Reply in natural, spoken Hindi."
            : "The user is speaking English. Reply in natural, spoken English.";

      const canvasInstruction = splitCanvasOpenRef.current
        ? "LIVE CANVAS ACTIVE: If the user asks for a diagram, flowchart, chart, wireframe, UI component, or interactive visualization, emit ONE fenced code block (```mermaid, ```tsx, ```jsx, ```html, or ```svg) AFTER 1 concise spoken sentence summarizing it. Keep spoken text strictly free of markdown syntax."
        : "If the user explicitly requests a diagram or visual app, you may emit ONE ```mermaid or ```jsx block and keep spoken prose concise outside the fence; otherwise NEVER use markdown formatting, bullet points, or code blocks.";

      const voiceSystemPrompt = [
        "You are Bhavya AI in a real-time conversational voice + live canvas session.",
        langInstruction,
        "VOICE RULES:",
        "- Keep spoken explanation short, warm, and natural (1 to 2 sentences max).",
        `- ${canvasInstruction}`,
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
          maxTokens: defaultMaxTokens > 0 ? Math.max(defaultMaxTokens, 2048) : 2048,
          apiKey: apiKeys[model.provider],
          signal: ctrl.signal,
          enableTools: true,
          approvalScope: conversationId,
          onReasoning: (chunk) => {
            appendToReasoning(conversationId, assistantId, chunk);
          },
          onDelta: (chunk) => {
            appendToMessage(conversationId, assistantId, chunk);
            const { spokenDelta, artifact } = canvasFilter.push(chunk);
            if (artifact) {
              setLiveArtifact(artifact);
              if (!splitCanvasOpenRef.current) setSplitCanvasOpen(true);
            }
            const spokenSoFar = canvasFilter.getSpokenText();
            setAiResponse(spokenSoFar);

            // Stream sentence-by-sentence TTS strictly on spoken prose (excluding code fences)
            if (spokenDelta && !speakerMutedRef.current) {
              feedChunk(spokenDelta);
            }
          },
        });

        abortRef.current = null;
        const flushed = canvasFilter.flush();
        if (flushed.artifact) {
          setLiveArtifact(flushed.artifact);
          if (!splitCanvasOpenRef.current) setSplitCanvasOpen(true);
        }
        const finalSpoken = canvasFilter.getSpokenText();
        setAiResponse(finalSpoken);
        if (flushed.spokenDelta && !speakerMutedRef.current) {
          feedChunk(flushed.spokenDelta);
        }

        if (!result.ok) {
          cancelTTS();
          setError(result.error || "Failed to generate response");
          setPhase("idle");
          return;
        }

        if (finalSpoken.trim() && !speakerMutedRef.current) {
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
      appendToReasoning,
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
      autoRestart: voiceEngine === "classic" && phase === "listening" && !micMuted,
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

  const activeLiveModelDef = useMemo(
    () => GEMINI_LIVE_MODELS.find((m) => m.id === liveModelId) ?? GEMINI_LIVE_MODELS[0],
    [liveModelId],
  );

  const stopLiveSession = useCallback(() => {
    if (liveSessionRef.current) {
      liveSessionRef.current.dispose();
      liveSessionRef.current = null;
    }
    liveInputAccRef.current = "";
    liveOutputAccRef.current = "";
    liveAssistantIdRef.current = null;
    liveUserCommittedRef.current = false;
    liveCanvasFilterRef.current = null;
    if (langRestartTimerRef.current) {
      clearTimeout(langRestartTimerRef.current);
      langRestartTimerRef.current = null;
    }
  }, []);

  const startLiveSession = useCallback(async () => {
    stopLiveSession();
    setError(null);
    setTranscript("");
    setAiResponse("");
    setMicMuted(false);
    setPhase("thinking");

    const langName =
      voiceLang === "gu-IN" ? "Gujarati" : voiceLang === "hi-IN" ? "Hindi" : "English";

    const liveSystemInstruction = activeLiveModelDef.isTranslate
      ? [
          `You are a real-time simultaneous voice interpreter in Bhavya AI.`,
          `Translate everything the user says smoothly into natural spoken ${langName}.`,
          `Speak only the translation immediately without extra preambles.`,
          defaultSystemPrompt || "",
        ]
          .filter(Boolean)
          .join("\n")
      : [
          `You are Bhavya AI in a natural, ultra-low-latency Gemini Live voice session.`,
          `Speak naturally in ${langName} unless the user switches languages.`,
          `Keep answers concise, warm, and conversational (1-3 sentences unless asked for detail).`,
          splitCanvasOpenRef.current
            ? "If asked for a diagram or code preview, give a short 1-sentence spoken intro and keep code concise."
            : "",
          defaultSystemPrompt || "",
        ]
          .filter(Boolean)
          .join("\n");

    const session = new GeminiLiveAudioSession({
      modelId: liveModelId,
      voiceName: liveVoiceName,
      systemInstruction: liveSystemInstruction,
      apiKey: apiKeys.gemini,
      callbacks: {
        onStatus: (status) => {
          if (status === "connecting") setPhase("thinking");
          else if (status === "listening") setPhase("listening");
          else if (status === "speaking") setPhase("speaking");
          else if (status === "closed") setPhase("idle");
        },
        onInputTranscript: (chunk) => {
          liveInputAccRef.current += chunk;
          setTranscript(liveInputAccRef.current);
        },
        onThought: (chunk) => {
          if (!liveUserCommittedRef.current && liveInputAccRef.current.trim()) {
            addMessage(conversationId, {
              id: newMessageId(),
              role: "user",
              content: liveInputAccRef.current.trim(),
              createdAt: Date.now(),
            });
            liveInputAccRef.current = "";
            liveUserCommittedRef.current = true;
          }
          if (!liveAssistantIdRef.current) {
            const assistantId = newMessageId();
            liveAssistantIdRef.current = assistantId;
            liveCanvasFilterRef.current = createVoiceCanvasFilter();
            addMessage(conversationId, {
              id: assistantId,
              role: "assistant",
              content: "",
              modelId: `gemini/${liveModelId}`,
              modelLabel: activeLiveModelDef.label,
              createdAt: Date.now(),
            });
          }
          appendToReasoning(conversationId, liveAssistantIdRef.current, chunk);
        },
        onOutputTranscript: (chunk) => {
          const userSpoken = liveInputAccRef.current.trim();
          if (userSpoken && !liveUserCommittedRef.current) {
            addMessage(conversationId, {
              id: newMessageId(),
              role: "user",
              content: userSpoken,
              createdAt: Date.now(),
            });
            liveInputAccRef.current = "";
            liveUserCommittedRef.current = true;
          }
          if (!liveAssistantIdRef.current) {
            const assistantId = newMessageId();
            liveAssistantIdRef.current = assistantId;
            liveCanvasFilterRef.current = createVoiceCanvasFilter();
            addMessage(conversationId, {
              id: assistantId,
              role: "assistant",
              content: "",
              modelId: `gemini/${liveModelId}`,
              modelLabel: activeLiveModelDef.label,
              createdAt: Date.now(),
            });
          }
          liveOutputAccRef.current += chunk;
          appendToMessage(conversationId, liveAssistantIdRef.current, chunk);
          if (liveCanvasFilterRef.current) {
            const { artifact } = liveCanvasFilterRef.current.push(chunk);
            if (artifact) {
              setLiveArtifact(artifact);
              if (!splitCanvasOpenRef.current) setSplitCanvasOpen(true);
            }
            setAiResponse(liveCanvasFilterRef.current.getSpokenText());
          } else {
            setAiResponse(liveOutputAccRef.current);
          }
        },
        onModelText: (chunk) => {
          if (!liveCanvasFilterRef.current) {
            liveCanvasFilterRef.current = createVoiceCanvasFilter();
          }
          const { artifact } = liveCanvasFilterRef.current.push(chunk);
          if (artifact) {
            setLiveArtifact(artifact);
            if (!splitCanvasOpenRef.current) setSplitCanvasOpen(true);
          }
        },
        onInterrupted: () => {
          liveInputAccRef.current = "";
          liveOutputAccRef.current = "";
          liveAssistantIdRef.current = null;
          liveUserCommittedRef.current = false;
          liveCanvasFilterRef.current = null;
          setAiResponse("");
        },
        onTurnComplete: () => {
          if (liveCanvasFilterRef.current) {
            const flushed = liveCanvasFilterRef.current.flush();
            if (flushed.artifact) {
              setLiveArtifact(flushed.artifact);
              if (!splitCanvasOpenRef.current) setSplitCanvasOpen(true);
            }
            setAiResponse(liveCanvasFilterRef.current.getSpokenText());
          }
          liveInputAccRef.current = "";
          liveOutputAccRef.current = "";
          liveAssistantIdRef.current = null;
          liveUserCommittedRef.current = false;
          liveCanvasFilterRef.current = null;
        },
        onError: (msg) => {
          setError(msg);
          setPhase("idle");
        },
      },
    });

    session.setSpeakerMuted(speakerMutedRef.current);
    liveSessionRef.current = session;
    try {
      await session.connect();
    } catch (err) {
      if (liveSessionRef.current === session) {
        stopLiveSession();
      }
      setError((err as Error).message || "Could not start Gemini Live Audio session");
      setPhase("idle");
    }
  }, [
    activeLiveModelDef,
    addMessage,
    apiKeys.gemini,
    appendToMessage,
    appendToReasoning,
    conversationId,
    defaultSystemPrompt,
    liveModelId,
    liveVoiceName,
    stopLiveSession,
    voiceLang,
  ]);

  // Connect / teardown Gemini Live session when switching engine/model/voice/language
  useEffect(() => {
    if (voiceEngine === "gemini-live") {
      stopSR();
      cancelTTS();
      abortRef.current?.abort();
      void startLiveSession();
      return () => {
        stopLiveSession();
      };
    }
    stopLiveSession();
  }, [
    voiceEngine,
    liveModelId,
    liveVoiceName,
    stopSR,
    cancelTTS,
    startLiveSession,
    stopLiveSession,
  ]);

  // Classic auto-listen when in idle state without active errors or mic mute
  useEffect(() => {
    if (voiceEngine === "classic" && phase === "idle" && srOk && !micMuted && !error) {
      setPhase("listening");
      setTranscript("");
      latestTranscriptRef.current = "";
      startSR(voiceLang);
    }
  }, [voiceEngine, phase, srOk, micMuted, error, startSR, voiceLang]);

  const handleInterruptOrToggle = () => {
    if (voiceEngine === "gemini-live") {
      const sess = liveSessionRef.current;
      if (!sess) {
        void startLiveSession();
        return;
      }
      if (phase === "speaking") {
        sess.stopPlayback();
        return;
      }
      if (phase === "listening" && !micMuted) {
        sess.setMicMuted(true);
        setMicMuted(true);
        setPhase("idle");
      } else {
        sess.setMicMuted(false);
        setMicMuted(false);
        setPhase("listening");
      }
      return;
    }

    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }

    if (phase === "speaking") {
      abortRef.current?.abort();
      cancelTTS();
      if (!micMuted) {
        setPhase("listening");
        setTranscript("");
        latestTranscriptRef.current = "";
        startSR(voiceLang);
      } else {
        setPhase("idle");
      }
    } else if (phase === "listening") {
      stopSR();
      setMicMuted(true);
      setPhase("idle");
    } else if (phase === "thinking") {
      abortRef.current?.abort();
      cancelTTS();
      setMicMuted(true);
      setPhase("idle");
    } else {
      setMicMuted(false);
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
    stopLiveSession();
    stopSR();
    cancelTTS();
    abortRef.current?.abort();
    onExit();
  }, [stopLiveSession, stopSR, cancelTTS, onExit]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      stopLiveSession();
      stopSR();
      cancelTTS();
      abortRef.current?.abort();
    };
  }, [stopLiveSession, stopSR, cancelTTS]);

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
    if (voiceEngine === "classic" && phase === "listening") {
      stopSR();
      setTranscript("");
      latestTranscriptRef.current = "";
      if (langRestartTimerRef.current) clearTimeout(langRestartTimerRef.current);
      langRestartTimerRef.current = setTimeout(() => {
        langRestartTimerRef.current = null;
        startSR(code);
      }, 150);
    }
  };

  const handleSwitchEngine = (next: "classic" | "gemini-live") => {
    setVoiceEngine(next);
    setError(null);
    setMicMuted(false);
    try {
      localStorage.setItem("bhavya:voice-engine", next);
    } catch {
      /* ignore */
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
      <div
        className={cn(
          "w-full flex items-center justify-between gap-3",
          splitCanvasOpen ? "max-w-6xl" : "max-w-xl",
        )}
      >
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <div className="flex items-center rounded-full border border-border/70 bg-card/60 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => handleSwitchEngine("classic")}
              className={cn(
                "rounded-full px-2.5 py-1 font-medium transition-all",
                voiceEngine === "classic"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Classic
            </button>
            <button
              type="button"
              onClick={() => handleSwitchEngine("gemini-live")}
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-all",
                voiceEngine === "gemini-live"
                  ? "bg-emerald-600 text-white shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
              title="Real-time Gemini Live Audio WebSocket (Unlimited RPD)"
            >
              <Radio className="h-3 w-3" />
              <span>Gemini Live</span>
            </button>
          </div>

          {voiceEngine === "classic" ? (
            <ModelSelector
              value={currentModelId}
              onChange={(newId) => {
                setCurrentModelId(newId);
                onModelChange?.(newId);
              }}
            />
          ) : (
            <select
              value={liveModelId}
              onChange={(e) => {
                const nextId = e.target.value;
                setLiveModelId(nextId);
                try {
                  localStorage.setItem("bhavya:gemini-live-model", nextId);
                } catch {
                  /* ignore */
                }
              }}
              aria-label="Gemini Live Model"
              className="max-w-[210px] rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-foreground focus:outline-none focus:ring-1 focus:ring-emerald-500"
            >
              {GEMINI_LIVE_MODELS.map((lm) => (
                <option key={lm.id} value={lm.id}>
                  {lm.label} ({lm.tpm} TPM)
                </option>
              ))}
            </select>
          )}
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
          {/* Split Live Canvas Toggle */}
          <Button
            size="sm"
            variant={splitCanvasOpen ? "default" : "ghost"}
            onClick={() => setSplitCanvasOpen((v) => !v)}
            className="h-8 gap-1.5 rounded-full px-2.5 text-xs"
            title="Toggle Live Split Canvas for spoken diagrams & UI widgets"
          >
            <PanelRight className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Live Canvas</span>
          </Button>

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
          {voiceEngine === "gemini-live" ? (
            <>
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold flex items-center gap-1.5">
                  <Radio className="h-3.5 w-3.5 text-emerald-500" /> Gemini Live Neural Voice
                </h4>
                <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                  {activeLiveModelDef.badge}
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground">{activeLiveModelDef.description}</p>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground font-medium">
                  Studio Voice Persona
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {GEMINI_LIVE_VOICES.map((vn) => (
                    <button
                      key={vn}
                      type="button"
                      onClick={() => {
                        setLiveVoiceName(vn);
                        try {
                          localStorage.setItem("bhavya:gemini-live-voice", vn);
                        } catch {
                          /* ignore */
                        }
                      }}
                      className={cn(
                        "rounded-lg border py-1 text-[11px] font-medium transition-all",
                        liveVoiceName === vn
                          ? "border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                          : "border-border bg-muted/40 text-muted-foreground hover:bg-muted",
                      )}
                    >
                      {vn}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <>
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
                <label className="text-[11px] text-muted-foreground font-medium">
                  Speech Speed
                </label>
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
            </>
          )}
        </div>
      )}

      {/* Center Interactive Orb + Optional Split Live Canvas */}
      <div
        className={cn(
          "my-auto w-full min-h-0 flex-1 items-center justify-center",
          splitCanvasOpen
            ? "grid max-w-6xl grid-cols-1 lg:grid-cols-12 gap-5 py-3"
            : "flex max-w-lg flex-col gap-6",
        )}
      >
        <div
          className={cn(
            "flex flex-col items-center justify-center gap-5 w-full",
            splitCanvasOpen && "lg:col-span-5",
          )}
        >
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
                {micMuted ? (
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

            <VoiceWaveform phase={phase} micMuted={micMuted} />
          </div>

          {/* Status Text with Language Indicator */}
          <div className="text-center space-y-1">
            <p className="text-base font-semibold text-foreground">
              {phase === "listening" &&
                (voiceEngine === "gemini-live" && activeLiveModelDef.isTranslate
                  ? `Live Translating → ${activeLangDef.nativeLabel}…`
                  : `Listening in ${activeLangDef.nativeLabel}…`)}
              {phase === "thinking" &&
                (voiceEngine === "gemini-live"
                  ? "Connecting to Gemini Live Audio…"
                  : "Thinking & generating response…")}
              {phase === "speaking" && "Speaking response… (tap orb to interrupt)"}
              {phase === "idle" &&
                (micMuted
                  ? "Microphone muted"
                  : voiceEngine === "gemini-live"
                    ? "Tap orb to connect Gemini Live"
                    : "Tap orb to speak")}
            </p>
            <p className="text-xs text-muted-foreground">
              {phase === "listening"
                ? voiceEngine === "gemini-live"
                  ? "Live bidirectional audio active — speak anytime, interrupt mid-sentence"
                  : "Pause speaking to send automatically"
                : phase === "speaking"
                  ? voiceEngine === "gemini-live"
                    ? "Just start speaking or tap orb to barge in"
                    : "Tap anywhere to interrupt and speak"
                  : splitCanvasOpen
                    ? "Try asking in Gujarati, Hindi, or English for a diagram or UI"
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

          {/* Live AI Response Bubble (Streams spoken prose cleanly) */}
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

        {/* Right Split Pane: Live Visual Canvas */}
        {splitCanvasOpen && (
          <div className="lg:col-span-7 flex h-[360px] lg:h-[520px] flex-col overflow-hidden rounded-2xl border border-border bg-card/80 shadow-xl backdrop-blur-md">
            <div className="flex items-center justify-between border-b border-border/70 bg-muted/30 px-3.5 py-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="h-3.5 w-3.5 text-primary shrink-0" />
                <span className="font-semibold truncate">
                  {liveArtifact ? liveArtifact.title : "Live Voice Canvas"}
                </span>
                {liveArtifact?.streaming && (
                  <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-medium text-primary">
                    Streaming…
                  </span>
                )}
              </div>

              {liveArtifact && (
                <div className="flex items-center gap-1.5">
                  <div className="flex rounded-md border border-border bg-background p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setCanvasTab("preview")}
                      className={cn(
                        "inline-flex items-center gap-1 rounded px-2 py-0.5",
                        canvasTab === "preview"
                          ? "bg-muted font-medium text-foreground"
                          : "text-muted-foreground",
                      )}
                    >
                      <Eye className="h-3 w-3" />
                      Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => setCanvasTab("code")}
                      className={cn(
                        "inline-flex items-center gap-1 rounded px-2 py-0.5",
                        canvasTab === "code"
                          ? "bg-muted font-medium text-foreground"
                          : "text-muted-foreground",
                      )}
                    >
                      <Code2 className="h-3 w-3" />
                      Code
                    </button>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 px-2 text-[11px]"
                    onClick={() => {
                      useArtifactsStore.getState().openArtifact({
                        title: liveArtifact.title,
                        language: liveArtifact.language,
                        type: liveArtifact.type,
                        content: liveArtifact.content,
                      });
                      handleExit();
                    }}
                    title="Open in full Artifacts Canvas"
                  >
                    <Maximize2 className="h-3 w-3" />
                    Expand
                  </Button>
                </div>
              )}
            </div>

            <div className="flex-1 min-h-0 overflow-auto p-3">
              {!liveArtifact ? (
                <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-3 text-muted-foreground">
                  <PanelRight className="h-8 w-8 text-primary/60" />
                  <div className="space-y-1 max-w-sm">
                    <p className="text-xs font-semibold text-foreground">
                      Speak a Diagram or UI in Gujarati, Hindi, or English
                    </p>
                    <p className="text-[11px] leading-relaxed">
                      Diagrams, flowcharts, and React/HTML mockups will render silently here while
                      Bhavya AI talks you through them.
                    </p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-1.5 pt-1">
                    {[
                      "Draw an authentication sequence diagram",
                      "Create a clean GST calculator UI",
                    ].map((sample) => (
                      <Button
                        key={sample}
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px]"
                        onClick={() => {
                          if (voiceEngine === "gemini-live" && liveSessionRef.current) {
                            liveSessionRef.current.sendTextTurn(sample);
                          } else {
                            void handleSendPrompt(sample);
                          }
                        }}
                      >
                        {sample}
                      </Button>
                    ))}
                  </div>
                </div>
              ) : canvasTab === "code" ? (
                <pre className="h-full overflow-auto rounded-lg bg-zinc-950 p-3 font-mono text-xs text-zinc-100 whitespace-pre-wrap">
                  {liveArtifact.content}
                </pre>
              ) : liveArtifact.type === "mermaid" ? (
                <ErrorBoundary fallbackTitle="Diagram Preview">
                  <Suspense
                    fallback={
                      <div className="p-6 text-center text-xs text-muted-foreground">
                        Loading Mermaid diagram…
                      </div>
                    }
                  >
                    <MermaidRenderer chart={liveArtifact.content} />
                  </Suspense>
                </ErrorBoundary>
              ) : liveArtifact.type === "svg" ? (
                // SVGs never need script: render with an empty sandbox.
                <iframe
                  srcDoc={withPreviewCsp(
                    `<!doctype html><html><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:transparent">${liveArtifact.content}</body></html>`,
                  )}
                  sandbox=""
                  title="Live Voice Canvas SVG Preview"
                  className="h-full w-full rounded-xl border border-border bg-white dark:bg-zinc-950"
                />
              ) : liveArtifact.type === "react" || liveArtifact.type === "html" ? (
                runPreviewArtifactId === liveArtifact.id && !liveArtifact.streaming ? (
                  <iframe
                    srcDoc={
                      liveArtifact.type === "react"
                        ? buildReactSandboxHtml(liveArtifact.content)
                        : buildHtmlSandboxHtml(liveArtifact.content)
                    }
                    sandbox="allow-scripts"
                    title="Live Voice Canvas Preview"
                    className="h-full w-full rounded-xl border border-border bg-white dark:bg-zinc-950"
                  />
                ) : (
                  // Security: model-generated scripts are click-to-run, never automatic.
                  <div className="flex h-full w-full flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                    <p>
                      {liveArtifact.streaming
                        ? "Generating preview…"
                        : "This preview runs code generated by the AI in a sandbox."}
                    </p>
                    {!liveArtifact.streaming && (
                      <Button size="sm" onClick={() => setRunPreviewArtifactId(liveArtifact.id)}>
                        Run preview
                      </Button>
                    )}
                  </div>
                )
              ) : (
                <pre className="h-full overflow-auto rounded-lg bg-zinc-950 p-3 font-mono text-xs text-zinc-100 whitespace-pre-wrap">
                  {liveArtifact.content}
                </pre>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="w-full max-w-sm flex items-center justify-center gap-3">
        <Button
          variant={speakerMuted ? "default" : "outline"}
          size="lg"
          className="h-11 rounded-full px-4 gap-2 text-xs"
          onClick={() => {
            const next = !speakerMuted;
            if (voiceEngine === "gemini-live") {
              liveSessionRef.current?.setSpeakerMuted(next);
            } else if (next && phase === "speaking") {
              cancelTTS();
              setPhase("idle");
            }
            setSpeakerMuted(next);
          }}
        >
          {speakerMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          <span>{speakerMuted ? "Unmute AI" : "Mute AI"}</span>
        </Button>

        {voiceEngine === "classic" && transcript && phase === "listening" && (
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
          variant={phase === "listening" && !micMuted ? "secondary" : "outline"}
          className="h-11 rounded-full px-5 gap-2 text-xs"
          onClick={handleInterruptOrToggle}
        >
          {phase === "listening" && !micMuted ? (
            <>
              <MicOff className="h-4 w-4" />
              <span>Mute Mic</span>
            </>
          ) : (
            <>
              <Mic className="h-4 w-4" />
              <span>{micMuted ? "Unmute Mic" : "Start Speaking"}</span>
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
