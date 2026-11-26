// Cloud-synced usage tracking. Each completed assistant turn logs one row.
// Token counts are estimated client-side (~chars/4) unless the streaming
// response surfaced real counts (none of our providers do via SSE today).

import { supabase } from "@/integrations/supabase/client";
import type { ChatMessage } from "./types";
import type { Provider } from "./models";

function estimateTokens(text: string): number {
  if (!text) return 0;
  // Rough heuristic — good enough for trend charts. ~4 chars/token.
  return Math.max(1, Math.round(text.length / 4));
}

function historyTokens(msgs: ChatMessage[]): number {
  return msgs.reduce((sum, m) => sum + estimateTokens(m.content || ""), 0);
}

export interface LogUsageInput {
  modelId: string;
  provider: Provider;
  conversationId?: string;
  history: ChatMessage[]; // messages sent as input (excluding the assistant reply)
  output: string; // assistant final text
  usage?: {
    inputTokens: number;
    outputTokens: number;
    totalTokens?: number;
  };
}

export async function logUsage(input: LogUsageInput): Promise<void> {
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return; // signed-out users skip cloud sync
    const inputTokens =
      input.usage && input.usage.inputTokens > 0
        ? input.usage.inputTokens
        : historyTokens(input.history);
    const outputTokens =
      input.usage && input.usage.outputTokens > 0
        ? input.usage.outputTokens
        : estimateTokens(input.output);
    const totalTokens =
      input.usage && input.usage.totalTokens && input.usage.totalTokens > 0
        ? input.usage.totalTokens
        : inputTokens + outputTokens;
    await supabase.from("usage_events").insert({
      user_id: user.id,
      conversation_id: input.conversationId ?? null,
      model_id: input.modelId,
      provider: input.provider,
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      total_tokens: totalTokens,
    });
  } catch {
    // best-effort — never break the chat flow
  }
}

export interface UsageRow {
  id: string;
  model_id: string;
  provider: string | null;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  created_at: string;
}

export async function fetchUsage(days = 30): Promise<UsageRow[]> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from("usage_events")
    .select("id,model_id,provider,input_tokens,output_tokens,total_tokens,created_at")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(5000);
  if (error) throw error;
  return (data ?? []) as UsageRow[];
}
