import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type {
  ChatMessage,
  Conversation,
  ConversationSummary,
  Folder,
  MessageVersion,
} from "./types";
import type { ReasoningEffort } from "./reasoningControl";
import { DEFAULT_MODEL_ID } from "./models";
import { indexedDbStorage } from "./indexedDbStorage";

interface ChatState {
  conversations: Conversation[];
  activeId: string | null;
  folders: Folder[];
  // actions
  createConversation: (modelId?: string, isTemporary?: boolean) => string;
  createTemporaryConversation: (modelId?: string) => string;
  deleteConversation: (id: string) => void;
  renameConversation: (id: string, title: string) => void;
  togglePin: (id: string) => void;
  setActive: (id: string) => void;
  addMessage: (conversationId: string, msg: ChatMessage) => void;
  updateMessage: (conversationId: string, messageId: string, patch: Partial<ChatMessage>) => void;
  appendToMessage: (conversationId: string, messageId: string, chunk: string) => void;
  appendToReasoning: (conversationId: string, messageId: string, chunk: string) => void;
  truncateAfter: (conversationId: string, messageId: string) => void;
  setModel: (conversationId: string, modelId: string) => void;
  setSystemPrompt: (conversationId: string, prompt: string) => void;
  setTemperature: (conversationId: string, temperature: number) => void;
  setMaxTokens: (conversationId: string, maxTokens: number) => void;
  setReasoningEffort: (conversationId: string, reasoningEffort: ReasoningEffort) => void;
  setResponseFormatJson: (conversationId: string, responseFormatJson: boolean) => void;
  setRollingSummary: (conversationId: string, summary: ConversationSummary | undefined) => void;
  setFolder: (conversationId: string, folderId: string | null) => void;
  setAgent: (conversationId: string, agentId: string | null) => void;
  // Branching: save the current content as a variant, restore a variant, or fork into a new chat
  saveVariant: (conversationId: string, messageId: string, variant: MessageVersion) => void;
  switchVariant: (conversationId: string, messageId: string, direction: "prev" | "next") => void;
  forkConversationFromMessage: (conversationId: string, messageId: string) => string | null;
  // Folders
  createFolder: (name: string, emoji?: string) => string;
  deleteFolder: (id: string) => void;
  renameFolder: (id: string, name: string, emoji?: string) => void;
  hydrateCloudState: (conversations: Conversation[], folders: Folder[]) => void;
  clearAll: () => void;
}

const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

function deriveTitle(messages: ChatMessage[]): string {
  const firstUser = messages.find((m) => m.role === "user");
  if (!firstUser) return "New chat";
  const t = firstUser.content.trim().split("\n")[0];
  return t.length > 48 ? t.slice(0, 48) + "…" : t || "New chat";
}

export const useChatStore = create<ChatState>()(
  persist(
    (set, get) => ({
      conversations: [],
      activeId: null,
      folders: [],

      createConversation: (modelId, isTemporary = false) => {
        const id = uid();
        const now = Date.now();
        const conv: Conversation = {
          id,
          title: isTemporary ? "Temporary Chat" : "New chat",
          messages: [],
          modelId: modelId ?? DEFAULT_MODEL_ID,
          createdAt: now,
          updatedAt: now,
          isTemporary: isTemporary || undefined,
        };
        set((s) => {
          // If there was an empty temporary chat that was active, clean it up
          const prev = s.conversations.filter(
            (c) => !(c.isTemporary && c.messages.length === 0 && c.id !== id),
          );
          return {
            conversations: [conv, ...prev],
            activeId: id,
          };
        });
        return id;
      },

      createTemporaryConversation: (modelId) => {
        return get().createConversation(modelId, true);
      },

      deleteConversation: (id) => {
        set((s) => {
          const remaining = s.conversations.filter((c) => c.id !== id);
          return {
            conversations: remaining,
            activeId: s.activeId === id ? (remaining[0]?.id ?? null) : s.activeId,
          };
        });
      },

      renameConversation: (id, title) => {
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === id ? { ...c, title: title || "Untitled", updatedAt: Date.now() } : c,
          ),
        }));
      },

      togglePin: (id) => {
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === id ? { ...c, pinnedAt: c.pinnedAt ? undefined : Date.now() } : c,
          ),
        }));
      },

      setActive: (id) => {
        set((s) => {
          const current = s.conversations.find((c) => c.id === s.activeId);
          let convs = s.conversations;
          // If switching away from a temporary chat, discard it
          if (current?.isTemporary && current.id !== id) {
            convs = convs.filter((c) => c.id !== current.id);
          }
          return {
            conversations: convs,
            activeId: id,
          };
        });
      },

      addMessage: (conversationId, msg) => {
        set((s) => ({
          conversations: s.conversations.map((c) => {
            if (c.id !== conversationId) return c;
            const messages = [...c.messages, msg];
            const defaultTitle = c.isTemporary ? "Temporary Chat" : "New chat";
            const needsTitle = c.title === defaultTitle || !c.title;
            return {
              ...c,
              messages,
              title: needsTitle
                ? c.isTemporary
                  ? `Temporary: ${deriveTitle(messages)}`
                  : deriveTitle(messages)
                : c.title,
              updatedAt: Date.now(),
            };
          }),
        }));
      },

      updateMessage: (conversationId, messageId, patch) => {
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id !== conversationId
              ? c
              : {
                  ...c,
                  messages: c.messages.map((m) => (m.id === messageId ? { ...m, ...patch } : m)),
                  updatedAt: Date.now(),
                },
          ),
        }));
      },

      appendToMessage: (conversationId, messageId, chunk) => {
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id !== conversationId
              ? c
              : {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === messageId ? { ...m, content: m.content + chunk } : m,
                  ),
                  updatedAt: Date.now(),
                },
          ),
        }));
      },

      appendToReasoning: (conversationId, messageId, chunk) => {
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id !== conversationId
              ? c
              : {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === messageId ? { ...m, reasoning: (m.reasoning || "") + chunk } : m,
                  ),
                  updatedAt: Date.now(),
                },
          ),
        }));
      },

      truncateAfter: (conversationId, messageId) => {
        set((s) => ({
          conversations: s.conversations.map((c) => {
            if (c.id !== conversationId) return c;
            const idx = c.messages.findIndex((m) => m.id === messageId);
            if (idx === -1) return c;
            return {
              ...c,
              messages: c.messages.slice(0, idx + 1),
              updatedAt: Date.now(),
            };
          }),
        }));
      },

      setModel: (conversationId, modelId) =>
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === conversationId ? { ...c, modelId } : c,
          ),
        })),

      setSystemPrompt: (conversationId, systemPrompt) =>
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === conversationId ? { ...c, systemPrompt } : c,
          ),
        })),

      setTemperature: (conversationId, temperature) =>
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === conversationId ? { ...c, temperature } : c,
          ),
        })),

      setMaxTokens: (conversationId, maxTokens) =>
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === conversationId ? { ...c, maxTokens } : c,
          ),
        })),

      setReasoningEffort: (conversationId, reasoningEffort) =>
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === conversationId ? { ...c, reasoningEffort } : c,
          ),
        })),

      setResponseFormatJson: (conversationId, responseFormatJson) =>
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === conversationId ? { ...c, responseFormatJson } : c,
          ),
        })),

      setRollingSummary: (conversationId, rollingSummary) =>
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === conversationId ? { ...c, rollingSummary } : c,
          ),
        })),

      setFolder: (conversationId, folderId) =>
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === conversationId ? { ...c, folderId } : c,
          ),
        })),

      setAgent: (conversationId, agentId) =>
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === conversationId ? { ...c, agentId } : c,
          ),
        })),

      saveVariant: (conversationId, messageId, variant) => {
        set((s) => ({
          conversations: s.conversations.map((c) => {
            if (c.id !== conversationId) return c;
            return {
              ...c,
              messages: c.messages.map((m) => {
                if (m.id !== messageId) return m;
                const variants = m.variants ?? [];
                const alreadySaved = variants.some(
                  (v) =>
                    v.content === variant.content &&
                    v.createdAt === variant.createdAt &&
                    v.modelId === variant.modelId,
                );
                return {
                  ...m,
                  variants: alreadySaved ? variants : [variant, ...variants],
                  variantIndex: 0,
                };
              }),
            };
          }),
        }));
      },

      switchVariant: (conversationId, messageId, direction) => {
        set((s) => ({
          conversations: s.conversations.map((c) => {
            if (c.id !== conversationId) return c;
            return {
              ...c,
              messages: c.messages.map((m) => {
                if (m.id !== messageId) return m;
                const rawVariants = m.variants ?? [];

                // Snapshot current active message state
                const currentVersion: MessageVersion = {
                  content: m.content,
                  reasoning: m.reasoning,
                  modelId: m.modelId,
                  modelLabel: m.modelLabel,
                  generatedImages: m.generatedImages,
                  citations: m.citations,
                  createdAt: m.createdAt,
                };

                // Ensure the current active response is always included in the variants list
                let allVariants = [...rawVariants];
                const exists = allVariants.some(
                  (v) =>
                    v.content === currentVersion.content && v.modelId === currentVersion.modelId,
                );
                if (!exists && currentVersion.content) {
                  allVariants = [currentVersion, ...allVariants];
                }

                if (allVariants.length === 0) return m;

                const curIndex = allVariants.findIndex(
                  (v) => v.content === m.content && v.modelId === m.modelId,
                );
                const safeCur = curIndex >= 0 ? curIndex : (m.variantIndex ?? 0);
                let next = direction === "next" ? safeCur + 1 : safeCur - 1;
                if (next < 0) next = allVariants.length - 1;
                if (next >= allVariants.length) next = 0;

                const v = allVariants[next];
                if (!v) return m;
                return {
                  ...m,
                  variants: allVariants,
                  content: v.content,
                  reasoning: v.reasoning,
                  modelId: v.modelId,
                  modelLabel: v.modelLabel,
                  generatedImages: v.generatedImages,
                  citations: v.citations ?? m.citations,
                  latencyStats: v.latencyStats ?? m.latencyStats,
                  variantIndex: next,
                };
              }),
            };
          }),
        }));
      },

      forkConversationFromMessage: (conversationId, messageId) => {
        const curActive = get().conversations.find((c) => c.id === conversationId);
        if (!curActive) return null;
        const idx = curActive.messages.findIndex((m) => m.id === messageId);
        if (idx < 0) return null;
        const slice = curActive.messages.slice(0, idx + 1);
        const now = Date.now();
        const newId = uid();
        const branched: Conversation = {
          id: newId,
          title: `${curActive.title} (branch)`.slice(0, 60),
          modelId: curActive.modelId,
          systemPrompt: curActive.systemPrompt,
          temperature: curActive.temperature,
          maxTokens: curActive.maxTokens,
          reasoningEffort: curActive.reasoningEffort,
          responseFormatJson: curActive.responseFormatJson,
          agentId: curActive.agentId,
          folderId: curActive.folderId,
          createdAt: now,
          updatedAt: now,
          messages: slice.map((m) => ({ ...m, id: uid() })),
        };
        set((s) => ({
          conversations: [branched, ...s.conversations],
          activeId: newId,
        }));
        return newId;
      },

      createFolder: (name, emoji = "📁") => {
        const id = uid();
        set((s) => ({
          folders: [...s.folders, { id, name, emoji, createdAt: Date.now() }],
        }));
        return id;
      },

      deleteFolder: (id) => {
        set((s) => ({
          folders: s.folders.filter((f) => f.id !== id),
          conversations: s.conversations.map((c) =>
            c.folderId === id ? { ...c, folderId: null } : c,
          ),
        }));
      },

      renameFolder: (id, name, emoji) =>
        set((s) => ({
          folders: s.folders.map((f) =>
            f.id === id ? { ...f, name, ...(emoji ? { emoji } : {}) } : f,
          ),
        })),

      clearAll: () => set({ conversations: [], activeId: null, folders: [] }),

      hydrateCloudState: (conversations, folders) =>
        set((s) => ({
          conversations,
          folders,
          activeId:
            conversations.find((c) => c.id === s.activeId)?.id ?? conversations[0]?.id ?? null,
        })),
    }),
    {
      name: "chatgpt-clone-store-v1",
      storage: createJSONStorage(() => indexedDbStorage),
      partialize: (state) => {
        const persistedConversations = state.conversations.filter((c) => !c.isTemporary);
        const activeExists = persistedConversations.some((c) => c.id === state.activeId);
        return {
          ...state,
          conversations: persistedConversations,
          activeId: activeExists ? state.activeId : (persistedConversations[0]?.id ?? null),
        };
      },
    },
  ),
);

export const newMessageId = uid;
