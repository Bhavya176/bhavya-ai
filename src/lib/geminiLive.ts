/**
 * Protocol helpers & PCM audio codecs for Google Gemini Live API (`BidiGenerateContent`).
 * Supports ephemeral token constrained WebSockets and direct BYOK fallback,
 * 16kHz Int16 PCM mic encoding, 24kHz Int16 PCM playback decoding, and live transcripts.
 */

export interface GeminiLiveModelDef {
  id: string;
  label: string;
  description: string;
  badge: string;
  tpm: string;
  isTranslate?: boolean;
  isThinking?: boolean;
}

export const GEMINI_LIVE_MODELS: GeminiLiveModelDef[] = [
  {
    id: "gemini-live-2.5-flash-native-audio",
    label: "Gemini 2.5 Flash Native Audio",
    description: "Highest free-tier TPM (1M TPM · Unlimited RPM/RPD), ultra-natural dialogue",
    badge: "1M TPM · Unlimited",
    tpm: "1M",
  },
  {
    id: "gemini-4-live",
    label: "Gemini 4 Live",
    description:
      "Next-gen real-time dialogue & fluid interruption handling (65K TPM · Unlimited RPD)",
    badge: "65K TPM · Live",
    tpm: "65K",
  },
  {
    id: "gemini-live-1",
    label: "Gemini Live 1",
    description:
      "Production real-time audio/video with configurable thinking & 70+ languages (5 RPM · 65K TPM · 20 RPD)",
    badge: "5 RPM · 20/d",
    tpm: "65K",
    isThinking: true,
  },
  {
    id: "gemini-3.8-live",
    label: "Gemini 3.8 Live",
    description: "Fast multimodal live audio conversation (65K TPM · Unlimited RPD)",
    badge: "65K TPM · Live",
    tpm: "65K",
  },
  {
    id: "gemini-3.8-live-extended-thinking",
    label: "Gemini 3.8 Live Thinking",
    description: "Extended background reasoning over live audio (65K TPM · Unlimited RPD)",
    badge: "Thinking · Live",
    tpm: "65K",
    isThinking: true,
  },
  {
    id: "gemini-3.1-flash-live-preview",
    label: "Gemini 3 Flash Live",
    description: "Low-latency Flash Live conversational audio (65K TPM · Unlimited RPD)",
    badge: "65K TPM · Live",
    tpm: "65K",
  },
  {
    id: "gemini-4-live-translate",
    label: "Gemini 4 Live Translate",
    description: "Real-time speech translation across 70+ languages (20K TPM · Unlimited RPD)",
    badge: "Translate · Live",
    tpm: "20K",
    isTranslate: true,
  },
  {
    id: "gemini-3.5-live-translate",
    label: "Gemini 3.5 Live Translate",
    description: "Simultaneous bilingual audio translation (20K TPM · Unlimited RPD)",
    badge: "Translate · Live",
    tpm: "20K",
    isTranslate: true,
  },
];

export const DEFAULT_GEMINI_LIVE_MODEL_ID = GEMINI_LIVE_MODELS[0].id;

export const GEMINI_LIVE_VOICES = [
  "Kore",
  "Aoede",
  "Zephyr",
  "Puck",
  "Charon",
  "Fenrir",
  "Leda",
  "Orus",
] as const;

export type GeminiLiveVoiceName = (typeof GEMINI_LIVE_VOICES)[number];

export function buildLiveWebSocketUrl(opts: {
  ephemeralToken?: string;
  apiVersion?: "v1beta" | "v1alpha";
  apiKey?: string;
}): string {
  const version = opts.apiVersion ?? "v1beta";
  if (opts.ephemeralToken) {
    return `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.${version}.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(opts.ephemeralToken)}`;
  }
  if (opts.apiKey) {
    return `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(opts.apiKey)}&alt=ws`;
  }
  throw new Error("Either ephemeralToken or apiKey is required for Gemini Live WebSocket.");
}

export function buildLiveSetupMessage(params: {
  modelId: string;
  voiceName?: string;
  systemInstruction?: string;
  enableTranscription?: boolean;
}): Record<string, unknown> {
  const cleanModel = params.modelId.replace(/^models\//, "");
  const voice = params.voiceName || "Kore";
  const setup: Record<string, unknown> = {
    model: `models/${cleanModel}`,
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: voice,
          },
        },
      },
    },
  };

  if (params.enableTranscription !== false) {
    setup.inputAudioTranscription = {};
    setup.outputAudioTranscription = {};
  }

  if (params.systemInstruction?.trim()) {
    setup.systemInstruction = {
      parts: [{ text: params.systemInstruction.trim() }],
    };
  }

  return { setup };
}

export function buildRealtimeAudioFrame(base64Pcm16k: string): Record<string, unknown> {
  return {
    realtimeInput: {
      audio: {
        mimeType: "audio/pcm;rate=16000",
        data: base64Pcm16k,
      },
    },
  };
}

export function buildClientTextTurn(text: string): Record<string, unknown> {
  return {
    clientContent: {
      turns: [
        {
          role: "user",
          parts: [{ text }],
        },
      ],
      turnComplete: true,
    },
  };
}

/**
 * Downsamples Float32 mono audio [-1, 1] from any hardware sampleRate (e.g. 48kHz)
 * into 16kHz signed 16-bit Little-Endian PCM suitable for Gemini Live API.
 */
export function downsampleFloat32ToInt16Pcm(
  samples: Float32Array,
  sourceRate: number,
  targetRate = 16_000,
): Int16Array {
  if (samples.length === 0) return new Int16Array(0);
  if (!Number.isFinite(sourceRate) || sourceRate <= targetRate) {
    const out = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const clamped = Math.max(-1, Math.min(1, samples[i]));
      out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    }
    return out;
  }

  const ratio = sourceRate / targetRate;
  const outLength = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Int16Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += samples[j];
      count++;
    }
    const avg = count > 0 ? sum / count : samples[Math.min(samples.length - 1, start)];
    const clamped = Math.max(-1, Math.min(1, avg));
    out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
  }
  return out;
}

export function encodeInt16PcmToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function decodeBase64PcmToFloat32(base64Data: string): Float32Array {
  const binary = atob(base64Data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const pcm16 = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  const float32 = new Float32Array(pcm16.length);
  for (let i = 0; i < pcm16.length; i++) {
    float32[i] = pcm16[i] / 32768.0;
  }
  return float32;
}

export interface ParsedLiveServerMessage {
  setupComplete: boolean;
  interrupted: boolean;
  turnComplete: boolean;
  audioChunksBase64: string[];
  inputTranscript?: string;
  outputTranscript?: string;
  modelText?: string;
  thoughtText?: string;
  errorMessage?: string;
}

interface RawLivePart {
  text?: string;
  thought?: boolean;
  inlineData?: {
    mimeType?: string;
    data?: string;
  };
}

export function parseLiveServerMessage(
  rawData: string | Record<string, unknown>,
): ParsedLiveServerMessage {
  const empty: ParsedLiveServerMessage = {
    setupComplete: false,
    interrupted: false,
    turnComplete: false,
    audioChunksBase64: [],
  };

  let msg: Record<string, unknown>;
  if (typeof rawData === "string") {
    try {
      const parsed = JSON.parse(rawData);
      if (!parsed || typeof parsed !== "object") return empty;
      msg = parsed as Record<string, unknown>;
    } catch {
      return empty;
    }
  } else if (rawData && typeof rawData === "object") {
    msg = rawData;
  } else {
    return empty;
  }

  if (msg.error && typeof msg.error === "object") {
    const errMsg = (msg.error as { message?: string }).message;
    return { ...empty, errorMessage: errMsg || "Gemini Live server error" };
  }

  const setupComplete = "setupComplete" in msg && msg.setupComplete !== undefined;
  const serverContent = msg.serverContent as
    | {
        interrupted?: boolean;
        turnComplete?: boolean;
        generationComplete?: boolean;
        inputTranscription?: { text?: string };
        outputTranscription?: { text?: string };
        modelTurn?: { parts?: RawLivePart[] };
      }
    | undefined;

  if (!serverContent || typeof serverContent !== "object") {
    return { ...empty, setupComplete };
  }

  const audioChunksBase64: string[] = [];
  const textParts: string[] = [];
  const thoughtParts: string[] = [];

  if (Array.isArray(serverContent.modelTurn?.parts)) {
    for (const part of serverContent.modelTurn.parts) {
      if (part?.inlineData?.data && part.inlineData.mimeType?.startsWith("audio/pcm")) {
        audioChunksBase64.push(part.inlineData.data);
      }
      if (typeof part?.text === "string" && part.text) {
        if (part.thought) {
          thoughtParts.push(part.text);
        } else {
          textParts.push(part.text);
        }
      }
    }
  }

  return {
    setupComplete,
    interrupted: Boolean(serverContent.interrupted),
    turnComplete: Boolean(serverContent.turnComplete),
    audioChunksBase64,
    inputTranscript:
      typeof serverContent.inputTranscription?.text === "string"
        ? serverContent.inputTranscription.text
        : undefined,
    outputTranscript:
      typeof serverContent.outputTranscription?.text === "string"
        ? serverContent.outputTranscription.text
        : undefined,
    modelText: textParts.length > 0 ? textParts.join("") : undefined,
    thoughtText: thoughtParts.length > 0 ? thoughtParts.join("") : undefined,
  };
}
