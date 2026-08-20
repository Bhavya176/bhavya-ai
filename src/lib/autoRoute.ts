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

  // 1) Image intent → image gen model
  const imageIntent =
    /\b(draw|generate (?:an? )?image|create (?:an? )?(image|picture|logo|illustration|art)|make (?:an? )?(image|logo|picture)|render|paint|design (?:an? )?logo|photo of)\b/.test(
      p,
    );
  if (imageIntent) {
    const m = pick(models, ["gemini/imagen-4.0-generate-001", "gemini/imagen-4.0-fast-generate-001"]);
    if (m) return { modelId: m.id, reason: "image generation → Gemini Image" };
  }

  // 2) Vision (attached images, non-image-gen) → multimodal
  if (images && images.length > 0) {
    const m = pick(models, [
      "gemini/gemini-3.7-flash",
      "gemini/gemini-3.6-flash",
      "gemini/gemini-3.5-flash",
      "gemini/gemini-2.5-flash",
      "openrouter/llama-3.2-11b-vision",
    ]);
    if (m) return { modelId: m.id, reason: "image attached → multimodal" };
  }

  // 3) Coding-heavy → coder / strong reasoner
  const codingIntent =
    /```|\bcode\b|\bfunction\b|\bclass\b|\bcompile\b|\bdebug\b|\brefactor\b|\bstack trace\b|\btypescript\b|\bpython\b|\bjava(script)?\b|\brust\b|\bgolang\b|\bregex\b|\bsql\b|\balgorithm\b/.test(
      p,
    );
  if (codingIntent) {
    const m = pick(models, [
      "openrouter/qwen-2.5-coder-32b",
      "openrouter/deepseek-v3",
      "groq/llama-3.3-70b",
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
      "openrouter/deepseek-r1",
      "gemini/gemini-3.7-flash",
      "gemini/gemini-3.6-flash",
      "openrouter/qwq-32b",
    ]);
    if (m) return { modelId: m.id, reason: "reasoning → Pro tier" };
  }

  // 5) Short question → fastest/cheapest
  if (tokens <= 25) {
    const m = pick(models, [
      "gemini/gemini-3.5-flash-lite",
      "gemini/gemini-3.1-flash-lite",
      "groq/llama-3.1-8b",
      "gemini/gemini-2.5-flash-lite",
      "openrouter/llama-3.1-8b",
    ]);
    if (m) return { modelId: m.id, reason: "short question → fast" };
  }

  // 6) Default
  const m = pick(models, ["openrouter/deepseek-v3", "gemini/gemini-3.7-flash", "groq/llama-3.3-70b", "gemini/gemini-2.5-flash"]);
  return { modelId: (m ?? models[0]).id, reason: "balanced default" };
}
