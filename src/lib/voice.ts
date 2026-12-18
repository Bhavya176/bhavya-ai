// Web Speech API & Web Audio API hooks with resilient lifecycle management,
// audio visualizer, auto-reconnection, natural voice ranking, streaming sentence-level TTS,
// and Gujarati/Hindi/English multilingual support. SSR-safe.

import { useCallback, useEffect, useRef, useState } from "react";

export interface VoiceLanguage {
  code: string;
  label: string;
  nativeLabel: string;
  flag: string;
}

export const SUPPORTED_VOICE_LANGUAGES: VoiceLanguage[] = [
  { code: "en-US", label: "English (US)", nativeLabel: "English (US)", flag: "🇺🇸" },
  { code: "en-IN", label: "English (India)", nativeLabel: "English (India)", flag: "🇮🇳" },
  { code: "gu-IN", label: "Gujarati", nativeLabel: "ગુજરાતી", flag: "🇮🇳" },
  { code: "hi-IN", label: "Hindi", nativeLabel: "हिन्दी", flag: "🇮🇳" },
];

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

export interface SpeechRecognitionOptions {
  lang?: string;
  continuous?: boolean;
  autoRestart?: boolean;
  onEnd?: () => void;
  onError?: (err: string) => void;
}

export function useSpeechRecognition(
  onText?: (text: string, isFinal: boolean) => void,
  options?: SpeechRecognitionOptions,
) {
  const [listening, setListening] = useState(false);
  const [supported, setSupported] = useState(false);
  const [transcript, setTranscript] = useState("");
  const recRef = useRef<SRInstance | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  const intentionalStopRef = useRef(false);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    setSupported(!!getSR());
    return () => {
      intentionalStopRef.current = true;
      if (restartTimerRef.current) {
        clearTimeout(restartTimerRef.current);
        restartTimerRef.current = null;
      }
      if (recRef.current) {
        try {
          recRef.current.abort();
        } catch {
          /* ignore */
        }
        recRef.current = null;
      }
    };
  }, []);

  const stop = useCallback(() => {
    intentionalStopRef.current = true;
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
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

  const start = useCallback((langOverride?: string) => {
    const SR = getSR();
    if (!SR) return;

    intentionalStopRef.current = false;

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
      const preferredLang =
        langOverride ||
        optionsRef.current?.lang ||
        (typeof navigator !== "undefined" ? navigator.language : "en-US") ||
        "en-US";
      r.lang = preferredLang;
      r.continuous = optionsRef.current?.continuous ?? true;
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
        const full = (final + interim).trim();
        if (full) {
          setTranscript(full);
          onTextRef.current?.(full, Boolean(final));
        }
      };

      r.onend = () => {
        recRef.current = null;
        // Auto-reconnect if continuous/conversational listening is active and stop was not intentional
        if (optionsRef.current?.autoRestart && !intentionalStopRef.current) {
          if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
          restartTimerRef.current = setTimeout(() => {
            restartTimerRef.current = null;
            if (!intentionalStopRef.current) {
              start(preferredLang);
            }
          }, 300);
        } else {
          setListening(false);
          optionsRef.current?.onEnd?.();
        }
      };

      r.onerror = (err) => {
        if (err.error === "no-speech" || err.error === "aborted") {
          return;
        }
        if (err.error === "not-allowed") {
          intentionalStopRef.current = true;
          setListening(false);
          recRef.current = null;
        }
        optionsRef.current?.onError?.(err.error || "Speech recognition error");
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

/** Scores a voice by naturalness and quality for a given target language */
export function scoreVoice(voice: SpeechSynthesisVoice, targetLang: string): number {
  const name = voice.name.toLowerCase();
  const lang = voice.lang.toLowerCase().replace(/_/g, "-");
  const target = targetLang.toLowerCase().replace(/_/g, "-");
  const baseTarget = target.split("-")[0];
  const baseLang = lang.split("-")[0];

  // Must match language family or be related Indian locale fallback
  if (
    baseLang !== baseTarget &&
    !(baseTarget === "gu" && (lang.includes("in") || baseLang === "hi"))
  ) {
    return -1000;
  }

  let score = 0;

  // Exact language match (e.g. en-US vs en-US)
  if (lang === target) score += 50;
  else if (lang.startsWith(baseTarget)) score += 25;

  // Penalize awful 1990s robotic novelty synthesizer voices
  const badNames = [
    "fred",
    "bad news",
    "organ",
    "whisper",
    "cellos",
    "bells",
    "zarvox",
    "trinoids",
    "boing",
    "deranged",
    "hysterical",
    "pipe",
    "junior",
    "ralph",
    "kathy",
    "vicki",
    "victoria",
    "agnes",
    "bruce",
    "albert",
    "wobble",
    "jester",
    "bahh",
    "good news",
    "bubbles",
    "sin-ji",
    "tink",
  ];
  if (badNames.some((b) => name.includes(b))) {
    return -800;
  }

  // Highly reward modern natural neural / enhanced voices
  if (name.includes("natural")) score += 80;
  if (name.includes("enhanced")) score += 70;
  if (name.includes("premium")) score += 65;
  if (name.includes("google")) score += 55;
  if (name.includes("siri")) score += 50;
  if (name.includes("neural")) score += 50;
  if (name.includes("online")) score += 40;
  if (name.includes("samantha")) score += 35;
  if (name.includes("ava")) score += 35;
  if (name.includes("karen")) score += 30;
  if (name.includes("daniel")) score += 30;
  if (name.includes("rishi")) score += 40; // Indian English
  if (name.includes("veena")) score += 40; // Indian English
  if (name.includes("lekha")) score += 45; // Hindi
  if (name.includes("shruti")) score += 45; // Gujarati / Indian
  if (name.includes("swara")) score += 45; // Indian natural

  if (voice.default) score += 5;

  return score;
}

export function getBestVoiceForLang(
  voices: SpeechSynthesisVoice[],
  targetLang: string,
): SpeechSynthesisVoice | null {
  if (!voices || voices.length === 0) return null;

  const scored = voices
    .map((v) => ({ voice: v, score: scoreVoice(v, targetLang) }))
    .filter((item) => item.score > -200)
    .sort((a, b) => b.score - a.score);

  if (scored.length > 0) return scored[0].voice;

  const baseTarget = targetLang.toLowerCase().split("-")[0];
  const fallback =
    voices.find((v) => v.lang.toLowerCase().replace(/_/g, "-").startsWith(baseTarget)) ||
    voices.find((v) => v.default) ||
    voices[0];
  return fallback || null;
}

export function getVoicesForLanguage(
  voices: SpeechSynthesisVoice[],
  targetLang: string,
): SpeechSynthesisVoice[] {
  return voices
    .map((v) => ({ voice: v, score: scoreVoice(v, targetLang) }))
    .filter((item) => item.score > -200)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.voice);
}

export function cleanTextForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, "Code block omitted.")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/#{1,6}\s+/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^[*-]\s+/gm, "")
    .replace(/^\d+\.\s+/gm, "")
    .replace(/>\s+/g, "")
    .replace(/\bhttps?:\/\/\S+/gi, "link")
    .trim();
}

export interface SpeakOptions {
  lang?: string;
  voice?: SpeechSynthesisVoice;
  rate?: number;
  pitch?: number;
  onEndCallback?: () => void;
}

export function useSpeechSynthesis() {
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const supported = typeof window !== "undefined" && "speechSynthesis" in window;
  const keepAliveRef = useRef<NodeJS.Timeout | null>(null);
  const speakGenRef = useRef(0);

  useEffect(() => {
    if (!supported) return;
    const updateVoices = () => {
      try {
        const v = window.speechSynthesis.getVoices();
        if (v && v.length > 0) setVoices(v);
      } catch {
        /* ignore */
      }
    };
    updateVoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", updateVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.("voiceschanged", updateVoices);
      if (keepAliveRef.current) {
        clearInterval(keepAliveRef.current);
        keepAliveRef.current = null;
      }
    };
  }, [supported]);

  const stop = useCallback(() => {
    speakGenRef.current++;
    if (keepAliveRef.current) {
      clearInterval(keepAliveRef.current);
      keepAliveRef.current = null;
    }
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
    (id: string, text: string, onEndOrOptions?: (() => void) | SpeakOptions) => {
      if (!supported) return;
      stop();

      const options: SpeakOptions =
        typeof onEndOrOptions === "function"
          ? { onEndCallback: onEndOrOptions }
          : onEndOrOptions || {};

      const cleanText = cleanTextForSpeech(text);
      if (!cleanText) {
        options.onEndCallback?.();
        return;
      }

      const u = new SpeechSynthesisUtterance(cleanText);
      u.rate = options.rate ?? 1.1; // Default slightly crisper natural pace
      u.pitch = options.pitch ?? 1.0;

      const targetLang =
        options.lang ||
        (typeof navigator !== "undefined" ? navigator.language : "en-US") ||
        "en-US";
      u.lang = targetLang;

      // Select best natural voice
      const currentVoices = voices.length > 0 ? voices : window.speechSynthesis.getVoices?.() || [];
      if (options.voice) {
        u.voice = options.voice;
      } else if (currentVoices.length > 0) {
        const best = getBestVoiceForLang(currentVoices, targetLang);
        if (best) u.voice = best;
      }

      const myGen = ++speakGenRef.current;
      u.onstart = () => {
        if (myGen !== speakGenRef.current) return;
        setSpeaking(true);
        setSpeakingId(id);

        // Keep-alive for Chrome 15-second utterance hang bug
        if (keepAliveRef.current) clearInterval(keepAliveRef.current);
        keepAliveRef.current = setInterval(() => {
          if (myGen !== speakGenRef.current) {
            if (keepAliveRef.current) {
              clearInterval(keepAliveRef.current);
              keepAliveRef.current = null;
            }
            return;
          }
          if (window.speechSynthesis.speaking) {
            window.speechSynthesis.pause();
            window.speechSynthesis.resume();
          } else if (keepAliveRef.current) {
            clearInterval(keepAliveRef.current);
            keepAliveRef.current = null;
          }
        }, 10000);
      };

      const handleDone = () => {
        if (myGen !== speakGenRef.current) return;
        if (keepAliveRef.current) {
          clearInterval(keepAliveRef.current);
          keepAliveRef.current = null;
        }
        setSpeakingId(null);
        setSpeaking(false);
        options.onEndCallback?.();
      };

      u.onend = handleDone;
      u.onerror = handleDone;

      try {
        window.speechSynthesis.speak(u);
      } catch {
        handleDone();
      }
    },
    [supported, stop, voices],
  );

  return { supported, speakingId, speaking, speak, stop, voices };
}

/** Splits text buffer into the next ready sentence, or null if still forming */
function extractNextSentence(buffer: string): { sentence: string; rest: string } | null {
  // Punctuation boundary: . ? ! । or newline
  const match = buffer.match(/([.?!।\n]+(?:\s+|$))/);
  if (match && match.index !== undefined) {
    const end = match.index + match[0].length;
    const sentence = buffer.slice(0, end).trim();
    const rest = buffer.slice(end);
    if (sentence.length > 0) {
      return { sentence, rest };
    }
  }

  // If buffer has grown very long (> 15 words) without punctuation, break on comma
  const words = buffer.split(/\s+/);
  if (words.length >= 15) {
    const commaIndex = buffer.indexOf(", ");
    if (commaIndex > 15) {
      const sentence = buffer.slice(0, commaIndex + 1).trim();
      const rest = buffer.slice(commaIndex + 1);
      return { sentence, rest };
    }
  }

  return null;
}

/** Streaming Sentence-by-Sentence TTS hook: speaks sentences in real-time as tokens arrive */
export function useStreamingSpeechSynthesis(options?: {
  lang?: string;
  voice?: SpeechSynthesisVoice;
  rate?: number;
  pitch?: number;
  onSentenceStart?: (sentence: string) => void;
  onAllDone?: () => void;
}) {
  const [speaking, setSpeaking] = useState(false);
  const queueRef = useRef<string[]>([]);
  const pendingBufferRef = useRef<string>("");
  const isPlayingRef = useRef<boolean>(false);
  const isFinishedRef = useRef<boolean>(false);
  const queueGenRef = useRef<number>(0);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const { speak: rawSpeak, stop: rawStop, voices } = useSpeechSynthesis();

  const playNext = useCallback(() => {
    const myGen = queueGenRef.current;
    if (queueRef.current.length === 0) {
      if (isFinishedRef.current) {
        isPlayingRef.current = false;
        setSpeaking(false);
        optionsRef.current?.onAllDone?.();
      } else {
        isPlayingRef.current = false;
        setSpeaking(false);
      }
      return;
    }

    const nextSentence = queueRef.current.shift()!;
    isPlayingRef.current = true;
    setSpeaking(true);
    optionsRef.current?.onSentenceStart?.(nextSentence);

    rawSpeak("stream-tts", nextSentence, {
      lang: optionsRef.current?.lang,
      voice: optionsRef.current?.voice,
      rate: optionsRef.current?.rate ?? 1.1,
      pitch: optionsRef.current?.pitch ?? 1.0,
      onEndCallback: () => {
        if (myGen !== queueGenRef.current) return;
        playNext();
      },
    });
  }, [rawSpeak]);

  const feedChunk = useCallback(
    (chunk: string) => {
      pendingBufferRef.current += chunk;

      let extracted = extractNextSentence(pendingBufferRef.current);
      while (extracted) {
        pendingBufferRef.current = extracted.rest;
        queueRef.current.push(extracted.sentence);
        extracted = extractNextSentence(pendingBufferRef.current);
      }

      if (!isPlayingRef.current && queueRef.current.length > 0) {
        playNext();
      }
    },
    [playNext],
  );

  const finish = useCallback(() => {
    isFinishedRef.current = true;
    const remaining = pendingBufferRef.current.trim();
    pendingBufferRef.current = "";
    if (remaining.length > 0) {
      queueRef.current.push(remaining);
    }
    if (!isPlayingRef.current) {
      playNext();
    }
  }, [playNext]);

  const cancel = useCallback(() => {
    queueGenRef.current++;
    isFinishedRef.current = false;
    queueRef.current = [];
    pendingBufferRef.current = "";
    isPlayingRef.current = false;
    setSpeaking(false);
    rawStop();
  }, [rawStop]);

  return {
    feedChunk,
    finish,
    cancel,
    speaking,
    voices,
  };
}

/** Real-time microphone audio visualizer hook using Web Audio API */
export function useAudioVisualizer(active: boolean, barCount: number = 11): number[] {
  const [frequencies, setFrequencies] = useState<number[]>(() => new Array(barCount).fill(0.2));
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animFrameRef = useRef<number | null>(null);

  useEffect(() => {
    if (!active) {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
      setFrequencies(new Array(barCount).fill(0.2));
      return;
    }

    let isMounted = true;

    async function init() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) return;
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!isMounted) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.75;
        analyserRef.current = analyser;

        const source = ctx.createMediaStreamSource(stream);
        source.connect(analyser);

        const dataArray = new Uint8Array(analyser.frequencyBinCount);

        const tick = () => {
          if (!isMounted) return;
          analyser.getByteFrequencyData(dataArray);
          const step = Math.max(1, Math.floor(dataArray.length / barCount));
          const bars: number[] = [];
          for (let i = 0; i < barCount; i++) {
            const val = dataArray[i * step] || 0;
            bars.push(Math.max(0.15, Math.min(1.0, val / 160)));
          }
          setFrequencies(bars);
          animFrameRef.current = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        // Fallback to simulated rhythm if mic stream is unavailable or blocked
      }
    }

    init();

    return () => {
      isMounted = false;
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, [active, barCount]);

  return frequencies;
}
