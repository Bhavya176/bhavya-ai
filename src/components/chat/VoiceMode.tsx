// Full voice conversation mode: full-screen interactive voice overlay.
// Listens → transcribes with debounce → executes AI with tools → speaks response via TTS → loops seamlessly.

import { useEffect, useRef, useState, useCallback } from "react";
import { X, Mic, MicOff, Send, Square, Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useSpeechRecognition, useSpeechSynthesis } from "@/lib/voice";
import { streamChat } from "@/lib/streamChat";
import { useResolveModel } from "@/lib/dynamicModels";
import { useSettingsStore } from "@/lib/settingsStore";
import { useChatStore, newMessageId } from "@/lib/chatStore";
import type { ChatMessage } from "@/lib/types";

interface VoiceModeProps {
  modelId: string;
  conversationId: string;
  history: ChatMessage[];
  onExit: () => void;
}

export function VoiceMode({ modelId, conversationId, history, onExit }: VoiceModeProps) {
  const resolveModel = useResolveModel();
  const model = resolveModel(modelId);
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

  const abortRef = useRef<AbortController | null>(null);
  const silenceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const latestTranscriptRef = useRef("");

  const { speak, stop: stopTTS } = useSpeechSynthesis();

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

      try {
        const result = await streamChat({
          provider: model.provider,
          modelId: model.modelId,
          messages: newHistory,
          systemPrompt: defaultSystemPrompt || undefined,
          temperature: defaultTemperature,
          maxTokens: defaultMaxTokens,
          apiKey: apiKeys[model.provider],
          signal: ctrl.signal,
          enableTools: true,
          onDelta: (chunk) => {
            fullText += chunk;
            appendToMessage(conversationId, assistantId, chunk);
            setAiResponse(fullText);
          },
        });

        abortRef.current = null;

        if (!result.ok) {
          setError(result.error || "Failed to generate response");
          setPhase("idle");
          return;
        }

        if (fullText.trim() && !muted) {
          setPhase("speaking");
          speak("voice-mode", fullText, () => {
            // When TTS completes, return to listening
            setPhase("idle");
          });
        } else {
          setPhase("idle");
        }
      } catch (err) {
        abortRef.current = null;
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
      speak,
    ],
  );

  const {
    listening,
    supported: srOk,
    start: startSR,
    stop: stopSR,
  } = useSpeechRecognition((text, isFinal) => {
    setTranscript(text);
    latestTranscriptRef.current = text;

    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
    }

    // Auto-send after brief silence or if final chunk
    const delayMs = isFinal ? 800 : 1400;
    silenceTimerRef.current = setTimeout(() => {
      if (latestTranscriptRef.current.trim()) {
        stopSR();
        const toSend = latestTranscriptRef.current;
        latestTranscriptRef.current = "";
        void handleSendPrompt(toSend);
      }
    }, delayMs);
  });

  // Auto-listen when in idle state
  useEffect(() => {
    if (phase === "idle" && srOk && !muted) {
      setPhase("listening");
      setTranscript("");
      latestTranscriptRef.current = "";
      startSR();
    }
  }, [phase, srOk, muted, startSR]);

  const handleInterruptOrToggle = () => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }

    if (phase === "speaking") {
      stopTTS();
      setPhase("listening");
      setTranscript("");
      latestTranscriptRef.current = "";
      startSR();
    } else if (phase === "listening") {
      stopSR();
      setPhase("idle");
    } else if (phase === "thinking") {
      abortRef.current?.abort();
      setPhase("idle");
    } else {
      setPhase("listening");
      setTranscript("");
      latestTranscriptRef.current = "";
      startSR();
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

  const handleExit = () => {
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
    stopSR();
    stopTTS();
    abortRef.current?.abort();
    onExit();
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-background/95 backdrop-blur-2xl px-4 py-8">
      {/* Top Header */}
      <div className="w-full max-w-xl flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse" />
          <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            Voice Mode · {model.label}
          </span>
        </div>
        <button
          onClick={handleExit}
          className="rounded-full p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
          title="Exit voice mode"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Center Interactive Orb & Waveform */}
      <div className="flex flex-1 flex-col items-center justify-center gap-6 w-full max-w-lg">
        <div className="relative flex flex-col items-center justify-center gap-5">
          <div
            onClick={handleInterruptOrToggle}
            className="relative flex h-36 w-36 items-center justify-center cursor-pointer group"
          >
            <div
              className={cn(
                "absolute inset-0 rounded-full transition-all duration-500",
                phase === "listening" && "animate-ping bg-primary/20",
                phase === "thinking" && "animate-pulse bg-primary/30",
                phase === "speaking" && "bg-primary/25 animate-pulse",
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
                      ? "bg-amber-500 text-white"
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
                <Mic className={cn("h-10 w-10", phase === "listening" && "animate-pulse")} />
              )}
            </div>
          </div>

          {/* Dynamic Audio Waveform Visualizer */}
          <div className="flex items-center justify-center gap-1 h-8 px-4">
            {[0.4, 0.8, 1.2, 0.6, 1.0, 0.5, 0.9, 0.7, 1.1, 0.4, 0.8].map((factor, i) => (
              <span
                key={i}
                className={cn(
                  "w-1 rounded-full bg-primary transition-all duration-150",
                  phase === "listening" && "animate-pulse",
                  phase === "speaking" && "bg-emerald-500 animate-bounce",
                  phase === "thinking" && "bg-amber-500 animate-pulse",
                  phase === "idle" && "h-1 bg-muted-foreground/30",
                )}
                style={{
                  height:
                    phase === "listening" || phase === "speaking"
                      ? `${Math.max(4, factor * 26)}px`
                      : phase === "thinking"
                        ? `${Math.max(3, factor * 14)}px`
                        : "4px",
                  animationDelay: `${i * 70}ms`,
                }}
              />
            ))}
          </div>
        </div>

        {/* Status Text */}
        <div className="text-center space-y-1">
          <p className="text-base font-medium">
            {phase === "listening" && "Listening to you…"}
            {phase === "thinking" && "AI is thinking & processing…"}
            {phase === "speaking" && "Speaking response… (tap orb to interrupt)"}
            {phase === "idle" && (muted ? "Microphone muted" : "Tap orb to speak")}
          </p>
          <p className="text-xs text-muted-foreground">
            {phase === "listening"
              ? "Pause speaking to send automatically"
              : phase === "speaking"
                ? "Tap anytime to speak"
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

        {/* Live AI Response Bubble */}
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
          className="h-12 rounded-full px-5 gap-2 text-xs"
          onClick={() => {
            if (!muted && phase === "speaking") stopTTS();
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
            className="h-12 rounded-full px-5 gap-2 text-xs bg-primary"
            onClick={handleManualSend}
          >
            <Send className="h-4 w-4" />
            <span>Send Now</span>
          </Button>
        )}

        <Button
          size="lg"
          variant={phase === "listening" ? "secondary" : "outline"}
          className="h-12 rounded-full px-5 gap-2 text-xs"
          onClick={handleInterruptOrToggle}
        >
          {phase === "listening" ? "Pause" : "Start Speaking"}
        </Button>
      </div>
    </div>
  );
}
