export interface PreparedReactArtifact {
  processed: string;
  componentName: string;
}

/**
 * Normalizes LLM-generated React/JSX/TSX code for browser sandbox execution:
 * - Strips react/react-dom/lucide-react imports (provided by sandbox runtime)
 * - Strips type-only imports and module export keywords
 * - Resolves the exported/root component name cleanly
 */
export function prepareReactArtifactSource(rawCode: string): PreparedReactArtifact {
  let processed = rawCode
    .replace(/^\s*import\s+type\s+[^\n;]+;?\s*$/gm, "")
    .replace(
      /^\s*import\s+[\w$*,\s{}]+?\s+from\s+['"](?:react|react-dom(?:\/client)?|lucide-react)['"]\s*;?\s*$/gm,
      "",
    )
    .replace(/^\s*import\s+['"][^'"]+['"]\s*;?\s*$/gm, "");

  let componentName = "App";

  const defaultDeclMatch = processed.match(
    /^\s*export\s+default\s+(?:async\s+)?(?:function\s+(\w+)|class\s+(\w+))/m,
  );
  if (defaultDeclMatch) {
    componentName = defaultDeclMatch[1] || defaultDeclMatch[2] || "App";
    processed = processed.replace(/^\s*export\s+default\s+/m, "");
  } else {
    const defaultIdentMatch = processed.match(
      /^\s*export\s+default\s+([A-Za-z_$][\w$]*)\s*;?\s*$/m,
    );
    if (defaultIdentMatch) {
      componentName = defaultIdentMatch[1];
      processed = processed.replace(/^\s*export\s+default\s+[A-Za-z_$][\w$]*\s*;?\s*$/m, "");
    } else if (/^\s*export\s+default\s+/m.test(processed)) {
      componentName = "__BhavyaDefaultExport";
      processed = processed.replace(/^\s*export\s+default\s+/m, "const __BhavyaDefaultExport = ");
    } else {
      const funcMatch = processed.match(/(?:function|const|let|class)\s+([A-Z]\w*)/);
      if (funcMatch) componentName = funcMatch[1];
    }
  }

  processed = processed
    .replace(
      /^\s*export\s+(?=(?:async\s+)?(?:function|const|let|var|class|interface|type|enum)\b)/gm,
      "",
    )
    .replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, "")
    .trim();

  return { processed, componentName };
}

/**
 * Builds an interactive, standalone HTML document that transpiles JSX/TSX via
 * Babel standalone and renders the component with Tailwind CSS + Lucide icons.
 */
export function buildReactSandboxHtml(code: string): string {
  const { processed, componentName } = prepareReactArtifactSource(code);
  const escapedCode = JSON.stringify(processed).replace(/<\/script>/gi, "<\\/script>");
  const escapedName = JSON.stringify(componentName);

  return withPreviewCsp(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <script src="https://cdn.tailwindcss.com"></script>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/babel-standalone/7.24.4/babel.min.js"></script>
  <script type="importmap">
  {
    "imports": {
      "react": "https://esm.sh/react@18.3.1",
      "react/jsx-runtime": "https://esm.sh/react@18.3.1/jsx-runtime",
      "react-dom/client": "https://esm.sh/react-dom@18.3.1/client",
      "lucide-react": "https://esm.sh/lucide-react@0.468.0"
    }
  }
  </script>
  <style>
    body {
      margin: 0;
      padding: 0;
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    ::-webkit-scrollbar { width: 6px; height: 6px; }
    ::-webkit-scrollbar-thumb { background: rgba(150, 150, 150, 0.3); border-radius: 4px; }
  </style>
</head>
<body class="bg-slate-50 text-slate-900 dark:bg-zinc-950 dark:text-zinc-100 min-h-screen p-4 sm:p-6 flex flex-col justify-start items-stretch">
  <div id="root" class="w-full"></div>
  <div id="error-display" style="display:none; margin-top: 16px; padding: 14px 16px; background: #fef2f2; color: #b91c1c; border: 1px solid #f87171; border-radius: 8px; font-family: monospace; font-size: 12.5px; white-space: pre-wrap; line-height: 1.5;"></div>

  <script type="text/javascript">
    window.onerror = function(message, source, lineno, colno, error) {
      var errBox = document.getElementById("error-display");
      if (errBox) {
        errBox.style.display = "block";
        errBox.textContent = "⚠️ Runtime Error:\\n" + (error && error.stack ? error.stack : message);
      }
    };
  </script>

  <script type="module">
    import React, {
      useState,
      useEffect,
      useRef,
      useMemo,
      useCallback,
      useReducer,
      useContext,
      createContext,
      Fragment,
      memo,
      forwardRef
    } from 'react';
    import { createRoot } from 'react-dom/client';
    import * as LucideIcons from 'lucide-react';

    window.React = React;
    window.useState = useState;
    window.useEffect = useEffect;
    window.useRef = useRef;
    window.useMemo = useMemo;
    window.useCallback = useCallback;
    window.useReducer = useReducer;
    window.useContext = useContext;
    window.createContext = createContext;
    window.Fragment = Fragment;
    window.memo = memo;
    window.forwardRef = forwardRef;
    Object.assign(window, LucideIcons);

    const processedSource = ${escapedCode};
    const componentName = ${escapedName};

    try {
      if (!window.Babel || typeof window.Babel.transform !== 'function') {
        throw new Error('Babel compiler failed to load. Check your connection and click Reload.');
      }

      const transpiled = window.Babel.transform(processedSource, {
        filename: 'artifact.tsx',
        presets: ['react', 'typescript']
      }).code;

      const evalCode =
        transpiled +
        '\\n; return typeof ' +
        componentName +
        " !== 'undefined' ? " +
        componentName +
        ' : null;';

      const Comp = new Function(
        'React',
        'createRoot',
        'LucideIcons',
        'useState',
        'useEffect',
        'useRef',
        'useMemo',
        'useCallback',
        'useReducer',
        'useContext',
        'createContext',
        'Fragment',
        'memo',
        'forwardRef',
        evalCode
      )(
        React,
        createRoot,
        LucideIcons,
        useState,
        useEffect,
        useRef,
        useMemo,
        useCallback,
        useReducer,
        useContext,
        createContext,
        Fragment,
        memo,
        forwardRef
      );

      if (Comp) {
        const root = createRoot(document.getElementById('root'));
        root.render(React.createElement(Comp));
      } else {
        document.getElementById('root').innerHTML =
          '<div style="padding: 32px 16px; text-align: center; color: #64748b; font-size: 13px;">No React component found. Define a component like <code>export default function App() { return &lt;div&gt;Hello&lt;/div&gt;; }</code></div>';
      }
    } catch (err) {
      const errBox = document.getElementById('error-display');
      if (errBox) {
        errBox.style.display = 'block';
        errBox.textContent = '⚠️ Compile/Syntax Error:\\n' + (err && err.stack ? err.stack : err);
      }
    }
  </script>
</body>
</html>`);
}

/**
 * CSP applied to every model-generated preview document (HTML / React / SVG).
 *
 * Previews run in `sandbox="allow-scripts"` iframes (opaque origin, no access
 * to the app), but without a CSP they could still beacon data out or post
 * forms. This blocks fetch/XHR/WebSocket (`connect-src 'none'`), form posts,
 * nested frames and <base> hijacking, while allowing the CDNs the React
 * sandbox needs. Images may load over https so typical mock-ups render; the
 * preview is click-to-run, so nothing loads without user action.
 */
export const PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' https://cdn.tailwindcss.com https://cdnjs.cloudflare.com https://esm.sh https://cdn.jsdelivr.net https://unpkg.com",
  "style-src 'unsafe-inline' https:",
  "img-src data: blob: https:",
  "font-src data: https:",
  "media-src data: blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "base-uri 'none'",
].join("; ");

/**
 * Prepends the preview CSP <meta> to an HTML document. It is inserted before
 * any author markup (right after a leading doctype) so no injected script can
 * run before the policy applies; an author-supplied CSP can only tighten it.
 */
export function withPreviewCsp(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`;
  const doctype = html.match(/^\s*<!doctype[^>]*>/i);
  if (doctype) {
    return doctype[0] + meta + html.slice(doctype[0].length);
  }
  return meta + html;
}
