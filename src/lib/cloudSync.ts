// Cloud sync: keeps the local Zustand chat store and settings store in sync
// with Supabase whenever the user is signed in. While signed out, everything
// stays local to the browser.

import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "./auth";
import { useChatStore } from "./chatStore";
import { useSettingsStore } from "./settingsStore";
import { redactToolInvocationsForCloud } from "./cloudSyncRedaction";
import { decryptCloudApiKeys, useKeyVaultStore, encodeApiKeyForCloud } from "./keyVault";
import type {
  ChatMessage,
  Conversation,
  Folder,
  MessageFile,
  MessageImage,
  Citation,
  ToolInvocation,
  MessageVersion,
} from "./types";
import type { Provider } from "./models";

const MIGRATED_FLAG_KEY = "bhavya-ai-cloud-migrated-v1";
const MAX_PULLED_CONVERSATIONS = 100;
const MESSAGE_QUERY_CHUNK_SIZE = 40;

interface DbConversation {
  id: string;
  user_id: string;
  title: string;
  model_id: string;
  system_prompt: string | null;
  temperature: number | null;
  max_tokens: number | null;
  pinned_at?: string | null;
  folder_id?: string | null;
  agent_id?: string | null;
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

interface DbFolder {
  id: string;
  user_id: string;
  name: string;
  emoji: string;
  created_at: string;
}

interface DbApiKey {
  user_id: string;
  provider: Provider;
  api_key: string;
}

let remoteHasRichColumns: boolean | null = null;
let remoteHasConvMetaColumns: boolean | null = null;
let remoteHasFoldersTable: boolean | null = null;

function isSchemaMissingError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST204" ||
    error.code === "PGRST205" ||
    error.code === "42P01" ||
    error.code === "42703"
  );
}

function dbConvToLocal(
  c: DbConversation,
  msgs: DbMessage[],
  fallbackLocal?: Conversation,
): Conversation {
  return {
    id: c.id,
    title: c.title,
    modelId: c.model_id,
    systemPrompt: c.system_prompt ?? undefined,
    temperature: c.temperature ?? undefined,
    maxTokens: c.max_tokens ?? undefined,
    pinnedAt: c.pinned_at
      ? new Date(c.pinned_at).getTime()
      : remoteHasConvMetaColumns === false
        ? fallbackLocal?.pinnedAt
        : undefined,
    folderId:
      c.folder_id !== undefined
        ? c.folder_id
        : remoteHasConvMetaColumns === false
          ? fallbackLocal?.folderId
          : undefined,
    agentId:
      c.agent_id !== undefined
        ? c.agent_id
        : remoteHasConvMetaColumns === false
          ? fallbackLocal?.agentId
          : undefined,
    createdAt: new Date(c.created_at).getTime(),
    updatedAt: new Date(c.updated_at).getTime(),
    rollingSummary: fallbackLocal?.rollingSummary,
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

function toBaseConvRow(c: Conversation, userId: string) {
  return {
    id: c.id,
    user_id: userId,
    title: c.title,
    model_id: c.modelId,
    system_prompt: c.systemPrompt ?? null,
    temperature: c.temperature ?? null,
    max_tokens: c.maxTokens ?? null,
    created_at: new Date(c.createdAt).toISOString(),
    updated_at: new Date(c.updatedAt).toISOString(),
  };
}

function toFullConvRow(c: Conversation, userId: string) {
  return {
    ...toBaseConvRow(c, userId),
    pinned_at: c.pinnedAt ? new Date(c.pinnedAt).toISOString() : null,
    folder_id: c.folderId ?? null,
    agent_id: c.agentId ?? null,
  };
}

async function safeUpsertConversations(convs: Conversation[], userId: string): Promise<boolean> {
  if (convs.length === 0) return true;

  if (remoteHasConvMetaColumns === false) {
    const baseRows = convs.map((c) => toBaseConvRow(c, userId));
    const { error } = await supabase
      .from("conversations")
      .upsert(baseRows as never, { onConflict: "id" });
    if (error) {
      console.warn("[cloudSync] base conversation sync error:", error.message);
      return false;
    }
    return true;
  }

  const fullRows = convs.map((c) => toFullConvRow(c, userId));
  const res = await supabase.from("conversations").upsert(fullRows as never, { onConflict: "id" });
  if (res.error) {
    if (isSchemaMissingError(res.error)) {
      remoteHasConvMetaColumns = false;
      const baseRows = convs.map((c) => toBaseConvRow(c, userId));
      const fallback = await supabase
        .from("conversations")
        .upsert(baseRows as never, { onConflict: "id" });
      if (fallback.error) {
        console.warn("[cloudSync] fallback conversation sync error:", fallback.error.message);
        return false;
      }
      return true;
    }
    console.warn("[cloudSync] conversation sync error:", res.error.message);
    return false;
  }
  remoteHasConvMetaColumns = true;
  return true;
}

async function safeUpsertFolders(folders: Folder[], userId: string): Promise<boolean> {
  if (folders.length === 0 || remoteHasFoldersTable === false) return true;
  const rows = folders.map((f) => ({
    id: f.id,
    user_id: userId,
    name: f.name,
    emoji: f.emoji,
    created_at: new Date(f.createdAt).toISOString(),
  }));
  const { error } = await supabase
    .from("folders" as never)
    .upsert(rows as never, { onConflict: "id" });
  if (error) {
    if (isSchemaMissingError(error)) {
      remoteHasFoldersTable = false;
      return true;
    }
    console.warn("[cloudSync] folder sync error:", error.message);
    return false;
  }
  remoteHasFoldersTable = true;
  return true;
}

async function pullCloud(
  userId: string,
  includeApiKeys: boolean,
  existingLocalConvs: Conversation[],
  existingLocalFolders: Folder[],
): Promise<{
  conversations: Conversation[];
  folders: Folder[];
  apiKeys?: Partial<Record<Provider, string>>;
}> {
  const convRes = await supabase
    .from("conversations")
    .select("*")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(MAX_PULLED_CONVERSATIONS);

  if (convRes.error) {
    throw new Error(convRes.error.message || "Cloud sync failed");
  }

  const convs = (convRes.data ?? []) as DbConversation[];
  if (convs.length > 0 && ("pinned_at" in convs[0] || "folder_id" in convs[0])) {
    remoteHasConvMetaColumns = true;
  }

  // Fetch messages only for the bounded set of pulled conversations in paginated chunks.
  const convIds = convs.map((c) => c.id);
  const msgs: DbMessage[] = [];
  const PAGE_SIZE = 1000;
  for (let i = 0; i < convIds.length; i += MESSAGE_QUERY_CHUNK_SIZE) {
    const chunk = convIds.slice(i, i + MESSAGE_QUERY_CHUNK_SIZE);
    let offset = 0;
    while (true) {
      const msgRes = await supabase
        .from("messages")
        .select("*")
        .eq("user_id", userId)
        .in("conversation_id", chunk)
        .order("created_at", { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);
      if (msgRes.error) {
        throw new Error(msgRes.error.message || "Failed to load synced messages");
      }
      const batch = (msgRes.data ?? []) as DbMessage[];
      msgs.push(...batch);
      if (batch.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }
  }

  // Pull folders if the folders table exists remotely
  let folders: Folder[] = existingLocalFolders;
  if (remoteHasFoldersTable !== false) {
    const folderRes = await supabase
      .from("folders" as never)
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: true });
    if (folderRes.error) {
      if (isSchemaMissingError(folderRes.error)) {
        remoteHasFoldersTable = false;
      } else {
        console.warn("[cloudSync] folder pull warning:", folderRes.error.message);
      }
    } else {
      remoteHasFoldersTable = true;
      folders = ((folderRes.data ?? []) as DbFolder[]).map((f) => ({
        id: f.id,
        name: f.name,
        emoji: f.emoji || "📁",
        createdAt: new Date(f.created_at).getTime(),
      }));
    }
  }

  let apiKeys: Partial<Record<Provider, string>> | undefined;
  if (includeApiKeys) {
    const keyRes = await supabase.from("user_api_keys").select("*").eq("user_id", userId);
    if (keyRes.error) {
      throw new Error(keyRes.error.message || "Failed to load synced API keys");
    }
    apiKeys = {};
    for (const k of (keyRes.data ?? []) as DbApiKey[]) {
      apiKeys[k.provider] = k.api_key;
    }
  }

  const localMap = new Map(existingLocalConvs.map((c) => [c.id, c]));
  return {
    conversations: convs.map((c) => dbConvToLocal(c, msgs, localMap.get(c.id))),
    folders,
    apiKeys,
  };
}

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

async function safeUpsertMessages(rows: Array<Record<string, unknown>>): Promise<boolean> {
  if (rows.length === 0) return true;

  if (remoteHasRichColumns === false) {
    const baseRows = rows.map(toBaseMessageRow);
    const { error } = await supabase
      .from("messages")
      .upsert(baseRows as never, { onConflict: "id" });
    if (error) {
      console.warn("[cloudSync] base message sync error:", error.message);
      return false;
    }
    return true;
  }

  const res = await supabase.from("messages").upsert(rows as never, { onConflict: "id" });
  if (res.error) {
    if (isSchemaMissingError(res.error)) {
      remoteHasRichColumns = false;
      const baseRows = rows.map(toBaseMessageRow);
      const fallback = await supabase
        .from("messages")
        .upsert(baseRows as never, { onConflict: "id" });
      if (fallback.error) {
        console.warn("[cloudSync] fallback base message sync error:", fallback.error.message);
        return false;
      }
      return true;
    }
    console.warn("[cloudSync] message sync error:", res.error.message);
    return false;
  }
  remoteHasRichColumns = true;
  return true;
}

async function buildApiKeyUpsertRows(
  userId: string,
  apiKeys: Partial<Record<Provider, string>>,
  e2eeEnabled: boolean,
  passphrase: string | null,
): Promise<Array<{ user_id: string; provider: Provider; api_key: string }> | null> {
  const entries = Object.entries(apiKeys).filter(([, v]) => !!v) as Array<[Provider, string]>;
  if (entries.length === 0) return [];
  if (!e2eeEnabled || !passphrase) {
    // Security: API keys are only ever uploaded end-to-end encrypted. With no
    // vault (or a locked one) nothing is uploaded.
    return null;
  }
  const rows: Array<{ user_id: string; provider: Provider; api_key: string }> = [];
  for (const [provider, rawKey] of entries) {
    const encoded = await encodeApiKeyForCloud(rawKey, e2eeEnabled, passphrase);
    if (!encoded) continue;
    rows.push({
      user_id: userId,
      provider,
      api_key: encoded,
    });
  }
  return rows;
}

export interface ApiKeyUpsertSummary {
  savedCount: number;
  failedProviders: Provider[];
  errorMessage?: string;
}

/**
 * Upserts API keys into Supabase `user_api_keys`. If a batch upsert fails (for instance,
 * because a remote DB constraint has not added a new provider like `mistral`), falls back
 * to per-provider upserts so supported providers still sync cleanly across browsers.
 */
export async function safeUpsertApiKeyRows(
  rows: Array<{ user_id: string; provider: Provider; api_key: string }>,
): Promise<ApiKeyUpsertSummary> {
  if (rows.length === 0) {
    return { savedCount: 0, failedProviders: [] };
  }

  const batchRes = await supabase
    .from("user_api_keys")
    .upsert(rows, { onConflict: "user_id,provider" });

  if (!batchRes.error) {
    return { savedCount: rows.length, failedProviders: [] };
  }

  if (rows.length === 1) {
    return {
      savedCount: 0,
      failedProviders: [rows[0].provider],
      errorMessage: batchRes.error.message,
    };
  }

  let savedCount = 0;
  const failedProviders: Provider[] = [];
  let lastErr: string | undefined = batchRes.error.message;

  for (const row of rows) {
    const singleRes = await supabase
      .from("user_api_keys")
      .upsert([row], { onConflict: "user_id,provider" });
    if (singleRes.error) {
      failedProviders.push(row.provider);
      lastErr = singleRes.error.message;
    } else {
      savedCount++;
    }
  }

  return {
    savedCount,
    failedProviders,
    ...(failedProviders.length > 0 ? { errorMessage: lastErr } : {}),
  };
}

export function mergeCloudAndLocalConversations(
  cloudConvs: Conversation[],
  localConvs: Conversation[],
  includeOfflineLocal = true,
): { merged: Conversation[]; localOnlyToPush: Conversation[] } {
  if (!includeOfflineLocal) {
    return { merged: cloudConvs, localOnlyToPush: [] };
  }
  const byId = new Map<string, Conversation>();
  for (const c of cloudConvs) {
    byId.set(c.id, c);
  }
  const localOnlyToPush: Conversation[] = [];
  for (const lc of localConvs) {
    if (lc.isTemporary || lc.messages.length === 0) continue;
    const existing = byId.get(lc.id);
    if (!existing) {
      byId.set(lc.id, lc);
      localOnlyToPush.push(lc);
    } else if (
      lc.updatedAt > existing.updatedAt &&
      lc.messages.length >= existing.messages.length
    ) {
      byId.set(lc.id, lc);
      localOnlyToPush.push(lc);
    }
  }
  const merged = Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  return { merged, localOnlyToPush };
}

export function mergeCloudAndLocalFolders(
  cloudFolders: Folder[],
  localFolders: Folder[],
  includeOfflineLocal = true,
): { merged: Folder[]; localOnlyToPush: Folder[] } {
  if (!includeOfflineLocal) {
    return { merged: cloudFolders, localOnlyToPush: [] };
  }
  const byId = new Map(cloudFolders.map((f) => [f.id, f]));
  const localOnlyToPush: Folder[] = [];
  for (const lf of localFolders) {
    if (!byId.has(lf.id)) {
      byId.set(lf.id, lf);
      localOnlyToPush.push(lf);
    }
  }
  return { merged: Array.from(byId.values()), localOnlyToPush };
}

/** Merges decrypted cloud keys with local-only keys, reporting which local keys are new to cloud. */
export function mergeCloudAndLocalKeys(
  rawCloudKeys: Partial<Record<Provider, string>>,
  plaintextCloudKeys: Partial<Record<Provider, string>>,
  localKeys: Partial<Record<Provider, string>>,
): {
  mergedKeys: Partial<Record<Provider, string>>;
  localOnlyKeys: Partial<Record<Provider, string>>;
} {
  const mergedKeys: Partial<Record<Provider, string>> = { ...plaintextCloudKeys };
  const localOnlyKeys: Partial<Record<Provider, string>> = {};
  for (const [k, v] of Object.entries(localKeys)) {
    const p = k as Provider;
    if (!v) continue;
    if (!rawCloudKeys[p]) {
      mergedKeys[p] = v;
      localOnlyKeys[p] = v;
    } else if (!plaintextCloudKeys[p]) {
      // Cloud holds an encrypted (locked) key; keep local plaintext active until unlocked.
      mergedKeys[p] = v;
    }
  }
  return { mergedKeys, localOnlyKeys };
}

async function pushAllLocal(
  userId: string,
  conversations: Conversation[],
  folders: Folder[],
  apiKeys: Partial<Record<Provider, string>>,
  syncApiKeys: boolean,
  e2eeVaultEnabled = false,
  vaultPassphrase: string | null = null,
): Promise<boolean> {
  let ok = true;
  if (!(await safeUpsertFolders(folders, userId))) ok = false;

  const eligibleConvs = conversations.filter((c) => !c.isTemporary);
  if (eligibleConvs.length > 0) {
    if (!(await safeUpsertConversations(eligibleConvs, userId))) ok = false;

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
        tool_invocations: redactToolInvocationsForCloud(m.toolInvocations),
        variants: m.variants ?? null,
        citations: m.citations ?? null,
      })),
    );
    if (msgRows.length > 0) {
      if (!(await safeUpsertMessages(msgRows))) ok = false;
    }
  }

  if (syncApiKeys) {
    const keyRows = await buildApiKeyUpsertRows(userId, apiKeys, e2eeVaultEnabled, vaultPassphrase);
    if (keyRows && keyRows.length > 0) {
      const syncRes = await safeUpsertApiKeyRows(keyRows);
      if (syncRes.failedProviders.length > 0) {
        ok = false;
        if (syncRes.errorMessage) {
          console.warn("[cloudSync] pushAllLocal API-key warning:", syncRes.errorMessage);
        }
      }
    }
  }
  return ok;
}

/**
 * Unlocks cloud-encrypted keys using `passphrase`, merges them with any local
 * keys, enables Zero-Trust E2EE Vault mode, and re-encrypts & pushes all keys.
 */
export async function unlockAndSyncVaultKeys(
  userId: string,
  passphrase: string,
): Promise<{ unlockedCount: number; syncedCount: number; failedProviders: Provider[] }> {
  const cleanPass = passphrase;
  if (!cleanPass) throw new Error("Enter your Vault passphrase.");

  const { data, error } = await supabase.from("user_api_keys").select("*").eq("user_id", userId);
  if (error) throw new Error(error.message || "Failed to fetch cloud API keys.");

  const rawCloud: Partial<Record<Provider, string>> = {};
  for (const row of (data ?? []) as DbApiKey[]) {
    rawCloud[row.provider] = row.api_key;
  }

  const { plaintextKeys, lockedCount, wrongPassphrase } = await decryptCloudApiKeys(
    rawCloud,
    cleanPass,
  );
  if (wrongPassphrase || lockedCount > 0) {
    throw new Error("Incorrect Vault passphrase for encrypted cloud keys.");
  }

  const localKeys = useSettingsStore.getState().apiKeys;
  const merged: Partial<Record<Provider, string>> = { ...plaintextKeys };
  for (const [k, v] of Object.entries(localKeys)) {
    if (v && !merged[k as Provider]) merged[k as Provider] = v;
  }

  const rows = await buildApiKeyUpsertRows(userId, merged, true, cleanPass);
  let syncedCount = 0;
  let failedProviders: Provider[] = [];
  if (rows && rows.length > 0) {
    const upsertRes = await safeUpsertApiKeyRows(rows);
    failedProviders = upsertRes.failedProviders;
    if (upsertRes.savedCount === 0 && upsertRes.errorMessage) {
      throw new Error(upsertRes.errorMessage);
    }
    syncedCount = upsertRes.savedCount;
  }

  useKeyVaultStore.getState().setPassphrase(cleanPass);
  useKeyVaultStore.getState().setLockedCloudKeys({});
  useSettingsStore.getState().hydrateCloudSettings({
    apiKeys: merged,
    syncApiKeys: true,
    e2eeVaultEnabled: true,
  });

  return {
    unlockedCount: Object.keys(plaintextKeys).length,
    syncedCount,
    failedProviders,
  };
}

/**
 * Top-level hook: mounts inside <CloudSyncBridge /> in __root.
 * Handles initial pull/push, storage mode switches, and per-mutation mirroring.
 */
export function useCloudSync() {
  const { user } = useAuth();
  const storageLocation = useSettingsStore((s) => s.chatStorageLocation);
  const syncApiKeys = useSettingsStore((s) => s.syncApiKeys);
  const userIdRef = useRef<string | null>(null);
  const initializedRef = useRef(false);
  const hydratingKeysRef = useRef(false);
  const debounceTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const pendingFlushes = useRef<Map<string, () => Promise<void>>>(new Map());

  const applyHydratedSettings = (
    patch: Parameters<ReturnType<typeof useSettingsStore.getState>["hydrateCloudSettings"]>[0],
  ) => {
    hydratingKeysRef.current = true;
    try {
      useSettingsStore.getState().hydrateCloudSettings(patch);
    } finally {
      hydratingKeysRef.current = false;
    }
  };

  // Handle sign-in / sign-out transitions and local <-> cloud storage switches.
  useEffect(() => {
    const prev = userIdRef.current;
    const curr = user?.id ?? null;
    userIdRef.current = curr;

    if (prev !== curr) {
      for (const timer of debounceTimers.current.values()) clearTimeout(timer);
      debounceTimers.current.clear();
      pendingFlushes.current.clear();
    }

    if (prev && !curr) {
      // Signed out → wipe keys & in-memory vault passphrase; preserve chats only in Local-Only mode.
      if (useSettingsStore.getState().chatStorageLocation !== "local") {
        useChatStore.getState().clearAll();
      }
      useSettingsStore.getState().clearAllKeys();
      useKeyVaultStore.getState().clearVault();
      initializedRef.current = false;
      return;
    }

    if (!curr) return;

    if (storageLocation === "local") {
      initializedRef.current = false;
      return;
    }

    // Signed in (initial, switched user, or switched from local back to cloud) → pull cloud.
    initializedRef.current = false;
    let cancelled = false;
    (async () => {
      try {
        if (!useChatStore.persist.hasHydrated()) {
          await new Promise<void>((resolve) => {
            const unsub = useChatStore.persist.onFinishHydration(() => {
              unsub();
              resolve();
            });
          });
          if (cancelled) return;
        }
        const localState = useChatStore.getState();
        const localConvs = localState.conversations;
        const localFolders = localState.folders;
        const {
          apiKeys: localKeys,
          syncApiKeys: shouldSyncKeys,
          e2eeVaultEnabled,
        } = useSettingsStore.getState();
        const vaultPass = useKeyVaultStore.getState().passphrase;

        const {
          conversations: cloudConvs,
          folders: cloudFolders,
          apiKeys: cloudKeys,
        } = await pullCloud(curr, shouldSyncKeys, localConvs, localFolders);
        if (cancelled) return;

        const migratedFlag = `${MIGRATED_FLAG_KEY}:${curr}`;
        const alreadyMigrated =
          typeof localStorage !== "undefined" && localStorage.getItem(migratedFlag) === "1";

        // Always hydrate cloud API keys first (even when cloudConvs is empty, e.g. user saved
        // keys in Browser A before sending any chat and now signed in on Browser B).
        let finalKeysForInitialPush = localKeys;
        if (shouldSyncKeys && cloudKeys) {
          const { plaintextKeys, encryptedKeys, lockedCount } = await decryptCloudApiKeys(
            cloudKeys,
            vaultPass,
          );
          if (cancelled || userIdRef.current !== curr) return;
          useKeyVaultStore.getState().setLockedCloudKeys(encryptedKeys);
          if (lockedCount > 0) {
            applyHydratedSettings({ e2eeVaultEnabled: true });
            toast.info(
              `${lockedCount} cloud API key${lockedCount > 1 ? "s are" : " is"} E2EE locked. Enter your Vault passphrase in Settings → API Keys.`,
            );
          }
          const latestLocalKeys = useSettingsStore.getState().apiKeys;
          const { mergedKeys, localOnlyKeys } = mergeCloudAndLocalKeys(
            cloudKeys,
            plaintextKeys,
            latestLocalKeys,
          );
          applyHydratedSettings({ apiKeys: mergedKeys });
          finalKeysForInitialPush = localOnlyKeys;

          if (cloudConvs.length > 0 && Object.keys(localOnlyKeys).length > 0) {
            const e2eeNow = lockedCount > 0 || e2eeVaultEnabled;
            const toPush = await buildApiKeyUpsertRows(
              curr,
              localOnlyKeys,
              e2eeNow,
              useKeyVaultStore.getState().passphrase,
            );
            if (toPush && toPush.length > 0) {
              const res = await safeUpsertApiKeyRows(toPush);
              if (res.failedProviders.length > 0) {
                console.warn("[cloudSync] failed pushing local keys:", res.errorMessage);
              }
            }
          }
        }

        // First-login migration: if cloud chats are empty and local has chats/keys, push once.
        if (
          !alreadyMigrated &&
          cloudConvs.length === 0 &&
          (localConvs.length > 0 ||
            (shouldSyncKeys && Object.keys(finalKeysForInitialPush).length > 0))
        ) {
          await pushAllLocal(
            curr,
            localConvs,
            localFolders,
            finalKeysForInitialPush,
            shouldSyncKeys,
            e2eeVaultEnabled,
            useKeyVaultStore.getState().passphrase,
          );
          if (typeof localStorage !== "undefined") localStorage.setItem(migratedFlag, "1");
        } else {
          // Only merge genuine offline local chats when transitioning from signed-out (not switching accounts).
          const includeOfflineLocal = !prev || prev === curr;
          const { merged: mergedConvs, localOnlyToPush: offlineConvs } =
            mergeCloudAndLocalConversations(cloudConvs, localConvs, includeOfflineLocal);
          const { merged: mergedFolders, localOnlyToPush: offlineFolders } =
            mergeCloudAndLocalFolders(cloudFolders, localFolders, includeOfflineLocal);
          useChatStore.getState().hydrateCloudState(mergedConvs, mergedFolders);
          if (offlineConvs.length > 0 || offlineFolders.length > 0) {
            void pushAllLocal(
              curr,
              offlineConvs,
              offlineFolders,
              {},
              false,
              e2eeVaultEnabled,
              useKeyVaultStore.getState().passphrase,
            );
          }
          if (typeof localStorage !== "undefined") localStorage.setItem(migratedFlag, "1");
        }

        initializedRef.current = true;
      } catch (error) {
        console.error("[cloudSync] initial pull failed:", error);
        initializedRef.current = false;
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.id, storageLocation]);

  // When user toggles Cloud API key sync ON while already signed in, sync keys cleanly.
  useEffect(() => {
    const uid = user?.id;
    if (!uid || !syncApiKeys || !initializedRef.current) return;
    let cancelled = false;
    (async () => {
      try {
        const { apiKeys: localKeys, e2eeVaultEnabled } = useSettingsStore.getState();
        const vaultPass = useKeyVaultStore.getState().passphrase;
        const { data, error } = await supabase.from("user_api_keys").select("*").eq("user_id", uid);
        if (cancelled || error) return;
        const cloudKeys: Partial<Record<Provider, string>> = {};
        for (const k of (data ?? []) as DbApiKey[]) cloudKeys[k.provider] = k.api_key;
        const { plaintextKeys, encryptedKeys, lockedCount } = await decryptCloudApiKeys(
          cloudKeys,
          vaultPass,
        );
        if (cancelled || userIdRef.current !== uid) return;
        useKeyVaultStore.getState().setLockedCloudKeys(encryptedKeys);
        if (lockedCount > 0) {
          applyHydratedSettings({ e2eeVaultEnabled: true });
          toast.info(
            `${lockedCount} cloud API key${lockedCount > 1 ? "s are" : " is"} E2EE locked. Enter your Vault passphrase in Settings → API Keys.`,
          );
        }
        const { mergedKeys, localOnlyKeys } = mergeCloudAndLocalKeys(
          cloudKeys,
          plaintextKeys,
          localKeys,
        );
        applyHydratedSettings({ apiKeys: mergedKeys });
        const effectiveE2ee = lockedCount > 0 || e2eeVaultEnabled;
        if (Object.keys(localOnlyKeys).length > 0) {
          const toPush = await buildApiKeyUpsertRows(uid, localOnlyKeys, effectiveE2ee, vaultPass);
          if (toPush && toPush.length > 0) {
            await safeUpsertApiKeyRows(toPush);
          }
        }
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id, syncApiKeys]);

  // Mirror chatStore changes (conversations, metadata, folders, messages) to Supabase.
  useEffect(() => {
    let prev = useChatStore.getState();
    const timers = debounceTimers.current;
    const flushes = pendingFlushes.current;
    const flushAllPending = () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      const jobs = Array.from(flushes.values());
      flushes.clear();
      for (const job of jobs) {
        void job();
      }
    };
    const unsub = useChatStore.subscribe((state) => {
      const uid = userIdRef.current;
      const isLocalOnly = useSettingsStore.getState().chatStorageLocation === "local";
      if (!uid || !initializedRef.current || isLocalOnly) {
        prev = state;
        return;
      }

      // Mirror folders
      if (remoteHasFoldersTable !== false && prev.folders !== state.folders) {
        const prevFolderIds = new Set(prev.folders.map((f) => f.id));
        const currFolderIds = new Set(state.folders.map((f) => f.id));
        for (const fid of prevFolderIds) {
          if (!currFolderIds.has(fid)) {
            supabase
              .from("folders" as never)
              .delete()
              .eq("id", fid)
              .eq("user_id", uid)
              .then(({ error }) => {
                if (error) console.warn("[cloudSync] folder delete error:", error.message);
              });
          }
        }
        const changedFolders = state.folders.filter((f) => {
          const pf = prev.folders.find((x) => x.id === f.id);
          return !pf || pf.name !== f.name || pf.emoji !== f.emoji;
        });
        if (changedFolders.length > 0) {
          void safeUpsertFolders(changedFolders, uid);
        }
      }

      const prevConvIds = new Set(
        prev.conversations.filter((c) => !c.isTemporary).map((c) => c.id),
      );
      const currConvIds = new Set(
        state.conversations.filter((c) => !c.isTemporary).map((c) => c.id),
      );

      // Deletions (cancel any pending upsert first so out-of-order writes cannot resurrect rows)
      for (const id of prevConvIds) {
        if (!currConvIds.has(id)) {
          const convKey = `conv:${id}`;
          const t = timers.get(convKey);
          if (t) clearTimeout(t);
          timers.delete(convKey);
          flushes.delete(convKey);
          supabase
            .from("conversations")
            .delete()
            .eq("id", id)
            .eq("user_id", uid)
            .then(({ error }) => {
              if (error) console.warn("[cloudSync] conversation delete error:", error.message);
            });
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
          prevC.pinnedAt !== c.pinnedAt ||
          prevC.folderId !== c.folderId ||
          prevC.agentId !== c.agentId ||
          prevC.updatedAt !== c.updatedAt
        ) {
          const convKey = `conv:${c.id}`;
          const existingConvTimer = timers.get(convKey);
          if (existingConvTimer) clearTimeout(existingConvTimer);
          const flushConv = async () => {
            timers.delete(convKey);
            flushes.delete(convKey);
            if (userIdRef.current !== uid) return;
            const currentConv = useChatStore.getState().conversations.find((x) => x.id === c.id);
            if (!currentConv) return;
            await safeUpsertConversations([currentConv], uid);
          };
          flushes.set(convKey, flushConv);
          const t = setTimeout(() => {
            void flushConv();
          }, 400);
          timers.set(convKey, t);
        }

        // Message diff: detect added, removed, and content-changed (debounced).
        const prevMsgs = prevC?.messages ?? [];
        const prevIds = new Set(prevMsgs.map((m) => m.id));
        const currIds = new Set(c.messages.map((m) => m.id));

        for (const m of prevMsgs) {
          if (!currIds.has(m.id)) {
            const msgKey = `msg:${m.id}`;
            const t = timers.get(msgKey);
            if (t) clearTimeout(t);
            timers.delete(msgKey);
            flushes.delete(msgKey);
            supabase
              .from("messages")
              .delete()
              .eq("id", m.id)
              .eq("user_id", uid)
              .then(({ error }) => {
                if (error) console.warn("[cloudSync] message delete error:", error.message);
              });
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
            const key = `msg:${m.id}`;
            const existing = timers.get(key);
            if (existing) clearTimeout(existing);
            const flushMsg = async () => {
              timers.delete(key);
              flushes.delete(key);
              if (userIdRef.current !== uid) return;
              const currentConv = useChatStore.getState().conversations.find((x) => x.id === c.id);
              const currentMsg = currentConv?.messages.find((x) => x.id === m.id);
              if (!currentMsg) return;

              if (isNew && currentConv) {
                await safeUpsertConversations([currentConv], uid);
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
                tool_invocations: redactToolInvocationsForCloud(currentMsg.toolInvocations),
                variants: currentMsg.variants ?? null,
                citations: currentMsg.citations ?? null,
              };
              await safeUpsertMessages([row]);
            };
            flushes.set(key, flushMsg);
            const t = setTimeout(() => {
              void flushMsg();
            }, 800);
            timers.set(key, t);
          }
        }
      }

      prev = state;
    });
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", flushAllPending);
    }
    return () => {
      unsub();
      if (typeof window !== "undefined") {
        window.removeEventListener("pagehide", flushAllPending);
      }
      flushAllPending();
    };
  }, []);

  // Mirror settings.apiKeys changes to Supabase whenever user is signed in & syncApiKeys is ON.
  // Note: uses hydratingKeysRef instead of initializedRef so saving a key immediately after
  // login never gets silently swallowed while initial cloud pull is finishing.
  useEffect(() => {
    let prevKeys = useSettingsStore.getState().apiKeys;
    const unsub = useSettingsStore.subscribe((state) => {
      const uid = userIdRef.current;
      if (!uid || !state.syncApiKeys || hydratingKeysRef.current) {
        prevKeys = state.apiKeys;
        return;
      }
      const vaultPass = useKeyVaultStore.getState().passphrase;
      const providers = new Set<Provider>([
        ...(Object.keys(prevKeys) as Provider[]),
        ...(Object.keys(state.apiKeys) as Provider[]),
      ]);
      for (const p of providers) {
        const before = prevKeys[p];
        const after = state.apiKeys[p];
        if (before === after) continue;
        if (after) {
          // Never upload plaintext: only sync while an E2EE vault is unlocked.
          if (!state.e2eeVaultEnabled || !vaultPass) {
            continue;
          }
          void (async () => {
            try {
              const payload = await encodeApiKeyForCloud(after, true, vaultPass);
              if (!payload) return;
              const res = await safeUpsertApiKeyRows([
                { user_id: uid, provider: p, api_key: payload },
              ]);
              if (res.failedProviders.length > 0) {
                console.error("[cloudSync] API-key sync failed:", res.errorMessage);
                toast.error(
                  `Cloud sync failed for ${p} key: ${res.errorMessage || "check DB permissions"}`,
                );
              }
            } catch (err) {
              console.error("[cloudSync] API-key encryption/sync failed:", err);
            }
          })();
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
    const state = useChatStore.getState();
    const localConvs = state.conversations.filter((c) => !c.isTemporary);
    const { apiKeys, syncApiKeys, e2eeVaultEnabled } = useSettingsStore.getState();
    const vaultPass = useKeyVaultStore.getState().passphrase;
    return await pushAllLocal(
      userId,
      localConvs,
      state.folders,
      apiKeys,
      syncApiKeys,
      e2eeVaultEnabled,
      vaultPass,
    );
  } catch (err) {
    console.error("[cloudSync] Manual sync failed:", err);
    return false;
  }
}
