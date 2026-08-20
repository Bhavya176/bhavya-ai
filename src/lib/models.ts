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

export const PROVIDER_KEY_HELP: Record<Provider, { url: string; envVar: string; needsUserKey: boolean }> = {
  openrouter: { url: "https://openrouter.ai/keys", envVar: "OPENROUTER_API_KEY", needsUserKey: true },
  groq: { url: "https://console.groq.com/keys", envVar: "GROQ_API_KEY", needsUserKey: true },
  nvidia: { url: "https://build.nvidia.com/", envVar: "NVIDIA_API_KEY", needsUserKey: true },
  gemini: { url: "https://aistudio.google.com/apikey", envVar: "GEMINI_API_KEY", needsUserKey: true },
  ollama: { url: "https://ollama.com/settings/keys", envVar: "OLLAMA_API_KEY", needsUserKey: true },
};

export const MODELS: ModelDef[] = [
  // ---- Google Imagen (requires user GEMINI_API_KEY) — image generation ----
  {
    id: "gemini/imagen-4.0-generate-001",
    label: "Imagen 4 Generate",
    provider: "gemini",
    modelId: "imagen-4.0-generate-001",
    description: "Image generation (25/day free)",
    badge: "Image",
    isImage: true,
  },
  {
    id: "gemini/imagen-4.0-fast-generate-001",
    label: "Imagen 4 Fast",
    provider: "gemini",
    modelId: "imagen-4.0-fast-generate-001",
    description: "Fast image generation",
    badge: "Image",
    isImage: true,
  },
  {
    id: "gemini/imagen-4.0-ultra-generate-001",
    label: "Imagen 4 Ultra",
    provider: "gemini",
    modelId: "imagen-4.0-ultra-generate-001",
    description: "Highest quality images",
    badge: "Image",
    isImage: true,
  },
  // ---- OpenRouter free models (requires user OPENROUTER_API_KEY, $0 cost) ----
  {
    id: "openrouter/deepseek-r1",
    label: "DeepSeek R1 (free)",
    provider: "openrouter",
    modelId: "deepseek/deepseek-r1:free",
    description: "Top open reasoning model",
    badge: "Free",
  },
  {
    id: "openrouter/deepseek-v3",
    label: "DeepSeek V3 (free)",
    provider: "openrouter",
    modelId: "deepseek/deepseek-chat-v3.1:free",
    description: "Strong general chat",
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
    description: "Meta's flagship open model",
    badge: "Free",
  },
  {
    id: "openrouter/llama-3.2-11b-vision",
    label: "Llama 3.2 11B Vision (free)",
    provider: "openrouter",
    modelId: "meta-llama/llama-3.2-11b-vision-instruct:free",
    description: "Free vision-capable model",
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
    description: "Alibaba's flagship open model",
    badge: "Free",
  },
  {
    id: "openrouter/qwen-2.5-coder-32b",
    label: "Qwen 2.5 Coder 32B (free)",
    provider: "openrouter",
    modelId: "qwen/qwen-2.5-coder-32b-instruct:free",
    description: "Best free coding model",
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
    description: "12B multilingual",
    badge: "Free",
  },
  {
    id: "openrouter/mistral-small-3.1",
    label: "Mistral Small 3.1 24B (free)",
    provider: "openrouter",
    modelId: "mistralai/mistral-small-3.1-24b-instruct:free",
    description: "Fast & capable",
    badge: "Free",
  },
  {
    id: "openrouter/gemma-3-27b",
    label: "Gemma 3 27B (free)",
    provider: "openrouter",
    modelId: "google/gemma-3-27b-it:free",
    description: "Google's open model",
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
    description: "Zhipu's open model",
    badge: "Free",
  },
  {
    id: "openrouter/mistral-7b",
    label: "Mistral 7B (free)",
    provider: "openrouter",
    modelId: "mistralai/mistral-7b-instruct:free",
    description: "Tiny & instant",
    badge: "Free",
  },
  // ---- Groq (requires user GROQ_API_KEY — generous free tier) ----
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
  {
    id: "groq/allam-2-7b",
    label: "Allam 2 7B",
    provider: "groq",
    modelId: "allam-2-7b",
    description: "Current free Groq text model",
    badge: "Groq",
  },
  {
    id: "groq/qwen-3-32b",
    label: "Qwen 3 32B",
    provider: "groq",
    modelId: "qwen/qwen3-32b",
    description: "Reasoning model on Groq",
    badge: "Groq",
  },
  {
    id: "groq/llama-4-scout",
    label: "Llama 4 Scout 17B",
    provider: "groq",
    modelId: "meta-llama/llama-4-scout-17b-16e-instruct",
    description: "Latest Meta on Groq",
    badge: "Groq",
  },
  {
    id: "groq/compound",
    label: "Compound",
    provider: "groq",
    modelId: "groq/compound",
    description: "Groq compound system",
    badge: "Groq",
  },
  {
    id: "groq/compound-mini",
    label: "Compound Mini",
    provider: "groq",
    modelId: "groq/compound-mini",
    description: "Fast Groq compound system",
    badge: "Groq",
  },
  {
    id: "groq/gpt-oss-120b",
    label: "GPT OSS 120B",
    provider: "groq",
    modelId: "openai/gpt-oss-120b",
    description: "OpenAI open model on Groq",
    badge: "Groq",
  },
  {
    id: "groq/gpt-oss-20b",
    label: "GPT OSS 20B",
    provider: "groq",
    modelId: "openai/gpt-oss-20b",
    description: "Fast OpenAI open model",
    badge: "Groq",
  },
  // ---- NVIDIA NIM (requires user NVIDIA_API_KEY) ----
  {
    id: "nvidia/nemotron-3-ultra-550b",
    label: "Nemotron 3 Ultra 550B",
    provider: "nvidia",
    modelId: "nvidia/nemotron-3-ultra-550b-a55b",
    description: "NVIDIA's flagship reasoning model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/nemotron-3-super-120b",
    label: "Nemotron 3 Super 120B",
    provider: "nvidia",
    modelId: "nvidia/nemotron-3-super-120b-a12b",
    description: "Balanced Nemotron 3 reasoner",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/nemotron-3-nano-30b",
    label: "Nemotron 3 Nano 30B",
    provider: "nvidia",
    modelId: "nvidia/nemotron-3-nano-30b-a3b",
    description: "Fast small Nemotron 3",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/gpt-oss-120b",
    label: "GPT OSS 120B (NIM)",
    provider: "nvidia",
    modelId: "openai/gpt-oss-120b",
    description: "OpenAI open model on NIM",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/gpt-oss-20b",
    label: "GPT OSS 20B (NIM)",
    provider: "nvidia",
    modelId: "openai/gpt-oss-20b",
    description: "Fast OpenAI open model on NIM",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/minimax-m3",
    label: "MiniMax M3",
    provider: "nvidia",
    modelId: "minimaxai/minimax-m3",
    description: "MiniMax M3 on NIM",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/glm-5.2",
    label: "GLM 5.2",
    provider: "nvidia",
    modelId: "z-ai/glm-5.2",
    description: "Zhipu GLM 5.2 on NIM",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/gemma-4-31b",
    label: "Gemma 4 31B (NIM)",
    provider: "nvidia",
    modelId: "google/gemma-4-31b-it",
    description: "Multimodal Gemma 4 on NIM",
    badge: "NVIDIA",
  },
  // ---- Google Gemini direct (requires user GEMINI_API_KEY from AI Studio) ----
  {
    id: "gemini/gemini-3.7-flash",
    label: "Gemini 3.7 Flash",
    provider: "gemini",
    modelId: "gemini-3.7-flash",
    description: "Flagship multimodal reasoning model (5 RPM / 20 RPD)",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-3.6-flash",
    label: "Gemini 3.6 Flash",
    provider: "gemini",
    modelId: "gemini-3.6-flash",
    description: "Fast frontier LLM for chat & code (5 RPM / 20 RPD)",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-3.5-flash",
    label: "Gemini 3.5 Flash",
    provider: "gemini",
    modelId: "gemini-3.5-flash",
    description: "High-performance multimodal model (5 RPM / 20 RPD)",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash Lite",
    provider: "gemini",
    modelId: "gemini-3.5-flash-lite",
    description: "Ultra-fast high daily quota (15 RPM / 500 RPD)",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-3.1-flash-lite",
    label: "Gemini 3.1 Flash Lite",
    provider: "gemini",
    modelId: "gemini-3.1-flash-lite",
    description: "High-volume throughput (15 RPM / 500 RPD)",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-3-flash",
    label: "Gemini 3 Flash",
    provider: "gemini",
    modelId: "gemini-3-flash",
    description: "General chat & multimodal (5 RPM / 20 RPD)",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-2.5-flash",
    label: "Gemini 2.5 Flash",
    provider: "gemini",
    modelId: "gemini-2.5-flash",
    description: "Reliable multimodal workhorse (5 RPM / 20 RPD)",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-2.5-flash-lite",
    label: "Gemini 2.5 Flash Lite",
    provider: "gemini",
    modelId: "gemini-2.5-flash-lite",
    description: "Lightweight efficient model (10 RPM / 20 RPD)",
    badge: "Gemini",
  },
  {
    id: "gemini/gemma-4-26b",
    label: "Gemma 4 26B",
    provider: "gemini",
    modelId: "gemma-4-26b",
    description: "Open-weight model with high limits (30 RPM / 14.4K RPD)",
    badge: "Gemini",
  },
  {
    id: "gemini/gemma-4-31b",
    label: "Gemma 4 31B",
    provider: "gemini",
    modelId: "gemma-4-31b",
    description: "Flagship open-weight model (30 RPM / 14.4K RPD)",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-robotics-er-1.5-preview",
    label: "Gemini Robotics ER 1.5 Preview",
    provider: "gemini",
    modelId: "gemini-robotics-er-1.5-preview",
    description: "Embodied reasoning & spatial AI (10 RPM / 20 RPD)",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-robotics-er-1.6-preview",
    label: "Gemini Robotics ER 1.6 Preview",
    provider: "gemini",
    modelId: "gemini-robotics-er-1.6-preview",
    description: "Advanced spatial reasoning (5 RPM / 20 RPD)",
    badge: "Gemini",
  },
  {
    id: "gemini/gemini-robotics-er-2-preview",
    label: "Gemini Robotics ER 2 Preview",
    provider: "gemini",
    modelId: "gemini-robotics-er-2-preview",
    description: "Next-gen embodied intelligence (5 RPM / 20 RPD)",
    badge: "Gemini",
  },


  // ---- Ollama (optional user API key; base URL configured server-side) ----
  {
    "id": "ollama/minimax-m3:cloud",
    "label": "minimax-m3",
    "provider": "ollama",
    "modelId": "minimax-m3:cloud",
    "description": "Run via local Ollama"
  },
  {
    "id": "ollama/nemotron-3-ultra:cloud",
    "label": "nemotron-3-ultra",
    "provider": "ollama",
    "modelId": "nemotron-3-ultra:cloud",
    "description": "Run via local Ollama"
  },
  {
    "id": "ollama/nemotron-3-super",
    "label": "nemotron-3-super",
    "provider": "ollama",
    "modelId": "nemotron-3-super",
    "description": "Run via local Ollama"
  },
  {
    "id": "ollama/qwen3-coder-next",
    "label": "qwen3-coder-next",
    "provider": "ollama",
    "modelId": "qwen3-coder-next",
    "description": "Run via local Ollama"
  },
  {
    "id": "ollama/glm-4.7:cloud",
    "label": "glm-4.7",
    "provider": "ollama",
    "modelId": "glm-4.7:cloud",
    "description": "Run via local Ollama"
  },
  {
    "id": "ollama/glm-4.6:cloud",
    "label": "glm-4.6",
    "provider": "ollama",
    "modelId": "glm-4.6:cloud",
    "description": "Run via local Ollama"
  },
  {
    "id": "ollama/gpt-oss:20b",
    "label": "gpt-oss:20b",
    "provider": "ollama",
    "modelId": "gpt-oss:20b",
    "description": "Run via local Ollama"
  },
  {
    "id": "ollama/gpt-oss:120b-cloud",
    "label": "gpt-oss:120b-cloud",
    "provider": "ollama",
    "modelId": "gpt-oss:120b-cloud",
    "description": "Run via local Ollama"
  },
  {
    "id": "ollama/gemma4",
    "label": "gemma4",
    "provider": "ollama",
    "modelId": "gemma4",
    "description": "Run via local Ollama"
  }
];

export const DEFAULT_MODEL_ID = "ollama/gemma4";

export function getModel(id: string): ModelDef {
  const found = MODELS.find((m) => m.id === id);
  if (found) return found;
  // Unknown id (e.g. a dynamic OpenRouter/Groq/NVIDIA model not in the static
  // list, or an old usage row for a since-removed model). Derive a sensible
  // label from the id instead of falling back to MODELS[0], which would
  // mislabel every unknown row as the default model.
  const [providerSlug, ...rest] = id.split("/");
  const provider = (["openrouter", "groq", "nvidia", "gemini", "ollama"] as Provider[])
    .find((p) => p === providerSlug) ?? "openrouter";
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

