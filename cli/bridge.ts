import http from "node:http";
import crypto from "node:crypto";
import type { Duplex } from "node:stream";
import { executeCliTool, type ConfirmToolAction } from "./tools.js";
import {
  AuthFailureLimiter,
  escapeForTerminal,
  isAllowedLocalBrowserOrigin,
  isLoopbackHostHeader,
} from "./localSecurity.js";

const WS_MAGIC_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export function buildWebSocketAcceptKey(clientKey: string): string {
  return crypto
    .createHash("sha1")
    .update(clientKey.trim() + WS_MAGIC_GUID)
    .digest("base64");
}

/**
 * Extension IDs allowed to connect, from `BHAVYA_EXTENSION_ID` (comma-separated) in the shell
 * environment. When unset, any Chrome extension origin may *connect*, but every command still
 * requires the pairing token.
 */
function pinnedExtensionIds(env: NodeJS.ProcessEnv = process.env): Set<string> | null {
  const raw = env.BHAVYA_EXTENSION_ID?.trim();
  if (!raw) return null;
  const ids = raw
    .split(",")
    .map((id) => id.trim().toLowerCase())
    .filter((id) => /^[a-p]{32}$/.test(id));
  return new Set(ids);
}

export function isAllowedBridgeOrigin(
  origin: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!origin) return true;
  if (origin.startsWith("chrome-extension://")) {
    const id = origin.slice("chrome-extension://".length).replace(/\/$/, "").toLowerCase();
    if (!/^[a-p]{32}$/.test(id)) return false;
    const pinned = pinnedExtensionIds(env);
    return pinned === null || pinned.has(id);
  }
  return isAllowedLocalBrowserOrigin(origin);
}

/** Bytes buffered for one WebSocket before the connection is dropped. */
const MAX_BRIDGE_BUFFER_BYTES = 4 * 1024 * 1024;
/** An unpaired socket must authenticate within this time. */
const BRIDGE_AUTH_TIMEOUT_MS = 30_000;

export function isValidBridgeToken(provided: unknown, expected: string): boolean {
  if (typeof provided !== "string" || !provided || !expected) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function encodeWebSocketTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, "utf8");
  const len = payload.length;
  if (len < 126) {
    return Buffer.concat([Buffer.from([0x81, len]), payload]);
  }
  if (len < 65536) {
    const header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
    return Buffer.concat([header, payload]);
  }
  const header = Buffer.alloc(10);
  header[0] = 0x81;
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(len), 2);
  return Buffer.concat([header, payload]);
}

export interface ParsedWsFrame {
  opcode: number;
  payload: Buffer;
}

export function parseWebSocketFrames(buffer: Buffer): {
  frames: ParsedWsFrame[];
  remainder: Buffer;
} {
  const frames: ParsedWsFrame[] = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const firstByte = buffer[offset];
    const secondByte = buffer[offset + 1];
    const opcode = firstByte & 0x0f;
    const masked = (secondByte & 0x80) !== 0;
    let payloadLen = secondByte & 0x7f;
    let cursor = offset + 2;

    if (payloadLen === 126) {
      if (cursor + 2 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLen === 127) {
      if (cursor + 8 > buffer.length) break;
      const bigLen = Number(buffer.readBigUInt64BE(cursor));
      if (!Number.isSafeInteger(bigLen) || bigLen > 2 * 1024 * 1024) {
        throw new Error("WebSocket frame exceeds maximum bridge payload size.");
      }
      payloadLen = bigLen;
      cursor += 8;
    }

    const maskLen = masked ? 4 : 0;
    if (cursor + maskLen + payloadLen > buffer.length) break;

    const maskKey = masked ? buffer.subarray(cursor, cursor + 4) : null;
    cursor += maskLen;
    const rawPayload = Buffer.from(buffer.subarray(cursor, cursor + payloadLen));
    if (maskKey) {
      for (let i = 0; i < rawPayload.length; i++) {
        rawPayload[i] ^= maskKey[i % 4];
      }
    }

    frames.push({ opcode, payload: rawPayload });
    offset = cursor + payloadLen;
  }

  return {
    frames,
    remainder: buffer.subarray(offset),
  };
}

export interface BridgeServerOptions {
  cwd: string;
  port?: number;
  token?: string;
  confirmAction?: ConfirmToolAction;
  onLog?: (msg: string) => void;
}

export function startBridgeServer(opts: BridgeServerOptions): Promise<{
  port: number;
  token: string;
  close: () => Promise<void>;
}> {
  const port = opts.port ?? 4193;
  const token = opts.token || crypto.randomBytes(24).toString("hex");
  const log = opts.onLog ?? ((m: string) => console.log(m));
  const authLimiter = new AuthFailureLimiter(10, 60_000, 60_000);

  const server = http.createServer((req, res) => {
    if (!isLoopbackHostHeader(req.headers.host)) {
      res.writeHead(421, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Misdirected request: invalid Host header." }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    // No workspace path here: it would leak the local username / project layout to any page.
    res.end(
      JSON.stringify({
        service: "bhavya-code-bridge",
        protocol: "rfc6455-ws",
      }),
    );
  });

  server.on("upgrade", (req, socket: Duplex) => {
    if (!isLoopbackHostHeader(req.headers.host)) {
      socket.write("HTTP/1.1 421 Misdirected Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
    if (!isAllowedBridgeOrigin(origin)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const clientId = req.socket.remoteAddress || "unknown";
    if (authLimiter.retryAfterSeconds(clientId) > 0) {
      socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const wsKey = req.headers["sec-websocket-key"];
    if (typeof wsKey !== "string" || !wsKey) {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const accept = buildWebSocketAcceptKey(wsKey);
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "\r\n",
      ].join("\r\n"),
    );

    let recvBuf = Buffer.alloc(0);
    let authenticated = false;
    const authTimer = setTimeout(() => {
      if (!authenticated) socket.destroy();
    }, BRIDGE_AUTH_TIMEOUT_MS);
    authTimer.unref?.();
    socket.on("close", () => clearTimeout(authTimer));
    socket.on("error", () => {
      clearTimeout(authTimer);
      socket.destroy();
    });

    const failAuth = () => {
      authLimiter.recordFailure(clientId);
      if (authLimiter.retryAfterSeconds(clientId) > 0) socket.destroy();
    };

    const sendJson = (obj: unknown) => {
      try {
        socket.write(encodeWebSocketTextFrame(JSON.stringify(obj)));
      } catch {
        /* ignore write errors */
      }
    };

    socket.on("data", (chunk: Buffer) => {
      recvBuf = Buffer.concat([recvBuf, chunk]);
      if (recvBuf.length > MAX_BRIDGE_BUFFER_BYTES) {
        socket.destroy();
        return;
      }
      let parsed: ReturnType<typeof parseWebSocketFrames>;
      try {
        parsed = parseWebSocketFrames(recvBuf);
      } catch {
        socket.destroy();
        return;
      }
      recvBuf = Buffer.from(parsed.remainder);

      for (const frame of parsed.frames) {
        if (frame.opcode === 0x8) {
          socket.end();
          return;
        }
        if (frame.opcode === 0x9) {
          socket.write(Buffer.from([0x8a, 0x00]));
          continue;
        }
        if (frame.opcode !== 0x1) continue;

        void (async () => {
          let msg: { type?: string; token?: string; id?: string; command?: string };
          try {
            msg = JSON.parse(frame.payload.toString("utf8"));
          } catch {
            return;
          }

          if (msg.type === "auth") {
            if (isValidBridgeToken(msg.token, token)) {
              authenticated = true;
              authLimiter.recordSuccess(clientId);
              log("✓ Browser workspace paired to CLI bridge.");
              sendJson({ type: "auth_ok" });
            } else {
              sendJson({ type: "auth_error", error: "Invalid bridge pairing token." });
              failAuth();
            }
            return;
          }

          if (msg.type === "exec") {
            if (!authenticated && !isValidBridgeToken(msg.token, token)) {
              failAuth();
              sendJson({
                type: "result",
                id: msg.id,
                ok: false,
                exitCode: 401,
                output: "Unauthorized bridge client.",
              });
              return;
            }
            const cmd = String(msg.command || "").trim();
            if (!cmd) {
              sendJson({
                type: "result",
                id: msg.id,
                ok: false,
                exitCode: 1,
                output: "Empty command.",
              });
              return;
            }

            log(`⚡ Bridge exec request: ${escapeForTerminal(cmd)}`);
            const execRes = await executeCliTool(
              "run_command",
              { command: cmd },
              opts.cwd,
              opts.confirmAction,
            );
            const match = execRes.output.match(/^Exit code:\s*(\d+)/);
            const exitCode = match ? Number(match[1]) : execRes.success ? 0 : 1;
            sendJson({
              type: "result",
              id: msg.id,
              ok: execRes.success,
              exitCode,
              output: execRes.output,
            });
          }
        })();
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address();
      const boundPort = typeof addr === "object" && addr ? addr.port : port;
      resolve({
        port: boundPort,
        token,
        close: () =>
          new Promise<void>((resClose) => {
            server.closeAllConnections?.();
            server.close(() => resClose());
          }),
      });
    });
  });
}
