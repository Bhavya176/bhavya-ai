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
  // ---- OpenRouter verified active free models ----
  {
    id: "openrouter/free",
    label: "OpenRouter Free (Auto)",
    provider: "openrouter",
    modelId: "openrouter/free",
    description: "Smart Router — automatically selects the best active free model",
    badge: "100% Free",
  },
  {
    id: "openrouter/qwen-3.8-27b",
    label: "Qwen 3.8 27B (free)",
    provider: "openrouter",
    modelId: "qwen/qwen3.8-27b:free",
    description: "Multimodal reasoning & coding model",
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
    id: "openrouter/nemotron-3-ultra",
    label: "Nemotron 3 Ultra 550B (free)",
    provider: "openrouter",
    modelId: "nvidia/nemotron-3-ultra-550b-a55b:free",
    description: "Massive 550B open reasoning model",
    badge: "Free",
  },
  {
    id: "openrouter/gemma-4-31b",
    label: "Gemma 4 31B (free)",
    provider: "openrouter",
    modelId: "google/gemma-4-31b-it:free",
    description: "Google next-gen open multimodal model",
    badge: "Free",
  },
  {
    id: "openrouter/gemma-4-26b",
    label: "Gemma 4 26B A4B (free)",
    provider: "openrouter",
    modelId: "google/gemma-4-26b-a4b-it:free",
    description: "Google multimodal reasoning model",
    badge: "Free",
  },
  {
    id: "openrouter/cohere-north-mini",
    label: "Cohere North Mini Code (free)",
    provider: "openrouter",
    modelId: "cohere/north-mini-code:free",
    description: "Code reasoning and analysis model",
    badge: "Free",
  },
  {
    id: "openrouter/ling-flash",
    label: "Ling 3.0 Flash (free)",
    provider: "openrouter",
    modelId: "inclusionai/ling-3.0-flash-sante:free",
    description: "Fast lightweight free model",
    badge: "Free",
  },
  {
    id: "openrouter/dots-3-note",
    label: "Dots 3 Note Preview (free)",
    provider: "openrouter",
    modelId: "dots-studio/dots-3-note-preview:free",
    description: "Experimental reasoning preview",
    badge: "Free",
  },

  // ---- OpenRouter flagship BYOK models (requires OpenRouter account credits) ----
  {
    id: "openrouter/deepseek-r1",
    label: "DeepSeek R1",
    provider: "openrouter",
    modelId: "deepseek/deepseek-r1",
    description: "Top-tier open reasoning model",
    badge: "Reasoning",
  },
  {
    id: "openrouter/deepseek-v3",
    label: "DeepSeek V3",
    provider: "openrouter",
    modelId: "deepseek/deepseek-chat",
    description: "Flagship general chat and coding",
    badge: "Popular",
  },
  {
    id: "openrouter/llama-3.3-70b",
    label: "Llama 3.3 70B",
    provider: "openrouter",
    modelId: "meta-llama/llama-3.3-70b-instruct",
    description: "Meta open 70B flagship model",
    badge: "Meta",
  },
  {
    id: "openrouter/qwen-2.5-coder-32b",
    label: "Qwen 2.5 Coder 32B",
    provider: "openrouter",
    modelId: "qwen/qwen-2.5-coder-32b-instruct",
    description: "Coding-specialized model",
    badge: "Code",
  },
  {
    id: "openrouter/mistral-nemo",
    label: "Mistral Nemo",
    provider: "openrouter",
    modelId: "mistralai/mistral-nemo",
    description: "12B multilingual model",
    badge: "Mistral",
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
    id: "nvidia/llama-3.1-nemotron-70b",
    label: "Llama 3.1 Nemotron 70B",
    provider: "nvidia",
    modelId: "nvidia/llama-3.1-nemotron-70b-instruct",
    description: "NVIDIA flagship high-accuracy model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/llama-3.2-11b-vision",
    label: "Llama 3.2 11B Vision (NIM)",
    provider: "nvidia",
    modelId: "meta/llama-3.2-11b-vision-instruct",
    description: "Multimodal image and text reasoning model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/mistral-large-2",
    label: "Mistral Large 2 (NIM)",
    provider: "nvidia",
    modelId: "mistralai/mistral-large-2-instruct",
    description: "Top-tier multilingual & code reasoning model",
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
