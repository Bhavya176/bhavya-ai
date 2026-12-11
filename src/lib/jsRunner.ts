// Runs untrusted JavaScript inside a dedicated Web Worker.
//
// Isolation is BEST-EFFORT: the worker has no DOM, its storage APIs are
// removed, and the common network APIs (fetch, XHR, WebSocket, EventSource,
// WebTransport, importScripts) are neutralised, and code using dynamic
// import()/eval is refused. A determined script could still find a way to
// make a request (e.g. via the Function constructor), so this must NOT be
// treated as a hard network boundary. Do not pass secrets into it.

export const JS_RUNNER_WORKER_SOURCE = `
self.onmessage = async (ev) => {
  const { code, timeoutMs } = ev.data || {};
  const logs = [];
  const proxyConsole = {
    log: (...a) => logs.push(a.map(stringify).join(" ")),
    info: (...a) => logs.push(a.map(stringify).join(" ")),
    warn: (...a) => logs.push("[warn] " + a.map(stringify).join(" ")),
    error: (...a) => logs.push("[error] " + a.map(stringify).join(" ")),
  };
  function stringify(v) {
    if (v === null) return "null";
    if (v === undefined) return "undefined";
    if (typeof v === "string") return v;
    try { return JSON.stringify(v); } catch { return String(v); }
  }

  // Save real postMessage reference before neutralizing globals
  const realPostMessage = self.postMessage.bind(self);

  // Permanently neutralize dangerous globals on self and prototype
  const dangerous = [
    "fetch",
    "XMLHttpRequest",
    "WebSocket",
    "EventSource",
    "WebTransport",
    "importScripts",
    "eval",
    "Worker",
    "indexedDB",
    "caches",
    "BroadcastChannel",
    "SharedWorker",
    "postMessage"
  ];
  for (const prop of dangerous) {
    try {
      Object.defineProperty(self, prop, { value: undefined, writable: false, configurable: false });
    } catch {}
    try {
      if (typeof WorkerGlobalScope !== "undefined" && WorkerGlobalScope.prototype) {
        Object.defineProperty(WorkerGlobalScope.prototype, prop, { value: undefined, writable: false, configurable: false });
      }
    } catch {}
  }

  let result;
  let error = null;
  const start = Date.now();
  if (/\\bimport\\s*\\(/.test(code) || /\\beval\\s*\\(/.test(code)) {
    realPostMessage({
      logs,
      result: "undefined",
      error: "Dynamic import() and eval() are not allowed in the sandbox.",
      durationMs: 0,
    });
    return;
  }
  try {
    // Wrap as async to allow await + return last expression.
    const fn = new Function(
      "console","fetch","XMLHttpRequest","WebSocket","EventSource","WebTransport","importScripts","Worker","indexedDB","postMessage","eval",
      "return (async () => { " + code + " \\n })();"
    );
    result = await Promise.race([
      fn(proxyConsole, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined),
      new Promise((_, rej) => setTimeout(() => rej(new Error("Timeout after " + timeoutMs + "ms")), timeoutMs)),
    ]);
  } catch (e) {
    error = (e && e.message) ? e.message : String(e);
  }
  realPostMessage({
    logs,
    result: stringify(result),
    error,
    durationMs: Date.now() - start,
  });
};
function stringify(v) {
  if (v === null) return "null";
  if (v === undefined) return "undefined";
  if (typeof v === "string") return v;
  try { return JSON.stringify(v); } catch { return String(v); }
}
`;

export interface JsRunResult {
  ok: boolean;
  result?: string;
  logs: string[];
  error?: string;
  durationMs: number;
}

export async function runJavaScriptSandboxed(code: string, timeoutMs = 3000): Promise<JsRunResult> {
  return new Promise((resolve) => {
    let worker: Worker | null = null;
    try {
      const blob = new Blob([JS_RUNNER_WORKER_SOURCE], { type: "application/javascript" });
      const url = URL.createObjectURL(blob);
      worker = new Worker(url);
      const cleanup = () => {
        try {
          worker?.terminate();
        } catch {
          /* ignore */
        }
        URL.revokeObjectURL(url);
      };
      const hardTimeout = setTimeout(() => {
        cleanup();
        resolve({
          ok: false,
          logs: [],
          error: `Hard timeout after ${timeoutMs + 500}ms`,
          durationMs: timeoutMs + 500,
        });
      }, timeoutMs + 500);

      worker.onmessage = (ev) => {
        clearTimeout(hardTimeout);
        cleanup();
        const data = ev.data || {};
        resolve({
          ok: !data.error,
          result: data.result,
          logs: data.logs || [],
          error: data.error,
          durationMs: data.durationMs ?? 0,
        });
      };
      worker.onerror = (ev) => {
        clearTimeout(hardTimeout);
        cleanup();
        resolve({ ok: false, logs: [], error: ev.message || "Worker error", durationMs: 0 });
      };
      worker.postMessage({ code, timeoutMs });
    } catch (e) {
      resolve({ ok: false, logs: [], error: (e as Error).message, durationMs: 0 });
    }
  });
}
