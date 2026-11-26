// Incremental stream separator for Bilingual Voice + Live Split Canvas.
// Splits spoken Gujarati/Hindi/English prose (sent to TTS) from fenced visual
// blocks (```mermaid, ```jsx, ```tsx, ```html, ```svg) sent to the Live Canvas.

import { detectArtifactType, type ArtifactType } from "./artifactsStore";

export interface LiveVoiceCanvasArtifact {
  id: string;
  title: string;
  language: string;
  type: ArtifactType;
  content: string;
  streaming: boolean;
}

export interface VoiceCanvasChunkOutput {
  spokenDelta: string;
  artifact: LiveVoiceCanvasArtifact | null;
}

export interface VoiceCanvasStreamFilter {
  push: (chunk: string) => VoiceCanvasChunkOutput;
  flush: () => VoiceCanvasChunkOutput;
  getSpokenText: () => string;
  getArtifact: () => LiveVoiceCanvasArtifact | null;
}

const DEFAULT_TITLES: Record<ArtifactType, string> = {
  mermaid: "Live Voice Diagram",
  react: "Live Interactive App",
  html: "Live HTML Canvas",
  svg: "Live Vector Graphic",
  markdown: "Live Notes",
  code: "Live Code Snippet",
};

export function createVoiceCanvasFilter(): VoiceCanvasStreamFilter {
  let buffer = "";
  let inCodeFence = false;
  let expectingLangLine = false;
  let currentLang = "";
  let currentCode = "";
  let spokenTotal = "";
  let currentArtifact: LiveVoiceCanvasArtifact | null = null;
  let artifactCounter = 0;

  const updateArtifact = (streaming: boolean): LiveVoiceCanvasArtifact => {
    const lang = currentLang || "text";
    const type = detectArtifactType(lang, currentCode);
    const id = currentArtifact?.id || `voice-art-${Date.now()}-${++artifactCounter}`;
    currentArtifact = {
      id,
      title: DEFAULT_TITLES[type] || "Live Canvas",
      language: lang,
      type,
      content: currentCode,
      streaming,
    };
    return currentArtifact;
  };

  const processBuffer = (flushAll: boolean): string => {
    let spokenOut = "";

    while (buffer.length > 0) {
      if (!inCodeFence) {
        const fenceIdx = buffer.indexOf("```");
        if (fenceIdx === -1) {
          // Hold back up to 2 trailing backticks in case "```" spans chunks.
          if (!flushAll) {
            const trailingMatch = buffer.match(/`{1,2}$/);
            if (trailingMatch) {
              const safeLen = buffer.length - trailingMatch[0].length;
              if (safeLen > 0) {
                const piece = buffer.slice(0, safeLen);
                spokenOut += piece;
                spokenTotal += piece;
                buffer = buffer.slice(safeLen);
              }
              break;
            }
          }
          spokenOut += buffer;
          spokenTotal += buffer;
          buffer = "";
          break;
        }

        if (fenceIdx > 0) {
          const before = buffer.slice(0, fenceIdx);
          spokenOut += before;
          spokenTotal += before;
        }
        buffer = buffer.slice(fenceIdx + 3);
        inCodeFence = true;
        expectingLangLine = true;
        currentLang = "";
        currentCode = "";
        currentArtifact = null;
      } else {
        if (expectingLangLine) {
          const nlIdx = buffer.indexOf("\n");
          if (nlIdx === -1) {
            if (!flushAll) break;
            currentLang = buffer.trim().toLowerCase();
            buffer = "";
            expectingLangLine = false;
            updateArtifact(true);
            break;
          }
          currentLang = buffer.slice(0, nlIdx).trim().toLowerCase();
          buffer = buffer.slice(nlIdx + 1);
          expectingLangLine = false;
          updateArtifact(true);
          continue;
        }

        const closeIdx = buffer.indexOf("```");
        if (closeIdx === -1) {
          if (!flushAll) {
            const trailingMatch = buffer.match(/`{1,2}$/);
            if (trailingMatch) {
              const safeLen = buffer.length - trailingMatch[0].length;
              if (safeLen > 0) {
                currentCode += buffer.slice(0, safeLen);
                buffer = buffer.slice(safeLen);
                updateArtifact(true);
              }
              break;
            }
          }
          currentCode += buffer;
          buffer = "";
          updateArtifact(!flushAll);
          break;
        }

        currentCode += buffer.slice(0, closeIdx);
        buffer = buffer.slice(closeIdx + 3);
        inCodeFence = false;
        expectingLangLine = false;
        updateArtifact(false);
      }
    }

    return spokenOut;
  };

  return {
    push(chunk: string) {
      buffer += chunk;
      const spokenDelta = processBuffer(false);
      return {
        spokenDelta,
        artifact: currentArtifact ? { ...currentArtifact } : null,
      };
    },
    flush() {
      const spokenDelta = processBuffer(true);
      if (currentArtifact && currentArtifact.streaming) {
        updateArtifact(false);
      }
      return {
        spokenDelta,
        artifact: currentArtifact ? { ...currentArtifact } : null,
      };
    },
    getSpokenText: () => spokenTotal,
    getArtifact: () => (currentArtifact ? { ...currentArtifact } : null),
  };
}
