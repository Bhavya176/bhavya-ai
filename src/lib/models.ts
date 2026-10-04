// Available model registry.
// Each model has a provider routing key consumed by the server function.

export type Provider = "openrouter" | "groq" | "nvidia" | "gemini" | "ollama";

export interface ModelDef {
  id: string; // unique id used in UI + API
  label: string;
  provider: Provider;
  modelId: string; // provider-specific model id
  description?: string;
  badge?: string;
  /** image-generation model — needs `modalities: ["image","text"]` */
  isImage?: boolean;
}

export const PROVIDER_LABELS: Record<Provider, string> = {
  openrouter: "OpenRouter",
  groq: "Groq",
  nvidia: "NVIDIA NIM",
  gemini: "Google Gemini",
  ollama: "Ollama",
};

export const PROVIDER_KEY_HELP: Record<
  Provider,
  { url: string; envVar: string; needsUserKey: boolean }
> = {
  openrouter: {
    url: "https://openrouter.ai/keys",
    envVar: "OPENROUTER_API_KEY",
    needsUserKey: true,
  },
  groq: { url: "https://console.groq.com/keys", envVar: "GROQ_API_KEY", needsUserKey: true },
  nvidia: { url: "https://build.nvidia.com/", envVar: "NVIDIA_API_KEY", needsUserKey: true },
  gemini: {
    url: "https://aistudio.google.com/apikey",
    envVar: "GEMINI_API_KEY",
    needsUserKey: true,
  },
  ollama: { url: "https://ollama.com/settings/keys", envVar: "OLLAMA_API_KEY", needsUserKey: true },
};

export const MODELS: ModelDef[] = [
  // ---- OpenRouter free models (requires user OPENROUTER_API_KEY) ----
  {
    id: "openrouter/deepseek-r1",
    label: "DeepSeek R1 (free)",
    provider: "openrouter",
    modelId: "deepseek/deepseek-r1:free",
    description: "Open reasoning model",
    badge: "Free",
  },
  {
    id: "openrouter/deepseek-v3",
    label: "DeepSeek V3.1 (free)",
    provider: "openrouter",
    modelId: "deepseek/deepseek-chat-v3.1:free",
    description: "Strong general chat and reasoning",
    badge: "Free",
  },
  {
    id: "openrouter/deepseek-r1-distill-70b",
    label: "DeepSeek R1 Distill 70B (free)",
    provider: "openrouter",
    modelId: "deepseek/deepseek-r1-distill-llama-70b:free",
    description: "Fast distilled reasoner",
    badge: "Free",
  },
  {
    id: "openrouter/llama-3.3-70b",
    label: "Llama 3.3 70B (free)",
    provider: "openrouter",
    modelId: "meta-llama/llama-3.3-70b-instruct:free",
    description: "Meta open model",
    badge: "Free",
  },
  {
    id: "openrouter/llama-3.2-11b-vision",
    label: "Llama 3.2 11B Vision (free)",
    provider: "openrouter",
    modelId: "meta-llama/llama-3.2-11b-vision-instruct:free",
    description: "Vision-capable model",
    badge: "Free",
  },
  {
    id: "openrouter/llama-3.1-8b",
    label: "Llama 3.1 8B (free)",
    provider: "openrouter",
    modelId: "meta-llama/llama-3.1-8b-instruct:free",
    description: "Fast small model",
    badge: "Free",
  },
  {
    id: "openrouter/qwen-2.5-72b",
    label: "Qwen 2.5 72B (free)",
    provider: "openrouter",
    modelId: "qwen/qwen-2.5-72b-instruct:free",
    description: "General-purpose open model",
    badge: "Free",
  },
  {
    id: "openrouter/qwen-2.5-coder-32b",
    label: "Qwen 2.5 Coder 32B (free)",
    provider: "openrouter",
    modelId: "qwen/qwen-2.5-coder-32b-instruct:free",
    description: "Coding-focused model",
    badge: "Free",
  },
  {
    id: "openrouter/qwq-32b",
    label: "QwQ 32B (free)",
    provider: "openrouter",
    modelId: "qwen/qwq-32b:free",
    description: "Qwen reasoning model",
    badge: "Free",
  },
  {
    id: "openrouter/mistral-nemo",
    label: "Mistral Nemo (free)",
    provider: "openrouter",
    modelId: "mistralai/mistral-nemo:free",
    description: "12B multilingual model",
    badge: "Free",
  },
  {
    id: "openrouter/mistral-small-3.1",
    label: "Mistral Small 3.1 24B (free)",
    provider: "openrouter",
    modelId: "mistralai/mistral-small-3.1-24b-instruct:free",
    description: "Multimodal Mistral model",
    badge: "Free",
  },
  {
    id: "openrouter/gemma-3-27b",
    label: "Gemma 3 27B (free)",
    provider: "openrouter",
    modelId: "google/gemma-3-27b-it:free",
    description: "Google open multimodal model",
    badge: "Free",
  },
  {
    id: "openrouter/gemma-2-9b",
    label: "Gemma 2 9B (free)",
    provider: "openrouter",
    modelId: "google/gemma-2-9b-it:free",
    description: "Compact Google model",
    badge: "Free",
  },
  {
    id: "openrouter/glm-4-32b",
    label: "GLM-4 32B (free)",
    provider: "openrouter",
    modelId: "thudm/glm-4-32b:free",
    description: "Zhipu open model",
    badge: "Free",
  },
  {
    id: "openrouter/mistral-7b",
    label: "Mistral 7B (free)",
    provider: "openrouter",
    modelId: "mistralai/mistral-7b-instruct:free",
    description: "Small and fast model",
    badge: "Free",
  },
  // New / current free variants.
  {
    id: "openrouter/qwen-3.8-27b",
    label: "Qwen3.8 27B (free)",
    provider: "openrouter",
    modelId: "qwen/qwen3.8-27b:free",
    description: "Multimodal reasoning and coding model",
    badge: "Free",
  },
  {
    id: "openrouter/nemotron-3.5-lightning",
    label: "Nemotron 3.5 Lightning (free)",
    provider: "openrouter",
    modelId: "nvidia/nemotron-3.5-lightning:free",
    description: "Fast agentic reasoning model",
    badge: "Free",
  },
  {
    id: "openrouter/gemma-4-26b",
    label: "Gemma 4 26B A4B (free)",
    provider: "openrouter",
    modelId: "google/gemma-4-26b-a4b-it:free",
    description: "Multimodal reasoning model",
    badge: "Free",
  },
  {
    id: "openrouter/gemma-4-31b",
    label: "Gemma 4 31B (free)",
    provider: "openrouter",
    modelId: "google/gemma-4-31b-it:free",
    description: "Multimodal reasoning model",
    badge: "Free",
  },

  // ---- Groq ----
  {
    id: "groq/allam-2-7b",
    label: "ALLaM 2 7B",
    provider: "groq",
    modelId: "allam-2-7b",
    description: "Arabic-English bilingual model",
    badge: "Groq",
  },
  {
    id: "groq/gpt-oss-120b",
    label: "GPT OSS 120B",
    provider: "groq",
    modelId: "openai/gpt-oss-120b",
    description: "OpenAI open-weight reasoning model",
    badge: "Groq",
  },
  {
    id: "groq/gpt-oss-20b",
    label: "GPT OSS 20B",
    provider: "groq",
    modelId: "openai/gpt-oss-20b",
    description: "Fast OpenAI open-weight model",
    badge: "Groq",
  },
  {
    id: "groq/qwen-3.8-27b",
    label: "Qwen 3.8 27B",
    provider: "groq",
    modelId: "qwen/qwen3.8-27b",
    description: "Multimodal reasoning, coding and tool-use model",
    badge: "Groq",
  },
  {
    id: "groq/minimax-m2.7",
    label: "MiniMax M2.7",
    provider: "groq",
    modelId: "minimaxai/minimax-m2.7",
    description: "Agentic reasoning model",
    badge: "Groq",
  },

  // ---- NVIDIA NIM free endpoints ----
  {
    id: "nvidia/nemotron-3-ultra-550b",
    label: "Nemotron 3 Ultra 550B",
    provider: "nvidia",
    modelId: "nvidia/nemotron-3-ultra-550b-a55b",
    description: "Large long-context reasoning model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/nemotron-3-super-120b",
    label: "Nemotron 3 Super 120B",
    provider: "nvidia",
    modelId: "nvidia/nemotron-3-super-120b-a12b",
    description: "Large agentic reasoning model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/gpt-oss-20b",
    label: "GPT OSS 20B (NIM)",
    provider: "nvidia",
    modelId: "openai/gpt-oss-20b",
    description: "Fast open-weight reasoning model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/gemma-4-31b",
    label: "Gemma 4 31B (NIM)",
    provider: "nvidia",
    modelId: "google/gemma-4-31b-it",
    description: "Multimodal reasoning model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/deepseek-v4.1-flash",
    label: "DeepSeek V4.1 Flash",
    provider: "nvidia",
    modelId: "deepseek-ai/deepseek-v4.1-flash",
    description: "Multimodal reasoning model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/deepseek-r1",
    label: "DeepSeek R1 (NIM)",
    provider: "nvidia",
    modelId: "deepseek-ai/deepseek-r1",
    description: "Open reasoning model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/deepseek-v3",
    label: "DeepSeek V3 (NIM)",
    provider: "nvidia",
    modelId: "deepseek-ai/deepseek-v3",
    description: "Strong general chat model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/glm-5-3",
    label: "GLM 5.3",
    provider: "nvidia",
    modelId: "z-ai/glm-5.3",
    description: "Large reasoning and tool-calling model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/glm-5-3-flash",
    label: "GLM 5.3 Flash",
    provider: "nvidia",
    modelId: "z-ai/glm-5.3-flash",
    description: "Fast multimodal reasoning model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/kimi-k3",
    label: "Kimi K3",
    provider: "nvidia",
    modelId: "moonshotai/kimi-k3",
    description: "Multimodal agentic reasoning model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/nemotron-3.5-lightning",
    label: "Nemotron 3.5 Lightning 30B",
    provider: "nvidia",
    modelId: "nvidia/nemotron-3.5-lightning-30b-a3b",
    description: "Fast agentic reasoning model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/muse-glimmer-30b",
    label: "Muse Glimmer 30B",
    provider: "nvidia",
    modelId: "meta/muse-glimmer-30b",
    description: "Multimodal reasoning and tool-calling model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/laguna-xs-2.1",
    label: "Laguna XS 2.1",
    provider: "nvidia",
    modelId: "poolside/laguna-xs-2.1",
    description: "Agentic coding and reasoning model",
    badge: "NVIDIA",
  },

  // ---- Google Gemini direct (requires user GEMINI_API_KEY from AI Studio) ----
  {
    id: "gemini/gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
    provider: "gemini",
    modelId: "gemini-3.8-flash",
    description: "Latest stable Flash model",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-3.7-flash",
    label: "Gemini 3.7 Flash",
    provider: "gemini",
    modelId: "gemini-3.7-flash",
    description: "Previous-generation stable Flash model",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-3.6-flash",
    label: "Gemini 3.6 Flash",
    provider: "gemini",
    modelId: "gemini-3.6-flash",
    description: "Stable Flash model",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-3.5-flash",
    label: "Gemini 3.5 Flash",
    provider: "gemini",
    modelId: "gemini-3.5-flash",
    description: "Multimodal Flash model",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash Lite",
    provider: "gemini",
    modelId: "gemini-3.5-flash-lite",
    description: "Fast lightweight Flash model",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-3.1-flash-lite",
    label: "Gemini 3.1 Flash Lite",
    provider: "gemini",
    modelId: "gemini-3.1-flash-lite",
    description: "High-throughput lightweight model",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-3-flash-preview",
    label: "Gemini 3 Flash (Preview)",
    provider: "gemini",
    modelId: "gemini-3-flash-preview",
    description: "Preview frontier Flash model",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-3.1-pro-preview",
    label: "Gemini 3.1 Pro (Preview)",
    provider: "gemini",
    modelId: "gemini-3.1-pro-preview",
    description: "Advanced reasoning and coding model",
    badge: "Gemini",
  },
  {
    id: "gemini/gemma-4-26b",
    label: "Gemma 4 26B",
    provider: "gemini",
    modelId: "gemma-4-26b-a4b-it",
    description: "Efficient multimodal open model",
    badge: "Gemini",
  },
  {
    id: "gemini/gemma-4-31b",
    label: "Gemma 4 31B",
    provider: "gemini",
    modelId: "gemma-4-31b-it",
    description: "Multimodal open model",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-robotics-er-2-preview",
    label: "Gemini Robotics ER 2 Preview",
    provider: "gemini",
    modelId: "gemini-robotics-er-2-preview",
    description: "Embodied reasoning and spatial AI",
    badge: "Gemini",
  },

  // ---- Ollama local models ----
  {
    id: "ollama/gemma4-31b",
    label: "Gemma 4 31B",
    provider: "ollama",
    modelId: "gemma4:31b",
    description: "Run locally via Ollama",
  },
  {
    id: "ollama/gpt-oss-120b",
    label: "GPT OSS 120B",
    provider: "ollama",
    modelId: "gpt-oss:120b",
    description: "Run locally via Ollama",
  },
  {
    id: "ollama/gpt-oss-20b",
    label: "GPT OSS 20B",
    provider: "ollama",
    modelId: "gpt-oss:20b",
    description: "Run locally via Ollama",
  },
  {
    id: "ollama/nemotron-3-nano-30b",
    label: "Nemotron 3 Nano 30B",
    provider: "ollama",
    modelId: "nemotron-3-nano:30b",
    description: "Run locally via Ollama",
  },
  {
    id: "ollama/nemotron-3-super",
    label: "Nemotron 3 Super",
    provider: "ollama",
    modelId: "nemotron-3-super",
    description: "Run locally via Ollama",
  },
  {
    id: "ollama/nemotron-3-ultra",
    label: "Nemotron 3 Ultra",
    provider: "ollama",
    modelId: "nemotron-3-ultra",
    description: "Run locally via Ollama",
  },
];

export const DEFAULT_MODEL_ID = "gemini/gemini-3.8-flash";

export function getModel(id: string): ModelDef {
  const found = MODELS.find((m) => m.id === id);
  if (found) return found;
  // Unknown id (e.g. a dynamic OpenRouter/Groq/NVIDIA model not in the static
  // list, or an old usage row for a since-removed model). Derive a sensible
  // label from the id instead of falling back to MODELS[0], which would
  // mislabel every unknown row as the default model.
  const [providerSlug, ...rest] = id.split("/");
  const provider =
    (["openrouter", "groq", "nvidia", "gemini", "ollama"] as Provider[]).find(
      (p) => p === providerSlug,
    ) ?? "openrouter";
  const tail = rest.join("/") || id;
  const label = tail
    .split("/")
    .pop()!
    .replace(/[-_:]/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return {
    id,
    label,
    provider,
    modelId: tail,
    badge: PROVIDER_LABELS[provider],
  };
}
