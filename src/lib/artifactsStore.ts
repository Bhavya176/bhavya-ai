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
