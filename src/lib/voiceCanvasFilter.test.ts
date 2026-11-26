import { describe, expect, it } from "vitest";
import { createVoiceCanvasFilter } from "./voiceCanvasFilter";

describe("voiceCanvasFilter (Bilingual Voice + Live Split Canvas)", () => {
  it("separates spoken Gujarati/Hindi/English sentences from split-chunk Mermaid code fences", () => {
    const filter = createVoiceCanvasFilter();
    const chunks = [
      "આ રહ્યું તમારું આર્કિટેક્ચર ડાયાગ્રામ. ``",
      "`mermaid\nflowchart LR\n  User[",
      '"Client"] --> API["Edge API"]\n``',
      "` હું આ સમજાવું છું.",
    ];

    let spoken = "";
    let lastArt = null;
    for (const c of chunks) {
      const out = filter.push(c);
      spoken += out.spokenDelta;
      if (out.artifact) lastArt = out.artifact;
    }
    const end = filter.flush();
    spoken += end.spokenDelta;
    if (end.artifact) lastArt = end.artifact;

    expect(spoken).toBe("આ રહ્યું તમારું આર્કિટેક્ચર ડાયાગ્રામ.  હું આ સમજાવું છું.");
    expect(spoken).not.toContain("flowchart");
    expect(lastArt).not.toBeNull();
    expect(lastArt?.type).toBe("mermaid");
    expect(lastArt?.streaming).toBe(false);
    expect(lastArt?.content.trim()).toBe('flowchart LR\n  User["Client"] --> API["Edge API"]');
  });

  it("detects Hindi spoken explanation paired with live React canvas code", () => {
    const filter = createVoiceCanvasFilter();
    const r = filter.push(
      "यहाँ आपका लाइव काउंटर ऐप है:\n```tsx\nexport default function App() { return <button>Hi</button>; }\n```",
    );
    filter.flush();
    expect(filter.getSpokenText()).toBe("यहाँ आपका लाइव काउंटर ऐप है:\n");
    expect(r.artifact?.type).toBe("react");
    expect(r.artifact?.content).toContain("function App()");
  });
});
