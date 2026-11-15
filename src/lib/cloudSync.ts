// Cloud sync: keeps the local Zustand chat store and settings store in sync
// with Supabase whenever the user is signed in. While signed out, everything
// stays in localStorage exactly like before.
//
// On sign-in:
//   1. If the cloud has any conversations, replace local with cloud.
//      (Local-only chats are merged once via "first-login migration" below.)
//   2. If cloud is empty AND local has chats, push local chats up (one-time
//      migration so people don't lose work when they finally sign in).
//   3. Same logic for API keys (cloud → local, with first-login migration).
//
// While signed in:
//   - Every chatStore mutation that affects persisted data is mirrored to
//     Supabase via best-effort upserts (debounced for messages-while-streaming).
//   - Every settings mutation (api keys, defaults) is mirrored.
//
// On sign-out:
//   - Local store is cleared so the next user doesn't see leftover data.

import { useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "./auth";
import { useChatStore } from "./chatStore";
import { useSettingsStore } from "./settingsStore";
import type {
  ChatMessage,
  Conversation,
  MessageFile,
  MessageImage,
  Citation,
  ToolInvocation,
  MessageVersion,
} from "./types";
import type { Provider } from "./models";

const MIGRATED_FLAG_KEY = "bhavya-ai-cloud-migrated-v1";

interface DbConversation {
  id: string;
  user_id: string;
  title: string;
  model_id: string;
  system_prompt: string | null;
  temperature: number | null;
  max_tokens: number | null;
  created_at: string;
  updated_at: string;
}

interface DbMessage {
  id: string;
  conversation_id: string;
  user_id: string;
  role: "system" | "user" | "assistant";
  content: string;
  model_id: string | null;
  model_label: string | null;
  created_at: string;
  images: MessageImage[] | null;
  files?: MessageFile[] | null;
  generated_images?: MessageImage[] | null;
  reasoning?: string | null;
  tool_invocations?: ToolInvocation[] | null;
  variants?: MessageVersion[] | null;
  citations: Citation[] | null;
}

interface DbApiKey {
  user_id: string;
  provider: Provider;
  api_key: string;
}

function dbConvToLocal(c: DbConversation, msgs: DbMessage[]): Conversation {
  return {
    id: c.id,
    title: c.title,
    modelId: c.model_id,
    systemPrompt: c.system_prompt ?? undefined,
    temperature: c.temperature ?? undefined,
    maxTokens: c.max_tokens ?? undefined,
    createdAt: new Date(c.created_at).getTime(),
    updatedAt: new Date(c.updated_at).getTime(),
    messages: msgs
      .filter((m) => m.conversation_id === c.id)
      .sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at))
      .map<ChatMessage>((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        modelId: m.model_id ?? undefined,
        modelLabel: m.model_label ?? undefined,
        createdAt: new Date(m.created_at).getTime(),
        images: m.images ?? undefined,
        files: m.files ?? undefined,
        generatedImages: m.generated_images ?? undefined,
        reasoning: m.reasoning ?? undefined,
        toolInvocations: m.tool_invocations ?? undefined,
        variants: m.variants ?? undefined,
        variantIndex: m.variants?.length ? 0 : undefined,
        citations: m.citations ?? undefined,
      })),
  };
}

async function pullCloud(userId: string): Promise<{
  conversations: Conversation[];
  apiKeys: Partial<Record<Provider, string>>;
}> {
  const [convRes, msgRes, keyRes] = await Promise.all([
    supabase.from("conversations").select("*").order("updated_at", { ascending: false }),
    supabase.from("messages").select("*").eq("user_id", userId),
    supabase.from("user_api_keys").select("*").eq("user_id", userId),
  ]);

  if (convRes.error || msgRes.error || keyRes.error) {
    throw new Error(
      convRes.error?.message ??
        msgRes.error?.message ??
        keyRes.error?.message ??
        "Cloud sync failed",
    );
  }

  const convs = (convRes.data ?? []) as DbConversation[];
  const msgs = (msgRes.data ?? []) as DbMessage[];
  const keys = (keyRes.data ?? []) as DbApiKey[];

  const apiKeys: Partial<Record<Provider, string>> = {};
  for (const k of keys) apiKeys[k.provider] = k.api_key;

  return {
    conversations: convs.map((c) => dbConvToLocal(c, msgs)),
    apiKeys,
  };
}

let remoteHasRichColumns: boolean | null = null;

function toBaseMessageRow(row: Record<string, unknown>) {
  return {
    id: row.id,
    conversation_id: row.conversation_id,
    user_id: row.user_id,
    role: row.role,
    content: row.content,
    model_id: row.model_id,
    model_label: row.model_label,
    created_at: row.created_at,
    images: row.images,
    citations: row.citations,
  };
}

async function safeUpsertMessages(rows: Array<Record<string, unknown>>) {
  if (rows.length === 0) return;

  if (remoteHasRichColumns === false) {
    const baseRows = rows.map(toBaseMessageRow);
    const { error } = await supabase
      .from("messages")
      .upsert(baseRows as never, { onConflict: "id" });
    if (error) console.warn("[cloudSync] base message sync error:", error.message);
    return;
  }

  const res = await supabase.from("messages").upsert(rows as never, { onConflict: "id" });
  if (res.error) {
    const isColumnError =
      res.error.code === "PGRST204" ||
      res.error.message?.includes("column") ||
      res.error.message?.includes("schema cache");

    if (isColumnError) {
      remoteHasRichColumns = false;
      const baseRows = rows.map(toBaseMessageRow);
      const fallback = await supabase
        .from("messages")
        .upsert(baseRows as never, { onConflict: "id" });
      if (fallback.error) {
        console.warn("[cloudSync] fallback base message sync error:", fallback.error.message);
      }
      return;
    }
    console.warn("[cloudSync] message sync error:", res.error.message);
  } else {
    remoteHasRichColumns = true;
  }
}

async function pushAllLocal(
  userId: string,
  conversations: Conversation[],
  apiKeys: Partial<Record<Provider, string>>,
): Promise<void> {
  const eligibleConvs = conversations.filter((c) => !c.isTemporary);
  if (eligibleConvs.length > 0) {
    const convRows = eligibleConvs.map((c) => ({
      id: c.id,
      user_id: userId,
      title: c.title,
      model_id: c.modelId,
      system_prompt: c.systemPrompt ?? null,
      temperature: c.temperature ?? null,
      max_tokens: c.maxTokens ?? null,
      created_at: new Date(c.createdAt).toISOString(),
      updated_at: new Date(c.updatedAt).toISOString(),
    }));
    await supabase.from("conversations").upsert(convRows, { onConflict: "id" });

    const msgRows = eligibleConvs.flatMap((c) =>
      c.messages.map((m) => ({
        id: m.id,
        conversation_id: c.id,
        user_id: userId,
        role: m.role,
        content: m.content,
        model_id: m.modelId ?? null,
        model_label: m.modelLabel ?? null,
        created_at: new Date(m.createdAt).toISOString(),
        images: m.images ?? null,
        files: m.files ?? null,
        generated_images: m.generatedImages ?? null,
        reasoning: m.reasoning ?? null,
        tool_invocations: m.toolInvocations ?? null,
        variants: m.variants ?? null,
        citations: m.citations ?? null,
      })),
    );
    if (msgRows.length > 0) {
      await safeUpsertMessages(msgRows);
    }
  }

  const keyRows = Object.entries(apiKeys)
    .filter(([, v]) => !!v)
    .map(([provider, api_key]) => ({
      user_id: userId,
      provider: provider as Provider,
      api_key: api_key as string,
    }));
  if (keyRows.length > 0) {
    await supabase.from("user_api_keys").upsert(keyRows, { onConflict: "user_id,provider" });
  }
}

/**
 * Top-level hook: mounts inside <CloudSyncBridge /> in __root.
 * Handles initial pull/push and per-mutation mirroring.
 */
export function useCloudSync() {
  const { user } = useAuth();
  const userIdRef = useRef<string | null>(null);
  const initializedRef = useRef(false);
  const debounceTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // Handle sign-in / sign-out transitions.
  useEffect(() => {
    const prev = userIdRef.current;
    const curr = user?.id ?? null;
    userIdRef.current = curr;

    if (prev && !curr) {
      // Signed out → wipe local so next user starts clean.
      useChatStore.getState().clearAll();
      // We intentionally keep localStorage settings (defaults + locally-stored
      // keys) so a user who logs out and back in to the same account doesn't
      // lose their unsaved local config.
      initializedRef.current = false;
      return;
    }

    if (!curr) return;

    // Signed in (initial or switched user) → pull cloud, optionally migrate.
    let cancelled = false;
    (async () => {
      try {
        const isLocalOnly = useSettingsStore.getState().chatStorageLocation === "local";
        if (isLocalOnly) {
          // If user prefers Local-only storage, skip pulling cloud conversations
          initializedRef.current = true;
          return;
        }

        const { conversations: cloudConvs, apiKeys: cloudKeys } = await pullCloud(curr);
        if (cancelled) return;

        const localConvs = useChatStore.getState().conversations;
        const localKeys = useSettingsStore.getState().apiKeys;
        const migratedFlag = `${MIGRATED_FLAG_KEY}:${curr}`;
        const alreadyMigrated =
          typeof localStorage !== "undefined" && localStorage.getItem(migratedFlag) === "1";

        // First-login migration: if cloud is empty and local has stuff, push it up.
        if (
          !alreadyMigrated &&
          cloudConvs.length === 0 &&
          (localConvs.length > 0 || Object.keys(localKeys).length > 0)
        ) {
          await pushAllLocal(curr, localConvs, localKeys);
          if (typeof localStorage !== "undefined") localStorage.setItem(migratedFlag, "1");
          // Local already has the data — leave the store as-is.
        } else {
          // Cloud is the source of truth: replace local.
          useChatStore.setState({
            conversations: cloudConvs,
            activeId:
              cloudConvs.find((c) => c.id === useChatStore.getState().activeId)?.id ??
              cloudConvs[0]?.id ??
              null,
          });
          useSettingsStore.setState({ apiKeys: cloudKeys });
          if (typeof localStorage !== "undefined") localStorage.setItem(migratedFlag, "1");
        }

        initializedRef.current = true;
      } catch (error) {
        // Never replace local data with an empty result when Supabase is
        // unreachable or a policy/schema migration is incomplete.
        console.error("[cloudSync] initial pull failed:", error);
        initializedRef.current = false;
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  // Mirror chatStore changes to Supabase.
  useEffect(() => {
    let prev = useChatStore.getState();
    const timers = debounceTimers.current;
    const unsub = useChatStore.subscribe((state) => {
      const uid = userIdRef.current;
      const isLocalOnly = useSettingsStore.getState().chatStorageLocation === "local";
      if (!uid || !initializedRef.current || isLocalOnly) {
        prev = state;
        return;
      }
      const prevConvIds = new Set(
        prev.conversations.filter((c) => !c.isTemporary).map((c) => c.id),
      );
      const currConvIds = new Set(
        state.conversations.filter((c) => !c.isTemporary).map((c) => c.id),
      );

      // Deletions
      for (const id of prevConvIds) {
        if (!currConvIds.has(id)) {
          supabase
            .from("conversations")
            .delete()
            .eq("id", id)
            .then(() => {});
        }
      }

      // Upsert changed/new conversations
      for (const c of state.conversations) {
        if (c.isTemporary) continue;
        const prevC = prev.conversations.find((x) => x.id === c.id);
        if (
          !prevC ||
          prevC.title !== c.title ||
          prevC.modelId !== c.modelId ||
          prevC.systemPrompt !== c.systemPrompt ||
          prevC.temperature !== c.temperature ||
          prevC.maxTokens !== c.maxTokens ||
          prevC.updatedAt !== c.updatedAt
        ) {
          const convKey = `conv:${c.id}`;
          const existingConvTimer = debounceTimers.current.get(convKey);
          if (existingConvTimer) clearTimeout(existingConvTimer);
          const t = setTimeout(async () => {
            debounceTimers.current.delete(convKey);
            const currentConv = useChatStore.getState().conversations.find((x) => x.id === c.id);
            if (!currentConv) return;
            try {
              await supabase.from("conversations").upsert(
                {
                  id: currentConv.id,
                  user_id: uid,
                  title: currentConv.title,
                  model_id: currentConv.modelId,
                  system_prompt: currentConv.systemPrompt ?? null,
                  temperature: currentConv.temperature ?? null,
                  max_tokens: currentConv.maxTokens ?? null,
                  created_at: new Date(currentConv.createdAt).toISOString(),
                  updated_at: new Date(currentConv.updatedAt).toISOString(),
                },
                { onConflict: "id" },
              );
            } catch (err) {
              console.warn("[cloudSync] Conversation upsert failed:", err);
            }
          }, 400);
          debounceTimers.current.set(convKey, t);
        }

        // Message diff: detect added, removed, and content-changed (debounced).
        const prevMsgs = prevC?.messages ?? [];
        const prevIds = new Set(prevMsgs.map((m) => m.id));
        const currIds = new Set(c.messages.map((m) => m.id));

        for (const m of prevMsgs) {
          if (!currIds.has(m.id)) {
            supabase
              .from("messages")
              .delete()
              .eq("id", m.id)
              .then(() => {});
          }
        }

        for (const m of c.messages) {
          const prevM = prevMsgs.find((x) => x.id === m.id);
          const isNew = !prevIds.has(m.id);
          const contentChanged =
            !!prevM &&
            (prevM.content !== m.content ||
              prevM.reasoning !== m.reasoning ||
              prevM.images !== m.images ||
              prevM.files !== m.files ||
              prevM.generatedImages !== m.generatedImages ||
              prevM.toolInvocations !== m.toolInvocations ||
              prevM.variants !== m.variants ||
              prevM.citations !== m.citations);

          if (isNew || contentChanged) {
            // Debounce per-message so streaming doesn't hammer the DB.
            const key = `msg:${m.id}`;
            const existing = debounceTimers.current.get(key);
            if (existing) clearTimeout(existing);
            const t = setTimeout(async () => {
              debounceTimers.current.delete(key);
              const currentConv = useChatStore.getState().conversations.find((x) => x.id === c.id);
              const currentMsg = currentConv?.messages.find((x) => x.id === m.id);
              if (!currentMsg) return;

              // If new, ensure parent conversation is committed first to prevent foreign key errors
              if (isNew && currentConv) {
                try {
                  await supabase.from("conversations").upsert(
                    {
                      id: currentConv.id,
                      user_id: uid,
                      title: currentConv.title,
                      model_id: currentConv.modelId,
                      system_prompt: currentConv.systemPrompt ?? null,
                      temperature: currentConv.temperature ?? null,
                      max_tokens: currentConv.maxTokens ?? null,
                      created_at: new Date(currentConv.createdAt).toISOString(),
                      updated_at: new Date(currentConv.updatedAt).toISOString(),
                    },
                    { onConflict: "id" },
                  );
                } catch {
                  /* fallback, safeUpsertMessages will proceed */
                }
              }

              const row = {
                id: currentMsg.id,
                conversation_id: c.id,
                user_id: uid,
                role: currentMsg.role,
                content: currentMsg.content,
                model_id: currentMsg.modelId ?? null,
                model_label: currentMsg.modelLabel ?? null,
                created_at: new Date(currentMsg.createdAt).toISOString(),
                images: currentMsg.images ?? null,
                files: currentMsg.files ?? null,
                generated_images: currentMsg.generatedImages ?? null,
                reasoning: currentMsg.reasoning ?? null,
                tool_invocations: currentMsg.toolInvocations ?? null,
                variants: currentMsg.variants ?? null,
                citations: currentMsg.citations ?? null,
              };
              safeUpsertMessages([row]);
            }, 800);
            debounceTimers.current.set(key, t);
          }
        }
      }

      prev = state;
    });
    return () => {
      unsub();
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  // Mirror settings.apiKeys changes to Supabase.
  useEffect(() => {
    let prevKeys = useSettingsStore.getState().apiKeys;
    const unsub = useSettingsStore.subscribe((state) => {
      const uid = userIdRef.current;
      if (!uid || !initializedRef.current) {
        prevKeys = state.apiKeys;
        return;
      }
      const providers = new Set<Provider>([
        ...(Object.keys(prevKeys) as Provider[]),
        ...(Object.keys(state.apiKeys) as Provider[]),
      ]);
      for (const p of providers) {
        const before = prevKeys[p];
        const after = state.apiKeys[p];
        if (before === after) continue;
        if (after) {
          supabase
            .from("user_api_keys")
            .upsert(
              { user_id: uid, provider: p, api_key: after },
              { onConflict: "user_id,provider" },
            )
            .then(({ error }) => {
              if (error) console.error("[cloudSync] API-key sync failed:", error.message);
            });
        } else if (before) {
          supabase
            .from("user_api_keys")
            .delete()
            .eq("user_id", uid)
            .eq("provider", p)
            .then(({ error }) => {
              if (error) console.error("[cloudSync] API-key deletion failed:", error.message);
            });
        }
      }
      prevKeys = state.apiKeys;
    });
    return () => unsub();
  }, []);
}

export function CloudSyncBridge() {
  useCloudSync();
  return null;
}

export async function syncAllToCloud(userId: string): Promise<boolean> {
  try {
    const localConvs = useChatStore.getState().conversations.filter((c) => !c.isTemporary);
    const localKeys = useSettingsStore.getState().apiKeys;
    await pushAllLocal(userId, localConvs, localKeys);
    return true;
  } catch (err) {
    console.error("[cloudSync] Manual sync failed:", err);
    return false;
  }
}
