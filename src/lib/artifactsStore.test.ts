import { describe, expect, it } from "vitest";
import { extractPrimaryArtifact } from "./artifactsStore";
import { DEFAULT_AGENTS, useAgentsStore } from "./agentsStore";

describe("extractPrimaryArtifact", () => {
  it("extracts HTML title and prefers HTML over smaller snippets", () => {
    const md = [
      "Here is your landing page:",
      "```css",
      ".btn { color: white; background: black; padding: 8px 16px; }",
      "```",
      "```html",
      "<!DOCTYPE html><html><head><title>Pricing Card</title></head><body><main>Hello World Pricing Section</main></body></html>",
      "```",
    ].join("\n");
    const art = extractPrimaryArtifact(md);
    expect(art).not.toBeNull();
    expect(art?.type).toBe("html");
    expect(art?.title).toBe("Pricing Card");
  });

  it("extracts React TSX component name cleanly", () => {
    const md =
      "```tsx\nexport default function AnalyticsCard() {\n  return <div className='p-4 rounded-xl'>Stats</div>;\n}\n```";
    const art = extractPrimaryArtifact(md);
    expect(art?.type).toBe("react");
    expect(art?.title).toBe("AnalyticsCard");
  });

  it("returns null when only non-previewable code exists", () => {
    expect(
      extractPrimaryArtifact("```sql\nSELECT * FROM public.users WHERE id = 1;\n```"),
    ).toBeNull();
  });
});

describe("DEFAULT_AGENTS", () => {
  it("includes UI / Artifact Designer with autoOpenArtifact and omits hardcoded modelId overrides", () => {
    const designer = DEFAULT_AGENTS.find((a) => a.id === "builtin-ui-designer");
    expect(designer).toBeDefined();
    expect(designer?.autoOpenArtifact).toBe(true);
    expect(DEFAULT_AGENTS.every((a) => !a.modelId)).toBe(true);
    expect(DEFAULT_AGENTS.some((a) => a.name === "SEO Writer")).toBe(false);
    expect(DEFAULT_AGENTS.some((a) => a.name === "Creative Brainstorm")).toBe(false);
  });

  it("restores deleted built-in agents via resetDefaults while keeping custom agents", () => {
    const store = useAgentsStore.getState();
    store.addAgent({
      name: "My Custom Agent",
      emoji: "🚀",
      description: "Custom",
      systemPrompt: "Custom prompt",
      mode: "default",
      temperature: 0.4,
    });
    store.deleteAgent("builtin-ui-designer");
    expect(useAgentsStore.getState().agents.some((a) => a.id === "builtin-ui-designer")).toBe(
      false,
    );

    useAgentsStore.getState().resetDefaults();
    const after = useAgentsStore.getState().agents;
    expect(after.some((a) => a.id === "builtin-ui-designer")).toBe(true);
    expect(after.some((a) => a.name === "My Custom Agent")).toBe(true);
  });
});
