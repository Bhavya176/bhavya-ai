import { describe, expect, it } from "vitest";
import { classifyMarkdownImageSrc } from "./markdownImagePolicy";

const ORIGIN = "https://bhavya-ai.lovable.app";

describe("classifyMarkdownImageSrc", () => {
  it("treats third-party images as click-to-load", () => {
    const d = classifyMarkdownImageSrc("https://evil.example/x?d=SECRET", ORIGIN);
    expect(d).toEqual({
      kind: "remote",
      src: "https://evil.example/x?d=SECRET",
      host: "evil.example",
    });
    expect(classifyMarkdownImageSrc("//evil.example/x.png", ORIGIN).kind).toBe("remote");
  });

  it("renders inline and same-origin images directly", () => {
    expect(classifyMarkdownImageSrc("data:image/png;base64,AAAA", ORIGIN).kind).toBe("inline");
    expect(classifyMarkdownImageSrc("/icon-192.png", ORIGIN)).toEqual({
      kind: "inline",
      src: `${ORIGIN}/icon-192.png`,
    });
  });

  it("rejects non-http schemes and svg data URLs", () => {
    expect(classifyMarkdownImageSrc("javascript:alert(1)", ORIGIN).kind).toBe("invalid");
    expect(classifyMarkdownImageSrc("data:image/svg+xml;base64,PHN2Zz4=", ORIGIN).kind).toBe(
      "invalid",
    );
    expect(classifyMarkdownImageSrc("", ORIGIN).kind).toBe("invalid");
  });
});
