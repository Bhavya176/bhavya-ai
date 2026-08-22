// Public share-link server functions.
// - getSharedConversation: anonymous; reads conversation + messages by share_id
// - setConversationShare: authenticated; toggles a share_id on the user's chat

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export interface SharedMessage {
  id: string;
  role: "system" | "user" | "assistant";
  content: string;
  modelLabel: string | null;
  createdAt: string;
}

export interface SharedConversation {
  id: string;
  title: string;
  modelId: string;
  createdAt: string;
  updatedAt: string;
  messages: SharedMessage[];
}

export const getSharedConversation = createServerFn({ method: "GET" })
  .inputValidator((d: { shareId: string }) => d)
  .handler(async ({ data }): Promise<SharedConversation | null> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const shareId = (data.shareId || "").trim();
    if (!shareId || shareId.length > 64) return null;

    const { data: conv } = await supabaseAdmin
      .from("conversations")
      .select("id,title,model_id,created_at,updated_at")
      .eq("share_id", shareId)
      .maybeSingle();
    if (!conv) return null;

    const { data: msgs } = await supabaseAdmin
      .from("messages")
      .select("id,role,content,model_label,created_at")
      .eq("conversation_id", conv.id)
      .order("created_at", { ascending: true });

    return {
      id: conv.id,
      title: conv.title,
      modelId: conv.model_id,
      createdAt: conv.created_at,
      updatedAt: conv.updated_at,
      messages: (msgs ?? [])
        .filter((m) => m.role !== "system")
        .map((m) => ({
          id: m.id,
          role: m.role as SharedMessage["role"],
          content: m.content,
          modelLabel: m.model_label,
          createdAt: m.created_at,
        })),
    };
  });

function randomShareId(): string {
  // 16-char url-safe slug
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export const setConversationShare = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: {
      conversationId: string;
      enabled: boolean;
      title?: string;
      modelId?: string;
    }) => d,
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: existing } = await supabase
      .from("conversations")
      .select("id,share_id")
      .eq("id", data.conversationId)
      .eq("user_id", userId)
      .maybeSingle();

    // If the conversation hasn't synced to cloud yet, create a minimal row
    // so sharing works on brand-new chats.
    if (!existing) {
      if (!data.enabled) return { shareId: null as string | null };
      const nowIso = new Date().toISOString();
      const { error: insErr } = await supabase.from("conversations").insert({
        id: data.conversationId,
        user_id: userId,
        title: data.title ?? "Shared chat",
        model_id: data.modelId ?? "google/gemini-3.5-flash",
        created_at: nowIso,
        updated_at: nowIso,
      });
      if (insErr) throw new Response(insErr.message, { status: 500 });
    }

    if (!data.enabled) {
      await supabase
        .from("conversations")
        .update({ share_id: null })
        .eq("id", data.conversationId);
      return { shareId: null as string | null };
    }

    if (existing?.share_id) return { shareId: existing.share_id };

    const shareId = randomShareId();
    const { error: upErr } = await supabase
      .from("conversations")
      .update({ share_id: shareId })
      .eq("id", data.conversationId);
    if (upErr) throw new Response(upErr.message, { status: 500 });
    return { shareId };
  });

export const getConversationShareState = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { conversationId: string }) => d)
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: row } = await supabase
      .from("conversations")
      .select("share_id")
      .eq("id", data.conversationId)
      .eq("user_id", userId)
      .maybeSingle();
    return { shareId: row?.share_id ?? null };
  });
