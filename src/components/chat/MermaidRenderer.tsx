import { useEffect, useRef, useState } from "react";
import { Check, Copy, Eye, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface MermaidRendererProps {
  chart: string;
}

let mermaidInitialized = false;

export function MermaidRenderer({ chart }: MermaidRendererProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [svg, setSvg] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [id] = useState(() => `mermaid-${Math.random().toString(36).slice(2, 9)}`);

  useEffect(() => {
    let isMounted = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const renderChart = async () => {
      const trimmed = chart.trim();
      if (!trimmed) return;
      try {
        setError(null);
        const mermaidModule = await import("mermaid");
        const mermaid = mermaidModule.default || mermaidModule;

        if (!mermaidInitialized) {
          mermaid.initialize({
            startOnLoad: false,
            theme: "dark",
            // Mermaid charts originate from user/model content. Strict mode
            // sanitizes generated SVG and disables unsafe link interactions.
            securityLevel: "strict",
            fontFamily: "var(--font-sans, system-ui)",
          });
          mermaidInitialized = true;
        }
        // Clean up previous elements if any
        const renderId = `${id}-${Date.now()}`;
        const { svg: renderedSvg } = await mermaid.render(renderId, trimmed);

        // Remove temporary container if left in DOM by mermaid
        const tempEl = document.getElementById(renderId);
        if (tempEl) tempEl.remove();

        if (isMounted) {
          setSvg(renderedSvg);
          setError(null);
        }
      } catch (err) {
        if (isMounted) {
          // If still streaming partial diagram, suppress fatal error
          setError((err as Error).message || "Rendering diagram...");
        }
      }
    };

    timer = setTimeout(renderChart, 350);

    return () => {
      isMounted = false;
      if (timer) clearTimeout(timer);
    };
  }, [chart, id]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(chart);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="my-4 rounded-xl border border-border/80 bg-card/60 overflow-hidden shadow-sm backdrop-blur-sm">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border/50 bg-muted/40 px-3.5 py-1.5 text-xs text-muted-foreground">
        <div className="flex items-center gap-1.5 font-medium">
          <Eye className="h-3.5 w-3.5 text-primary" />
          <span>Diagram (Mermaid)</span>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={handleCopy}
          className="h-7 px-2 text-xs hover:bg-background/80"
        >
          {copied ? (
            <>
              <Check className="mr-1 h-3.5 w-3.5 text-emerald-500" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="mr-1 h-3.5 w-3.5" />
              <span>Copy Code</span>
            </>
          )}
        </Button>
      </div>

      {/* SVG Container */}
      <div className="p-4 overflow-x-auto flex justify-center items-center min-h-[120px]">
        {error ? (
          <div className="text-xs text-muted-foreground p-3 text-center">
            <p className="font-mono text-destructive/80 mb-2">Diagram rendering in progress...</p>
            <pre className="text-left font-mono text-[11px] bg-muted/30 p-2 rounded max-h-40 overflow-auto">
              {chart}
            </pre>
          </div>
        ) : svg ? (
          <div
            ref={containerRef}
            className="w-full flex justify-center [&_svg]:max-w-full [&_svg]:h-auto"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            <span>Rendering diagram...</span>
          </div>
        )}
      </div>
    </div>
  );
}
