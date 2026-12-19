import type { ChatMessage, MessageImage, ToolInvocation } from "./types";
import { MODELS, type Provider } from "./models";
import { OPENROUTER_HTTP_REFERER, OPENROUTER_TITLE, PROVIDER_BASE_URLS } from "./providerEndpoints";
import { selectToolsForTurn, executeTool } from "./tools";
import { useLocalWorkspaceStore } from "./localWorkspaceStore";
import { ToolLoopGuard, compactToolHistory } from "./workspaceTools";
import { affordableMaxTokens, defaultMaxTokensFor, retryDelayFor429 } from "./outputBudget";
import { supabase } from "@/integrations/supabase/client";
import { estimateMessageTokens, optimizeChatContextWithStats } from "./contextOptimizer";
import { formatRAGContext, retrieveChunksWithinBudget } from "./documentRAG";
import { loadDocumentChunks } from "./documentRAGStore";
import {
  parseRetryAfterHeader,
  parseRetryAfterSeconds,
  parseTpmLimit,
  useProviderQuotaStore,
} from "./providerQuota";
import { useSettingsStore } from "./settingsStore";
import { rescueInlineToolCalls, toRescueSpecs } from "./toolCallRescue";
import {
  READ_ONLY_TOOLS,
  requestToolApproval,
  toolProducesUntrustedContent,
  toolRequiresApproval,
} from "./toolApproval";
import { compressSystemPrompt } from "./promptCompression";
import {
  buildReasoningUpstreamPatch,
  resolveAdaptiveReasoningEffort,
  type ReasoningEffort,
} from "./reasoningControl";
import { isLoopbackEndpointUrl } from "./ssrfGuard";
import type { OpenAiToolDef } from "./mcpTypes";
import {
  buildInteractionsRequestPayload,
  GEMINI_INTERACTIONS_SSE_URL,
  isGeminiAgentModel,
  transformInteractionsSseToOpenAiSse,
} from "./geminiInteractions";

export interface ExtraToolExecResult {
  ok: boolean;
  output: string;
  display?: string;
  images?: MessageImage[];
  diff?: string;
  checkpointId?: string;
  filePath?: string;
}

export interface StreamChatParams {
  provider: Provider;
  modelId: string;
  messages: ChatMessage[];
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  reasoningEffort?: ReasoningEffort;
  responseFormatJson?: boolean;
  customBaseUrl?: string;
  apiKey?: string;
  searchContext?: string;
  /** Enable function calling with the built-in tools. */
  enableTools?: boolean;
  /** When true, restrict built-in tools to local workspace coding tools (~900 tok saved/round). */
  workspaceToolsOnly?: boolean;
  /** When true, strip mutating workspace tools (read-only Plan Mode). */
  planMode?: boolean;
  /** Optional persistent rolling summary of older conversation turns. */
  rollingSummary?: string;
  /** Optional dynamic OpenAI-format tools (e.g. Web MCP server tools). */
  extraTools?: OpenAiToolDef[];
  /** Optional dispatcher for extraTools; returns null to fall back to built-in executeTool. */
  onExecuteExtraTool?: (
    name: string,
    argsJson: string,
    signal?: AbortSignal,
  ) => Promise<ExtraToolExecResult | null>;
  signal?: AbortSignal;
  onDelta: (chunk: string) => void;
  onImage?: (img: MessageImage) => void;
  /** Called when a tool call appears / progresses / finishes — UI updates. */
  onToolEvent?: (inv: ToolInvocation) => void;
  /** Streaming reasoning / "thinking" content (DeepSeek R1, QwQ, o-series). */
  onReasoning?: (chunk: string) => void;
  /** Optional wall-clock Time-To-First-Byte budget (ms) before aborting slow streams for fallback. */
  ttfbTimeoutMs?: number;
  /**
   * Scope for "allow this tool for this chat" approvals (normally the
   * conversation id). Side-effecting tool calls always go through the
   * user-approval gate; this only controls how a remembered "allow" is keyed.
   */
  approvalScope?: string;
}

/**
 * True when the conversation already contains content an attacker could have
 * influenced (web search context, attached/RAG documents, earlier tool output).
 */
export function conversationHasUntrustedContent(
  messages: ChatMessage[],
  searchContext?: string,
): boolean {
  if (searchContext && searchContext.trim()) return true;
  return messages.some((m) => (m.files?.length ?? 0) > 0 || (m.toolInvocations?.length ?? 0) > 0);
}

export interface GatedToolCall {
  id: string;
  name: string;
  argsJson: string;
}

export interface ToolGateContext {
  offeredToolNames: ReadonlySet<string>;
  untrustedContext: boolean;
  approvalScope: string;
  signal?: AbortSignal;
}

/**
 * Security gate applied before any model-requested tool runs:
 *  1. tools that were not offered for this request are never executed;
 *  2. side-effecting tools (writes, commands, MCP, egress after untrusted
 *     content) require explicit user approval.
 * Returns `null` when the call may run, or a refusal result for the model.
 */
export async function gateToolCall(
  tc: GatedToolCall,
  ctx: ToolGateContext,
  approve: typeof requestToolApproval = requestToolApproval,
): Promise<ExtraToolExecResult | null> {
  if (!ctx.offeredToolNames.has(tc.name)) {
    return {
      ok: false,
      output: `Tool '${tc.name}' was not offered for this request and was not executed.`,
      display: `⛔ blocked ${tc.name} (not offered)`,
    };
  }
  if (!toolRequiresApproval(tc.name, { untrustedContext: ctx.untrustedContext })) return null;
  const approved = await approve(
    { toolName: tc.name, argsJson: tc.argsJson, scope: ctx.approvalScope },
    ctx.signal,
  );
  if (approved) return null;
  return {
    ok: false,
    output:
      "The user declined this tool call. Do not retry it; continue without it or ask the user how to proceed.",
    display: `✋ declined ${tc.name}`,
  };
}

// Free NVIDIA/OpenRouter models can queue for a while before the first byte; aborting too early
// wastes the request (it is still counted) and starts another one on a fallback model.
export const DEFAULT_TTFB_TIMEOUT_MS = 30_000;

/**
 * Scales the first-byte timeout upward for large attachments/documents and heavy
 * contexts so slow free-tier prefill doesn't prematurely abort with 504.
 */
export function computeAdaptiveTtfbTimeoutMs(
  estimatedInputTokens: number,
  hasAttachments: boolean,
): number {
  if (estimatedInputTokens >= 10_000) return 75_000;
  if (hasAttachments || estimatedInputTokens >= 3_000) return 60_000;
  return DEFAULT_TTFB_TIMEOUT_MS;
}

/** Picks a safe per-turn RAG character budget tailored to the target model's TPM ceiling. */
export function computeRagBudgetChars(modelTpmLimit?: number): number {
  if (modelTpmLimit && modelTpmLimit <= 20_000) return 6_000;
  if (modelTpmLimit && modelTpmLimit <= 80_000) return 12_000;
  if (modelTpmLimit && modelTpmLimit >= 200_000) return 24_000;
  return 14_000;
}

/**
 * Combines a user AbortSignal with an optional wall-clock TTFB timer so hung upstreams
 * abort cleanly before blocking fallback recovery.
 */
export function createLinkedTimeoutSignal(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number | undefined,
): {
  signal: AbortSignal;
  isTimedOut: () => boolean;
  clearTimeoutOnly: () => void;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimeoutOnly = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const onParentAbort = () => {
    clearTimeoutOnly();
    controller.abort(parentSignal?.reason);
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }

  if (
    typeof timeoutMs === "number" &&
    Number.isFinite(timeoutMs) &&
    timeoutMs > 0 &&
    !controller.signal.aborted
  ) {
    timer = setTimeout(() => {
      timedOut = true;
      timer = null;
      controller.abort(new Error("TTFB timeout"));
    }, timeoutMs);
  }

  return {
    signal: controller.signal,
    isTimedOut: () => timedOut,
    clearTimeoutOnly,
    cleanup: () => {
      clearTimeoutOnly();
      if (parentSignal) {
        parentSignal.removeEventListener("abort", onParentAbort);
      }
    },
  };
}

export interface StreamUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** Prompt tokens served from provider prefix/KV cache when reported. */
  cachedTokens?: number;
}

export interface StreamMetrics {
  ttftMs: number;
  tokensPerSec: number;
  durationMs: number;
  cachedTokens?: number;
  savedTokens?: number;
}

export interface StreamChatResult {
  ok: boolean;
  error?: string;
  status?: number;
  retryAfterSec?: number;
  /** True when the reply still ended truncated (hit max tokens, dropped early, or open HTML fence). */
  truncated?: boolean;
  /** Compact summary of tool rounds already completed before a mid-loop 429/outage. */
  checkpointSummary?: string;
  usage?: StreamUsage;
  metrics?: StreamMetrics;
}

export function isLengthFinishReason(finishReason?: string | null): boolean {
  const r = (finishReason ?? "").toLowerCase().trim();
  return r === "length" || r === "max_tokens";
}

/**
 * True when an assistant reply ends inside an unclosed ```html / ```htm / ```svg fence
 * containing a partial document (catching abrupt closes and false finish_reason="stop").
 */
export function hasTruncatedHtmlFence(text: string): boolean {
  if (!text) return false;
  const lines = text.split("\n");
  let openLang: string | null = null;
  const bodyLines: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (openLang === null) {
      const open = trimmed.match(/^```([\w-]*)/);
      if (open) {
        openLang = (open[1] || "").toLowerCase().trim();
        bodyLines.length = 0;
      }
    } else if (/^```\s*$/.test(trimmed)) {
      openLang = null;
      bodyLines.length = 0;
    } else {
      bodyLines.push(line);
    }
  }
  if (openLang === null || !["html", "htm", "svg"].includes(openLang)) return false;
  const snippet = bodyLines.join("\n");
  if (snippet.length < 80) return false;
  if (openLang === "svg") return !/<\/svg\s*>/i.test(snippet);
  return /^\s*(?:<!doctype\s+html|<html\b)/i.test(snippet) && !/<\/html\s*>/i.test(snippet);
}

/** Decides whether streamChat should issue an automatic continuation round. */
export function shouldAutoContinue(opts: {
  finishReason?: string;
  streamDone?: boolean;
  fullText: string;
  roundText: string;
  continuations: number;
  maxContinuations: number;
}): boolean {
  if (opts.continuations >= opts.maxContinuations || !opts.roundText.trim()) return false;
  if (isLengthFinishReason(opts.finishReason)) return true;
  if (!opts.finishReason && !opts.streamDone) return true;
  if (opts.continuations < 2 && hasTruncatedHtmlFence(opts.fullText)) return true;
  return false;
}

const DIRECT_BYOK_URLS: Partial<Record<Provider, string>> = {
  openrouter: PROVIDER_BASE_URLS.openrouter,
  groq: PROVIDER_BASE_URLS.groq,
  gemini: PROVIDER_BASE_URLS.gemini,
  mistral: PROVIDER_BASE_URLS.mistral,
};

function errorValueToText(v: unknown): string {
  if (typeof v === "string") return v;
  if (v === null || v === undefined) return "";
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

/**
 * Reads a human-readable message out of an error response body. Our own API
 * returns `{ error: "text" }`, but providers called directly from the browser
 * return `{ error: { message } }`, `[{ error: {...} }]` or `{ message }`, so
 * the result is always coerced to a string.
 */
export function errorTextFromBody(body: unknown): string | null {
  const root: unknown = Array.isArray(body) ? body[0] : body;
  if (typeof root === "string") return root.trim() ? root.trim().slice(0, 600) : null;
  if (!root || typeof root !== "object") return null;
  const r = root as Record<string, unknown>;
  const err = r["error"];
  let text = "";
  if (err && typeof err === "object") {
    const e = err as Record<string, unknown>;
    text = errorValueToText(e["message"]) || errorValueToText(e["status"]) || errorValueToText(err);
  } else if (err) {
    text = errorValueToText(err);
  } else if (r["message"]) {
    text = errorValueToText(r["message"]);
  } else if (r["detail"]) {
    text = errorValueToText(r["detail"]);
  }
  if (!text) return null;
  const details = r["details"];
  if (typeof details === "string" && details) text = `${text}: ${details}`;
  return text.slice(0, 600);
}

/**
 * Builds a clean OpenAI-compatible payload & headers for direct-from-browser BYOK
 * or local loopback endpoints without server round-trips.
 */
export function buildDirectOpenAiPayload(
  body: Record<string, unknown>,
  provider: string,
  apiKey: string | undefined,
): { headers: Record<string, string>; payload: Record<string, unknown> } {
  const directMessages: Array<Record<string, unknown>> = [];
  if (typeof body.systemPrompt === "string" && body.systemPrompt.trim()) {
    directMessages.push({ role: "system", content: body.systemPrompt.trim() });
  }
  if (typeof body.searchContext === "string" && body.searchContext.trim()) {
    directMessages.push({
      role: "system",
      content: "Web search context (cite inline with [n]):\n\n" + body.searchContext.trim(),
    });
  }
  if (Array.isArray(body.messages)) {
    for (const m of body.messages as Array<Record<string, unknown>>) {
      if (m.role === "tool") {
        directMessages.push({
          role: "tool",
          content: typeof m.content === "string" ? m.content : "",
          tool_call_id: m.tool_call_id,
          ...(m.name ? { name: m.name } : {}),
        });
        continue;
      }
      const images = Array.isArray(m.images) ? (m.images as Array<{ dataUrl?: string }>) : [];
      const files = Array.isArray(m.files)
        ? (m.files as Array<{ name?: string; extractedText?: string }>)
        : [];
      const textFiles = files.filter((f) => Boolean(f?.extractedText));
      let content: unknown = typeof m.content === "string" ? m.content : "";
      if (images.length > 0 || textFiles.length > 0) {
        const parts: Array<Record<string, unknown>> = [];
        if (typeof m.content === "string" && m.content.trim()) {
          parts.push({ type: "text", text: m.content });
        }
        for (const f of textFiles) {
          parts.push({
            type: "text",
            text: `\n\n--- ${f.name || "file"} ---\n${f.extractedText}\n--- End of ${f.name || "file"} ---`,
          });
        }
        for (const img of images) {
          if (img?.dataUrl) {
            parts.push({ type: "image_url", image_url: { url: img.dataUrl } });
          }
        }
        content = parts.length > 0 ? parts : "";
      }
      directMessages.push({
        role: m.role,
        content,
        ...(m.tool_calls ? { tool_calls: m.tool_calls } : {}),
      });
    }
  }

  const isImageModel = /image/i.test(String(body.modelId ?? ""));
  const maxTokens =
    typeof body.maxTokens === "number" && body.maxTokens > 0
      ? body.maxTokens
      : defaultMaxTokensFor(provider, String(body.modelId ?? ""));
  const payload: Record<string, unknown> = {
    model: body.modelId,
    messages: directMessages,
    stream: true,
    ...(isImageModel ? { modalities: ["image", "text"] } : {}),
    ...(typeof body.temperature === "number" ? { temperature: body.temperature } : {}),
    ...(maxTokens && !isImageModel ? { max_tokens: maxTokens } : {}),
    ...(Array.isArray(body.tools) && body.tools.length > 0
      ? { tools: body.tools, tool_choice: "auto" }
      : {}),
    ...(body.responseFormatJson && !isImageModel
      ? { response_format: { type: "json_object" } }
      : {}),
    ...buildReasoningUpstreamPatch(
      provider,
      String(body.modelId ?? ""),
      body.reasoningEffort as ReasoningEffort | undefined,
    ),
  };

  const directHeaders: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) directHeaders["Authorization"] = `Bearer ${apiKey}`;
  if (provider === "gemini" && apiKey) directHeaders["x-goog-api-key"] = apiKey;
  if (provider === "openrouter") {
    directHeaders["HTTP-Referer"] = OPENROUTER_HTTP_REFERER;
    directHeaders["X-Title"] = OPENROUTER_TITLE;
  }
  return { headers: directHeaders, payload };
}

export interface AccumulatedToolCall {
  id: string;
  name: string;
  argsJson: string;
}

const OPEN_THINK_TAG = "<think>";
const CLOSE_THINK_TAG = "</think>";

function trailingTagPrefixLength(text: string, tag: string): number {
  const maxCheck = Math.min(text.length, tag.length - 1);
  for (let len = maxCheck; len >= 1; len--) {
    if (text.endsWith(tag.slice(0, len))) return len;
  }
  return 0;
}

/**
 * Stateful parser for `<think>...</think>` blocks that handles tags split across
 * arbitrary SSE delta chunk boundaries without leaking raw XML into output text.
 */
export function createThinkTagParser(
  onText: (chunk: string) => void,
  onReasoning?: (chunk: string) => void,
) {
  let buffer = "";
  let inThinkTag = false;

  const drain = (final: boolean) => {
    while (buffer.length > 0) {
      if (!inThinkTag) {
        const idx = buffer.indexOf(OPEN_THINK_TAG);
        if (idx !== -1) {
          const before = buffer.slice(0, idx);
          if (before) onText(before);
          inThinkTag = true;
          buffer = buffer.slice(idx + OPEN_THINK_TAG.length);
        } else {
          const keep = final ? 0 : trailingTagPrefixLength(buffer, OPEN_THINK_TAG);
          const safe = keep > 0 ? buffer.slice(0, -keep) : buffer;
          if (safe) onText(safe);
          buffer = keep > 0 ? buffer.slice(-keep) : "";
          break;
        }
      } else {
        const idx = buffer.indexOf(CLOSE_THINK_TAG);
        if (idx !== -1) {
          const thought = buffer.slice(0, idx);
          if (thought && onReasoning) onReasoning(thought);
          inThinkTag = false;
          buffer = buffer.slice(idx + CLOSE_THINK_TAG.length);
        } else {
          const keep = final ? 0 : trailingTagPrefixLength(buffer, CLOSE_THINK_TAG);
          const safe = keep > 0 ? buffer.slice(0, -keep) : buffer;
          if (safe && onReasoning) onReasoning(safe);
          buffer = keep > 0 ? buffer.slice(-keep) : "";
          break;
        }
      }
    }
  };

  return {
    push(chunk: string) {
      if (!chunk) return;
      buffer += chunk;
      drain(false);
    },
    flush() {
      drain(true);
    },
  };
}

/** Pull base64 image data URLs out of an OpenAI-style streaming choice. */
function extractImages(choice: unknown, onImage?: (img: MessageImage) => void) {
  if (!onImage || !choice || typeof choice !== "object") return;
  const c = choice as { delta?: { images?: unknown }; message?: { images?: unknown } };
  const lists = [c.delta?.images, c.message?.images];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const url =
        (item as { image_url?: { url?: string } } | null)?.image_url?.url ??
        (typeof item === "string" ? item : undefined);
      if (typeof url === "string" && url.startsWith("data:")) {
        const mime = url.slice(5, url.indexOf(";")) || "image/png";
        onImage({ dataUrl: url, mimeType: mime });
      }
    }
  }
}

/** Apply a streaming tool_calls delta to an accumulator (OpenAI shape). */
export function mergeToolCallDelta(
  acc: AccumulatedToolCall[],
  delta: Array<{
    index?: number;
    id?: string;
    function?: { name?: string; arguments?: string };
  }>,
) {
  for (const d of delta) {
    let idx: number;
    if (typeof d.index === "number" && d.index >= 0) {
      idx = d.index;
    } else if (d.id) {
      const existingIdx = acc.findIndex((item) => item.id === d.id);
      idx = existingIdx >= 0 ? existingIdx : acc.length;
    } else if (d.function?.name && acc.length > 0 && acc[acc.length - 1]?.name) {
      idx = acc.length;
    } else {
      idx = Math.max(0, acc.length - 1);
    }

    if (!acc[idx]) {
      acc[idx] = {
        id: d.id || `call_${Math.random().toString(36).slice(2, 10)}`,
        name: "",
        argsJson: "",
      };
    }
    if (d.id) acc[idx].id = d.id;
    if (d.function?.name) acc[idx].name = d.function.name;
    if (typeof d.function?.arguments === "string") {
      acc[idx].argsJson += d.function.arguments;
    }
  }
}

/** Single round-trip to /api/chat that streams content + accumulates tool_calls. */
async function streamRound(
  body: Record<string, unknown>,
  apiKey: string | undefined,
  signal: AbortSignal | undefined,
  onDelta: (s: string) => void,
  onImage: ((img: MessageImage) => void) | undefined,
  onReasoning: ((s: string) => void) | undefined,
  ttfbTimeoutMs?: number,
) {
  const ttfb = createLinkedTimeoutSignal(signal, ttfbTimeoutMs);
  try {
    return await streamRoundWithSignal(body, apiKey, signal, ttfb, onDelta, onImage, onReasoning);
  } finally {
    ttfb.cleanup();
  }
}

async function streamRoundWithSignal(
  body: Record<string, unknown>,
  apiKey: string | undefined,
  signal: AbortSignal | undefined,
  ttfb: ReturnType<typeof createLinkedTimeoutSignal>,
  onDelta: (s: string) => void,
  onImage: ((img: MessageImage) => void) | undefined,
  onReasoning: ((s: string) => void) | undefined,
): Promise<{
  ok: boolean;
  error?: string;
  status?: number;
  retryAfterSec?: number;
  finishReason?: string;
  streamDone?: boolean;
  toolCalls: AccumulatedToolCall[];
  usage?: StreamUsage;
  metrics?: StreamMetrics;
}> {
  const roundStart = performance.now();
  let currentApiKey = apiKey;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (currentApiKey) headers["x-user-api-key"] = currentApiKey;

  const customBaseUrl = typeof body.customBaseUrl === "string" ? body.customBaseUrl.trim() : "";
  const isDirectLoopback = body.provider === "custom" && isLoopbackEndpointUrl(customBaseUrl);
  const directProviderUrl =
    typeof body.provider === "string" ? DIRECT_BYOK_URLS[body.provider as Provider] : undefined;
  const hasPdfAttachments =
    Array.isArray(body.messages) &&
    (body.messages as Array<{ files?: Array<{ mimeType?: string; extractedText?: string }> }>).some(
      (m) => m.files?.some((f) => f.mimeType === "application/pdf" && !f.extractedText),
    );
  const canTryDirectByok =
    Boolean(currentApiKey) &&
    Boolean(directProviderUrl) &&
    !hasPdfAttachments &&
    useSettingsStore.getState().directByokMode;

  let directCorsFallback = false;

  // Skip Supabase session lookup entirely when BYOK key or loopback is used to remove auth latency
  if (!currentApiKey && !isDirectLoopback) {
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (token) headers["Authorization"] = `Bearer ${token}`;
    } catch {
      /* ignore */
    }
  }

  let resp: Response | null = null;
  const MAX_RETRIES = 2;
  let budgetRetried = false;
  let rateLimitRetried = false;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      if (isDirectLoopback) {
        const cleanBase = customBaseUrl.replace(/\/+$/, "");
        const url = cleanBase.endsWith("/chat/completions")
          ? cleanBase
          : `${cleanBase}/chat/completions`;
        const { headers: directHeaders, payload } = buildDirectOpenAiPayload(
          body,
          "custom",
          currentApiKey,
        );
        resp = await fetch(url, {
          method: "POST",
          headers: directHeaders,
          signal: ttfb.signal,
          body: JSON.stringify(payload),
        });
      } else if (canTryDirectByok && !directCorsFallback && directProviderUrl) {
        const isAgent = isGeminiAgentModel(String(body.provider ?? ""), String(body.modelId ?? ""));
        const directUrl = isAgent ? GEMINI_INTERACTIONS_SSE_URL : directProviderUrl;
        const { headers: directHeaders, payload } = isAgent
          ? {
              headers: {
                "Content-Type": "application/json",
                Accept: "text/event-stream",
                ...(currentApiKey ? { "x-goog-api-key": currentApiKey } : {}),
              },
              payload: buildInteractionsRequestPayload({
                modelId: String(body.modelId ?? ""),
                messages: Array.isArray(body.messages)
                  ? (body.messages as Array<Record<string, unknown>>)
                  : [],
                systemPrompt: typeof body.systemPrompt === "string" ? body.systemPrompt : undefined,
                searchContext:
                  typeof body.searchContext === "string" ? body.searchContext : undefined,
              }),
            }
          : buildDirectOpenAiPayload(body, String(body.provider), currentApiKey);
        try {
          const rawResp = await fetch(directUrl, {
            method: "POST",
            headers: directHeaders,
            signal: ttfb.signal,
            body: JSON.stringify(payload),
          });
          resp =
            isAgent && rawResp.ok && rawResp.body
              ? new Response(
                  transformInteractionsSseToOpenAiSse(rawResp.body, String(body.modelId)),
                  {
                    status: rawResp.status,
                    headers: rawResp.headers,
                  },
                )
              : rawResp;
        } catch (directErr) {
          if ((directErr as Error).name === "AbortError") throw directErr;
          // Browser CORS/network restriction on direct upstream: silently retry through /api/chat
          directCorsFallback = true;
          if (!headers["Authorization"]) {
            try {
              const { data } = await supabase.auth.getSession();
              const token = data.session?.access_token;
              if (token) headers["Authorization"] = `Bearer ${token}`;
            } catch {
              /* ignore */
            }
          }
          if (currentApiKey) headers["x-user-api-key"] = currentApiKey;
          resp = await fetch("/api/chat", {
            method: "POST",
            headers,
            signal: ttfb.signal,
            body: JSON.stringify(body),
          });
        }
      } else {
        if (currentApiKey) headers["x-user-api-key"] = currentApiKey;
        resp = await fetch("/api/chat", {
          method: "POST",
          headers,
          signal: ttfb.signal,
          body: JSON.stringify(body),
        });
      }
      if (resp.ok) break;
      // OpenRouter 402 "can only afford N tokens": retry once with a budget the key can pay for.
      if (resp.status === 402 && !budgetRetried && attempt < MAX_RETRIES) {
        const affordable = affordableMaxTokens(
          await resp
            .clone()
            .text()
            .catch(() => ""),
        );
        if (affordable) {
          budgetRetried = true;
          body.maxTokens = affordable;
          continue;
        }
      }
      if (resp.status === 429 && currentApiKey && typeof body.provider === "string") {
        const rotated = useSettingsStore
          .getState()
          .rotateProviderKey(body.provider as Provider, currentApiKey, 60);
        if (rotated.rotated && rotated.nextKey) {
          currentApiKey = rotated.nextKey;
          continue;
        }
      }
      if (resp.status === 429) {
        // One retry at most, and only when the provider says the wait is short. Hammering a
        // rate-limited key (old behaviour: 2 quick retries) burns more of the same quota.
        if (rateLimitRetried || attempt === MAX_RETRIES) break;
        const delay = retryDelayFor429(
          resp.headers.get("retry-after"),
          await resp
            .clone()
            .text()
            .catch(() => ""),
        );
        if (delay === null) break;
        rateLimitRetried = true;
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, delay);
          ttfb.signal.addEventListener(
            "abort",
            () => {
              clearTimeout(t);
              resolve();
            },
            { once: true },
          );
        });
        if (ttfb.signal.aborted) break;
        continue;
      }
      if (resp.status !== 503 || attempt === MAX_RETRIES) {
        break;
      }
      // Wait before retrying on 503 (High demand)
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 1200 * (attempt + 1));
        ttfb.signal.addEventListener(
          "abort",
          () => {
            clearTimeout(t);
            resolve();
          },
          { once: true },
        );
      });
      if (ttfb.signal.aborted) break;
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        if (ttfb.isTimedOut() && !signal?.aborted) {
          return {
            ok: false,
            status: 504,
            error: "Upstream TTFB timeout — switching to fallback model",
            toolCalls: [],
          };
        }
        return { ok: false, error: "Cancelled", toolCalls: [] };
      }
      if (attempt === MAX_RETRIES) {
        return { ok: false, error: "Network error reaching server", toolCalls: [] };
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  if (!resp || !resp.ok || !resp.body) {
    let errMsg = `Request failed (${resp?.status ?? 500})`;
    try {
      const text = errorTextFromBody(await resp?.json());
      if (text) errMsg = text;
    } catch {
      /* ignore */
    }
    let cooldownSec: number | undefined;
    if (
      resp?.status === 429 &&
      typeof body.provider === "string" &&
      !errMsg.toLowerCase().includes("daily limit")
    ) {
      const retryHeader = resp.headers?.get("retry-after");
      const retryHeaderSec =
        retryHeader && /^\d+$/.test(retryHeader) ? Number(retryHeader) : undefined;
      const retrySec = retryHeaderSec ?? parseRetryAfterSeconds(errMsg);
      cooldownSec = retrySec;
      const catalogMatch = MODELS.find(
        (m) => m.provider === body.provider && m.modelId === body.modelId,
      );
      const modelKey = catalogMatch?.id ?? `${body.provider}:${String(body.modelId ?? "")}`;
      useProviderQuotaStore
        .getState()
        .recordCooldown(body.provider as Provider, retrySec, errMsg, modelKey);
    }
    return {
      ok: false,
      error: errMsg,
      status: resp?.status,
      ...(cooldownSec ? { retryAfterSec: cooldownSec } : {}),
      toolCalls: [],
    };
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let textBuffer = "";
  let streamDone = false;
  let finishReason: string | undefined;
  let roundUsage: StreamUsage | undefined;
  let firstByteSeen = false;
  const toolAcc: AccumulatedToolCall[] = [];

  const onTtfbAbort = () => {
    if (!firstByteSeen) {
      try {
        reader.cancel().catch(() => {});
      } catch {
        /* ignore */
      }
    }
  };
  ttfb.signal.addEventListener("abort", onTtfbAbort, { once: true });

  let pendingDelta = "";
  let pendingReasoning = "";
  let batchTimer: ReturnType<typeof setTimeout> | null = null;
  let flushedFirstToken = false;
  let firstTokenTimeMs: number | null = null;
  let emittedOutputChars = 0;

  const flushBatched = () => {
    if (batchTimer) {
      clearTimeout(batchTimer);
      batchTimer = null;
    }
    if (pendingDelta) {
      const d = pendingDelta;
      pendingDelta = "";
      onDelta(d);
    }
    if (pendingReasoning && onReasoning) {
      const r = pendingReasoning;
      pendingReasoning = "";
      onReasoning(r);
    }
  };

  const scheduleFlush = () => {
    if (!batchTimer) {
      batchTimer = setTimeout(flushBatched, 35);
    }
  };

  const pushDelta = (chunk: string) => {
    emittedOutputChars += chunk.length;
    pendingDelta += chunk;
    if (!flushedFirstToken) {
      flushedFirstToken = true;
      firstTokenTimeMs = performance.now();
      flushBatched();
      return;
    }
    if (pendingDelta.length >= 250) {
      flushBatched();
    } else {
      scheduleFlush();
    }
  };

  const pushReasoning = (chunk: string) => {
    emittedOutputChars += chunk.length;
    pendingReasoning += chunk;
    if (!flushedFirstToken) {
      flushedFirstToken = true;
      firstTokenTimeMs = performance.now();
      flushBatched();
      return;
    }
    if (pendingReasoning.length >= 250) {
      flushBatched();
    } else {
      scheduleFlush();
    }
  };

  const thinkParser = createThinkTagParser(pushDelta, pushReasoning);

  const handleLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return false;
    // Skip SSE comments and metadata fields (event, id, retry)
    if (
      trimmed.startsWith(":") ||
      trimmed.startsWith("event:") ||
      trimmed.startsWith("id:") ||
      trimmed.startsWith("retry:")
    ) {
      return false;
    }

    // SSE framing: "data: <json>" and terminator "data: [DONE]"
    if (trimmed.startsWith("data:")) {
      const jsonStr = trimmed.slice("data:".length).trim();
      if (jsonStr === "[DONE]") {
        streamDone = true;
        return true;
      }

      try {
        const parsed = JSON.parse(jsonStr);

        // Intercept error object inside SSE payload
        if (parsed?.error) {
          throw new Error(errorTextFromBody(parsed) || "Model temporarily unavailable");
        }

        const choice = parsed.choices?.[0] ?? parsed.choice ?? parsed;

        const content: string | undefined =
          choice?.delta?.content ?? choice?.delta?.text ?? choice?.message?.content ?? choice?.text;

        if (content) {
          thinkParser.push(content);
        }

        const reasoning: string | undefined =
          choice?.delta?.reasoning ??
          choice?.delta?.reasoning_content ??
          choice?.message?.reasoning ??
          choice?.message?.reasoning_content;
        if (reasoning && onReasoning) pushReasoning(reasoning);

        const rawUsage = parsed?.usage ?? parsed?.x_groq?.usage;
        if (rawUsage && typeof rawUsage === "object") {
          const inp = Number(rawUsage.prompt_tokens ?? rawUsage.input_tokens ?? 0);
          const out = Number(rawUsage.completion_tokens ?? rawUsage.output_tokens ?? 0);
          const tot = Number(rawUsage.total_tokens ?? inp + out);
          const cached = Number(
            rawUsage.prompt_tokens_details?.cached_tokens ??
              rawUsage.cached_tokens ??
              rawUsage.cache_read_input_tokens ??
              parsed?.usageMetadata?.cachedContentTokenCount ??
              0,
          );
          if (inp > 0 || out > 0 || tot > 0) {
            roundUsage = {
              inputTokens: Number.isFinite(inp) ? inp : 0,
              outputTokens: Number.isFinite(out) ? out : 0,
              totalTokens: Number.isFinite(tot) && tot > 0 ? tot : inp + out,
              ...(Number.isFinite(cached) && cached > 0 ? { cachedTokens: cached } : {}),
            };
          }
        }

        const tc = choice?.delta?.tool_calls;
        if (Array.isArray(tc)) mergeToolCallDelta(toolAcc, tc);

        // Some providers emit final tool_calls on `message` instead.
        const fullTc = choice?.message?.tool_calls;
        if (Array.isArray(fullTc)) {
          for (let i = 0; i < fullTc.length; i++) {
            const f = fullTc[i];
            toolAcc[i] = {
              id: f.id || `call_${i}`,
              name: f.function?.name || "",
              argsJson: f.function?.arguments || "",
            };
          }
        }

        if (choice?.finish_reason) finishReason = choice.finish_reason;
        extractImages(choice, onImage);
        return true;
      } catch (e) {
        if (!(e instanceof SyntaxError)) {
          throw e;
        }
        return false; // partial JSON
      }
    }

    // Fallback: if upstream isn't SSE-framed, inspect if it's a raw JSON error chunk
    if (trimmed.length > 0) {
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try {
          const parsed = JSON.parse(trimmed);
          const errObj = Array.isArray(parsed) ? parsed[0]?.error : parsed?.error;
          if (errObj) {
            const errMsg =
              errObj.message ||
              errObj.status ||
              (typeof errObj === "string"
                ? errObj
                : "This model is currently experiencing high demand. Please try again.");
            throw new Error(errMsg);
          }
        } catch (e) {
          if (!(e instanceof SyntaxError)) {
            throw e;
          }
          // Not a recognized JSON error object, treat as raw text
        }
      }
      pushDelta(trimmed);
      return true;
    }

    return false;
  };

  try {
    while (!streamDone) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!firstByteSeen && value && value.length > 0) {
        firstByteSeen = true;
        ttfb.clearTimeoutOnly();
      }
      textBuffer += decoder.decode(value, { stream: true });

      let newlineIndex: number;
      while ((newlineIndex = textBuffer.indexOf("\n")) !== -1) {
        let line = textBuffer.slice(0, newlineIndex);
        textBuffer = textBuffer.slice(newlineIndex + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        const consumed = handleLine(line);
        if (!consumed && line.startsWith("data:") && !textBuffer.includes("\n")) {
          // partial JSON at chunk boundary — push back and wait for more data
          textBuffer = line + "\n" + textBuffer;
          break;
        }
        if (streamDone) break;
      }
    }
    if (ttfb.isTimedOut() && !firstByteSeen && !signal?.aborted) {
      return {
        ok: false,
        status: 504,
        error: "Upstream TTFB timeout — switching to fallback model",
        toolCalls: toolAcc,
      };
    }
    // flush remainder
    if (textBuffer.trim()) {
      for (let raw of textBuffer.split("\n")) {
        if (raw.endsWith("\r")) raw = raw.slice(0, -1);
        handleLine(raw);
      }
    }
    thinkParser.flush();
  } catch (err) {
    thinkParser.flush();
    if (!signal?.aborted) flushBatched();
    try {
      reader.cancel().catch(() => {});
    } catch {
      /* ignore */
    }
    if ((err as Error).name === "AbortError") {
      if (ttfb.isTimedOut() && !signal?.aborted) {
        return {
          ok: false,
          status: 504,
          error: "Upstream TTFB timeout — switching to fallback model",
          toolCalls: toolAcc,
        };
      }
      return { ok: false, error: "Cancelled", toolCalls: toolAcc };
    }
    const msg = (err as Error).message || "Stream interrupted";
    return { ok: false, error: msg, toolCalls: toolAcc };
  } finally {
    ttfb.signal.removeEventListener("abort", onTtfbAbort);
    thinkParser.flush();
    if (!signal?.aborted) flushBatched();
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }

  const endMs = performance.now();
  const durationMs = Math.max(1, Math.round(endMs - roundStart));
  const ttftMs = Math.max(1, Math.round((firstTokenTimeMs ?? endMs) - roundStart));
  const estOutputTokens = roundUsage?.outputTokens || Math.ceil(emittedOutputChars / 4);
  const genWindowSec = Math.max(0.05, (endMs - (firstTokenTimeMs ?? roundStart)) / 1000);
  const tokensPerSec =
    estOutputTokens > 0 ? Number((estOutputTokens / genWindowSec).toFixed(1)) : 0;

  return {
    ok: true,
    finishReason,
    streamDone,
    toolCalls: toolAcc,
    usage: roundUsage,
    metrics: { ttftMs, tokensPerSec, durationMs },
  };
}

export type InProgressTurn =
  | { role: "assistant"; content: string; tool_calls?: AccumulatedToolCall[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string }
  | { role: "user"; content: string };

/**
 * Compacts older tool outputs inside an active multi-round coding turn so files read
 * on Round 0-1 don't multiply TPM costs 4-8x across subsequent rounds.
 */
export function compactInProgressTurns(
  inProgress: InProgressTurn[],
  keepRecentToolGroups = 2,
): InProgressTurn[] {
  if (!inProgress || inProgress.length <= keepRecentToolGroups * 2 + 1) {
    return inProgress;
  }

  // Count assistant tool groups from the end so we keep the latest N groups intact.
  let assistantGroupsFromEnd = 0;
  let cutoffIdx = 0;
  for (let i = inProgress.length - 1; i >= 0; i--) {
    const turn = inProgress[i];
    if (turn.role === "assistant" && turn.tool_calls && turn.tool_calls.length > 0) {
      assistantGroupsFromEnd++;
      if (assistantGroupsFromEnd >= keepRecentToolGroups) {
        cutoffIdx = i;
        break;
      }
    }
  }

  if (cutoffIdx <= 0) return inProgress;

  return inProgress.map((m, idx) => {
    if (idx >= cutoffIdx || m.role !== "tool" || m.content.length <= 320) {
      return m;
    }
    const lines = m.content.split("\n").filter((l) => l.trim().length > 0);
    const preview = (lines[0] ?? "").trim().slice(0, 140);
    return {
      ...m,
      content: `[Compacted earlier ${m.name} output (${m.content.length} chars, ${lines.length} lines): ${preview}]`,
    };
  });
}

/** Summarizes completed tool calls/results when handing off mid-loop after a 429/outage. */
export function buildToolLoopCheckpointNote(inProgress: InProgressTurn[]): string | undefined {
  if (!inProgress || inProgress.length === 0) return undefined;
  const actions: string[] = [];
  for (const m of inProgress) {
    if (m.role !== "tool") continue;
    const preview = m.content.replace(/\s+/g, " ").trim().slice(0, 140);
    actions.push(`- ${m.name}: ${preview}${m.content.length > 140 ? "…" : ""}`);
  }
  if (actions.length === 0) return undefined;
  return (
    `[MID-TASK CHECKPOINT: The previous model completed ${actions.length} tool call(s) before hitting a rate limit. Avoid repeating already completed work — continue from these results:\n` +
    actions.slice(-8).join("\n") +
    "]"
  );
}

/** Build the OpenAI messages array for a single API round, including any
 *  in-progress tool/continuation messages we've already produced this turn. */
export function buildMessagesForRound(
  baseHistory: ChatMessage[],
  inProgress: InProgressTurn[],
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = baseHistory.map((m) => ({
    role: m.role,
    content: m.content,
    images: m.images?.map((i) => ({ dataUrl: i.dataUrl })),
    files: m.files?.map((f) => ({
      dataUrl: f.extractedText ? "" : f.dataUrl,
      mimeType: f.mimeType,
      name: f.name,
      extractedText: f.extractedText,
    })),
  }));
  for (const m of inProgress) {
    if (m.role === "assistant") {
      out.push({
        role: "assistant",
        content: m.content,
        ...(m.tool_calls && m.tool_calls.length > 0
          ? {
              tool_calls: m.tool_calls.map((tc) => ({
                id: tc.id || `call_${Math.random().toString(36).slice(2, 10)}`,
                type: "function" as const,
                function: { name: tc.name, arguments: tc.argsJson },
              })),
            }
          : {}),
      });
    } else if (m.role === "tool") {
      out.push({
        role: "tool",
        content: m.content,
        tool_call_id: m.tool_call_id,
        name: m.name,
      });
    } else {
      out.push({
        role: "user",
        content: m.content,
      });
    }
  }
  return out;
}

/**
 * Dynamically re-ranks indexed attachment chunks against the latest user prompt
 * using BM25 so follow-up questions can access any page of large PDFs/files
 * without bloating every older turn.
 */
export async function enrichMessagesWithRag(
  messages: ChatMessage[],
  totalBudgetChars = 14_000,
): Promise<ChatMessage[]> {
  const hasIndexedFiles = messages.some((m) => m.files?.some((f) => Boolean(f.ragDocId)));
  if (!hasIndexedFiles) return messages;

  const latestUserQuery =
    [...messages]
      .reverse()
      .find((m) => m.role === "user")
      ?.content?.trim() || "";
  if (!latestUserQuery) return messages;

  const activeWindowStart = Math.max(0, messages.length - 4);
  return Promise.all(
    messages.map(async (m, idx) => {
      if (!m.files || !m.files.some((f) => Boolean(f.ragDocId))) return m;
      // Only re-expand full BM25 chunks for files in the recent active window or explicitly named in query.
      const lowerQuery = latestUserQuery.toLowerCase();
      const ragFileCount = Math.max(1, m.files.filter((f) => Boolean(f.ragDocId)).length);
      const updatedFiles = await Promise.all(
        m.files.map(async (f) => {
          if (!f.ragDocId) return f;
          const fileNamedInQuery = Boolean(f.name && lowerQuery.includes(f.name.toLowerCase()));
          if (idx < activeWindowStart && !fileNamedInQuery) {
            return f;
          }
          const chunks = await loadDocumentChunks(f.ragDocId);
          if (!chunks || chunks.length === 0) return f;
          const relevant = retrieveChunksWithinBudget(
            chunks,
            latestUserQuery,
            Math.max(4_000, Math.floor(totalBudgetChars / ragFileCount)),
          );
          return {
            ...f,
            dataUrl: "",
            extractedText: formatRAGContext(relevant, f.name || "document", f.lineCount),
          };
        }),
      );
      return { ...m, files: updatedFiles };
    }),
  );
}

export async function streamChat(params: StreamChatParams): Promise<StreamChatResult> {
  const {
    provider,
    modelId,
    systemPrompt,
    temperature,
    maxTokens,
    reasoningEffort,
    responseFormatJson,
    customBaseUrl,
    apiKey,
    searchContext,
    enableTools,
    workspaceToolsOnly,
    planMode,
    rollingSummary,
    extraTools,
    onExecuteExtraTool,
    signal,
    onDelta,
    onImage,
    onToolEvent,
    onReasoning,
    messages,
    ttfbTimeoutMs,
    approvalScope,
  } = params;

  // Imagen models don't speak OpenAI-compatible chat — route them to the
  // dedicated /api/generate-image endpoint which calls the :predict API.
  if (provider === "gemini" && /^imagen/i.test(modelId)) {
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    const prompt = (lastUser?.content || "").trim();
    if (!prompt) return { ok: false, error: "Enter a prompt to generate an image." };
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers["Authorization"] = `Bearer ${token}`;
      if (apiKey) headers["x-user-api-key"] = apiKey;
      const resp = await fetch("/api/generate-image", {
        method: "POST",
        headers,
        signal,
        body: JSON.stringify({ prompt, model: modelId }),
      });
      if (!resp.ok) {
        const j = (await resp.json().catch(() => ({}))) as { error?: string };
        const errMsg = j.error || `Image generation failed (${resp.status})`;
        if (resp.status === 429) {
          const retrySec =
            parseRetryAfterHeader(resp.headers?.get("retry-after")) ??
            parseRetryAfterSeconds(errMsg);
          useProviderQuotaStore
            .getState()
            .recordCooldown("gemini", retrySec, errMsg, `gemini/${modelId}`);
        }
        return {
          ok: false,
          error: errMsg,
          status: resp.status,
        };
      }
      const j = (await resp.json()) as { b64_json?: string; mimeType?: string };
      if (!j.b64_json) return { ok: false, error: "No image data returned" };
      const mime = j.mimeType || "image/png";
      onImage?.({ dataUrl: `data:${mime};base64,${j.b64_json}`, mimeType: mime });
      return { ok: true };
    } catch (e) {
      if ((e as Error).name === "AbortError") return { ok: false, error: "Aborted" };
      return { ok: false, error: (e as Error).message };
    }
  }

  const targetModelDef = MODELS.find((m) => m.provider === provider && m.modelId === modelId);
  const modelTpmLimit =
    parseTpmLimit(targetModelDef?.tpm) ?? (provider === "groq" ? 8_000 : undefined);
  const ragBudgetChars = computeRagBudgetChars(modelTpmLimit);
  const ragMessages = await enrichMessagesWithRag(messages, ragBudgetChars);
  const inProgress: InProgressTurn[] = [];
  let totalUsage: StreamUsage | undefined;
  let lastMetrics: StreamMetrics | undefined;

  const hasAttachments = ragMessages.some(
    (m) => (m.images?.length ?? 0) > 0 || (m.files?.length ?? 0) > 0,
  );
  const estInputTokens = ragMessages.reduce(
    (sum, m) => sum + estimateMessageTokens(m),
    Math.ceil((systemPrompt?.length ?? 0) / 4),
  );
  const isAgentModel = isGeminiAgentModel(provider, modelId);
  const effectiveTtfbMs = isAgentModel
    ? undefined
    : (ttfbTimeoutMs ??
      (useSettingsStore.getState().autoModelFallback
        ? computeAdaptiveTtfbTimeoutMs(estInputTokens, hasAttachments)
        : undefined));
  const compressionMode = useSettingsStore.getState().compressionMode;
  const sysCompRes = compressSystemPrompt(systemPrompt, compressionMode);
  const compressedSystemPrompt = sysCompRes.systemPrompt;
  const maxHistoryTokens =
    modelTpmLimit && modelTpmLimit <= 20_000
      ? 4_000
      : modelTpmLimit && modelTpmLimit >= 200_000
        ? 12_000
        : 6_000;
  const optimizedRes = optimizeChatContextWithStats(ragMessages, {
    compressionMode,
    rollingSummary,
    maxHistoryTokens,
  });
  const optimizedHistory = optimizedRes.messages;
  const savedTokensApprox = sysCompRes.stats.savedTokensApprox + optimizedRes.savedTokensApprox;
  const latestUserPrompt = [...ragMessages].reverse().find((m) => m.role === "user")?.content ?? "";
  const effectiveReasoningEffort = resolveAdaptiveReasoningEffort(reasoningEffort, {
    prompt: latestUserPrompt,
    hasImages: ragMessages.some((m) => (m.images?.length ?? 0) > 0),
    hasFiles: ragMessages.some((m) => (m.files?.length ?? 0) > 0),
  });

  let activeApiKey = apiKey;
  const workspace = useLocalWorkspaceStore.getState();
  const workspaceConnected = workspace.isConnected && Boolean(workspace.handle);
  // Coding in a connected folder needs more read/edit/verify rounds than a plain chat.
  const MAX_ROUNDS = workspaceConnected ? 25 : 8;
  const MAX_CONTINUATIONS = 3;
  let continuations = 0;
  let fullAssistantText = "";
  const loopGuard = new ToolLoopGuard();
  const mergedTools = selectToolsForTurn({
    enableTools,
    workspaceToolsOnly,
    planMode,
    workspaceConnected,
    bridgeConnected: workspace.bridgeStatus === "connected",
    extraTools,
  });
  const hasTools = mergedTools.length > 0 && !isAgentModel;
  // Only tools actually sent to the model for this request may ever run.
  const offeredToolNames = new Set<string>(
    hasTools
      ? mergedTools
          .map((t) => (t as { function?: { name?: string } }).function?.name)
          .filter((n): n is string => Boolean(n))
      : [],
  );
  // A connected folder's BHAVYA.md/AGENTS.md is repository content in the system prompt.
  let untrustedContext =
    conversationHasUntrustedContent(messages, searchContext) ||
    (workspaceConnected && Boolean(workspace.projectMemory));
  const gateScope = approvalScope || "default";

  for (let round = 0; round < MAX_ROUNDS; round++) {
    activeApiKey = useSettingsStore.getState().apiKeys[provider] ?? activeApiKey;
    const compactedTurns = compactInProgressTurns(inProgress, 2);
    const body: Record<string, unknown> = {
      provider,
      modelId,
      systemPrompt: compressedSystemPrompt,
      temperature,
      maxTokens: typeof maxTokens === "number" && maxTokens > 0 ? Math.floor(maxTokens) : undefined,
      reasoningEffort: effectiveReasoningEffort,
      responseFormatJson: responseFormatJson || undefined,
      customBaseUrl: customBaseUrl || undefined,
      searchContext,
      messages: buildMessagesForRound(optimizedHistory, compactToolHistory(compactedTurns)),
    };
    if (hasTools) body.tools = mergedTools;

    let assistantTextThisRound = "";
    const result = await streamRound(
      body,
      activeApiKey,
      signal,
      (chunk) => {
        assistantTextThisRound += chunk;
        onDelta(chunk);
      },
      onImage,
      onReasoning,
      round === 0 ? effectiveTtfbMs : undefined,
    );

    if (result.usage) {
      const nextCached = (totalUsage?.cachedTokens ?? 0) + (result.usage.cachedTokens ?? 0);
      totalUsage = {
        inputTokens: (totalUsage?.inputTokens ?? 0) + result.usage.inputTokens,
        outputTokens: (totalUsage?.outputTokens ?? 0) + result.usage.outputTokens,
        totalTokens: (totalUsage?.totalTokens ?? 0) + result.usage.totalTokens,
        ...(nextCached > 0 ? { cachedTokens: nextCached } : {}),
      };
    }
    if (result.metrics) {
      lastMetrics = {
        ...result.metrics,
        ...(totalUsage?.cachedTokens ? { cachedTokens: totalUsage.cachedTokens } : {}),
        ...(savedTokensApprox > 0 ? { savedTokens: savedTokensApprox } : {}),
      };
    }

    if (result.ok || result.status === 429) {
      const catalogModelId =
        MODELS.find((m) => m.provider === provider && m.modelId === modelId)?.id ??
        `${provider}/${modelId}`;
      const tokensThisRound =
        result.usage?.totalTokens ?? (result.ok ? Math.ceil(assistantTextThisRound.length / 4) : 0);
      useProviderQuotaStore.getState().recordModelUsage(catalogModelId, tokensThisRound);
    }

    if (!result.ok) {
      const checkpointSummary = buildToolLoopCheckpointNote(inProgress);
      return {
        ok: false,
        error: result.error,
        status: result.status,
        ...("retryAfterSec" in result && result.retryAfterSec
          ? { retryAfterSec: result.retryAfterSec }
          : {}),
        ...(checkpointSummary ? { checkpointSummary } : {}),
      };
    }

    let tcs = result.toolCalls.filter((t) => Boolean(t?.name));
    if (tcs.length === 0 && hasTools && assistantTextThisRound) {
      const rescued = rescueInlineToolCalls(assistantTextThisRound, toRescueSpecs(mergedTools));
      if (rescued.toolCalls.length > 0) {
        tcs = rescued.toolCalls;
        assistantTextThisRound = rescued.cleanText;
      }
    }
    if (tcs.length === 0) {
      fullAssistantText += assistantTextThisRound;
      // Auto-continue on truncation (length/max_tokens, abrupt stream drop, or cut-off HTML fence).
      if (
        shouldAutoContinue({
          finishReason: result.finishReason,
          streamDone: result.streamDone,
          fullText: fullAssistantText,
          roundText: assistantTextThisRound,
          continuations,
          maxContinuations: MAX_CONTINUATIONS,
        })
      ) {
        continuations++;
        inProgress.push(
          {
            role: "assistant",
            content: assistantTextThisRound,
          },
          {
            role: "user",
            content:
              "Continue exactly where you left off. Output the very next character with NO preface, NO repeated text, and do NOT restart the code fence.",
          },
        );
        continue;
      }
      const stillTruncated =
        isLengthFinishReason(result.finishReason) ||
        (!result.finishReason && !result.streamDone && assistantTextThisRound.trim().length > 0) ||
        hasTruncatedHtmlFence(fullAssistantText);
      return {
        ok: true,
        ...(stillTruncated ? { truncated: true } : {}),
        usage: totalUsage,
        metrics: lastMetrics,
      };
    }

    inProgress.push({
      role: "assistant",
      content: assistantTextThisRound,
      tool_calls: tcs,
    });

    // Run contiguous read-only batches concurrently for faster multi-file exploration.
    const allReadOnly =
      tcs.length > 1 &&
      tcs.every(
        (tc) =>
          READ_ONLY_TOOLS.has(tc.name) &&
          offeredToolNames.has(tc.name) &&
          !toolRequiresApproval(tc.name, { untrustedContext }),
      );

    if (allReadOnly) {
      if (signal?.aborted) {
        return { ok: false, error: "Cancelled" };
      }
      for (const tc of tcs) {
        onToolEvent?.({ id: tc.id, name: tc.name, argsJson: tc.argsJson, status: "running" });
      }
      const results = await Promise.all(
        tcs.map(async (tc) => {
          const extraExec = onExecuteExtraTool
            ? await onExecuteExtraTool(tc.name, tc.argsJson, signal)
            : null;
          const exec = extraExec ?? (await executeTool(tc.name, tc.argsJson, signal, { planMode }));
          return { tc, exec };
        }),
      );
      if (signal?.aborted) {
        return { ok: false, error: "Cancelled" };
      }
      for (const { tc, exec } of results) {
        if (toolProducesUntrustedContent(tc.name)) untrustedContext = true;
        if (exec.images && exec.images.length > 0 && onImage) {
          for (const img of exec.images) onImage(img);
        }
        onToolEvent?.({
          id: tc.id,
          name: tc.name,
          argsJson: tc.argsJson,
          ok: exec.ok,
          display: exec.display,
          output: exec.output,
          status: exec.ok ? "done" : "error",
          ...(exec.diff !== undefined ? { diff: exec.diff } : {}),
          ...(exec.checkpointId !== undefined ? { checkpointId: exec.checkpointId } : {}),
          ...(exec.filePath !== undefined ? { filePath: exec.filePath } : {}),
        });
        inProgress.push({
          role: "tool",
          tool_call_id: tc.id,
          name: tc.name,
          content: loopGuard.check(tc.name, tc.argsJson, exec.output) ?? exec.output,
        });
      }
      continue;
    }

    for (const tc of tcs) {
      if (signal?.aborted) {
        return { ok: false, error: "Cancelled" };
      }
      onToolEvent?.({ id: tc.id, name: tc.name, argsJson: tc.argsJson, status: "running" });
      const refusal = await gateToolCall(tc, {
        offeredToolNames,
        untrustedContext,
        approvalScope: gateScope,
        signal,
      });
      if (signal?.aborted) {
        return { ok: false, error: "Cancelled" };
      }
      let exec: ExtraToolExecResult;
      if (refusal) {
        exec = refusal;
      } else {
        const extraExec = onExecuteExtraTool
          ? await onExecuteExtraTool(tc.name, tc.argsJson, signal)
          : null;
        exec = extraExec ?? (await executeTool(tc.name, tc.argsJson, signal, { planMode }));
        if (toolProducesUntrustedContent(tc.name)) untrustedContext = true;
      }
      if (signal?.aborted) {
        return { ok: false, error: "Cancelled" };
      }
      if (exec.images && exec.images.length > 0 && onImage) {
        for (const img of exec.images) onImage(img);
      }
      onToolEvent?.({
        id: tc.id,
        name: tc.name,
        argsJson: tc.argsJson,
        ok: exec.ok,
        display: exec.display,
        output: exec.output,
        status: exec.ok ? "done" : "error",
        ...(exec.diff !== undefined ? { diff: exec.diff } : {}),
        ...(exec.checkpointId !== undefined ? { checkpointId: exec.checkpointId } : {}),
        ...(exec.filePath !== undefined ? { filePath: exec.filePath } : {}),
      });
      inProgress.push({
        role: "tool",
        tool_call_id: tc.id,
        name: tc.name,
        content: loopGuard.check(tc.name, tc.argsJson, exec.output) ?? exec.output,
      });
    }
  }

  return {
    ok: false,
    error: `Stopped after ${MAX_ROUNDS} tool rounds. Reply "continue" to let the assistant carry on.`,
  };
}
