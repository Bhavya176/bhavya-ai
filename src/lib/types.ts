export type Role = "system" | "user" | "assistant";

export interface MessageImage {
  /** data URL (base64) — kept inline so it survives reload + cloud sync as text */
  dataUrl: string;
  mimeType: string;
  /** small label, usually filename */
  name?: string;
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
  /** images produced by an image-gen model (assistant output) */
  generatedImages?: MessageImage[];
  /** web-search citations attached to assistant replies */
  citations?: Citation[];
}

export interface Conversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  modelId: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number; // 0 or undefined = no cap
  createdAt: number;
  updatedAt: number;
}

export interface SavedPrompt {
  id: string;
  name: string;
  /** "/slash" command, lower-case, no spaces */
  slug: string;
  body: string;
}
