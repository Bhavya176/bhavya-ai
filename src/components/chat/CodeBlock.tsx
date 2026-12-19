import { useState, lazy, Suspense, type ReactNode } from "react";
import {
  Check,
  Copy,
  Play,
  Eye,
  Code,
  Terminal,
  ChevronDown,
  ChevronUp,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { runJavaScriptSandboxed } from "@/lib/jsRunner";
import { useArtifactsStore, detectArtifactType, inferArtifactTitle } from "@/lib/artifactsStore";
import { buildHtmlSandboxHtml, withPreviewCsp } from "@/lib/artifactSandbox";

const MermaidRenderer = lazy(() =>
  import("./MermaidRenderer").then((m) => ({ default: m.MermaidRenderer })),
);

interface CodeBlockProps {
  language?: string;
  code: string;
  children?: ReactNode;
}

const LANGUAGE_LABELS: Record<string, string> = {
  js: "JavaScript",
  javascript: "JavaScript",
  ts: "TypeScript",
  typescript: "TypeScript",
  jsx: "React JSX",
  tsx: "React TSX",
  py: "Python",
  python: "Python",
  html: "HTML",
  css: "CSS",
  json: "JSON",
  sql: "SQL",
  sh: "Bash",
  bash: "Bash",
  shell: "Shell",
  rust: "Rust",
  rs: "Rust",
  go: "Go",
  golang: "Go",
  c: "C",
  cpp: "C++",
  java: "Java",
  yaml: "YAML",
  yml: "YAML",
  xml: "XML",
  markdown: "Markdown",
  md: "Markdown",
  mermaid: "Mermaid",
};

export function CodeBlock({ language = "", code, children }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<"code" | "preview">("code");
  const [isRunning, setIsRunning] = useState(false);
  const [runResult, setRunResult] = useState<{
    ok: boolean;
    logs: string[];
    result?: string;
    error?: string;
    durationMs: number;
  } | null>(null);
  const [isConsoleOpen, setIsConsoleOpen] = useState(false);
  const openArtifact = useArtifactsStore((s) => s.openArtifact);

  const lang = language.toLowerCase().trim();

  // If language is mermaid, render MermaidRenderer directly (lazy loaded)
  if (lang === "mermaid") {
    return (
      <Suspense
        fallback={
          <div className="my-3 flex items-center justify-center p-6 rounded-xl border border-border/60 bg-muted/20 text-xs text-muted-foreground animate-pulse font-mono">
            Loading diagram renderer...
          </div>
        }
      >
        <MermaidRenderer chart={code} />
      </Suspense>
    );
  }

  const isExecutable = lang === "js" || lang === "javascript";
  const isHtmlPreviewable = lang === "html" || lang === "svg";
  const isReact = detectArtifactType(lang, code) === "react";
  const displayLang = LANGUAGE_LABELS[lang] || (lang ? lang.toUpperCase() : "Code");

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore */
    }
  };

  const handleRun = async () => {
    setIsRunning(true);
    setIsConsoleOpen(true);
    try {
      const res = await runJavaScriptSandboxed(code, 3000);
      setRunResult(res);
    } catch (e) {
      setRunResult({
        ok: false,
        logs: [],
        error: (e as Error).message,
        durationMs: 0,
      });
    } finally {
      setIsRunning(false);
    }
  };

  const handleOpenCanvas = () => {
    const type = detectArtifactType(lang, code);
    const inferredTitle = inferArtifactTitle(type, code, lang);
    openArtifact({
      title: type === "code" ? `${displayLang} Snippet` : inferredTitle,
      language: lang,
      type,
      content: code,
    });
  };

  return (
    <div className="my-3.5 rounded-xl border border-border/80 bg-muted/20 overflow-hidden shadow-sm">
      {/* Top Header Bar */}
      <div className="flex items-center justify-between border-b border-border/60 bg-muted/50 px-3.5 py-1.5 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <span className="font-mono font-medium text-foreground/80">{displayLang}</span>

          {isHtmlPreviewable && (
            <div className="ml-2 inline-flex rounded-lg border border-border/60 bg-background/50 p-0.5">
              <button
                type="button"
                onClick={() => setActiveTab("code")}
                className={`flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                  activeTab === "code"
                    ? "bg-primary text-primary-foreground"
                    : "hover:text-foreground"
                }`}
              >
                <Code className="h-3 w-3" /> Code
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("preview")}
                className={`flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                  activeTab === "preview"
                    ? "bg-primary text-primary-foreground"
                    : "hover:text-foreground"
                }`}
              >
                <Eye className="h-3 w-3" /> Preview
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="sm"
            onClick={handleOpenCanvas}
            className="h-6 gap-1 px-2 text-[11px] font-medium border-primary/30 bg-primary/10 text-primary hover:bg-primary/20 hover:border-primary/50 cursor-pointer shadow-2xs"
            title={isReact ? "Open in Live React Sandbox" : "Open in Canvas Live Preview"}
          >
            <Sparkles className="h-2.5 w-2.5 fill-current" />
            <span>{isReact ? "React Sandbox" : "Canvas"}</span>
          </Button>

          {isExecutable && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleRun}
              disabled={isRunning}
              className="h-6 gap-1 px-2 text-[11px] font-medium border-border/60 bg-background/50 hover:bg-primary/10 hover:text-primary hover:border-primary/40 cursor-pointer"
            >
              <Play className="h-2.5 w-2.5 fill-current" />
              {isRunning ? "Running..." : "Run"}
            </Button>
          )}

          <Button
            variant="ghost"
            size="sm"
            onClick={handleCopy}
            className="h-6 gap-1 px-2 text-[11px] hover:bg-background/80 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-emerald-500" />
                <span className="text-emerald-500 font-medium">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                <span>Copy</span>
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Main Content: Code or Preview */}
      {isHtmlPreviewable && activeTab === "preview" ? (
        <div className="p-4 bg-background min-h-[140px] overflow-auto">
          {lang === "svg" ? (
            <iframe
              srcDoc={withPreviewCsp(code)}
              title="SVG Preview"
              sandbox=""
              className="w-full min-h-[220px] rounded border border-border/40 bg-white dark:bg-zinc-950"
            />
          ) : (
            <iframe
              srcDoc={buildHtmlSandboxHtml(code)}
              title="HTML Preview"
              sandbox="allow-scripts"
              className="w-full min-h-[220px] rounded border border-border/40 bg-white"
            />
          )}
        </div>
      ) : (
        <div className="relative overflow-x-auto p-3.5 text-[13px] font-mono leading-relaxed">
          {children || (
            <pre>
              <code>{code}</code>
            </pre>
          )}
        </div>
      )}

      {/* Interactive JS Run Output Drawer */}
      {isExecutable && runResult && (
        <div className="border-t border-border/60 bg-background/90 text-xs">
          <div
            onClick={() => setIsConsoleOpen(!isConsoleOpen)}
            className="flex items-center justify-between px-3.5 py-1.5 cursor-pointer bg-muted/30 border-b border-border/40 hover:bg-muted/50"
          >
            <div className="flex items-center gap-1.5 font-medium text-foreground/90">
              <Terminal className="h-3.5 w-3.5 text-primary" />
              <span>Output ({runResult.durationMs}ms)</span>
              {runResult.ok ? (
                <span className="text-[10px] bg-emerald-500/10 text-emerald-500 px-1.5 py-0.2 rounded font-mono">
                  OK
                </span>
              ) : (
                <span className="text-[10px] bg-destructive/10 text-destructive px-1.5 py-0.2 rounded font-mono">
                  Error
                </span>
              )}
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="h-5 w-5 p-0"
              aria-label={isConsoleOpen ? "Collapse output" : "Expand output"}
            >
              {isConsoleOpen ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </Button>
          </div>

          {isConsoleOpen && (
            <div className="p-3 font-mono space-y-1 max-h-48 overflow-y-auto">
              {runResult.logs.length > 0 && (
                <div className="text-muted-foreground whitespace-pre-wrap">
                  {runResult.logs.map((log, i) => (
                    <div key={i} className="text-[12px]">
                      {log}
                    </div>
                  ))}
                </div>
              )}
              {runResult.result && runResult.result !== "undefined" && (
                <div className="text-primary font-medium whitespace-pre-wrap text-[12px]">
                  ↪ {runResult.result}
                </div>
              )}
              {runResult.error && (
                <div className="text-destructive font-medium whitespace-pre-wrap text-[12px]">
                  ❌ {runResult.error}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
