import { beforeEach, describe, expect, it } from "vitest";
import { useChatStore } from "./chatStore";

describe("useChatStore", () => {
  beforeEach(() => {
    useChatStore.getState().clearAll();
  });

  it("creates conversations, derives titles, pins, and organizes folders", () => {
    const folderId = useChatStore.getState().createFolder("Work", "💼");
    const convId = useChatStore.getState().createConversation("gemini/gemini-3.8-flash");
    useChatStore.getState().setFolder(convId, folderId);
    useChatStore.getState().togglePin(convId);
    useChatStore.getState().addMessage(convId, {
      id: "m1",
      role: "user",
      content: "Build a scalable payment pipeline",
      createdAt: 100,
    });

    const conv = useChatStore.getState().conversations.find((c) => c.id === convId);
    expect(conv?.title).toBe("Build a scalable payment pipeline");
    expect(conv?.folderId).toBe(folderId);
    expect(conv?.pinnedAt).toBeTypeOf("number");

    useChatStore.getState().deleteFolder(folderId);
    const afterDelete = useChatStore.getState().conversations.find((c) => c.id === convId);
    expect(afterDelete?.folderId).toBeNull();
  });

  it("saves and switches response variants while preserving citations", () => {
    const convId = useChatStore.getState().createConversation();
    useChatStore.getState().addMessage(convId, {
      id: "a1",
      role: "assistant",
      content: "Answer v2",
      modelId: "gemini/gemini-3.8-flash",
      modelLabel: "Gemini 3.8 Flash",
      citations: [{ title: "Docs", url: "https://example.com" }],
      createdAt: 200,
    });

    useChatStore.getState().saveVariant(convId, "a1", {
      content: "Answer v1",
      modelId: "groq/gpt-oss-120b",
      modelLabel: "GPT OSS 120B",
      citations: [{ title: "Old Source", url: "https://old.example.com" }],
      createdAt: 100,
    });

    useChatStore.getState().switchVariant(convId, "a1", "next");
    const switched = useChatStore
      .getState()
      .conversations.find((c) => c.id === convId)
      ?.messages.find((m) => m.id === "a1");
    expect(switched?.content).toBe("Answer v1");
    expect(switched?.citations?.[0]?.url).toBe("https://old.example.com");
  });

  it("partializes out temporary conversations", () => {
    const permId = useChatStore.getState().createConversation();
    useChatStore.getState().createTemporaryConversation();
    const persisted = (
      useChatStore.persist.getOptions().partialize as (s: unknown) => {
        conversations: Array<{ id: string }>;
        activeId: string | null;
      }
    )(useChatStore.getState());

    expect(persisted.conversations.map((c) => c.id)).toEqual([permId]);
    expect(persisted.activeId).toBe(permId);
  });

  it("forks a conversation from a specific message while preserving settings", () => {
    const convId = useChatStore.getState().createConversation("gemini/gemini-3.8-flash");
    useChatStore.getState().setReasoningEffort(convId, "high");
    useChatStore.getState().setResponseFormatJson(convId, true);
    useChatStore.getState().addMessage(convId, {
      id: "u1",
      role: "user",
      content: "Turn 1",
      createdAt: 1,
    });
    useChatStore.getState().addMessage(convId, {
      id: "a1",
      role: "assistant",
      content: "Reply 1",
      createdAt: 2,
    });
    useChatStore.getState().addMessage(convId, {
      id: "u2",
      role: "user",
      content: "Turn 2",
      createdAt: 3,
    });

    const branchId = useChatStore.getState().forkConversationFromMessage(convId, "a1");
    expect(branchId).not.toBeNull();
    const branch = useChatStore.getState().conversations.find((c) => c.id === branchId);
    expect(branch?.messages.map((m) => m.content)).toEqual(["Turn 1", "Reply 1"]);
    expect(branch?.reasoningEffort).toBe("high");
    expect(branch?.responseFormatJson).toBe(true);
    expect(useChatStore.getState().activeId).toBe(branchId);
  });

  it("hydrates cloud conversations safely via hydrateCloudState preserving valid activeId", () => {
    const convA = {
      id: "cloud-1",
      title: "Cloud Chat 1",
      messages: [],
      modelId: "gemini/gemini-3.8-flash",
      createdAt: 10,
      updatedAt: 10,
    };
    const convB = {
      id: "cloud-2",
      title: "Cloud Chat 2",
      messages: [],
      modelId: "groq/gpt-oss-120b",
      createdAt: 20,
      updatedAt: 20,
    };
    const folder = { id: "f-1", name: "Cloud", emoji: "☁️", createdAt: 5 };

    useChatStore.getState().hydrateCloudState([convA, convB], [folder]);
    expect(useChatStore.getState().activeId).toBe("cloud-1");
    expect(useChatStore.getState().folders).toHaveLength(1);

    useChatStore.getState().setActive("cloud-2");
    useChatStore.getState().hydrateCloudState([convA, convB], [folder]);
    expect(useChatStore.getState().activeId).toBe("cloud-2");
  });
});
