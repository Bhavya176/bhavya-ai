import { describe, expect, it } from "vitest";
import {
  buildClientTextTurn,
  buildLiveSetupMessage,
  buildLiveWebSocketUrl,
  buildRealtimeAudioFrame,
  decodeBase64PcmToFloat32,
  downsampleFloat32ToInt16Pcm,
  encodeInt16PcmToBase64,
  GEMINI_LIVE_MODELS,
  parseLiveServerMessage,
} from "./geminiLive";

describe("geminiLive", () => {
  it("builds constrained ephemeral and direct WebSocket URLs and setup payload", () => {
    expect(
      buildLiveWebSocketUrl({ ephemeralToken: "auth_tokens/abc", apiVersion: "v1beta" }),
    ).toContain("BidiGenerateContentConstrained?access_token=auth_tokens%2Fabc");

    expect(buildLiveWebSocketUrl({ apiKey: "AIza-key" })).toContain(
      "BidiGenerateContent?key=AIza-key&alt=ws",
    );

    expect(GEMINI_LIVE_MODELS.some((m) => m.id === "gemini-live-1")).toBe(true);
    const live1Setup = buildLiveSetupMessage({ modelId: "gemini-live-1" });
    expect(live1Setup).toMatchObject({ setup: { model: "models/gemini-live-1" } });

    const setup = buildLiveSetupMessage({
      modelId: "gemini-4-live",
      voiceName: "Aoede",
      systemInstruction: "Speak Gujarati naturally.",
    });
    expect(setup).toMatchObject({
      setup: {
        model: "models/gemini-4-live",
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Aoede" } } },
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
      },
    });
  });

  it("downsamples 48kHz Float32 audio to 16kHz Int16 PCM and roundtrips base64 cleanly", () => {
    const input = new Float32Array(480); // 10ms at 48kHz -> 160 samples at 16kHz
    for (let i = 0; i < input.length; i++) input[i] = 0.5;
    const pcm = downsampleFloat32ToInt16Pcm(input, 48_000, 16_000);
    expect(pcm.length).toBe(160);
    expect(pcm[0]).toBeGreaterThan(16000);

    const b64 = encodeInt16PcmToBase64(pcm);
    const frame = buildRealtimeAudioFrame(b64);
    expect(
      (frame.realtimeInput as { audio: { mimeType: string; data: string } }).audio.mimeType,
    ).toBe("audio/pcm;rate=16000");

    const decoded = decodeBase64PcmToFloat32(b64);
    expect(decoded.length).toBe(160);
    expect(decoded[0]).toBeCloseTo(0.5, 2);
  });

  it("parses setupComplete, audio PCM turns, barge-in interruptions, and live transcripts", () => {
    const turn = buildClientTextTurn("Hello live!");
    expect(turn).toHaveProperty("clientContent");

    expect(parseLiveServerMessage({ setupComplete: {} }).setupComplete).toBe(true);

    const interrupted = parseLiveServerMessage({ serverContent: { interrupted: true } });
    expect(interrupted.interrupted).toBe(true);

    const audioMsg = parseLiveServerMessage(
      JSON.stringify({
        serverContent: {
          turnComplete: true,
          inputTranscription: { text: "Kem cho" },
          outputTranscription: { text: "Majama!" },
          modelTurn: {
            parts: [
              { thought: true, text: "Greeting in Gujarati" },
              { inlineData: { mimeType: "audio/pcm;rate=24000", data: "AAAA" } },
            ],
          },
        },
      }),
    );
    expect(audioMsg.turnComplete).toBe(true);
    expect(audioMsg.inputTranscript).toBe("Kem cho");
    expect(audioMsg.outputTranscript).toBe("Majama!");
    expect(audioMsg.thoughtText).toBe("Greeting in Gujarati");
    expect(audioMsg.audioChunksBase64).toEqual(["AAAA"]);
  });
});
