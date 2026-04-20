export type Role = "system" | "user" | "assistant";

export interface ChatMessage {
  id: string;
  role: Role;
  content: string;
  modelId?: string;
  modelLabel?: string;
  createdAt: number;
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
