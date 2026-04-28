// Available model registry.
// Each model has a provider routing key consumed by the server function.

export type Provider = "lovable" | "openrouter" | "groq" | "nvidia" | "gemini";

export interface ModelDef {
  id: string; // unique id used in UI + API
  label: string;
  provider: Provider;
  modelId: string; // provider-specific model id
  description?: string;
  badge?: string;
}

export const PROVIDER_LABELS: Record<Provider, string> = {
  lovable: "Lovable AI",
  openrouter: "OpenRouter",
  groq: "Groq",
  nvidia: "NVIDIA NIM",
  gemini: "Google Gemini",
};

export const PROVIDER_KEY_HELP: Record<Provider, { url: string; envVar: string; needsUserKey: boolean }> = {
  lovable: { url: "", envVar: "LOVABLE_API_KEY", needsUserKey: false },
  openrouter: { url: "https://openrouter.ai/keys", envVar: "OPENROUTER_API_KEY", needsUserKey: true },
  groq: { url: "https://console.groq.com/keys", envVar: "GROQ_API_KEY", needsUserKey: true },
  nvidia: { url: "https://build.nvidia.com/", envVar: "NVIDIA_API_KEY", needsUserKey: true },
  gemini: { url: "https://aistudio.google.com/apikey", envVar: "GEMINI_API_KEY", needsUserKey: true },
};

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
  // ---- OpenRouter (requires user OPENROUTER_API_KEY) ----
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
  // ---- Groq (requires user GROQ_API_KEY) ----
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
  // ---- NVIDIA NIM (requires user NVIDIA_API_KEY) ----
  {
    id: "nvidia/llama-3.1-nemotron-70b",
    label: "Nemotron 70B Instruct",
    provider: "nvidia",
    modelId: "nvidia/llama-3.1-nemotron-70b-instruct",
    description: "NVIDIA's tuned Llama 70B",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/llama-3.3-70b",
    label: "Llama 3.3 70B (NIM)",
    provider: "nvidia",
    modelId: "meta/llama-3.3-70b-instruct",
    description: "Meta Llama 3.3 on NIM",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/mixtral-8x7b",
    label: "Mixtral 8x7B (NIM)",
    provider: "nvidia",
    modelId: "mistralai/mixtral-8x7b-instruct-v0.1",
    description: "Mistral MoE on NIM",
    badge: "NVIDIA",
  },
  // ---- Google Gemini direct (requires user GEMINI_API_KEY from AI Studio) ----
  {
    id: "gemini/gemini-2.5-pro",
    label: "Gemini 2.5 Pro (Google)",
    provider: "gemini",
    modelId: "gemini-2.5-pro",
    description: "Top reasoning, long context",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-2.5-flash",
    label: "Gemini 2.5 Flash (Google)",
    provider: "gemini",
    modelId: "gemini-2.5-flash",
    description: "Fast, balanced",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-2.5-flash-lite",
    label: "Gemini 2.5 Flash-Lite (Google)",
    provider: "gemini",
    modelId: "gemini-2.5-flash-lite",
    description: "Cheapest, fastest",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-2.0-flash",
    label: "Gemini 2.0 Flash (Google)",
    provider: "gemini",
    modelId: "gemini-2.0-flash",
    description: "Previous-gen flash",
    badge: "Gemini",
  },
];

export const DEFAULT_MODEL_ID = "lovable/gemini-3-flash";

export function getModel(id: string): ModelDef {
  return MODELS.find((m) => m.id === id) ?? MODELS[0];
}
