// Available model registry.
// Each model has a provider routing key consumed by the server function.

export type Provider = "lovable" | "openrouter" | "groq";

export interface ModelDef {
  id: string; // unique id used in UI + API
  label: string;
  provider: Provider;
  modelId: string; // provider-specific model id
  description?: string;
  badge?: string;
}

export const MODELS: ModelDef[] = [
  // ---- Lovable AI Gateway (no key needed) ----
  {
    id: "lovable/gemini-3-flash",
    label: "Gemini 3 Flash",
    provider: "lovable",
    modelId: "google/gemini-3-flash-preview",
    description: "Fast, balanced default",
    badge: "Default",
  },
  {
    id: "lovable/gemini-2.5-pro",
    label: "Gemini 2.5 Pro",
    provider: "lovable",
    modelId: "google/gemini-2.5-pro",
    description: "Top reasoning, multimodal",
  },
  {
    id: "lovable/gemini-2.5-flash",
    label: "Gemini 2.5 Flash",
    provider: "lovable",
    modelId: "google/gemini-2.5-flash",
    description: "Lower cost & latency",
  },
  {
    id: "lovable/gpt-5",
    label: "GPT-5",
    provider: "lovable",
    modelId: "openai/gpt-5",
    description: "OpenAI flagship",
  },
  {
    id: "lovable/gpt-5-mini",
    label: "GPT-5 Mini",
    provider: "lovable",
    modelId: "openai/gpt-5-mini",
    description: "Cheaper GPT-5",
  },
  // ---- OpenRouter (requires OPENROUTER_API_KEY) ----
  {
    id: "openrouter/llama-3.1-8b",
    label: "Llama 3.1 8B (free)",
    provider: "openrouter",
    modelId: "meta-llama/llama-3.1-8b-instruct:free",
    description: "OpenRouter free tier",
    badge: "OpenRouter",
  },
  {
    id: "openrouter/mistral-7b",
    label: "Mistral 7B (free)",
    provider: "openrouter",
    modelId: "mistralai/mistral-7b-instruct:free",
    description: "OpenRouter free tier",
    badge: "OpenRouter",
  },
  // ---- Groq (requires GROQ_API_KEY) ----
  {
    id: "groq/llama-3.3-70b",
    label: "Llama 3.3 70B",
    provider: "groq",
    modelId: "llama-3.3-70b-versatile",
    description: "Ultra-fast on Groq",
    badge: "Groq",
  },
  {
    id: "groq/llama-3.1-8b",
    label: "Llama 3.1 8B Instant",
    provider: "groq",
    modelId: "llama-3.1-8b-instant",
    description: "Tiny + instant on Groq",
    badge: "Groq",
  },
];

export const DEFAULT_MODEL_ID = "lovable/gemini-3-flash";

export function getModel(id: string): ModelDef {
  return MODELS.find((m) => m.id === id) ?? MODELS[0];
}
