import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  mergeCloudAndLocalConversations,
  mergeCloudAndLocalKeys,
  safeUpsertApiKeyRows,
} from "./cloudSync";
import { supabase } from "@/integrations/supabase/client";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: vi.fn(),
  },
}));

describe("cloudSync API key synchronization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("merges cloud keys cleanly and isolates local-only keys to push", () => {
    const res = mergeCloudAndLocalKeys(
      { gemini: "bhavya-e2ee-v1:cipher" },
      { gemini: "AIza-from-cloud" },
      { gemini: "AIza-old-local", groq: "gsk-new-local" },
    );
    expect(res.mergedKeys).toEqual({
      gemini: "AIza-from-cloud",
      groq: "gsk-new-local",
    });
    expect(res.localOnlyKeys).toEqual({
      groq: "gsk-new-local",
    });
  });

  it("falls back to per-provider upserts so supported keys still save if one provider hits a DB constraint", async () => {
    const calls: Array<Array<{ user_id: string; provider: string; api_key: string }>> = [];
    const upsertMock = vi.fn(
      async (rows: Array<{ user_id: string; provider: string; api_key: string }>) => {
        calls.push(rows);
        if (rows.some((r) => r.provider === "mistral")) {
          return { error: { message: 'violates check constraint "user_api_keys_provider_check"' } };
        }
        return { error: null };
      },
    );

    (supabase.from as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      upsert: upsertMock,
    });

    const summary = await safeUpsertApiKeyRows([
      { user_id: "u1", provider: "gemini", api_key: "AIza-1" },
      { user_id: "u1", provider: "mistral", api_key: "msk-1" },
    ]);

    // First call was the batch attempt (failed due to mistral); next two were individual retries.
    expect(calls).toHaveLength(3);
    expect(summary.savedCount).toBe(1);
    expect(summary.failedProviders).toEqual(["mistral"]);
  });

  it("merges offline local conversations with cloud conversations without losing offline work", () => {
    const res = mergeCloudAndLocalConversations(
      [
        {
          id: "c-cloud",
          title: "Cloud chat",
          messages: [{ id: "m1", role: "user", content: "hi", createdAt: 100 }],
          modelId: "openrouter/free",
          createdAt: 100,
          updatedAt: 200,
        },
      ],
      [
        {
          id: "c-offline",
          title: "Offline chat",
          messages: [{ id: "m2", role: "user", content: "offline bug", createdAt: 300 }],
          modelId: "openrouter/free",
          createdAt: 300,
          updatedAt: 350,
        },
        {
          id: "c-empty",
          title: "New chat",
          messages: [],
          modelId: "openrouter/free",
          createdAt: 400,
          updatedAt: 400,
        },
      ],
      true,
    );

    expect(res.merged.map((c) => c.id)).toEqual(["c-offline", "c-cloud"]);
    expect(res.localOnlyToPush.map((c) => c.id)).toEqual(["c-offline"]);
  });
});
