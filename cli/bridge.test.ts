import { describe, expect, it } from "vitest";
import {
  buildWebSocketAcceptKey,
  encodeWebSocketTextFrame,
  isAllowedBridgeOrigin,
  isValidBridgeToken,
  parseWebSocketFrames,
} from "./bridge.js";

describe("cli/bridge RFC 6455 & security helpers", () => {
  it("computes the standard RFC 6455 Sec-WebSocket-Accept digest", () => {
    expect(buildWebSocketAcceptKey("dGhlIHNhbXBsZSBub25jZQ==")).toBe(
      "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=",
    );
  });

  it("round-trips encoded WebSocket frames and masked client frames", () => {
    const encoded = encodeWebSocketTextFrame('{"type":"auth_ok"}');
    const parsed = parseWebSocketFrames(encoded);
    expect(parsed.frames).toHaveLength(1);
    expect(parsed.frames[0].opcode).toBe(0x1);
    expect(parsed.frames[0].payload.toString("utf8")).toBe('{"type":"auth_ok"}');

    // Masked client frame
    const payload = Buffer.from("hello", "utf8");
    const mask = Buffer.from([0x12, 0x34, 0x56, 0x78]);
    const maskedPayload = Buffer.alloc(payload.length);
    for (let i = 0; i < payload.length; i++) maskedPayload[i] = payload[i] ^ mask[i % 4];
    const clientFrame = Buffer.concat([
      Buffer.from([0x81, 0x80 | payload.length]),
      mask,
      maskedPayload,
    ]);
    const decodedClient = parseWebSocketFrames(clientFrame);
    expect(decodedClient.frames).toHaveLength(1);
    expect(decodedClient.frames[0].payload.toString("utf8")).toBe("hello");
  });

  it("enforces allowed origins and timing-safe pairing tokens", () => {
    expect(isAllowedBridgeOrigin("http://localhost:5173")).toBe(true);
    expect(isAllowedBridgeOrigin("http://127.0.0.1:4193")).toBe(true);
    expect(isAllowedBridgeOrigin("https://bhavya-ai.lovable.app")).toBe(true);
    expect(isAllowedBridgeOrigin("https://evil.example.com")).toBe(false);

    expect(isValidBridgeToken("abc123", "abc123")).toBe(true);
    expect(isValidBridgeToken("abc124", "abc123")).toBe(false);
    expect(isValidBridgeToken("short", "abc123")).toBe(false);
  });
});
