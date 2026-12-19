import type { ReasoningEffort } from "./reasoningControl";

export type Role = "system" | "user" | "assistant" | "tool";

export interface ToolInvocation {
  id: string;
  name: string;
  /** Raw JSON arguments string from the model. */
  argsJson: string;
  /** Compact one-line summary, shown in the UI bubble. */
  display?: string;
  /** Full output passed back to the model. */
  output?: string;
  ok?: boolean;
  /** "running" | "done" | "error" — drives UI spinner. */
  status: "running" | "done" | "error";
  /** Optional compact unified diff for local file edits. */
  diff?: string;
  /** Undo checkpoint identifier in localWorkspaceStore. */
  checkpointId?: string;
  /** Local file path modified by this invocation. */
  filePath?: string;
}

export interface MessageImage {
  /** data URL (base64) — kept inline so it survives reload + cloud sync as text */
  dataUrl: string;
  mimeType: string;
  /** small label, usually filename */
  name?: string;
}

export interface TablePreviewData {
  headers: string[];
  rows: string[][];
  totalRows: number;
  totalCols: number;
}

export interface MessageFile {
  /** data URL (base64) for PDFs and other documents */
  dataUrl: string;
  mimeType: string;
  name?: string;
  /** Extracted text content for text-based files (txt, md, code, json, etc.) */
  extractedText?: string;
  sizeBytes?: number;
  lineCount?: number;
  fileType?: "csv" | "excel" | "code" | "pdf" | "json" | "document" | "other";
  tableData?: TablePreviewData;
  /** Reference ID to full client-side chunk index in documentRAGStore for per-turn BM25 retrieval. */
  ragDocId?: string;
}

export interface MessageLatencyStats {
  ttftMs: number;
  tokensPerSec: number;
  racedFrom?: string;
  /** Prompt tokens served from provider KV/prefix cache when reported. */
  cachedTokens?: number;
  /** Approximate input tokens saved by prompt/context compression. */
  savedTokens?: number;
}

export interface MessageVerification {
  status: "checking" | "verified" | "caution" | "error";
  summary: string;
  verifierLabel: string;
}

export interface MessageVersion {
  content: string;
  reasoning?: string;
  modelId?: string;
  modelLabel?: string;
  generatedImages?: MessageImage[];
  citations?: Citation[];
  latencyStats?: MessageLatencyStats;
  createdAt: number;
}

export interface Citation {
  title: string;
  url: string;
  snippet?: string;
}

export interface ChatMessage {
  id: string;
  role: Role;
  content: string;
  modelId?: string;
  modelLabel?: string;
  createdAt: number;
  /** images attached by the user (multimodal input) */
  images?: MessageImage[];
  /** files (PDFs, documents) attached by the user */
  files?: MessageFile[];
  /** images produced by an image-gen model (assistant output) */
  generatedImages?: MessageImage[];
  /** web-search citations attached to assistant replies */
  citations?: Citation[];
  /** tool calls executed during this assistant turn (function calling) */
  toolInvocations?: ToolInvocation[];
  /** Streaming "thinking" / reasoning content from reasoning models. */
  reasoning?: string;
  /** Live TTFT / throughput speed recorded for this response. */
  latencyStats?: MessageLatencyStats;
  /** True when answered instantaneously from local semantic cache. */
  cachedHit?: boolean;
  /** True when generated in read-only Plan Mode and awaiting execution approval. */
  isPlan?: boolean;
  /** Optional silent secondary-model verification verdict. */
  verification?: MessageVerification;
  /** All saved response versions, including the currently generated response
   * after a regeneration. `content` is the currently selected projection. */
  variants?: MessageVersion[];
  /** Index of the currently displayed saved version. */
  variantIndex?: number;
}

export interface ConversationSummary {
  text: string;
  coveredCount: number;
  updatedAt: number;
}

export interface Conversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  modelId: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number; // 0 or undefined = no cap
  reasoningEffort?: ReasoningEffort;
  /** Enforce structured `{ type: "json_object" }` output when supported by the provider. */
  responseFormatJson?: boolean;
  /** Rolling compacted summary of older turns (zero-token or AI-refreshed). */
  rollingSummary?: ConversationSummary;
  /** When set, this conversation is pinned/favorited to the top of the sidebar. */
  pinnedAt?: number;
  /** Folder this conversation belongs to (null = no folder). */
  folderId?: string | null;
  /** Agent persona applied to this conversation. */
  agentId?: string | null;
  createdAt: number;
  updatedAt: number;
  /** When true, this is a temporary/incognito chat: neither stored in IndexedDB nor Supabase. */
  isTemporary?: boolean;
}

export interface SavedPrompt {
  id: string;
  name: string;
  /** "/slash" command, lower-case, no spaces */
  slug: string;
  body: string;
}

export interface Folder {
  id: string;
  name: string;
  emoji: string;
  createdAt: number;
}
