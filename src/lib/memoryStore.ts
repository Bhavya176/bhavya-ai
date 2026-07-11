// Persistent user facts injected as part of the system prompt on every chat.
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";

export interface MemoryFact {
  id: string;
  text: string;
  createdAt: number;
}

interface MemoryState {
  facts: MemoryFact[];
  enabled: boolean;
  addFact: (text: string) => void;
  removeFact: (id: string) => void;
  updateFact: (id: string, text: string) => void;
  clear: () => void;
  setEnabled: (v: boolean) => void;
}

const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);

export const useMemoryStore = create<MemoryState>()(
  persist(
    (set) => ({
      facts: [],
      enabled: true,
      addFact: (text) => {
        const t = text.trim();
        if (!t) return;
        set((s) => ({
          facts: [{ id: uid(), text: t, createdAt: Date.now() }, ...s.facts].slice(0, 100),
        }));
      },
      removeFact: (id) => set((s) => ({ facts: s.facts.filter((f) => f.id !== id) })),
      updateFact: (id, text) =>
        set((s) => ({
          facts: s.facts.map((f) => (f.id === id ? { ...f, text: text.trim() || f.text } : f)),
        })),
      clear: () => set({ facts: [] }),
      setEnabled: (enabled) => set({ enabled }),
    }),
    { name: "bhavya-memory-v1", storage: createJSONStorage(() => localStorage) },
  ),
);

export function buildMemoryPrompt(facts: MemoryFact[]): string {
  if (!facts.length) return "";
  const lines = facts.map((f) => `- ${f.text}`).join("\n");
  return `The user has shared these persistent facts about themselves. Use them silently to tailor answers; don't recite them unless asked:\n${lines}`;
}
