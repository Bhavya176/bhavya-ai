import { describe, expect, it } from "vitest";
import {
  buildHtmlSandboxHtml,
  buildReactSandboxHtml,
  detectIncompleteHtml,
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
    expect(html).not.toContain("Object.assign(window, LucideIcons)");
  });

  it("strips framer-motion imports, provides motion shim, and scopes colliding lucide imports", () => {
    const code = `
import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Infinity, Image as ImageIcon, Mail } from 'lucide-react';

export default function UniqueLoginScreen() {
  const [email] = useState('');
  return <AnimatePresence><motion.div><Mail /><Infinity /><ImageIcon />{email}</motion.div></AnimatePresence>;
}
`;
    const prepared = prepareReactArtifactSource(code);
    expect(prepared.componentName).toBe("UniqueLoginScreen");
    expect(prepared.processed).not.toContain("framer-motion");
    expect(prepared.lucideImports).toEqual([
      { imported: "Infinity", local: "Infinity" },
      { imported: "Image", local: "ImageIcon" },
      { imported: "Mail", local: "Mail" },
    ]);

    const html = buildReactSandboxHtml(code);
    expect(html).not.toContain("Object.assign(window, LucideIcons)");
    expect(html).toContain("lucide-react@0.468.0?deps=react@18.3.1");
    expect(html).toContain("react-dom@18.3.1/client?deps=react@18.3.1");
    expect(html).toContain("AnimatePresence");
    expect(html).toContain("MOTION_PROPS");
    expect(html).toContain('LucideIcons[\\"Infinity\\"]');
    expect(html).toContain("const ImageIcon");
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

  it("preserves html attributes by placing CSP inside head when safe", () => {
    const html = withPreviewCsp(
      '<!DOCTYPE html><html lang="en" class="dark"><head><title>App</title></head><body>Hi</body></html>',
    );
    expect(html.indexOf('<html lang="en" class="dark"><head>')).toBeGreaterThan(-1);
    expect(html.indexOf("Content-Security-Policy")).toBeGreaterThan(html.indexOf("<head>"));
    expect(html.indexOf("Content-Security-Policy")).toBeLessThan(html.indexOf("<title>"));
  });

  it("blocks network egress and form posts", () => {
    expect(PREVIEW_CSP).toContain("connect-src 'none'");
    expect(PREVIEW_CSP).toContain("form-action 'none'");
    expect(buildReactSandboxHtml("export default function A(){return <div/>}")).toContain(
      "Content-Security-Policy",
    );
  });
});

describe("buildHtmlSandboxHtml and detectIncompleteHtml", () => {
  it("injects CSP before storage shims and error diagnostics while preserving html classes", () => {
    const out = buildHtmlSandboxHtml(
      '<!DOCTYPE html><html lang="en" class="dark"><head><script src="https://cdn.tailwindcss.com"></script></head><body>Hi</body></html>',
    );
    expect(out).toContain('<html lang="en" class="dark"><head>');
    expect(out.indexOf("Content-Security-Policy")).toBeLessThan(out.indexOf("makeMemStorage"));
    expect(out.indexOf("securitypolicyviolation")).toBeLessThan(
      out.indexOf('<script src="https://cdn.tailwindcss.com">'),
    );
    expect(out).toContain("e.disposition === 'report'");
    expect(out).toContain("logs.indexOf(text) !== -1");
  });

  it("detects unclosed script/style tags and truncated HTML documents", () => {
    expect(detectIncompleteHtml("<!DOCTYPE html><html><head><script>var a = 1;")).toContain(
      "Unclosed <script>",
    );
    expect(detectIncompleteHtml("<!DOCTYPE html><html><head><style>body{")).toContain(
      "Unclosed <style>",
    );
    expect(detectIncompleteHtml("<!DOCTYPE html><html><body>Hi")).toContain("closing </html>");
    expect(detectIncompleteHtml("<!DOCTYPE html><html><body>Hi</body></html>")).toBeNull();
  });
});
