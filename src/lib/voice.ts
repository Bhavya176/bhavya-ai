// Lightweight Web Speech API hooks with robust deduplication and interim handling. SSR-safe.

import { useCallback, useEffect, useRef, useState } from "react";

interface SRInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SRResultEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: SRErrorEvent) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

interface SRResultEvent {
  results: ArrayLike<{ isFinal: boolean; [index: number]: { transcript: string } }>;
}

interface SRErrorEvent {
  error?: string;
}

interface SRConstructor {
  new (): SRInstance;
}

function getSR(): SRConstructor | null {
  if (typeof window === "undefined") return null;
  const speechWindow = window as typeof window & {
    SpeechRecognition?: SRConstructor;
    webkitSpeechRecognition?: SRConstructor;
  };
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
}

export function useSpeechRecognition(onText?: (text: string, isFinal: boolean) => void) {
  const [listening, setListening] = useState(false);
  const [supported, setSupported] = useState(false);
  const [transcript, setTranscript] = useState("");
  const recRef = useRef<SRInstance | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  useEffect(() => {
    setSupported(!!getSR());
  }, []);

  const stop = useCallback(() => {
    if (recRef.current) {
      try {
        recRef.current.stop();
      } catch {
        /* ignore */
      }
      recRef.current = null;
    }
    setListening(false);
  }, []);

  const start = useCallback(() => {
    const SR = getSR();
    if (!SR) return;

    // Abort existing instance if active
    if (recRef.current) {
      try {
        recRef.current.abort();
      } catch {
        /* ignore */
      }
    }

    try {
      const r: SRInstance = new SR();
      r.lang = navigator.language || "en-US";
      r.continuous = false;
      r.interimResults = true;

      r.onresult = (e) => {
        let interim = "";
        let final = "";
        for (let i = 0; i < e.results.length; ++i) {
          const res = e.results[i];
          if (res.isFinal) {
            final += res[0].transcript;
          } else {
            interim += res[0].transcript;
          }
        }
        const full = (final || interim).trim();
        if (full) {
          setTranscript(full);
          onTextRef.current?.(full, Boolean(final));
        }
      };

      r.onend = () => {
        setListening(false);
        recRef.current = null;
      };

      r.onerror = (err) => {
        // "no-speech" or "aborted" are normal events, suppress error
        setListening(false);
        recRef.current = null;
      };

      recRef.current = r;
      setTranscript("");
      r.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  }, []);

  const resetTranscript = useCallback(() => {
    setTranscript("");
  }, []);

  return { listening, supported, transcript, start, stop, resetTranscript };
}

export function useSpeechSynthesis() {
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const supported = typeof window !== "undefined" && "speechSynthesis" in window;

  const stop = useCallback(() => {
    if (!supported) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
    setSpeakingId(null);
    setSpeaking(false);
  }, [supported]);

  const speak = useCallback(
    (id: string, text: string, onEndCallback?: () => void) => {
      if (!supported) return;
      stop();

      // Clean markdown characters before speech so TTS doesn't say "asterisk asterisk"
      const cleanText = text
        .replace(/```[\s\S]*?```/g, "Code block omitted.")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/\*([^*]+)\*/g, "$1")
        .replace(/#{1,6}\s+/g, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/>\s+/g, "")
        .trim();

      if (!cleanText) return;

      const u = new SpeechSynthesisUtterance(cleanText);
      u.rate = 1.05;
      u.pitch = 1.0;
      u.onstart = () => {
        setSpeaking(true);
        setSpeakingId(id);
      };
      u.onend = () => {
        setSpeakingId(null);
        setSpeaking(false);
        onEndCallback?.();
      };
      u.onerror = () => {
        setSpeakingId(null);
        setSpeaking(false);
      };

      try {
        window.speechSynthesis.speak(u);
      } catch {
        setSpeaking(false);
      }
    },
    [supported, stop],
  );

  return { supported, speakingId, speaking, speak, stop };
}
