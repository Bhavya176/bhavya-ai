import { describe, expect, it } from "vitest";
import { JS_RUNNER_WORKER_SOURCE } from "./jsRunner";

describe("jsRunner worker source", () => {
  it("is valid JavaScript", () => {
    expect(() => new Function(JS_RUNNER_WORKER_SOURCE)).not.toThrow();
  });

  it("neutralises network APIs and refuses dynamic import/eval", async () => {
    for (const api of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "WebTransport"]) {
      expect(JS_RUNNER_WORKER_SOURCE).toContain(`"${api}"`);
    }
    // Run the worker's onmessage handler in a fake worker scope.
    const posted: Array<{ error: string | null }> = [];
    const self: Record<string, unknown> = {
      postMessage: (m: { error: string | null }) => posted.push(m),
    };
    new Function("self", JS_RUNNER_WORKER_SOURCE)(self);
    const onmessage = self.onmessage as (ev: { data: unknown }) => Promise<void>;
    await onmessage({
      data: { code: "return import('https://evil.example/x.js')", timeoutMs: 500 },
    });
    expect(posted[0].error).toMatch(/not allowed/);
  });
});
