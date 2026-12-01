// Available model registry.
// Each model has a provider routing key consumed by the server function.

export type Provider =
  "openrouter" | "groq" | "nvidia" | "gemini" | "orcarouter" | "cerebras" | "mistral" | "custom";

export interface ModelDef {
  id: string; // unique id used in UI + API
  label: string;
  provider: Provider;
  modelId: string; // provider-specific model id
  description?: string;
  badge?: string;
  /** Optional free-tier rate limits from provider dashboard (RPM / TPM / RPD). */
  rpm?: number;
  rpd?: number;
  tpm?: string;
  /** image-generation model — needs `modalities: ["image","text"]` */
  isImage?: boolean;
}

export const PROVIDER_LABELS: Record<Provider, string> = {
  openrouter: "OpenRouter",
  groq: "Groq",
  nvidia: "NVIDIA NIM",
  gemini: "Google Gemini",
  orcarouter: "OrcaRouter",
  cerebras: "Cerebras",
  mistral: "Mistral AI",
  custom: "Custom Endpoint",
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
  orcarouter: {
    url: "https://www.orcarouter.ai/console/api-keys",
    envVar: "ORCAROUTER_API_KEY",
    needsUserKey: true,
  },
  cerebras: {
    url: "https://cloud.cerebras.ai/",
    envVar: "CEREBRAS_API_KEY",
    needsUserKey: true,
  },
  mistral: {
    url: "https://console.mistral.ai/api-keys/",
    envVar: "MISTRAL_API_KEY",
    needsUserKey: true,
  },
  custom: {
    url: "https://platform.openai.com/api-keys",
    envVar: "CUSTOM_API_KEY",
    needsUserKey: true,
  },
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
    id: "openrouter/gemma-4-31b",
    label: "Gemma 4 31B (free)",
    provider: "openrouter",
    modelId: "google/gemma-4-31b-it:free",
    description: "Google next-gen open multimodal model with 256K context",
    badge: "Free",
  },
  {
    id: "openrouter/gemma-4-26b",
    label: "Gemma 4 26B A4B (free)",
    provider: "openrouter",
    modelId: "google/gemma-4-26b-a4b-it:free",
    description: "Google multimodal MoE reasoning model with 256K context",
    badge: "Free",
  },
  {
    id: "openrouter/flint",
    label: "Flint (free)",
    provider: "openrouter",
    modelId: "recursive/flint-v1.0:free",
    description: "40B MoE for coding agents, bug fixing & testing",
    badge: "Free",
  },
  {
    id: "openrouter/nemotron-3.5-super-vl",
    label: "Nemotron 3.5 Super VL (free)",
    provider: "openrouter",
    modelId: "nvidia/nemotron-3.5-super-vl:free",
    description: "120B multimodal MoE with 1M context & visual reasoning",
    badge: "Free",
  },
  {
    id: "openrouter/nemotron-3-ultra",
    label: "Nemotron 3 Ultra 550B (free)",
    provider: "openrouter",
    modelId: "nvidia/nemotron-3-ultra-550b-a55b:free",
    description: "Frontier 550B MoE with 1M context for long-running agents",
    badge: "Free",
  },
  {
    id: "openrouter/nemotron-3.5-lightning",
    label: "Nemotron 3.5 Lightning (free)",
    provider: "openrouter",
    modelId: "nvidia/nemotron-3.5-lightning:free",
    description: "Fast agentic reasoning model with 1M context",
    badge: "Free",
  },
  {
    id: "openrouter/nemotron-3-nano-omni",
    label: "Nemotron 3 Nano Omni (free)",
    provider: "openrouter",
    modelId: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    description: "30B multimodal model with video, speech & reasoning",
    badge: "Free",
  },
  {
    id: "openrouter/cohere-north-mini",
    label: "Cohere North Mini Code (free)",
    provider: "openrouter",
    modelId: "cohere/north-mini-code:free",
    description: "30B MoE agentic coding model with 256K context",
    badge: "Free",
  },
  {
    id: "openrouter/inkling",
    label: "Inkling 975B (free)",
    provider: "openrouter",
    modelId: "thinkingmachines/inkling:free",
    description: "975B MoE frontier multimodal reasoning model with 1.05M context",
    badge: "Free",
  },
  {
    id: "openrouter/inkling-small",
    label: "Inkling Small (free)",
    provider: "openrouter",
    modelId: "thinkingmachines/inkling-small:free",
    description: "276B multimodal MoE with 1.05M context for reasoning & coding",
    badge: "Free",
  },
  {
    id: "openrouter/xing-4",
    label: "Xing4.0 29B A4B (free)",
    provider: "openrouter",
    modelId: "xingchen-agi/xing4.0-29b-a4b:free",
    description: "256K context MoE tuned for engineering & agent planning",
    badge: "Free",
  },
  {
    id: "openrouter/dots-3-note",
    label: "Dots 3 Note Preview (free)",
    provider: "openrouter",
    modelId: "dots-studio/dots-3-note-preview:free",
    description: "Experimental reasoning preview with 512K context",
    badge: "Free",
  },
  {
    id: "openrouter/lfm-2.5-2.6b",
    label: "LFM2.5 2.6B (free)",
    provider: "openrouter",
    modelId: "liquid/lfm-2.5-2.6b:free",
    description: "Compact 66K context model for data extraction & RAG",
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

  // ---- NVIDIA NIM free endpoints ----
  {
    id: "nvidia/mistral-large-4",
    label: "Mistral Large 4 (NIM)",
    provider: "nvidia",
    modelId: "mistralai/mistral-large-4-1t-a52b",
    description: "1T MoE multimodal reasoning & function calling",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/nemotron-3.5-super-vl-120b",
    label: "Nemotron 3.5 Super VL 120B",
    provider: "nvidia",
    modelId: "nvidia/nemotron-3.5-super-vl-120b-a12b",
    description: "Multimodal reasoning & agentic tool-calling model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/nemotron-3.5-bolt-e4b",
    label: "Nemotron 3.5 Bolt E4B",
    provider: "nvidia",
    modelId: "nvidia/nemotron-3.5-bolt-e4b",
    description: "Compact text model for reasoning & agentic chat",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/minimax-m3.1-flash",
    label: "MiniMax M3.1 Flash",
    provider: "nvidia",
    modelId: "minimaxai/minimax-m3.1-flash",
    description: "Multimodal MoE for coding & agentic workflows",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/step-5-preview",
    label: "Step 5 Preview",
    provider: "nvidia",
    modelId: "stepfun-ai/step-5-preview",
    description: "600B MoE with 1M context, multimodal & reasoning",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/nemotron-3-ultra-550b",
    label: "Nemotron 3 Ultra 550B",
    provider: "nvidia",
    modelId: "nvidia/nemotron-3-ultra-550b-a55b",
    description: "Large long-context reasoning model",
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
    id: "nvidia/nemotron-3-nano-omni-30b",
    label: "Nemotron 3 Nano Omni 30B",
    provider: "nvidia",
    modelId: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
    description: "Omni-modal reasoning model (images, video, speech, text)",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/deepseek-v4.1-flash",
    label: "DeepSeek V4.1 Flash",
    provider: "nvidia",
    modelId: "deepseek-ai/deepseek-v4.1-flash",
    description: "Multimodal MoE vision-language model",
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
    description: "Multimodal frontier reasoning model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/diffusiongemma-26b",
    label: "DiffusionGemma 26B (NIM)",
    provider: "nvidia",
    modelId: "google/diffusiongemma-26b-a4b-it",
    description: "Diffusion-based parallel token generation LLM",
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
    id: "nvidia/llama-3.2-90b-vision",
    label: "Llama 3.2 90B Vision (NIM)",
    provider: "nvidia",
    modelId: "meta/llama-3.2-90b-vision-instruct",
    description: "Frontier multimodal vision-language model",
    badge: "NVIDIA",
  },
  {
    id: "nvidia/glm-5-3-flash",
    label: "GLM 5.3 Flash",
    provider: "nvidia",
    modelId: "z-ai/glm-5-3-flash",
    description: "Fast multimodal reasoning model",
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
  // Strictly curated to active Free Tier text/multimodal models (0/0 paid-only models removed).
  {
    id: "gemini/gemini-4-hydrogen",
    label: "Gemini 4 Hydrogen",
    provider: "gemini",
    modelId: "gemini-4-hydrogen",
    description:
      "Speed-optimized Gemini 4 for coding & agentic workflows (5 RPM · 250K TPM · 20 RPD)",
    badge: "Gemini 4",
    rpm: 5,
    rpd: 20,
    tpm: "250K",
  },
  {
    id: "gemini/gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
    provider: "gemini",
    modelId: "gemini-3.8-flash",
    description: "Latest stable Gemini 3 Flash model (5 RPM · 250K TPM · 20 RPD)",
    badge: "5 RPM · 20/d",
    rpm: 5,
    rpd: 20,
    tpm: "250K",
  },
  {
    id: "gemini/gemini-3.6-flash",
    label: "Gemini 3.6 Flash",
    provider: "gemini",
    modelId: "gemini-3.6-flash",
    description: "Balanced Gemini 3 Flash model (5 RPM · 250K TPM · 20 RPD)",
    badge: "5 RPM · 20/d",
    rpm: 5,
    rpd: 20,
    tpm: "250K",
  },
  {
    id: "gemini/gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash Lite",
    provider: "gemini",
    modelId: "gemini-3.5-flash-lite",
    description: "High-quota fast Flash Lite (15 RPM · 250K TPM · 500 RPD)",
    badge: "15 RPM · 500/d",
    rpm: 15,
    rpd: 500,
    tpm: "250K",
  },
  {
    id: "gemini/gemini-3.1-flash-lite",
    label: "Gemini 3.1 Flash Lite",
    provider: "gemini",
    modelId: "gemini-3.1-flash-lite",
    description: "High-throughput lightweight Flash Lite (15 RPM · 250K TPM · 500 RPD)",
    badge: "15 RPM · 500/d",
    rpm: 15,
    rpd: 500,
    tpm: "250K",
  },
  {
    id: "gemini/gemini-3-flash-preview",
    label: "Gemini 3 Flash",
    provider: "gemini",
    modelId: "gemini-3-flash-preview",
    description: "Gemini 3 Flash preview endpoint (5 RPM · 250K TPM · 20 RPD)",
    badge: "5 RPM · 20/d",
    rpm: 5,
    rpd: 20,
    tpm: "250K",
  },
  {
    id: "gemini/gemini-2.5-flash",
    label: "Gemini 2.5 Flash",
    provider: "gemini",
    modelId: "gemini-2.5-flash",
    description: "Stable Gemini 2.5 Flash multimodal model (5 RPM · 250K TPM · 20 RPD)",
    badge: "5 RPM · 20/d",
    rpm: 5,
    rpd: 20,
    tpm: "250K",
  },
  {
    id: "gemini/gemini-2.5-flash-lite",
    label: "Gemini 2.5 Flash Lite",
    provider: "gemini",
    modelId: "gemini-2.5-flash-lite",
    description: "Higher-RPM Gemini 2.5 Flash Lite (10 RPM · 250K TPM · 20 RPD)",
    badge: "10 RPM · 20/d",
    rpm: 10,
    rpd: 20,
    tpm: "250K",
  },
  {
    id: "gemini/gemma-4-31b",
    label: "Gemma 4 31B",
    provider: "gemini",
    modelId: "gemma-4-31b-it",
    description: "High-quota Gemma 4 open model (30 RPM · 16K TPM · 14.4K RPD)",
    badge: "14.4K/d Free",
    rpm: 30,
    rpd: 14400,
    tpm: "16K",
  },
  {
    id: "gemini/gemma-4-26b",
    label: "Gemma 4 26B",
    provider: "gemini",
    modelId: "gemma-4-26b-a4b-it",
    description: "Efficient MoE Gemma 4 open model (30 RPM · 16K TPM · 14.4K RPD)",
    badge: "14.4K/d Free",
    rpm: 30,
    rpd: 14400,
    tpm: "16K",
  },
  {
    id: "gemini/gemini-robotics-er-2-preview",
    label: "Gemini Robotics ER 2 Preview",
    provider: "gemini",
    modelId: "gemini-robotics-er-2-preview",
    description: "Embodied reasoning and spatial AI (5 RPM · 250K TPM · 20 RPD)",
    badge: "5 RPM · 20/d",
    rpm: 5,
    rpd: 20,
    tpm: "250K",
  },

  // ---- OrcaRouter models ----
  {
    id: "orcarouter/free",
    label: "OrcaRouter Free (Auto)",
    provider: "orcarouter",
    modelId: "orcarouter/free",
    description: "Smart Router — auto-routes across active free models by prompt complexity",
    badge: "100% Free",
  },
  {
    id: "orcarouter/deepseek-v4.1-flash",
    label: "DeepSeek V4.1 Flash (free)",
    provider: "orcarouter",
    modelId: "deepseek/deepseek-v4.1-flash-free",
    description: "1M context multimodal MoE with visual comprehension and fast reasoning",
    badge: "Free",
  },
  {
    id: "orcarouter/deepseek-v4-flash",
    label: "DeepSeek V4 Flash (free)",
    provider: "orcarouter",
    modelId: "deepseek/deepseek-v4-flash-free",
    description: "Fast, high-throughput free model for coding and general chat",
    badge: "Free",
  },
  {
    id: "orcarouter/tencent-hy3",
    label: "Tencent Hunyuan 3 (free)",
    provider: "orcarouter",
    modelId: "tencent/hy3-free",
    description: "295B MoE (21B active) with 256K context for coding, agent workflows & reasoning",
    badge: "Free",
  },
  {
    id: "orcarouter/tencent-hy4-preview",
    label: "Tencent Hunyuan 4 Preview (free)",
    provider: "orcarouter",
    modelId: "tencent/hy4-preview-free",
    description:
      "770B MoE (49B active) next-gen flagship with computer-use & advanced agent capabilities",
    badge: "Free",
  },
  {
    id: "orcarouter/glm-5.3-flash",
    label: "GLM 5.3 Flash (free)",
    provider: "orcarouter",
    modelId: "z-ai/glm-5.3-flash-free",
    description:
      "High-throughput, low-latency reasoning model by Zhipu AI for everyday chat & summaries",
    badge: "Free",
  },

  // ---- Cerebras free tier (wafer-scale ultra-fast inference) ----
  {
    id: "cerebras/llama-3.3-70b",
    label: "Llama 3.3 70B (Cerebras)",
    provider: "cerebras",
    modelId: "llama-3.3-70b",
    description: "Wafer-scale Llama 3.3 70B at 2,000+ tok/s · 30 RPM / 14.4K RPD",
    badge: "Ultra Fast",
    rpm: 30,
    rpd: 14400,
    tpm: "60K",
  },
  {
    id: "cerebras/qwen-3-32b",
    label: "Qwen 3 32B (Cerebras)",
    provider: "cerebras",
    modelId: "qwen-3-32b",
    description: "High-speed Qwen 3 32B for coding & math · 30 RPM / 14.4K RPD",
    badge: "Fast",
    rpm: 30,
    rpd: 14400,
    tpm: "60K",
  },
  {
    id: "cerebras/llama3.1-8b",
    label: "Llama 3.1 8B (Cerebras)",
    provider: "cerebras",
    modelId: "llama3.1-8b",
    description: "Instant lightweight Llama 3.1 8B · 30 RPM / 14.4K RPD",
    badge: "Instant",
    rpm: 30,
    rpd: 14400,
    tpm: "60K",
  },

  // ---- Mistral AI La Plateforme free tier ----
  {
    id: "mistral/mistral-large-latest",
    label: "Mistral Large",
    provider: "mistral",
    modelId: "mistral-large-latest",
    description: "Mistral flagship model for deep reasoning, agents & multilingual coding",
    badge: "Flagship",
    rpm: 60,
    rpd: 500,
    tpm: "500K",
  },
  {
    id: "mistral/mistral-small-latest",
    label: "Mistral Small",
    provider: "mistral",
    modelId: "mistral-small-latest",
    description: "Fast balanced Mistral Small with reliable function calling · 60 RPM",
    badge: "Free Tier",
    rpm: 60,
    rpd: 1000,
    tpm: "500K",
  },
  {
    id: "mistral/codestral-latest",
    label: "Codestral",
    provider: "mistral",
    modelId: "codestral-latest",
    description: "Specialized coding model optimized for software engineering tasks",
    badge: "Coding",
    rpm: 30,
    rpd: 500,
    tpm: "500K",
  },

  // ---- Custom OpenAI-compatible Endpoint (OpenAI, Together, Fireworks, Ollama, LM Studio) ----
  {
    id: "custom/model",
    label: "Custom OpenAI Endpoint",
    provider: "custom",
    modelId: "gpt-4o-mini",
    description:
      "Connect any OpenAI-compatible API or local Ollama/LM Studio server configured in Settings",
    badge: "BYO Endpoint",
  },
];

export const DEFAULT_MODEL_ID = "gemini/gemini-3.8-flash";

export function getModel(id: string): ModelDef {
  const found = MODELS.find((m) => m.id === id);
  if (found) return found;
  // Unknown id (e.g. a dynamic OpenRouter/Groq/NVIDIA/OrcaRouter model not in the static
  // list, or an old usage row for a since-removed model). Derive a sensible
  // label from the id instead of falling back to MODELS[0], which would
  // mislabel every unknown row as the default model.
  const [providerSlug, ...rest] = id.split("/");
  const provider =
    (
      [
        "openrouter",
        "groq",
        "nvidia",
        "gemini",
        "orcarouter",
        "cerebras",
        "mistral",
        "custom",
      ] as Provider[]
    ).find((p) => p === providerSlug) ?? "openrouter";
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
