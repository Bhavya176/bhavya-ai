// Benchmark preset suites and ranking helpers for 4-model Prompt Replay Benchmarking.

import type { Provider } from "./models";

export interface BenchmarkPreset {
  id: string;
  label: string;
  description: string;
  models: [string, string, string, string];
}

export const BENCHMARK_PRESETS: BenchmarkPreset[] = [
  {
    id: "free-all-stars",
    label: "Free All-Stars",
    description: "Zero-key top free models across OpenRouter & OrcaRouter",
    models: [
      "orcarouter/deepseek-v4.1-flash",
      "openrouter/gemma-4-31b",
      "openrouter/nemotron-3-ultra",
      "orcarouter/glm-5.3-flash",
    ],
  },
  {
    id: "speed-race",
    label: "Speed Shootout",
    description: "Low-latency flash & LPU models",
    models: [
      "gemini/gemini-3.8-flash",
      "groq/gpt-oss-120b",
      "orcarouter/glm-5.3-flash",
      "openrouter/nemotron-3.5-lightning",
    ],
  },
  {
    id: "reasoning-clash",
    label: "Reasoning & Code Clash",
    description: "Frontier reasoning & engineering models",
    models: [
      "openrouter/deepseek-r1",
      "groq/qwen-3.8-27b",
      "nvidia/nemotron-3-ultra-550b",
      "orcarouter/tencent-hy4-preview",
    ],
  },
];

export interface BenchmarkSlotMetrics {
  slot: number;
  modelId: string;
  label: string;
  provider: Provider;
  content: string;
  error?: string;
  status: "idle" | "running" | "done" | "error";
  startedAt: number;
  firstTokenAt?: number;
  finishedAt?: number;
  ttftMs?: number;
  totalMs?: number;
  outputTokens: number;
  tokensPerSec?: number;
}

/**
 * Ranks finished benchmark slots cleanly: successful models ordered by
 * throughput (tokens/sec descending), ties broken by lower TTFT.
 */
export function rankBenchmarkSlots(slots: BenchmarkSlotMetrics[]): BenchmarkSlotMetrics[] {
  return [...slots].sort((a, b) => {
    const aOk = a.status === "done" && !a.error;
    const bOk = b.status === "done" && !b.error;
    if (aOk !== bOk) return aOk ? -1 : 1;
    const aTps = a.tokensPerSec ?? 0;
    const bTps = b.tokensPerSec ?? 0;
    if (Math.abs(bTps - aTps) > 0.5) return bTps - aTps;
    return (a.ttftMs ?? Number.MAX_SAFE_INTEGER) - (b.ttftMs ?? Number.MAX_SAFE_INTEGER);
  });
}
