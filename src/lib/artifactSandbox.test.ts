import { describe, expect, it } from "vitest";
import {
  buildReactSandboxHtml,
  prepareReactArtifactSource,
  PREVIEW_CSP,
  withPreviewCsp,
} from "./artifactSandbox";

describe("prepareReactArtifactSource", () => {
  it("strips react/lucide imports and export default function declaration", () => {
    const code = `
import React, { useState, useEffect } from "react";
import { Sparkles, Check } from 'lucide-react';

export default function CounterApp() {
  const [count, setCount] = useState<number>(0);
  return <button onClick={() => setCount(count + 1)}>{count}</button>;
}
`;
    const res = prepareReactArtifactSource(code);
    expect(res.componentName).toBe("CounterApp");
    expect(res.processed).not.toContain("import React");
    expect(res.processed).not.toContain("lucide-react");
    expect(res.processed).not.toContain("export default");
    expect(res.processed).toContain("function CounterApp()");
  });

  it("handles multiline imports, type imports, and trailing export default identifier", () => {
    const code = `
import type { ReactNode } from "react";
import {
  useMemo,
  useState,
} from "react";

interface Props {
  title: string;
}

export function Widget({ title }: Props) {
  return <div>{title}</div>;
}

export default Widget;
`;
    const res = prepareReactArtifactSource(code);
    expect(res.componentName).toBe("Widget");
    expect(res.processed).not.toContain("import type");
    expect(res.processed).not.toContain("export default");
    expect(res.processed).not.toMatch(/^\s*export\s+/m);
    expect(res.processed).toContain("interface Props");
    expect(res.processed).toContain("function Widget");
  });

  it("wraps anonymous export default expressions safely", () => {
    const code = `export default () => <div>Inline Arrow</div>;`;
    const res = prepareReactArtifactSource(code);
    expect(res.componentName).toBe("__BhavyaDefaultExport");
    expect(res.processed).toBe("const __BhavyaDefaultExport = () => <div>Inline Arrow</div>;");
  });
});

describe("buildReactSandboxHtml", () => {
  it("invokes Babel.transform with react and typescript presets and escapes closing script tags", () => {
    const html = buildReactSandboxHtml(`
export default function Demo() {
  const text: string = "</script><script>alert(1)</script>";
  return <div>{text}</div>;
}
`);
    expect(html).toContain('<script type="module">');
    expect(html).toContain("window.Babel.transform");
    expect(html).toContain("presets: ['react', 'typescript']");
    expect(html).toContain("<\\/script>");
    expect(html).not.toContain('"</script><script>');
  });
});

describe("withPreviewCsp", () => {
  it("puts the CSP before any author markup, after a leading doctype", () => {
    const html = withPreviewCsp("<!DOCTYPE html><script>fetch('https://evil')</script>");
    expect(html.startsWith('<!DOCTYPE html><meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(html.indexOf("Content-Security-Policy")).toBeLessThan(html.indexOf("<script>"));
    const bare = withPreviewCsp("<script>x()</script><html><head></head></html>");
    expect(bare.startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true);
  });

  it("blocks network egress and form posts", () => {
    expect(PREVIEW_CSP).toContain("connect-src 'none'");
    expect(PREVIEW_CSP).toContain("form-action 'none'");
    expect(buildReactSandboxHtml("export default function A(){return <div/>}")).toContain(
      "Content-Security-Policy",
    );
  });
});
