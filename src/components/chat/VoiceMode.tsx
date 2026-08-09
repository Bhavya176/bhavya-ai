// Full voice conversation mode: a full-screen overlay that continuously
// listens → transcribes → sends to AI → speaks the response → listens again.
// Uses the Web Speech API (no extra deps, works in Chrome/Edge).

import { useEffect, useRef, useState, useCallback } from "react";
import { X, Mic, MicOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useSpeechRecognition, useSpeechSynthesis } from "@/lib/voice";
import { streamChat } from "@/lib/streamChat";
import { useResolveModel } from "@/lib/dynamicModels";
import { useSettingsStore } from "@/lib/settingsStore";
import { useChatStore, newMessageId } from "@/lib/chatStore";
import type { ChatMessage, MessageImage } from "@/lib/types";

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
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const { supported: srOk, start: startSR, stop: stopSR } = useSpeechRecognition((text) => {
    setTranscript(text);
    // Auto-send when speech recognition ends (onresult fires once, then onend)
    void sendToAI(text);
  });

  const { supported: ttsOk, speak, stop: stopTTS } = useSpeechSynthesis();

  const sendToAI = useCallback(async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) {
      setPhase("idle");
      return;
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

    const result = await streamChat({
      provider: model.provider,
      modelId: model.modelId,
      messages: newHistory,
      systemPrompt: defaultSystemPrompt || undefined,
      temperature: defaultTemperature,
      maxTokens: defaultMaxTokens,
      apiKey: apiKeys[model.provider],
      signal: ctrl.signal,
      onDelta: (chunk) => {
        fullText += chunk;
        appendToMessage(conversationId, assistantId, chunk);
        setAiResponse(fullText);
      },
    });

    abortRef.current = null;

    if (!result.ok) {
      setError(result.error || "Something went wrong");
      setPhase("idle");
      return;
    }

    // Speak the response
    if (fullText.trim() && !muted && ttsOk) {
      setPhase("speaking");
      speak("voice-mode", fullText);
    } else {
      setPhase("idle");
    }
  }, [model, conversationId, history, addMessage, appendToMessage, apiKeys, defaultSystemPrompt, defaultTemperature, defaultMaxTokens, muted, ttsOk, speak]);

  // When TTS finishes, go back to listening
  useEffect(() => {
    if (phase !== "speaking") return;
    const interval = setInterval(() => {
      if (typeof window !== "undefined" && !window.speechSynthesis.speaking) {
        clearInterval(interval);
        setPhase("idle");
      }
    }, 300);
    return () => clearInterval(interval);
  }, [phase]);

  // Auto-start listening when idle
  useEffect(() => {
    if (phase === "idle" && srOk && !muted) {
      setPhase("listening");
      setTranscript("");
      startSR();
    }
  }, [phase, srOk, muted, startSR]);

  const handleExit = () => {
    stopSR();
    stopTTS();
    abortRef.current?.abort();
    onExit();
  };

  const handleMicClick = () => {
    if (phase === "listening") {
      stopSR();
      setPhase("idle");
    } else if (phase === "speaking") {
      stopTTS();
      setPhase("idle");
    } else {
      setPhase("listening");
      setTranscript("");
      startSR();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-background/95 backdrop-blur-xl">
      <button
        onClick={handleExit}
        className="absolute right-4 top-4 rounded-full p-2 text-muted-foreground hover:bg-muted hover:text-foreground"
        title="Exit voice mode"
      >
        <X className="h-6 w-6" />
      </button>

      <div className="flex flex-1 flex-col items-center justify-center gap-8 px-6">
        {/* Pulsing orb */}
        <div className="relative flex h-40 w-40 items-center justify-center">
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
              "relative flex h-28 w-28 items-center justify-center rounded-full shadow-lg transition-all duration-300",
              phase === "listening" ? "bg-primary scale-110" : phase === "idle" ? "bg-muted" : "bg-primary/80",
            )}
          >
            {muted ? (
              <MicOff className="h-12 w-12 text-muted-foreground" />
            ) : (
              <Mic className={cn("h-12 w-12 text-primary-foreground", phase === "listening" && "animate-pulse")} />
            )}
          </div>
        </div>

        {/* Status label */}
        <div className="text-center">
          <p className="text-lg font-medium">
            {phase === "listening" && "Listening…"}
            {phase === "thinking" && "Thinking…"}
            {phase === "speaking" && "Speaking…"}
            {phase === "idle" && (muted ? "Mic muted" : "Tap to speak")}
          </p>
          {model && (
            <p className="mt-1 text-sm text-muted-foreground">{model.label}</p>
          )}
        </div>

        {/* Live transcript */}
        {transcript && phase !== "speaking" && (
          <div className="max-w-lg rounded-2xl bg-muted/50 px-4 py-3 text-center text-sm">
            <span className="text-muted-foreground">You: </span>
            <span>{transcript}</span>
          </div>
        )}

        {/* AI response */}
        {aiResponse && (phase === "thinking" || phase === "speaking") && (
          <div className="max-h-32 max-w-lg overflow-y-auto rounded-2xl bg-primary/10 px-4 py-3 text-center text-sm">
            <span className="text-primary/70">AI: </span>
            <span className="whitespace-pre-wrap">{aiResponse}</span>
          </div>
        )}

        {error && (
          <div className="max-w-md rounded-xl bg-destructive/10 px-4 py-3 text-center text-sm text-destructive">
            {error}
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="flex gap-3 pb-12">
        <Button
          variant={muted ? "default" : "outline"}
          size="lg"
          className="h-14 rounded-full px-6"
          onClick={() => setMuted((m) => !m)}
          title={muted ? "Unmute" : "Mute AI voice"}
        >
          {muted ? "Unmute AI" : "Mute AI"}
        </Button>
        <Button
          size="lg"
          variant={phase === "listening" ? "default" : "outline"}
          className="h-14 rounded-full px-6"
          onClick={handleMicClick}
        >
          {phase === "listening" ? "Stop" : "Tap to speak"}
        </Button>
      </div>
    </div>
  );
}
