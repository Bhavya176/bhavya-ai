import { supabase } from "@/integrations/supabase/client";
import {
  buildClientTextTurn,
  buildLiveSetupMessage,
  buildLiveWebSocketUrl,
  buildRealtimeAudioFrame,
  decodeBase64PcmToFloat32,
  downsampleFloat32ToInt16Pcm,
  encodeInt16PcmToBase64,
  parseLiveServerMessage,
} from "./geminiLive";

const PCM_CAPTURE_WORKLET_CODE = `
class BhavyaPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = new Float32Array(2048);
    this._offset = 0;
  }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input) return true;
    for (let i = 0; i < input.length; i++) {
      this._buffer[this._offset++] = input[i];
      if (this._offset >= this._buffer.length) {
        this.port.postMessage(this._buffer.slice());
        this._offset = 0;
      }
    }
    return true;
  }
}
registerProcessor("bhavya-pcm-capture", BhavyaPcmCaptureProcessor);
`;

export interface GeminiLiveSessionCallbacks {
  onStatus?: (status: "connecting" | "listening" | "speaking" | "closed") => void;
  onInputTranscript?: (textChunk: string) => void;
  onOutputTranscript?: (textChunk: string) => void;
  onModelText?: (textChunk: string) => void;
  onThought?: (textChunk: string) => void;
  onInterrupted?: () => void;
  onTurnComplete?: () => void;
  onError?: (message: string) => void;
}

export interface StartGeminiLiveSessionOptions {
  modelId: string;
  voiceName?: string;
  systemInstruction?: string;
  apiKey?: string;
  callbacks: GeminiLiveSessionCallbacks;
}

export class GeminiLiveAudioSession {
  private ws: WebSocket | null = null;
  private setupReady = false;
  private closed = false;
  private micMuted = false;
  private speakerMuted = false;

  private micStream: MediaStream | null = null;
  private captureCtx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private workletUrl: string | null = null;

  private playbackCtx: AudioContext | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextPlayTime = 0;

  private opts: StartGeminiLiveSessionOptions;
  private messageQueue: Promise<void> = Promise.resolve();

  constructor(opts: StartGeminiLiveSessionOptions) {
    this.opts = opts;
  }

  public async connect(): Promise<void> {
    if (this.closed) return;
    this.opts.callbacks.onStatus?.("connecting");

    const wsUrl = await this.resolveWebSocketUrl();
    if (this.closed) return;

    await this.initMicCapture();
    if (this.closed) return;

    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.onopen = () => {
      if (this.closed) {
        ws.close();
        return;
      }
      const setupFrame = buildLiveSetupMessage({
        modelId: this.opts.modelId,
        voiceName: this.opts.voiceName,
        systemInstruction: this.opts.systemInstruction,
        enableTranscription: true,
      });
      ws.send(JSON.stringify(setupFrame));
    };

    ws.onmessage = (event) => {
      this.messageQueue = this.messageQueue
        .then(async () => {
          if (this.closed) return;
          let rawText = "";
          if (typeof event.data === "string") {
            rawText = event.data;
          } else if (event.data instanceof Blob) {
            rawText = await event.data.text();
          } else {
            return;
          }
          if (this.closed) return;
          this.handleServerMessage(rawText);
        })
        .catch(() => {});
    };

    ws.onerror = () => {
      if (!this.closed) {
        this.opts.callbacks.onError?.(
          "Gemini Live WebSocket connection failed. Verify your Gemini API key & model access.",
        );
      }
    };

    ws.onclose = (ev) => {
      if (!this.closed) {
        if (ev.code !== 1000 && ev.reason) {
          this.opts.callbacks.onError?.(`Live session ended (${ev.code}): ${ev.reason}`);
        }
        this.dispose();
      }
    };
  }

  private handleServerMessage(rawText: string): void {
    const parsed = parseLiveServerMessage(rawText);
    if (parsed.errorMessage) {
      this.opts.callbacks.onError?.(parsed.errorMessage);
      return;
    }

    if (parsed.setupComplete && !this.setupReady) {
      this.setupReady = true;
      this.opts.callbacks.onStatus?.("listening");
    }

    if (parsed.interrupted) {
      this.stopPlayback();
      this.opts.callbacks.onInterrupted?.();
      if (!this.micMuted) {
        this.opts.callbacks.onStatus?.("listening");
      }
    }

    if (parsed.inputTranscript) {
      this.opts.callbacks.onInputTranscript?.(parsed.inputTranscript);
    }
    if (parsed.thoughtText) {
      this.opts.callbacks.onThought?.(parsed.thoughtText);
    }
    if (parsed.modelText) {
      this.opts.callbacks.onModelText?.(parsed.modelText);
    }
    if (parsed.outputTranscript) {
      this.opts.callbacks.onOutputTranscript?.(parsed.outputTranscript);
    }

    if (parsed.audioChunksBase64.length > 0 && !this.speakerMuted) {
      for (const chunk of parsed.audioChunksBase64) {
        this.enqueuePcm24k(chunk);
      }
    }

    if (parsed.turnComplete) {
      this.opts.callbacks.onTurnComplete?.();
      if (this.activeSources.size === 0 && !this.closed) {
        this.opts.callbacks.onStatus?.("listening");
      }
    }
  }

  private async resolveWebSocketUrl(): Promise<string> {
    const reqHeaders: Record<string, string> = { "Content-Type": "application/json" };
    if (this.opts.apiKey) {
      reqHeaders["x-user-api-key"] = this.opts.apiKey;
    } else {
      try {
        const { data } = await supabase.auth.getSession();
        const jwt = data.session?.access_token;
        if (jwt) reqHeaders["Authorization"] = `Bearer ${jwt}`;
      } catch {
        /* ignore */
      }
    }

    try {
      const resp = await fetch("/api/gemini-live-token", {
        method: "POST",
        headers: reqHeaders,
        body: JSON.stringify({ modelId: this.opts.modelId }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        token?: string;
        apiVersion?: "v1beta" | "v1alpha";
        error?: string;
      };
      if (resp.ok && json.ok && json.token) {
        return buildLiveWebSocketUrl({
          ephemeralToken: json.token,
          apiVersion: json.apiVersion ?? "v1beta",
        });
      }
      // Fall back to direct WebSocket only if caller explicitly provided a BYOK key
      if (this.opts.apiKey && resp.status !== 401 && resp.status !== 429) {
        return buildLiveWebSocketUrl({ apiKey: this.opts.apiKey });
      }
      const err = new Error(json.error || `Failed to start Live session (${resp.status})`);
      (err as Error & { noFallback?: boolean }).noFallback =
        resp.status === 401 || resp.status === 429;
      throw err;
    } catch (err) {
      if ((err as Error & { noFallback?: boolean })?.noFallback) {
        throw err;
      }
      if (this.opts.apiKey) {
        return buildLiveWebSocketUrl({ apiKey: this.opts.apiKey });
      }
      throw err instanceof Error ? err : new Error("Failed to connect Gemini Live");
    }
  }

  private async initMicCapture(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone capture is not supported in this browser.");
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    if (this.closed) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.micStream = stream;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    if (ctx.state === "suspended") await ctx.resume();
    this.captureCtx = ctx;

    const source = ctx.createMediaStreamSource(stream);
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;
    silentGain.connect(ctx.destination);

    const handleSamples = (floatSamples: Float32Array) => {
      if (this.closed || this.micMuted || !this.setupReady) return;
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const pcm = downsampleFloat32ToInt16Pcm(floatSamples, ctx.sampleRate, 16_000);
      if (pcm.length === 0) return;
      const b64 = encodeInt16PcmToBase64(pcm);
      this.ws.send(JSON.stringify(buildRealtimeAudioFrame(b64)));
    };

    try {
      if (ctx.audioWorklet) {
        const blob = new Blob([PCM_CAPTURE_WORKLET_CODE], { type: "application/javascript" });
        const url = URL.createObjectURL(blob);
        this.workletUrl = url;
        await ctx.audioWorklet.addModule(url);
        if (this.closed) return;
        const node = new AudioWorkletNode(ctx, "bhavya-pcm-capture");
        node.port.onmessage = (e) => {
          if (e.data instanceof Float32Array) handleSamples(e.data);
        };
        source.connect(node);
        node.connect(silentGain);
        this.workletNode = node;
        return;
      }
    } catch {
      /* fall through to ScriptProcessorNode fallback */
    }

    const processor = ctx.createScriptProcessor(2048, 1, 1);
    processor.onaudioprocess = (ev) => {
      const ch0 = ev.inputBuffer.getChannelData(0);
      handleSamples(ch0);
    };
    source.connect(processor);
    processor.connect(silentGain);
    this.scriptNode = processor;
  }

  private enqueuePcm24k(base64Chunk: string): void {
    const float32 = decodeBase64PcmToFloat32(base64Chunk);
    if (float32.length === 0) return;

    if (!this.playbackCtx || this.playbackCtx.state === "closed") {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.playbackCtx = new AudioCtx();
      this.nextPlayTime = 0;
    }
    const ctx = this.playbackCtx;
    if (ctx.state === "suspended") {
      void ctx.resume();
    }

    const audioBuffer = ctx.createBuffer(1, float32.length, 24_000);
    audioBuffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    if (this.nextPlayTime < now) {
      this.nextPlayTime = now;
    }
    source.start(this.nextPlayTime);
    this.nextPlayTime += audioBuffer.duration;

    this.activeSources.add(source);
    this.opts.callbacks.onStatus?.("speaking");

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && !this.closed && this.setupReady) {
        this.opts.callbacks.onStatus?.("listening");
      }
    };
  }

  public setMicMuted(muted: boolean): void {
    this.micMuted = muted;
  }

  public setSpeakerMuted(muted: boolean): void {
    this.speakerMuted = muted;
    if (muted) this.stopPlayback();
  }

  public stopPlayback(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        /* ignore already stopped */
      }
    }
    this.activeSources.clear();
    this.nextPlayTime = 0;
    if (!this.closed && this.setupReady) {
      this.opts.callbacks.onStatus?.("listening");
    }
  }

  public sendTextTurn(text: string): void {
    const trimmed = text.trim();
    if (!trimmed || !this.ws || this.ws.readyState !== WebSocket.OPEN || !this.setupReady) return;
    this.stopPlayback();
    this.ws.send(JSON.stringify(buildClientTextTurn(trimmed)));
  }

  public dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.stopPlayback();

    try {
      this.ws?.close(1000, "Session closed");
    } catch {
      /* ignore */
    }
    this.ws = null;

    if (this.workletNode) {
      try {
        this.workletNode.disconnect();
      } catch {
        /* ignore */
      }
      this.workletNode = null;
    }
    if (this.scriptNode) {
      try {
        this.scriptNode.disconnect();
      } catch {
        /* ignore */
      }
      this.scriptNode = null;
    }
    if (this.workletUrl) {
      URL.revokeObjectURL(this.workletUrl);
      this.workletUrl = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    if (this.captureCtx) {
      this.captureCtx.close().catch(() => {});
      this.captureCtx = null;
    }
    if (this.playbackCtx) {
      this.playbackCtx.close().catch(() => {});
      this.playbackCtx = null;
    }
    this.opts.callbacks.onStatus?.("closed");
  }
}
