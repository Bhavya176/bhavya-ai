// Heuristic auto-router: pick the cheapest capable model for a given prompt
// and attachments. Runs entirely client-side, no extra API cost.
import type { ModelDef } from "./models";
import type { MessageImage } from "./types";

interface RouteInput {
  prompt: string;
  images?: MessageImage[];
  models: ModelDef[];
}

interface RouteResult {
  modelId: string;
  reason: string;
}

/** Find the first model whose id contains any of the keywords. */
function pick(models: ModelDef[], candidates: string[]): ModelDef | undefined {
  for (const key of candidates) {
    const m = models.find((mm) => mm.id === key);
    if (m) return m;
  }
  for (const key of candidates) {
    const m = models.find((mm) => mm.id.includes(key));
    if (m) return m;
  }
  return undefined;
}

export function autoRoute({ prompt, images, models }: RouteInput): RouteResult {
  const p = prompt.trim().toLowerCase();
  const tokens = p.split(/\s+/).filter(Boolean).length;

  // 1) Image intent → multimodal / tool capable model
  const imageIntent =
    /\b(draw|generate (?:an? )?image|create (?:an? )?(image|picture|logo|illustration|art)|make (?:an? )?(image|logo|picture)|render|paint|design (?:an? )?logo|photo of)\b/.test(
      p,
    );
  if (imageIntent) {
    const m = pick(models, [
      "gemini/gemini-3.8-flash",
      "gemini/gemini-4-hydrogen",
      "openrouter/free",
    ]);
    if (m) return { modelId: m.id, reason: "image generation → tool-capable model" };
  }

  // 2) Vision (attached images, non-image-gen) → multimodal
  if (images && images.length > 0) {
    const m = pick(models, [
      "gemini/gemini-3.8-flash",
      "gemini/gemini-3.6-flash",
      "gemini/gemini-2.5-flash",
      "gemini/gemini-3.5-flash-lite",
      "nvidia/llama-3.2-11b-vision",
      "openrouter/gemma-4-31b",
      "openrouter/free",
    ]);
    if (m) return { modelId: m.id, reason: "image attached → multimodal vision" };
  }

  // 3) Coding-heavy → coder / strong reasoner
  const codingIntent =
    /```|\bcode\b|\bfunction\b|\bclass\b|\bcompile\b|\bdebug\b|\brefactor\b|\bstack trace\b|\btypescript\b|\bpython\b|\bjava(script)?\b|\brust\b|\bgolang\b|\bregex\b|\bsql\b|\balgorithm\b/.test(
      p,
    );
  if (codingIntent) {
    const m = pick(models, [
      "openrouter/qwen-2.5-coder-32b",
      "orcarouter/deepseek-v4.1-flash",
      "orcarouter/tencent-hy3",
      "openrouter/flint",
      "openrouter/cohere-north-mini",
      "openrouter/deepseek-v3",
      "gemini/gemini-4-hydrogen",
      "gemini/gemini-3.8-flash",
      "groq/qwen-3.8-27b",
    ]);
    if (m) return { modelId: m.id, reason: "code task → coder / reasoner" };
  }

  // 4) Complex reasoning / long analysis → Pro-tier
  const reasoningIntent =
    /\b(prove|derive|analy[sz]e|reason(ing)?|step[- ]by[- ]step|explain why|research|compare|trade[- ]off)\b/.test(
      p,
    ) || tokens > 120;
  if (reasoningIntent) {
    const m = pick(models, [
      "orcarouter/tencent-hy4-preview",
      "openrouter/deepseek-r1",
      "gemini/gemini-4-hydrogen",
      "gemini/gemini-3.8-flash",
      "gemini/gemini-2.5-flash",
      "nvidia/nemotron-3-ultra-550b",
    ]);
    if (m) return { modelId: m.id, reason: "complex reasoning → deep reasoning model" };
  }

  // 5) Short question → fastest/cheapest (prioritize high-RPD models)
  if (tokens <= 25) {
    const m = pick(models, [
      "orcarouter/glm-5.3-flash",
      "gemini/gemini-3.8-flash",
      "gemini/gemini-3.5-flash-lite",
      "gemini/gemini-3.1-flash-lite",
      "gemini/gemma-4-31b",
      "openrouter/lfm-2.5-2.6b",
      "openrouter/nemotron-3.5-lightning",
      "groq/gpt-oss-20b",
      "orcarouter/free",
      "openrouter/free",
    ]);
    if (m) return { modelId: m.id, reason: "short query → fast model" };
  }

  // 6) Default
  const m = pick(models, [
    "gemini/gemini-3.8-flash",
    "openrouter/free",
    "openrouter/deepseek-v3",
    "groq/qwen-3.8-27b",
  ]);
  return { modelId: (m ?? models[0]).id, reason: "balanced default model" };
}
