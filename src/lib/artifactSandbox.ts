export interface PreparedReactArtifact {
  processed: string;
  componentName: string;
  lucideImports: Array<{ imported: string; local: string }>;
}

const SANDBOX_STRIPPED_MODULES =
  "(?:react|react-dom(?:\\/client)?|lucide-react|framer-motion|motion\\/react)";

/**
 * Normalizes LLM-generated React/JSX/TSX code for browser sandbox execution:
 * - Captures named `lucide-react` imports so colliding names (`Infinity`, `Map`, `Image`, `Lock`)
 *   bind safely inside component scope without crashing `window`
 * - Strips react/react-dom/lucide-react/framer-motion imports (provided by sandbox runtime)
 * - Strips type-only imports and module export keywords
 * - Resolves the exported/root component name cleanly
 */
export function prepareReactArtifactSource(rawCode: string): PreparedReactArtifact {
  const lucideImports: Array<{ imported: string; local: string }> = [];
  const lucideImportRe = /^\s*import\s+\{([^}]+)\}\s+from\s+['"]lucide-react['"]\s*;?\s*$/gm;
  let lm: RegExpExecArray | null;
  while ((lm = lucideImportRe.exec(rawCode)) !== null) {
    for (const part of lm[1].split(",")) {
      const cleaned = part.replace(/\btype\s+/g, "").trim();
      if (!cleaned) continue;
      const aliasMatch = cleaned.match(/^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/);
      if (aliasMatch) {
        lucideImports.push({
          imported: aliasMatch[1],
          local: aliasMatch[2] || aliasMatch[1],
        });
      }
    }
  }

  const moduleImportRe = new RegExp(
    `^\\s*import\\s+[\\w$*,\\s{}]+?\\s+from\\s+['"]${SANDBOX_STRIPPED_MODULES}['"]\\s*;?\\s*$`,
    "gm",
  );
  let processed = rawCode
    .replace(/^\s*import\s+type\s+[^\n;]+;?\s*$/gm, "")
    .replace(moduleImportRe, "")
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

  return { processed, componentName, lucideImports };
}

/**
 * Builds an interactive, standalone HTML document that transpiles JSX/TSX via
 * Babel standalone and renders the component with Tailwind CSS, Lucide icons,
 * and a lightweight zero-CDN `framer-motion` shim.
 */
export function buildReactSandboxHtml(code: string): string {
  const { processed, componentName, lucideImports } = prepareReactArtifactSource(code);
  const escapedCode = JSON.stringify(processed).replace(/<\/script>/gi, "<\\/script>");
  const escapedName = JSON.stringify(componentName);
  const lucideDecls = lucideImports
    .map(
      ({ imported, local }) =>
        `const ${local} = (LucideIcons && Object.prototype.hasOwnProperty.call(LucideIcons, ${JSON.stringify(imported)})) ? LucideIcons[${JSON.stringify(imported)}] : (() => null);`,
    )
    .join("\n");
  const escapedLucideDecls = JSON.stringify(lucideDecls).replace(/<\/script>/gi, "<\\/script>");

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
      "react-dom/client": "https://esm.sh/react-dom@18.3.1/client?deps=react@18.3.1",
      "lucide-react": "https://esm.sh/lucide-react@0.468.0?deps=react@18.3.1"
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
    (function(){
      function makeMemStorage(){
        var m = new Map();
        return {
          getItem: function(k){ k = String(k); return m.has(k) ? m.get(k) : null; },
          setItem: function(k, v){ m.set(String(k), String(v)); },
          removeItem: function(k){ m.delete(String(k)); },
          clear: function(){ m.clear(); },
          key: function(i){ return Array.from(m.keys())[i] || null; },
          get length(){ return m.size; }
        };
      }
      ['localStorage','sessionStorage'].forEach(function(name){
        try {
          var s = window[name];
          if (!s) throw new Error('missing');
          s.getItem('__bhavya_probe__');
        } catch (_e) {
          try { Object.defineProperty(window, name, { value: makeMemStorage(), configurable: true }); } catch (_e2) {}
        }
      });
    })();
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

    // Safely expose non-colliding Lucide icons globally without overwriting read-only
    // built-ins such as window.Infinity, window.NaN, window.Map, or window.Image.
    for (const [key, val] of Object.entries(LucideIcons)) {
      if (!/^[A-Z]/.test(key) || key in window) continue;
      const desc = Object.getOwnPropertyDescriptor(window, key);
      if (desc && !desc.writable && !desc.set) continue;
      try {
        window[key] = val;
      } catch (_e) {
        /* skip read-only globals */
      }
    }

    // Zero-CDN framer-motion shim so generated TSX components using motion / AnimatePresence render cleanly.
    const MOTION_PROPS = new Set([
      'initial', 'animate', 'exit', 'transition', 'variants',
      'whileHover', 'whileTap', 'whileFocus', 'whileDrag', 'whileInView',
      'viewport', 'layout', 'layoutId', 'layoutDependency', 'layoutScroll',
      'drag', 'dragConstraints', 'dragElastic', 'dragMomentum', 'dragSnapToOrigin',
      'onAnimationStart', 'onAnimationComplete', 'onDragStart', 'onDragEnd',
      'custom', 'inherit', 'transformTemplate', 'style'
    ]);
    const motionCache = new Map();
    const motion = new Proxy({}, {
      get(_target, tag) {
        if (typeof tag !== 'string') return undefined;
        if (motionCache.has(tag)) return motionCache.get(tag);
        const Comp = forwardRef((props, ref) => {
          const domProps = { ref };
          for (const [k, v] of Object.entries(props || {})) {
            if (k === 'style') { domProps.style = v; continue; }
            if (MOTION_PROPS.has(k)) continue;
            domProps[k] = v;
          }
          return React.createElement(tag, domProps, props?.children);
        });
        Comp.displayName = 'motion.' + tag;
        motionCache.set(tag, Comp);
        return Comp;
      }
    });
    const AnimatePresence = ({ children }) => React.createElement(Fragment, null, children);
    const useAnimation = () => ({ start: async () => {}, stop: () => {}, set: () => {} });
    const useMotionValue = (init) => {
      const ref = useRef({ current: init, get() { return this.current; }, set(v) { this.current = v; }, on() { return () => {}; } });
      return ref.current;
    };
    const useScroll = () => ({ scrollY: useMotionValue(0), scrollYProgress: useMotionValue(0), scrollX: useMotionValue(0), scrollXProgress: useMotionValue(0) });
    const useTransform = (_v, _in, out) => useMotionValue(Array.isArray(out) ? out[0] : 0);
    const useSpring = (v) => (typeof v === 'object' && v && 'get' in v ? v : useMotionValue(v));
    const useInView = () => true;

    const processedSource = ${escapedCode};
    const componentName = ${escapedName};
    const lucideDecls = ${escapedLucideDecls};

    try {
      if (!window.Babel || typeof window.Babel.transform !== 'function') {
        throw new Error('Babel compiler failed to load. Check your connection and click Reload.');
      }

      const transpiled = window.Babel.transform(processedSource, {
        filename: 'artifact.tsx',
        presets: ['react', 'typescript']
      }).code;

      const evalCode =
        lucideDecls +
        '\\n' +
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
        'motion',
        'AnimatePresence',
        'useAnimation',
        'useMotionValue',
        'useScroll',
        'useTransform',
        'useSpring',
        'useInView',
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
        forwardRef,
        motion,
        AnimatePresence,
        useAnimation,
        useMotionValue,
        useScroll,
        useTransform,
        useSpring,
        useInView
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

function findSafeHeadInsertionIndex(html: string): number {
  const safePrefix =
    /^\s*(?:<!--[\s\S]*?-->\s*)*(?:<!doctype[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)?(?:<html\b[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*/i;
  const prefixMatch = html.match(safePrefix);
  if (!prefixMatch) return -1;
  const prefixEnd = prefixMatch[0].length;
  const rest = html.slice(prefixEnd);
  const headOpen = rest.match(/^<head\b[^>]*>/i);
  if (headOpen) {
    return prefixEnd + headOpen[0].length;
  }
  return -1;
}

function findSafeDoctypeOrHtmlEnd(html: string): number {
  const doctypeAndHtml =
    /^\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>(?:\s*(?:<!--[\s\S]*?-->\s*)*<html\b[^>]*>)?/i;
  const match = html.match(doctypeAndHtml);
  if (match) return match[0].length;
  const bareHtml = /^\s*(?:<!--[\s\S]*?-->\s*)*<html\b[^>]*>/i;
  const htmlMatch = html.match(bareHtml);
  return htmlMatch ? htmlMatch[0].length : 0;
}

const HTML_SANDBOX_SHIM =
  `<script>(function(){
  function makeMemStorage(){
    var m = new Map();
    return {
      getItem: function(k){ k = String(k); return m.has(k) ? m.get(k) : null; },
      setItem: function(k, v){ m.set(String(k), String(v)); },
      removeItem: function(k){ m.delete(String(k)); },
      clear: function(){ m.clear(); },
      key: function(i){ return Array.from(m.keys())[i] || null; },
      get length(){ return m.size; }
    };
  }
  ['localStorage','sessionStorage'].forEach(function(name){
    try {
      var s = window[name];
      if (!s) throw new Error('missing');
      s.getItem('__bhavya_probe__');
    } catch (_e) {
      try {
        Object.defineProperty(window, name, { value: makeMemStorage(), configurable: true });
      } catch (_e2) {}
    }
  });
  var logs = [];
  var bar = null;
  function renderErrors(){
    if (!logs.length) return;
    var root = document.body || document.documentElement;
    if (!root) return;
    if (!bar) {
      bar = document.createElement('div');
      bar.style.cssText = 'position:fixed;left:10px;right:10px;bottom:10px;z-index:2147483647;background:rgba(24,24,27,0.96);color:#fecaca;border:1px solid rgba(248,113,113,0.45);border-radius:10px;padding:10px 12px;font:12px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;box-shadow:0 12px 28px rgba(0,0,0,0.45);max-height:38vh;overflow:auto;';
      root.appendChild(bar);
    }
    bar.textContent = '';
    var header = document.createElement('div');
    header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;font-weight:600;color:#fca5a5;';
    var title = document.createElement('span');
    title.textContent = 'Preview issue (' + logs.length + ')';
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.style.cssText = 'background:none;border:0;color:#fca5a5;font-size:16px;line-height:1;cursor:pointer;padding:0 4px;';
    closeBtn.onclick = function(){ bar.remove(); bar = null; logs = []; };
    header.appendChild(title);
    header.appendChild(closeBtn);
    bar.appendChild(header);
    var body = document.createElement('div');
    body.style.cssText = 'white-space:pre-wrap;word-break:break-word;color:#fee2e2;';
    body.textContent = logs.slice(-6).join('\\n');
    bar.appendChild(body);
  }
  function pushIssue(msg){
    if (!msg) return;
    var text = String(msg).slice(0, 400);
    if (logs.indexOf(text) !== -1) return;
    logs.push(text);
    if (document.body) renderErrors();
    else document.addEventListener('DOMContentLoaded', renderErrors, { once: true });
  }
  window.addEventListener('error', function(e){
    if (e.target && e.target !== window && (e.target.src || e.target.href)) {
      pushIssue('Failed to load resource: ' + (e.target.src || e.target.href));
      return;
    }
    pushIssue('Runtime error: ' + (e.message || e.error || 'Unknown error'));
  }, true);
  window.addEventListener('unhandledrejection', function(e){
    var r = e.reason;
    pushIssue('Unhandled promise rejection: ' + (r && r.message ? r.message : r));
  });
  document.addEventListener('securitypolicyviolation', function(e){
    if (e.disposition === 'report') return;
    pushIssue('Blocked by sandbox CSP (' + e.effectiveDirective + '): ' + (e.blockedURI || 'inline'));
  });
})();<` + `/script>`;

/**
 * Detects HTML snippets truncated mid-tag or missing closing `<script>` / `<style>` /
 * `</html>` tags — a common cause of completely blank iframe previews.
 */
export function detectIncompleteHtml(html: string): string | null {
  if (!html || !html.trim()) return "Artifact HTML is empty.";
  const openScripts = (html.match(/<script\b[^>]*>/gi) || []).length;
  const closeScripts = (html.match(/<\/script\s*>/gi) || []).length;
  if (openScripts > closeScripts) {
    return "Unclosed <script> tag detected — the reply may have been cut off before finishing the HTML.";
  }
  const openStyles = (html.match(/<style\b[^>]*>/gi) || []).length;
  const closeStyles = (html.match(/<\/style\s*>/gi) || []).length;
  if (openStyles > closeStyles) {
    return "Unclosed <style> tag detected — the reply may have been cut off before finishing the HTML.";
  }
  if (/^\s*<!doctype\s+html/i.test(html) && !/<\/html\s*>/i.test(html)) {
    return "This HTML document is missing a closing </html> tag — it may be truncated.";
  }
  return null;
}

/**
 * Inserts the preview CSP <meta> inside `<head>` when safely reachable (so
 * `<html lang="..." class="dark">` attributes are preserved). If any markup
 * appears before `<head>`, falls back to inserting immediately after the
 * doctype (or at byte 0) so no author script can run before the policy applies.
 */
export function withPreviewCsp(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`;
  const headIdx = findSafeHeadInsertionIndex(html);
  if (headIdx !== -1) {
    return html.slice(0, headIdx) + meta + html.slice(headIdx);
  }
  const safeStart = findSafeDoctypeOrHtmlEnd(html);
  if (safeStart > 0) {
    return html.slice(0, safeStart) + meta + html.slice(safeStart);
  }
  return meta + html;
}

/**
 * Prepares model-generated HTML for safe `sandbox="allow-scripts"` iframe rendering:
 * - Preserves `<html>` attributes (`class="dark"`, `lang`, etc.) when inserting CSP
 * - Adds in-memory `localStorage` / `sessionStorage` shims so opaque-origin sandboxes
 *   don't crash with `SecurityError`
 * - Renders a dismissible runtime/CSP/resource error overlay instead of a blank frame
 */
export function buildHtmlSandboxHtml(rawHtml: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`;
  const headIdx = findSafeHeadInsertionIndex(rawHtml);
  if (headIdx !== -1) {
    return rawHtml.slice(0, headIdx) + meta + HTML_SANDBOX_SHIM + rawHtml.slice(headIdx);
  }
  const safeStart = findSafeDoctypeOrHtmlEnd(rawHtml);
  if (safeStart > 0) {
    return rawHtml.slice(0, safeStart) + meta + HTML_SANDBOX_SHIM + rawHtml.slice(safeStart);
  }
  return meta + HTML_SANDBOX_SHIM + rawHtml;
}
