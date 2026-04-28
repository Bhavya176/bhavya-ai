// Local prompt library + slash commands.
// Stored in localStorage (small, user-specific, no need for cloud sync).

import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { SavedPrompt } from "./types";

interface PromptsState {
  prompts: SavedPrompt[];
  addPrompt: (p: Omit<SavedPrompt, "id">) => void;
  updatePrompt: (id: string, patch: Partial<SavedPrompt>) => void;
  deletePrompt: (id: string) => void;
}

const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

const DEFAULTS: SavedPrompt[] = [
  {
    id: uid(),
    name: "Summarize",
    slug: "summarize",
    body: "Summarize the following clearly and concisely with bullet points:\n\n",
  },
  {
    id: uid(),
    name: "Explain like I'm 5",
    slug: "eli5",
    body: "Explain the following like I'm five years old:\n\n",
  },
  {
    id: uid(),
    name: "Code review",
    slug: "review",
    body: "Review the following code. Point out bugs, style issues, and concrete improvements:\n\n",
  },
  {
    id: uid(),
    name: "Translate to English",
    slug: "translate",
    body: "Translate the following to natural, fluent English:\n\n",
  },
];

export const usePromptsStore = create<PromptsState>()(
  persist(
    (set) => ({
      prompts: DEFAULTS,
      addPrompt: (p) =>
        set((s) => ({ prompts: [...s.prompts, { ...p, id: uid() }] })),
      updatePrompt: (id, patch) =>
        set((s) => ({
          prompts: s.prompts.map((x) => (x.id === id ? { ...x, ...patch } : x)),
        })),
      deletePrompt: (id) =>
        set((s) => ({ prompts: s.prompts.filter((x) => x.id !== id) })),
    }),
    {
      name: "bhavya-ai-prompts-v1",
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
