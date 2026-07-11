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
    const m =
      pick(models, [
        "lovable/gemini-3.1-flash-image",
        "lovable/gemini-2.5-flash-image",
        "lovable/gemini-3-pro-image",
      ]);
    if (m) return { modelId: m.id, reason: "image generation → Gemini Image" };
  }

  // 2) Vision (attached images, non-image-gen) → multimodal
  if (images && images.length > 0) {
    const m = pick(models, ["lovable/gemini-3-flash", "lovable/gemini-2.5-pro", "lovable/gemini-2.5-flash"]);
    if (m) return { modelId: m.id, reason: "image attached → Gemini multimodal" };
  }

  // 3) Coding-heavy → coder / strong reasoner
  const codingIntent =
    /```|\bcode\b|\bfunction\b|\bclass\b|\bcompile\b|\bdebug\b|\brefactor\b|\bstack trace\b|\btypescript\b|\bpython\b|\bjava(script)?\b|\brust\b|\bgolang\b|\bregex\b|\bsql\b|\balgorithm\b/.test(
      p,
    );
  if (codingIntent) {
    const m =
      pick(models, [
        "openrouter/qwen-2.5-coder-32b",
        "lovable/gpt-5",
        "lovable/gemini-2.5-pro",
        "lovable/gpt-5-mini",
      ]);
    if (m) return { modelId: m.id, reason: "code task → coder / reasoner" };
  }

  // 4) Complex reasoning / long analysis → Pro-tier
  const reasoningIntent =
    /\b(prove|derive|analy[sz]e|reason(ing)?|step[- ]by[- ]step|explain why|research|compare|trade[- ]off)\b/.test(
      p,
    ) || tokens > 120;
  if (reasoningIntent) {
    const m = pick(models, ["lovable/gemini-2.5-pro", "lovable/gpt-5", "lovable/gemini-3.1-pro"]);
    if (m) return { modelId: m.id, reason: "reasoning → Pro tier" };
  }

  // 5) Short question → fastest/cheapest
  if (tokens <= 25) {
    const m = pick(models, ["lovable/gemini-2.5-flash-lite", "lovable/gpt-5-nano", "lovable/gemini-3-flash"]);
    if (m) return { modelId: m.id, reason: "short question → fast" };
  }

  // 6) Default
  const m = pick(models, ["lovable/gemini-3-flash", "lovable/gemini-2.5-flash"]);
  return { modelId: (m ?? models[0]).id, reason: "balanced default" };
}
