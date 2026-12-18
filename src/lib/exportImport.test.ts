import { describe, expect, it } from "vitest";
import { parseImportedJson } from "./exportImport";

describe("exportImport", () => {
  it("strips dangling folderId and clears isTemporary on Bhavya AI imports", () => {
    const raw = JSON.stringify({
      id: "orig-id",
      title: "Temp Folder Chat",
      folderId: "deleted-folder-123",
      isTemporary: true,
      modelId: "gemini/gemini-3.8-flash",
      createdAt: 1000,
      updatedAt: 2000,
      messages: [{ id: "m1", role: "user", content: "hello", createdAt: 1000 }],
    });
    const parsed = parseImportedJson(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].id).not.toBe("orig-id");
    expect(parsed[0].folderId).toBeUndefined();
    expect(parsed[0].isTemporary).toBe(false);
    expect(parsed[0].messages).toHaveLength(1);
  });

  it("assigns unique UUIDs across repeated Claude imports", () => {
    const raw = JSON.stringify([
      {
        name: "Claude Chat",
        chat_messages: [
          { sender: "human", text: "Hi" },
          { sender: "assistant", text: "Hello" },
        ],
      },
    ]);
    const first = parseImportedJson(raw);
    const second = parseImportedJson(raw);
    expect(first[0].id).not.toBe(second[0].id);
    expect(first[0].messages[0].id).not.toBe(second[0].messages[0].id);
  });
});
