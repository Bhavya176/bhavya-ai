import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeHighlight from "rehype-highlight";
import { ExternalLink } from "lucide-react";
import { CodeBlock } from "./CodeBlock";
import { MarkdownImage } from "./MarkdownImage";
import { isSafeMarkdownUrl } from "@/lib/ssrfGuard";

interface MarkdownProps {
  content: string;
  streaming?: boolean;
}

function extractRawText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") {
    return "";
  }
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractRawText).join("");
  }
  if (typeof node === "object" && "props" in node) {
    const el = node as { props?: { children?: React.ReactNode } };
    if (el.props && el.props.children !== undefined) {
      return extractRawText(el.props.children);
    }
  }
  return "";
}

function MarkdownInner({ content, streaming }: MarkdownProps) {
  return (
    <div className={`prose-chat ${streaming ? "streaming-cursor" : ""}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[
          [rehypeKatex, { output: "htmlAndMathml", throwOnError: false }],
          [rehypeHighlight, { ignoreMissing: true }],
        ]}
        components={{
          // Security: remote images are click-to-load (no zero-click beacons).
          img: ({ src, alt, title }) => (
            <MarkdownImage
              src={typeof src === "string" ? src : undefined}
              alt={alt}
              title={title}
            />
          ),
          a: ({ href, children, ...props }) => {
            if (!isSafeMarkdownUrl(href)) {
              return (
                <span className="text-muted-foreground underline decoration-dotted">
                  {children}
                </span>
              );
            }
            const isExternal = href?.startsWith("http://") || href?.startsWith("https://");
            const childStr = String(children).trim();
            const isNumericCitation = /^\[?\d+\]?$/.test(childStr);

            if (isNumericCitation) {
              const num = childStr.replace(/[^\d]/g, "");
              const scrollToCitation = (e: React.MouseEvent) => {
                const el = document.getElementById(`citation-${num}`);
                if (el) {
                  e.preventDefault();
                  el.scrollIntoView({ behavior: "smooth", block: "center" });
                  el.classList.add("ring-2", "ring-primary");
                  setTimeout(() => el.classList.remove("ring-2", "ring-primary"), 2000);
                }
              };
              return (
                <a
                  href={href}
                  onClick={scrollToCitation}
                  target={isExternal ? "_blank" : undefined}
                  rel={isExternal ? "noopener noreferrer" : undefined}
                  className="mx-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded bg-primary/15 px-1 font-mono text-[11px] font-semibold text-primary hover:bg-primary hover:text-primary-foreground transition-colors cursor-pointer align-super"
                  {...props}
                >
                  {num || childStr}
                </a>
              );
            }

            return (
              <a
                href={href}
                target={isExternal ? "_blank" : undefined}
                rel={isExternal ? "noopener noreferrer" : undefined}
                className="inline-flex items-center gap-0.5 text-primary underline underline-offset-2 hover:opacity-80 transition-opacity font-medium"
                {...props}
              >
                {children}
                {isExternal && (
                  <ExternalLink className="inline-block h-3 w-3 ml-0.5 opacity-60 shrink-0" />
                )}
              </a>
            );
          },
          pre: ({ children }) => {
            // Unpack <pre> so CodeBlock has clean control over rendering
            return <>{children}</>;
          },
          code: ({ className, children, ...props }) => {
            const match = /language-(\w+)/.exec(className || "");
            const codeString = extractRawText(children).replace(/\n$/, "");
            const isInline = !match && !codeString.includes("\n");

            if (isInline) {
              return (
                <code
                  className="rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[13px] text-foreground font-medium"
                  {...props}
                >
                  {children}
                </code>
              );
            }

            return (
              <CodeBlock language={match ? match[1] : ""} code={codeString}>
                <pre className="!p-0 !m-0 !bg-transparent">
                  <code className={className} {...props}>
                    {children}
                  </code>
                </pre>
              </CodeBlock>
            );
          },
          table: ({ children, ...props }) => (
            <div className="my-4 overflow-x-auto rounded-xl border border-border/80 bg-card/40 shadow-sm">
              <table className="w-full text-left text-sm border-collapse" {...props}>
                {children}
              </table>
            </div>
          ),
          th: ({ children, ...props }) => (
            <th
              className="border-b border-border bg-muted/50 px-3.5 py-2.5 font-semibold text-foreground text-xs uppercase tracking-wider"
              {...props}
            >
              {children}
            </th>
          ),
          td: ({ children, ...props }) => (
            <td
              className="border-b border-border/40 px-3.5 py-2 text-sm text-foreground/90 last:border-b-0"
              {...props}
            >
              {children}
            </td>
          ),
          blockquote: ({ children, ...props }) => (
            <blockquote
              className="my-3 border-l-3 border-primary/60 bg-muted/20 pl-4 py-1.5 rounded-r-lg text-muted-foreground italic"
              {...props}
            >
              {children}
            </blockquote>
          ),
        }}
      >
        {content || (streaming ? "" : " ")}
      </ReactMarkdown>
    </div>
  );
}

export const Markdown = memo(MarkdownInner);
