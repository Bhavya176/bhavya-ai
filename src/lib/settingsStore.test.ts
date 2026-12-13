import { beforeEach, describe, expect, it } from "vitest";
import { useSettingsStore } from "./settingsStore";

describe("settingsStore Multi-Key Pools & 429 Rotation", () => {
  beforeEach(() => {
    useSettingsStore.getState().clearAllKeys();
  });

  it("adds multiple keys per provider, deduplicates duplicates, and exposes effective pool", () => {
    const store = useSettingsStore.getState();
    store.setApiKey("gemini", "AIza-key-1");
    store.addPooledKey("gemini", "AIza-key-2", "Backup");
    store.addPooledKey("gemini", "AIza-key-2", "Duplicate");

    const pool = useSettingsStore.getState().getKeyPool("gemini");
    expect(pool).toHaveLength(2);
    expect(useSettingsStore.getState().apiKeys.gemini).toBe("AIza-key-1");
    expect(pool[1].label).toBe("Backup");
  });

  it("rotates past a rate-limited key to a healthy backup key and stops when pool is exhausted", () => {
    const store = useSettingsStore.getState();
    store.addPooledKey("gemini", "AIza-key-1", "Personal");
    store.addPooledKey("gemini", "AIza-key-2", "Project B");

    const firstRot = useSettingsStore.getState().rotateProviderKey("gemini", "AIza-key-1", 60);
    expect(firstRot.rotated).toBe(true);
    expect(firstRot.nextKey).toBe("AIza-key-2");
    expect(firstRot.nextLabel).toBe("Project B");
    expect(useSettingsStore.getState().apiKeys.gemini).toBe("AIza-key-2");

    // Second 429 on AIza-key-2 exhausts the pool cleanly
    const secondRot = useSettingsStore.getState().rotateProviderKey("gemini", "AIza-key-2", 60);
    expect(secondRot.rotated).toBe(false);
    expect(secondRot.poolSize).toBe(2);
  });

  it("promotes remaining key when primary key is deleted from pool", () => {
    const store = useSettingsStore.getState();
    store.addPooledKey("groq", "gsk-1", "Main");
    store.addPooledKey("groq", "gsk-2", "Alt");
    const firstId = useSettingsStore.getState().getKeyPool("groq")[0].id;

    useSettingsStore.getState().removePooledKey("groq", firstId);
    expect(useSettingsStore.getState().apiKeys.groq).toBe("gsk-2");
    expect(useSettingsStore.getState().getKeyPool("groq")).toHaveLength(1);
  });

  it("hydrates cloud settings via action and syncs apiKeyPools cleanly", () => {
    useSettingsStore.getState().hydrateCloudSettings({
      apiKeys: { gemini: "AIza-cloud-1" },
      syncApiKeys: true,
      e2eeVaultEnabled: true,
    });
    const st = useSettingsStore.getState();
    expect(st.apiKeys.gemini).toBe("AIza-cloud-1");
    expect(st.syncApiKeys).toBe(true);
    expect(st.e2eeVaultEnabled).toBe(true);
    expect(st.getKeyPool("gemini").map((k) => k.key)).toEqual(["AIza-cloud-1"]);
  });

  it("enables cross-browser API key sync by default and tracks explicit opt-out", () => {
    const store = useSettingsStore.getState();
    expect(store.syncApiKeys).toBe(true);
    expect(store.syncApiKeysOptedOut).toBe(false);

    store.setSyncApiKeys(false);
    expect(useSettingsStore.getState().syncApiKeys).toBe(false);
    expect(useSettingsStore.getState().syncApiKeysOptedOut).toBe(true);

    store.setSyncApiKeys(true);
    expect(useSettingsStore.getState().syncApiKeys).toBe(true);
    expect(useSettingsStore.getState().syncApiKeysOptedOut).toBe(false);
  });
});
