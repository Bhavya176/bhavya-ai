import { afterEach, describe, expect, it, vi } from "vitest";
import {
  discoverServerApiKeyPool,
  errorResponse,
  jsonResponse,
  parseUpstreamRetryAfter,
  rateLimitResponse,
  readTextWithLimit,
  requireApiAuth,
  sanitizeUserApiKey,
} from "./http";

vi.mock("./serverAuth", () => ({
  getAuthenticatedUserId: vi.fn(),
}));

import { getAuthenticatedUserId } from "./serverAuth";

const mockedAuth = vi.mocked(getAuthenticatedUserId);

function makeRequest(
  headers: Record<string, string> = {},
  url = "https://example.com/api/test",
): Request {
  return new Request(url, { headers });
}

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("jsonResponse", () => {
  it("sets JSON content type and status", () => {
    const res = jsonResponse({ ok: true }, 201);
    expect(res.status).toBe(201);
    expect(res.headers.get("Content-Type")).toBe("application/json");
  });

  it("merges extra headers without dropping content type", () => {
    const res = jsonResponse({ ok: true }, 200, { "Retry-After": "30" });
    expect(res.headers.get("Retry-After")).toBe("30");
    expect(res.headers.get("Content-Type")).toBe("application/json");
  });
});

describe("errorResponse", () => {
  it("emits Retry-After only when a positive value is given", () => {
    expect(errorResponse("slow down", 429, 15).headers.get("Retry-After")).toBe("15");
    expect(errorResponse("slow down", 429, 0).headers.get("Retry-After")).toBeNull();
    expect(errorResponse("nope", 401).headers.get("Retry-After")).toBeNull();
  });

  it("carries the message under `error`", async () => {
    const body = await errorResponse("too many", 429).json();
    expect(body).toEqual({ error: "too many" });
  });
});

describe("rateLimitResponse", () => {
  it("returns null when under the limit", () => {
    expect(rateLimitResponse("test-bucket-ok", "k", 5, 60_000)).toBeNull();
  });

  it("returns a 429 with Retry-After once the limit is exceeded", () => {
    const bucket = "test-bucket-blocked";
    for (let i = 0; i < 3; i++) {
      expect(rateLimitResponse(bucket, "k", 3, 60_000)).toBeNull();
    }
    const blocked = rateLimitResponse(bucket, "k", 3, 60_000);
    expect(blocked).not.toBeNull();
    expect(blocked!.status).toBe(429);
    expect(Number(blocked!.headers.get("Retry-After"))).toBeGreaterThan(0);
  });
});

describe("requireApiAuth", () => {
  it("passes through when a valid session exists", async () => {
    mockedAuth.mockResolvedValue("user-123");
    const { userId, response } = await requireApiAuth(makeRequest());
    expect(userId).toBe("user-123");
    expect(response).toBeNull();
  });

  it("enforces auth when NODE_ENV is unset (secure by default)", async () => {
    vi.stubEnv("NODE_ENV", "");
    mockedAuth.mockResolvedValue(null);
    const { userId, response } = await requireApiAuth(makeRequest());
    expect(userId).toBeNull();
    expect(response).not.toBeNull();
    expect(response!.status).toBe(401);
  });

  it("enforces auth when NODE_ENV is production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    mockedAuth.mockResolvedValue(null);
    const { response } = await requireApiAuth(makeRequest());
    expect(response!.status).toBe(401);
  });

  it("enforces auth in development without the explicit opt-in (e.g. Lovable preview)", async () => {
    vi.stubEnv("NODE_ENV", "development");
    mockedAuth.mockResolvedValue(null);
    const { response } = await requireApiAuth(makeRequest({}, "http://localhost:8080/api/test"));
    expect(response!.status).toBe(401);
  });

  it("enforces auth for non-loopback hosts even with the dev opt-in", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("BHAVYA_ALLOW_ANON_DEV", "1");
    mockedAuth.mockResolvedValue(null);
    const { response } = await requireApiAuth(
      makeRequest({}, "https://id-preview--abc.lovable.app/api/test"),
    );
    expect(response!.status).toBe(401);
  });

  it("allows anonymous access only for local dev with the explicit opt-in", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("BHAVYA_ALLOW_ANON_DEV", "1");
    mockedAuth.mockResolvedValue(null);
    const { userId, response } = await requireApiAuth(
      makeRequest({}, "http://localhost:8080/api/test"),
    );
    expect(userId).toBeNull();
    expect(response).toBeNull();
  });

  it("still enforces `always` routes in development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("BHAVYA_ALLOW_ANON_DEV", "1");
    mockedAuth.mockResolvedValue(null);
    const { response } = await requireApiAuth(makeRequest({}, "http://localhost:8080/api/test"), {
      always: true,
    });
    expect(response).not.toBeNull();
    expect(response!.status).toBe(401);
  });

  it("uses the caller-supplied message", async () => {
    vi.stubEnv("NODE_ENV", "production");
    mockedAuth.mockResolvedValue(null);
    const { response } = await requireApiAuth(makeRequest(), { message: "Custom message" });
    const body = await response!.json();
    expect(body.error).toBe("Custom message");
  });
});

describe("timingSafeEqualString", () => {
  it("compares secrets exactly", async () => {
    const { timingSafeEqualString } = await import("./http");
    expect(timingSafeEqualString("s3cret-value", "s3cret-value")).toBe(true);
    expect(timingSafeEqualString("s3cret-value", "s3cret-valuf")).toBe(false);
    expect(timingSafeEqualString("short", "short-but-longer")).toBe(false);
    expect(timingSafeEqualString("", "x")).toBe(false);
  });
});

describe("redactUpstreamDetail", () => {
  it("removes bearer tokens and provider keys", async () => {
    const { redactUpstreamDetail } = await import("./http");
    const out = redactUpstreamDetail(
      "bad Bearer abc.def-123 key=AIzaSyXXXXXXXXXX token=zzz gsk_ABCDEFGH12345",
    );
    expect(out).not.toMatch(/abc\.def|AIzaSy|zzz|gsk_ABCDEFGH/);
  });
});

describe("sanitizeUserApiKey & readTextWithLimit & Retry-After", () => {
  it("validates x-user-api-key format without silent fallback", () => {
    expect(sanitizeUserApiKey(undefined)).toEqual({ ok: true, key: "" });
    expect(sanitizeUserApiKey("  sk-or-v1-abc_123.xyz  ")).toEqual({
      ok: true,
      key: "sk-or-v1-abc_123.xyz",
    });
    expect(sanitizeUserApiKey("bad key\nwith spaces")).toEqual({ ok: false });
    expect(sanitizeUserApiKey("x".repeat(501))).toEqual({ ok: false });
  });

  it("caps streamed body size even without content-length", async () => {
    const req = new Request("https://example.com/api/chat", {
      method: "POST",
      body: "abcdef",
    });
    expect(await readTextWithLimit(req, 10)).toEqual({ ok: true, text: "abcdef" });

    const bigReq = new Request("https://example.com/api/chat", {
      method: "POST",
      body: "a".repeat(20),
    });
    expect(await readTextWithLimit(bigReq, 10)).toEqual({ ok: false, reason: "too-large" });
  });

  it("parses numeric upstream Retry-After and discovers indexed pool env vars", () => {
    const res = new Response("", { status: 429, headers: { "Retry-After": "42" } });
    expect(parseUpstreamRetryAfter(res)).toBe(42);

    vi.stubEnv("GROQ_API_KEY", "k0,k1");
    vi.stubEnv("GROQ_API_KEY_2", "k2");
    expect(discoverServerApiKeyPool("GROQ_API_KEY")).toEqual(["k0", "k1", "k2"]);
  });
});
