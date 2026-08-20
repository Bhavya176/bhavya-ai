import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { ChatMessage, Conversation, Folder, MessageVersion } from "./types";
import { DEFAULT_MODEL_ID } from "./models";

interface ChatState {
  conversations: Conversation[];
  activeId: string | null;
  folders: Folder[];
  // actions
  createConversation: (modelId?: string) => string;
  deleteConversation: (id: string) => void;
  renameConversation: (id: string, title: string) => void;
  togglePin: (id: string) => void;
  setActive: (id: string) => void;
  addMessage: (conversationId: string, msg: ChatMessage) => void;
  updateMessage: (
    conversationId: string,
    messageId: string,
    patch: Partial<ChatMessage>,
  ) => void;
  appendToMessage: (
    conversationId: string,
    messageId: string,
    chunk: string,
  ) => void;
  appendToReasoning: (
    conversationId: string,
    messageId: string,
    chunk: string,
  ) => void;
  truncateAfter: (conversationId: string, messageId: string) => void;
  setModel: (conversationId: string, modelId: string) => void;
  setSystemPrompt: (conversationId: string, prompt: string) => void;
  setTemperature: (conversationId: string, temperature: number) => void;
  setMaxTokens: (conversationId: string, maxTokens: number) => void;
  setFolder: (conversationId: string, folderId: string | null) => void;
  setAgent: (conversationId: string, agentId: string | null) => void;
  // Branching: save the current content as a variant, or restore a variant
  saveVariant: (conversationId: string, messageId: string, variant: MessageVersion) => void;
  switchVariant: (conversationId: string, messageId: string, direction: "prev" | "next") => void;
  // Folders
  createFolder: (name: string, emoji?: string) => string;
  deleteFolder: (id: string) => void;
  renameFolder: (id: string, name: string, emoji?: string) => void;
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

      createConversation: (modelId) => {
        const id = uid();
        const now = Date.now();
        const conv: Conversation = {
          id,
          title: "New chat",
          messages: [],
          modelId: modelId ?? DEFAULT_MODEL_ID,
          createdAt: now,
          updatedAt: now,
        };
        set((s) => ({
          conversations: [conv, ...s.conversations],
          activeId: id,
        }));
        return id;
      },

      deleteConversation: (id) => {
        set((s) => {
          const remaining = s.conversations.filter((c) => c.id !== id);
          return {
            conversations: remaining,
            activeId:
              s.activeId === id ? (remaining[0]?.id ?? null) : s.activeId,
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

      setActive: (id) => set({ activeId: id }),

      addMessage: (conversationId, msg) => {
        set((s) => ({
          conversations: s.conversations.map((c) => {
            if (c.id !== conversationId) return c;
            const messages = [...c.messages, msg];
            return {
              ...c,
              messages,
              title:
                c.title === "New chat" || !c.title
                  ? deriveTitle(messages)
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
                  messages: c.messages.map((m) =>
                    m.id === messageId ? { ...m, ...patch } : m,
                  ),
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
                    m.id === messageId
                      ? { ...m, content: m.content + chunk }
                      : m,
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
                    m.id === messageId
                      ? { ...m, reasoning: (m.reasoning || "") + chunk }
                      : m,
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
                return { ...m, variants: [variant, ...variants], variantIndex: 0 };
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
                const variants = m.variants ?? [];
                if (variants.length === 0) return m;
                const cur = m.variantIndex ?? 0;
                // 0 = current content, 1..n = variants
                let next = direction === "next" ? cur + 1 : cur - 1;
                if (next < 0) next = variants.length;
                if (next > variants.length) next = 0;
                if (next === 0) {
                  // Restore the "current" version — nothing stored as variant 0,
                  // the current fields ARE the latest. We need to keep them.
                  return { ...m, variantIndex: 0 };
                }
                const v = variants[next - 1];
                return {
                  ...m,
                  content: v.content,
                  reasoning: v.reasoning,
                  modelId: v.modelId,
                  modelLabel: v.modelLabel,
                  generatedImages: v.generatedImages,
                  variantIndex: next,
                };
              }),
            };
          }),
        }));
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
    }),
    {
      name: "chatgpt-clone-store-v1",
      storage: createJSONStorage(() => ({
        getItem: (name: string) => {
          try {
            return localStorage.getItem(name);
          } catch {
            return null;
          }
        },
        setItem: (name: string, value: string) => {
          try {
            localStorage.setItem(name, value);
          } catch (err) {
            console.warn("[chatStore] localStorage quota exceeded or unavailable:", err);
            try {
              // Attempt to recover by pruning heavy base64 image data in older conversations
              const parsed = JSON.parse(value) as { state?: { conversations?: Array<{ messages?: Array<Record<string, unknown>> }> } };
              if (parsed?.state?.conversations && Array.isArray(parsed.state.conversations)) {
                const pruned = {
                  ...parsed,
                  state: {
                    ...parsed.state,
                    conversations: parsed.state.conversations.map((c, idx) => {
                      if (idx > 3) {
                        return {
                          ...c,
                          messages: (c.messages ?? []).map((m) => ({
                            ...m,
                            images: undefined,
                            generatedImages: undefined,
                          })),
                        };
                      }
                      return c;
                    }),
                  },
                };
                localStorage.setItem(name, JSON.stringify(pruned));
              }
            } catch {
              /* ignore fallback */
            }
          }
        },
        removeItem: (name: string) => {
          try {
            localStorage.removeItem(name);
          } catch {
            /* ignore */
          }
        },
      })),
    },
  ),
);

export const newMessageId = uid;
