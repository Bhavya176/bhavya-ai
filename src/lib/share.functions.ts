// Public share-link server functions.
// - getSharedConversation: anonymous; reads conversation + messages by share_id
// - setConversationShare: authenticated; toggles a share_id on the user's chat

import { createClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Share ids are 16-char base64url slugs (see randomShareId).
const shareIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);

const shareMessageSchema = z.object({
  id: z.string().uuid(),
  role: z.enum(["system", "user", "assistant"]),
  content: z.string().max(120_000),
  modelId: z.string().max(200).optional(),
  modelLabel: z.string().max(200).optional(),
  createdAt: z.number().finite().nonnegative().max(8_640_000_000_000).optional(),
});

const setShareSchema = z.object({
  conversationId: z.string().uuid(),
  enabled: z.boolean(),
  title: z.string().max(200).optional(),
  modelId: z.string().max(200).optional(),
  // Invalid entries (e.g. legacy non-UUID ids) are dropped rather than
  // failing the whole share; the count cap still bounds the payload.
  messages: z
    .array(z.unknown())
    .max(500)
    .optional()
    .transform((arr) =>
      arr?.flatMap((m) => {
        const r = shareMessageSchema.safeParse(m);
        return r.success ? [r.data] : [];
      }),
    ),
});

const conversationIdSchema = z.object({ conversationId: z.string().uuid() });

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
  .validator((d: { shareId: string }) => {
    const parsed = shareIdSchema.safeParse(d?.shareId);
    return { shareId: parsed.success ? parsed.data : "" };
  })
  .handler(async ({ data }): Promise<SharedConversation | null> => {
    const shareId = data.shareId;
    if (!shareId) return null;

    const sbUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const anonKey =
      process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY;

    if (sbUrl && serviceKey) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: conv } = await supabaseAdmin
        .from("conversations")
        .select("id,user_id,title,model_id,created_at,updated_at")
        .eq("share_id", shareId)
        .maybeSingle();
      if (!conv) return null;

      // Only the owner's messages: rows another user attached to this
      // conversation id must never appear on the public page.
      const { data: msgs } = await supabaseAdmin
        .from("messages")
        .select("id,role,content,model_label,created_at")
        .eq("conversation_id", conv.id)
        .eq("user_id", conv.user_id)
        .neq("role", "system")
        .order("created_at", { ascending: true });

      return {
        // Public payload is keyed by the share id, never the internal UUID.
        id: shareId,
        title: conv.title,
        modelId: conv.model_id,
        createdAt: conv.created_at,
        updatedAt: conv.updated_at,
        messages: (msgs ?? []).map((m) => ({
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
    }) => setShareSchema.parse(d),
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
      if (insErr) {
        console.error("[share] conversation upsert failed:", insErr.message);
        throw new Response("Could not create the shared conversation", { status: 500 });
      }
    }

    if (data.enabled && data.messages && data.messages.length > 0) {
      const { count } = await supabase
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("conversation_id", data.conversationId)
        .eq("user_id", userId);

      if (!count || count < data.messages.length) {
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
          if (msgErr) {
            console.error("[share] message upsert failed:", msgErr.message);
            throw new Response("Could not save the shared messages", { status: 500 });
          }
        }
      }
    }

    if (!data.enabled) {
      const { error: unshareErr } = await supabase
        .from("conversations")
        .update({ share_id: null })
        .eq("id", data.conversationId)
        .eq("user_id", userId);
      if (unshareErr) {
        console.error("[share] unshare failed:", unshareErr.message);
        throw new Response("Could not disable sharing", { status: 500 });
      }
      return { shareId: null as string | null };
    }

    if (existing?.share_id) return { shareId: existing.share_id };

    const shareId = randomShareId();
    const { error: upErr } = await supabase
      .from("conversations")
      .update({ share_id: shareId })
      .eq("id", data.conversationId)
      .eq("user_id", userId);
    if (upErr) {
      console.error("[share] share id update failed:", upErr.message);
      throw new Response("Could not enable sharing", { status: 500 });
    }
    return { shareId };
  });

export const getConversationShareState = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: { conversationId: string }) => conversationIdSchema.parse(d))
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
