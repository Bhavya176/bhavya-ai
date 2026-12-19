import { create } from "zustand";

export type ArtifactType = "html" | "svg" | "code" | "mermaid" | "markdown" | "react";
export type DeviceViewport = "desktop" | "tablet" | "mobile";

export interface Artifact {
  id: string;
  title: string;
  language: string;
  type: ArtifactType;
  content: string;
}

interface ArtifactsState {
  activeArtifact: Artifact | null;
  isOpen: boolean;
  tab: "preview" | "code";
  device: DeviceViewport;
  openArtifact: (artifact: Omit<Artifact, "id"> & { id?: string }) => void;
  updateContent: (content: string) => void;
  closeArtifact: () => void;
  setTab: (tab: "preview" | "code") => void;
  setDevice: (device: DeviceViewport) => void;
}

export function detectArtifactType(language: string, code: string): ArtifactType {
  const lang = (language || "").toLowerCase().trim();
  if (lang === "html" || (lang === "xml" && code.includes("<!DOCTYPE html>"))) return "html";
  if (lang === "svg" || code.trim().startsWith("<svg")) return "svg";
  if (lang === "mermaid") return "mermaid";
  if (lang === "md" || lang === "markdown") return "markdown";

  // React / TSX / JSX detection
  const isReactLang = ["jsx", "tsx", "react"].includes(lang);
  const hasReactImports = /import\s+.*from\s+['"]react['"]/i.test(code);
  const hasReactComponent =
    /(export\s+default\s+function|function\s+[A-Z]\w*|const\s+[A-Z]\w*\s*=\s*\(|return\s*\(\s*<[a-z0-9A-Z])/s.test(
      code,
    );
  if (
    isReactLang ||
    hasReactImports ||
    (["js", "ts", "javascript", "typescript", ""].includes(lang) && hasReactComponent)
  ) {
    return "react";
  }

  return "code";
}

const PREVIEWABLE_PRIORITY: Record<ArtifactType, number> = {
  html: 4,
  react: 3,
  svg: 2,
  mermaid: 1,
  markdown: 0,
  code: 0,
};

export function inferArtifactTitle(type: ArtifactType, code: string, fallbackLang: string): string {
  if (type === "html") {
    const t = code.match(/<title[^>]*>([^<]{2,60})<\/title>/i)?.[1]?.trim();
    if (t) return t;
    return "UI Design Preview";
  }
  if (type === "react") {
    const fn =
      code.match(/export\s+default\s+function\s+([A-Z]\w*)/)?.[1] ??
      code.match(/function\s+([A-Z]\w*)\s*\(/)?.[1];
    if (fn) return fn;
    return "React UI Component";
  }
  if (type === "svg") return "Vector Design (SVG)";
  if (type === "mermaid") return "Architecture Diagram";
  return `${fallbackLang ? fallbackLang.toUpperCase() : "Code"} Artifact`;
}

/**
 * Extracts the highest-priority previewable fenced block (`html`, `tsx`/`jsx`/`react`,
 * `svg`, or `mermaid`) from an assistant markdown response for auto-opening Canvas.
 */
export function extractPrimaryArtifact(
  markdown: string,
): (Omit<Artifact, "id"> & { title: string }) | null {
  if (!markdown) return null;
  const fenceRe = /```([\w-]*)\s*\n([\s\S]*?)```/g;
  let best: { score: number; artifact: Omit<Artifact, "id"> & { title: string } } | null = null;
  let m: RegExpExecArray | null;
  while ((m = fenceRe.exec(markdown)) !== null) {
    const lang = (m[1] || "").toLowerCase().trim();
    const content = (m[2] || "").trim();
    if (content.length < 30) continue;
    const type = detectArtifactType(lang, content);
    const score = PREVIEWABLE_PRIORITY[type];
    if (score <= 0) continue;
    if (
      !best ||
      score > best.score ||
      (score === best.score && content.length > best.artifact.content.length)
    ) {
      best = {
        score,
        artifact: {
          title: inferArtifactTitle(type, content, lang),
          language: lang || (type === "react" ? "tsx" : type),
          type,
          content,
        },
      };
    }
  }
  return best?.artifact ?? null;
}

export const useArtifactsStore = create<ArtifactsState>((set) => ({
  activeArtifact: null,
  isOpen: false,
  tab: "preview",
  device: "desktop",

  openArtifact: (art) => {
    const id = art.id || `art-${Date.now()}`;
    const type = art.type || detectArtifactType(art.language, art.content);
    set({
      activeArtifact: {
        id,
        title: art.title || (art.language ? `${art.language.toUpperCase()} Artifact` : "Artifact"),
        language: art.language || "text",
        type,
        content: art.content,
      },
      isOpen: true,
      tab: type === "code" ? "code" : "preview",
    });
  },

  updateContent: (content) =>
    set((state) =>
      state.activeArtifact ? { activeArtifact: { ...state.activeArtifact, content } } : state,
    ),

  closeArtifact: () => set({ isOpen: false }),

  setTab: (tab) => set({ tab }),

  setDevice: (device) => set({ device }),
}));
