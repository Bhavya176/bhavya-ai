import { useState } from "react";
import { ImageOff, ImageIcon } from "lucide-react";
import { classifyMarkdownImageSrc } from "@/lib/markdownImagePolicy";

interface MarkdownImageProps {
  src?: string;
  alt?: string;
  title?: string;
}

/** Markdown <img> that never contacts a third-party host until the user clicks. */
export function MarkdownImage({ src, alt, title }: MarkdownImageProps) {
  const [loadRemote, setLoadRemote] = useState(false);
  const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost";
  const decision = classifyMarkdownImageSrc(src, origin);

  if (decision.kind === "invalid") {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <ImageOff className="h-3.5 w-3.5" />
        {alt || "image"}
      </span>
    );
  }

  if (decision.kind === "remote" && !loadRemote) {
    return (
      <button
        type="button"
        onClick={() => setLoadRemote(true)}
        className="my-1 inline-flex max-w-full items-center gap-2 rounded-md border border-dashed px-3 py-2 text-left text-xs text-muted-foreground hover:bg-muted/50"
        title={`Load image from ${decision.host}`}
      >
        <ImageIcon className="h-4 w-4 shrink-0" />
        <span className="truncate">
          {alt ? `${alt} · ` : ""}Remote image from <strong>{decision.host}</strong> — click to load
        </span>
      </button>
    );
  }

  return (
    <img
      src={decision.src}
      alt={alt ?? ""}
      title={title}
      loading="lazy"
      referrerPolicy="no-referrer"
      className="my-2 max-h-[480px] max-w-full rounded-md"
    />
  );
}
