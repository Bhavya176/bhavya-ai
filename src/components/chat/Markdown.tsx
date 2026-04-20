import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";

interface MarkdownProps {
  content: string;
  streaming?: boolean;
}

function MarkdownInner({ content, streaming }: MarkdownProps) {
  return (
    <div className={`prose-chat ${streaming ? "streaming-cursor" : ""}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { ignoreMissing: true }]]}
      >
        {content || (streaming ? "" : " ")}
      </ReactMarkdown>
    </div>
  );
}

export const Markdown = memo(MarkdownInner);
