// Public share-link server functions.
// - getSharedConversation: anonymous; reads conversation + messages by share_id
// - setConversationShare: authenticated; toggles a share_id on the user's chat

import { createClient } from "@supabase/supabase-js";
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

export interface ShareMessageInput {
  id: string;
  role: "system" | "user" | "assistant";
  content: string;
  modelId?: string;
  modelLabel?: string;
  createdAt: number;
}

export const getSharedConversation = createServerFn({ method: "GET" })
  .validator((d: { shareId: string }) => d)
  .handler(async ({ data }): Promise<SharedConversation | null> => {
    const shareId = (data.shareId || "").trim();
    if (!shareId || shareId.length > 64) return null;

    const sbUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const anonKey =
      process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY;

    if (sbUrl && serviceKey) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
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
    }

    if (!sbUrl || !anonKey) return null;
    const publicClient = createClient(sbUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: shared, error } = await publicClient.rpc("get_shared_conversation", {
      p_share_id: shareId,
    });
    if (error || !shared) return null;
    return shared as SharedConversation;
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
  .validator(
    (d: {
      conversationId: string;
      enabled: boolean;
      title?: string;
      modelId?: string;
      messages?: ShareMessageInput[];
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

    // If the conversation hasn't synced to cloud yet (e.g. brand-new or Local-Only mode),
    // upsert the conversation and its messages so the shared link is never empty.
    if (!existing) {
      if (!data.enabled) return { shareId: null as string | null };
      const nowIso = new Date().toISOString();
      const { error: insErr } = await supabase.from("conversations").upsert(
        {
          id: data.conversationId,
          user_id: userId,
          title: data.title ?? "Shared chat",
          model_id: data.modelId ?? "gemini/gemini-3.8-flash",
          created_at: nowIso,
          updated_at: nowIso,
        },
        { onConflict: "id" },
      );
      if (insErr) throw new Response(insErr.message, { status: 500 });
    }

    if (data.enabled && data.messages && data.messages.length > 0) {
      const { count } = await supabase
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("conversation_id", data.conversationId);

      if (!count || count === 0) {
        const msgRows = data.messages
          .filter((m) => m.role === "user" || m.role === "assistant" || m.role === "system")
          .map((m) => ({
            id: m.id,
            conversation_id: data.conversationId,
            user_id: userId,
            role: m.role,
            content: m.content,
            model_id: m.modelId ?? null,
            model_label: m.modelLabel ?? null,
            created_at: new Date(m.createdAt || Date.now()).toISOString(),
          }));
        if (msgRows.length > 0) {
          const { error: msgErr } = await supabase
            .from("messages")
            .upsert(msgRows, { onConflict: "id" });
          if (msgErr) throw new Response(msgErr.message, { status: 500 });
        }
      }
    }

    if (!data.enabled) {
      await supabase.from("conversations").update({ share_id: null }).eq("id", data.conversationId);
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
  .validator((d: { conversationId: string }) => d)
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
