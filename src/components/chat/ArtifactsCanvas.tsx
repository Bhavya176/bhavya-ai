import { useState, useEffect, lazy, Suspense } from "react";
import {
  X,
  Copy,
  Check,
  Download,
  RotateCcw,
  Eye,
  Code,
  Laptop,
  Tablet,
  Smartphone,
  Sparkles,
  Layers,
  AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useArtifactsStore } from "@/lib/artifactsStore";
import {
  buildHtmlSandboxHtml,
  buildReactSandboxHtml,
  detectIncompleteHtml,
  withPreviewCsp,
} from "@/lib/artifactSandbox";

const MermaidRenderer = lazy(() =>
  import("./MermaidRenderer").then((m) => ({ default: m.MermaidRenderer })),
);
import { Markdown } from "./Markdown";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

const EXTENSION_MAP: Record<string, string> = {
  html: "html",
  svg: "svg",
  react: "tsx",
  javascript: "js",
  js: "js",
  typescript: "ts",
  ts: "ts",
  tsx: "tsx",
  jsx: "jsx",
  python: "py",
  py: "py",
  markdown: "md",
  md: "md",
  json: "json",
  sql: "sql",
  css: "css",
};

export function ArtifactsCanvas() {
  const { activeArtifact, isOpen, tab, device, closeArtifact, setTab, setDevice, updateContent } =
    useArtifactsStore();

  const [copied, setCopied] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const [localCode, setLocalCode] = useState(() => activeArtifact?.content ?? "");

  useEffect(() => {
    if (activeArtifact) {
      setLocalCode(activeArtifact.content);
    }
  }, [activeArtifact]);

  if (!isOpen || !activeArtifact) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(localCode);
      setCopied(true);
      toast.success("Code copied to clipboard");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Failed to copy code");
    }
  };

  const handleDownload = () => {
    const ext =
      EXTENSION_MAP[activeArtifact.language.toLowerCase()] ||
      EXTENSION_MAP[activeArtifact.type] ||
      "txt";
    const filename = `${activeArtifact.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.${ext}`;
    const blob = new Blob([localCode], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Downloaded ${filename}`);
  };

  const handleRefresh = () => {
    setIframeKey((prev) => prev + 1);
    toast.info("Sandbox preview reloaded");
  };

  const handleCodeChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const newCode = e.target.value;
    setLocalCode(newCode);
    updateContent(newCode);
  };

  const isHtml = activeArtifact.type === "html";
  const isSvg = activeArtifact.type === "svg";
  const isReact = activeArtifact.type === "react";
  const isMermaid = activeArtifact.type === "mermaid";
  const isMarkdown = activeArtifact.type === "markdown";
  const isPreviewable = isHtml || isSvg || isReact || isMermaid || isMarkdown;
  const incompleteHtmlWarning = isHtml ? detectIncompleteHtml(localCode) : null;

  const deviceWidthClass =
    device === "mobile" ? "max-w-[375px]" : device === "tablet" ? "max-w-[768px]" : "w-full";

  return (
    <aside className="relative flex h-full w-full flex-col border-l border-border bg-card shadow-2xl transition-all md:w-[500px] lg:w-[600px] xl:w-[700px] z-30 shrink-0">
      {/* Top Header Bar */}
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-border/80 bg-muted/40 px-3.5 backdrop-blur-md">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/15 text-primary">
            {isReact ? <Layers className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
          </div>
          <div className="min-w-0">
            <h3 className="truncate text-xs font-semibold text-foreground">
              {activeArtifact.title}
            </h3>
            <span className="rounded bg-muted px-1.5 py-0.2 font-mono text-[10px] text-muted-foreground uppercase">
              {isReact ? "React Sandbox" : activeArtifact.language || activeArtifact.type}
            </span>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-1">
          {isPreviewable && (
            <div className="mr-1 inline-flex rounded-lg border border-border/70 bg-background/80 p-0.5 shadow-2xs">
              <button
                type="button"
                onClick={() => setTab("preview")}
                className={cn(
                  "flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-all cursor-pointer",
                  tab === "preview"
                    ? "bg-primary text-primary-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Eye className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Preview</span>
              </button>
              <button
                type="button"
                onClick={() => setTab("code")}
                className={cn(
                  "flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-all cursor-pointer",
                  tab === "code"
                    ? "bg-primary text-primary-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Code className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Code</span>
              </button>
            </div>
          )}

          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8 text-muted-foreground hover:text-foreground"
            onClick={handleCopy}
            title="Copy code"
          >
            {copied ? <Check className="h-4 w-4 text-emerald-500" /> : <Copy className="h-4 w-4" />}
          </Button>

          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8 text-muted-foreground hover:text-foreground"
            onClick={handleDownload}
            title="Download file"
          >
            <Download className="h-4 w-4" />
          </Button>

          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8 text-muted-foreground hover:text-foreground ml-1"
            onClick={closeArtifact}
            title="Close Canvas"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Sub-header toolbar: Viewports for HTML & React previews */}
      {tab === "preview" && (isHtml || isReact) && (
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-border/60 bg-muted/20 px-3.5 text-xs text-muted-foreground">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setDevice("desktop")}
              className={cn(
                "flex items-center gap-1 rounded px-2 py-0.5 transition-colors cursor-pointer",
                device === "desktop"
                  ? "bg-muted font-medium text-foreground"
                  : "hover:text-foreground",
              )}
              title="Desktop view (100%)"
            >
              <Laptop className="h-3 w-3" />
              <span>Desktop</span>
            </button>
            <button
              type="button"
              onClick={() => setDevice("tablet")}
              className={cn(
                "flex items-center gap-1 rounded px-2 py-0.5 transition-colors cursor-pointer",
                device === "tablet"
                  ? "bg-muted font-medium text-foreground"
                  : "hover:text-foreground",
              )}
              title="Tablet view (768px)"
            >
              <Tablet className="h-3 w-3" />
              <span>Tablet</span>
            </button>
            <button
              type="button"
              onClick={() => setDevice("mobile")}
              className={cn(
                "flex items-center gap-1 rounded px-2 py-0.5 transition-colors cursor-pointer",
                device === "mobile"
                  ? "bg-muted font-medium text-foreground"
                  : "hover:text-foreground",
              )}
              title="Mobile view (375px)"
            >
              <Smartphone className="h-3 w-3" />
              <span>Mobile</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleRefresh}
            className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
            title="Reload preview"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reload</span>
          </button>
        </div>
      )}

      {/* Main Canvas Body */}
      <div className="relative flex-1 min-h-0 overflow-hidden bg-background">
        <ErrorBoundary
          fallbackTitle="Artifact Rendering Error"
          onReset={() => setIframeKey((k) => k + 1)}
        >
          {tab === "preview" && isPreviewable ? (
            <div className="flex h-full w-full items-center justify-center overflow-auto bg-muted/15 p-2 sm:p-4">
              {isReact && (
                <div
                  className={cn(
                    "h-full w-full transition-all duration-200 overflow-hidden rounded-xl border border-border/80 bg-white shadow-md dark:bg-zinc-950",
                    deviceWidthClass,
                  )}
                >
                  <iframe
                    key={`${activeArtifact.id}-${iframeKey}`}
                    srcDoc={buildReactSandboxHtml(localCode)}
                    title="React Sandbox Live Preview"
                    sandbox="allow-scripts"
                    className="h-full w-full border-0"
                  />
                </div>
              )}

              {isHtml && (
                <div
                  className={cn(
                    "flex h-full w-full flex-col transition-all duration-200 overflow-hidden rounded-xl border border-border/80 bg-white shadow-md",
                    deviceWidthClass,
                  )}
                >
                  {incompleteHtmlWarning && (
                    <div className="flex shrink-0 items-center gap-2 border-b border-amber-500/30 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                      <span className="min-w-0 flex-1">{incompleteHtmlWarning}</span>
                      <button
                        type="button"
                        onClick={() => setTab("code")}
                        className="shrink-0 font-medium underline underline-offset-2 cursor-pointer"
                      >
                        Inspect Code
                      </button>
                    </div>
                  )}
                  <iframe
                    key={`${activeArtifact.id}-${iframeKey}`}
                    srcDoc={buildHtmlSandboxHtml(localCode)}
                    title="Canvas Live Preview"
                    sandbox="allow-scripts"
                    className="min-h-0 w-full flex-1 border-0 bg-white"
                  />
                </div>
              )}

              {isSvg && (
                <iframe
                  key={`${activeArtifact.id}-${iframeKey}`}
                  srcDoc={withPreviewCsp(localCode)}
                  title="Canvas SVG Preview"
                  sandbox=""
                  className="h-full w-full border-0 bg-white dark:bg-zinc-950"
                />
              )}

              {isMermaid && (
                <div className="h-full w-full overflow-auto p-4 flex items-center justify-center">
                  <Suspense
                    fallback={
                      <div className="text-xs text-muted-foreground animate-pulse font-mono">
                        Loading diagram renderer...
                      </div>
                    }
                  >
                    <MermaidRenderer chart={localCode} />
                  </Suspense>
                </div>
              )}

              {isMarkdown && (
                <div className="h-full w-full overflow-auto p-6">
                  <Markdown content={localCode} />
                </div>
              )}
            </div>
          ) : (
            /* Code Editor Tab */
            <div className="flex h-full flex-col">
              <div className="flex items-center justify-between border-b border-border/50 bg-muted/20 px-3.5 py-1.5 text-[11px] text-muted-foreground font-mono">
                <span>Editor ({localCode.split("\n").length} lines)</span>
                <span>Live Synced</span>
              </div>
              <Textarea
                value={localCode}
                onChange={handleCodeChange}
                spellCheck={false}
                className="flex-1 w-full resize-none rounded-none border-0 bg-background/95 p-4 font-mono text-[12.5px] leading-relaxed text-foreground shadow-none focus-visible:ring-0 focus-visible:outline-none"
                placeholder="Enter or edit code here…"
              />
            </div>
          )}
        </ErrorBoundary>
      </div>
    </aside>
  );
}
