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
  createdAt: number;
  updatedAt: number;
}
