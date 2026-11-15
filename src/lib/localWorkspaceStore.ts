import { create } from "zustand";

declare global {
  interface Window {
    showDirectoryPicker?: (options?: {
      id?: string;
      mode?: "read" | "readwrite";
      startIn?: "desktop" | "documents" | "downloads" | "music" | "pictures" | "videos";
    }) => Promise<FileSystemDirectoryHandle>;
  }
}

const IGNORED_NAMES = new Set([
  "node_modules",
  ".git",
  ".next",
  ".turbo",
  "dist",
  "build",
  ".cache",
  "coverage",
  ".gemini",
  ".vscode",
  ".idea",
  "out",
  ".DS_Store",
  "Thumbs.db",
]);

async function crawlDirectory(
  dirHandle: FileSystemDirectoryHandle,
  currentPath = "",
  maxFiles = 800,
  maxDepth = 7,
  depth = 0,
): Promise<string[]> {
  if (depth > maxDepth) return [];
  const results: string[] = [];

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for await (const [name, entry] of (dirHandle as any).entries()) {
      if (IGNORED_NAMES.has(name) || name.startsWith(".")) continue;

      const entryPath = currentPath ? `${currentPath}/${name}` : name;
      if (entry.kind === "file") {
        results.push(entryPath);
        if (results.length >= maxFiles) break;
      } else if (entry.kind === "directory") {
        const sub = await crawlDirectory(
          entry as FileSystemDirectoryHandle,
          entryPath,
          maxFiles - results.length,
          maxDepth,
          depth + 1,
        );
        results.push(...sub);
        if (results.length >= maxFiles) break;
      }
    }
  } catch (err) {
    console.warn("Failed scanning directory branch:", currentPath, err);
  }

  return results.sort();
}

async function resolveFileHandle(
  rootHandle: FileSystemDirectoryHandle,
  filePath: string,
  create = false,
): Promise<FileSystemFileHandle> {
  // Prevent path traversal outside the connected root
  if (filePath.split(/[/\\]/).includes("..")) {
    throw new Error(
      "Security Error: Access denied. Path cannot contain parent directory traversal ('..').",
    );
  }

  const parts = filePath.replace(/^[./\\]+/, "").split(/[/\\]/);
  const fileName = parts.pop();
  if (!fileName) {
    throw new Error("Invalid file path specified.");
  }

  // Block access to sensitive credential and system files
  const SENSITIVE_NAMES = new Set([
    ".env",
    ".git",
    ".ssh",
    "id_rsa",
    "id_ed25519",
    ".npmrc",
    ".aws",
    ".bhavya-code.env",
    ".bhavya-code.auth.json",
  ]);
  for (const part of [...parts, fileName]) {
    const lower = part.toLowerCase();
    if (
      SENSITIVE_NAMES.has(lower) ||
      (lower.startsWith(".env") && !lower.endsWith(".example"))
    ) {
      throw new Error(`Security Error: Access to sensitive file '${part}' is prohibited.`);
    }
  }

  let currentDir = rootHandle;
  for (const part of parts) {
    if (!part || part === ".") continue;
    currentDir = await currentDir.getDirectoryHandle(part, { create });
  }

  return await currentDir.getFileHandle(fileName, { create });
}

export interface LocalWorkspaceState {
  handle: FileSystemDirectoryHandle | null;
  folderName: string | null;
  isConnected: boolean;
  isScanning: boolean;
  files: string[];
  activeFilePreview: { path: string; content: string } | null;
  lastAction: {
    type: "read" | "write" | "patch";
    path: string;
    timestamp: number;
    summary: string;
  } | null;

  // Actions
  isSupported: () => boolean;
  connectFolder: () => Promise<boolean>;
  disconnectFolder: () => void;
  rescanFiles: () => Promise<void>;
  readFile: (filePath: string) => Promise<string>;
  writeFile: (filePath: string, content: string) => Promise<{ bytes: number; path: string }>;
  patchFile: (
    filePath: string,
    target: string,
    replacement: string,
  ) => Promise<{ path: string; beforeLines: number; afterLines: number }>;
  setActiveFilePreview: (preview: { path: string; content: string } | null) => void;
}

export const useLocalWorkspaceStore = create<LocalWorkspaceState>((set, get) => ({
  handle: null,
  folderName: null,
  isConnected: false,
  isScanning: false,
  files: [],
  activeFilePreview: null,
  lastAction: null,

  isSupported: () => {
    return typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";
  },

  connectFolder: async () => {
    if (typeof window === "undefined" || !window.showDirectoryPicker) {
      throw new Error(
        "File System Access API is not supported in this browser. Please open Bhavya AI in Google Chrome, Microsoft Edge, Brave, or install the PWA for local project editing.",
      );
    }

    try {
      const handle = await window.showDirectoryPicker({
        mode: "readwrite",
      });

      // Verify permission
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const anyHandle = handle as any;
      if (anyHandle.queryPermission) {
        const perm = await anyHandle.queryPermission({ mode: "readwrite" });
        if (perm !== "granted" && anyHandle.requestPermission) {
          const req = await anyHandle.requestPermission({ mode: "readwrite" });
          if (req !== "granted") {
            throw new Error("Read/write permission was denied by user.");
          }
        }
      }

      set({
        handle,
        folderName: handle.name,
        isConnected: true,
        isScanning: true,
      });

      const fileList = await crawlDirectory(handle);

      set({
        files: fileList,
        isScanning: false,
      });

      return true;
    } catch (err: unknown) {
      if ((err as Error).name === "AbortError") {
        return false;
      }
      throw err;
    }
  },

  disconnectFolder: () => {
    set({
      handle: null,
      folderName: null,
      isConnected: false,
      isScanning: false,
      files: [],
      activeFilePreview: null,
      lastAction: null,
    });
  },

  rescanFiles: async () => {
    const { handle, isConnected } = get();
    if (!handle || !isConnected) return;
    set({ isScanning: true });
    try {
      const fileList = await crawlDirectory(handle);
      set({ files: fileList, isScanning: false });
    } catch {
      set({ isScanning: false });
    }
  },

  readFile: async (filePath: string) => {
    const { handle, isConnected } = get();
    if (!handle || !isConnected) {
      throw new Error("No local project folder is connected.");
    }

    const fileHandle = await resolveFileHandle(handle, filePath, false);
    const file = await fileHandle.getFile();
    const text = await file.text();

    set({
      lastAction: {
        type: "read",
        path: filePath,
        timestamp: Date.now(),
        summary: `Read ${filePath} (${text.length} chars)`,
      },
    });

    return text;
  },

  writeFile: async (filePath: string, content: string) => {
    const { handle, isConnected } = get();
    if (!handle || !isConnected) {
      throw new Error("No local project folder is connected.");
    }

    const fileHandle = await resolveFileHandle(handle, filePath, true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const writable = await (fileHandle as any).createWritable();
    await writable.write(content);
    await writable.close();

    // Update file list if newly created
    const currentFiles = get().files;
    const cleanPath = filePath.replace(/^[./\\]+/, "");
    if (!currentFiles.includes(cleanPath)) {
      set({ files: [...currentFiles, cleanPath].sort() });
    }

    set({
      lastAction: {
        type: "write",
        path: cleanPath,
        timestamp: Date.now(),
        summary: `Updated ${cleanPath} (${content.length} chars written directly to disk)`,
      },
    });

    return { bytes: content.length, path: cleanPath };
  },

  patchFile: async (filePath: string, target: string, replacement: string) => {
    const { handle, isConnected } = get();
    if (!handle || !isConnected) {
      throw new Error("No local project folder is connected.");
    }

    const fileHandle = await resolveFileHandle(handle, filePath, false);
    const file = await fileHandle.getFile();
    const originalContent = await file.text();

    if (!originalContent.includes(target)) {
      throw new Error(
        `Target string was not found in ${filePath}. Check exact indentation, whitespace, and capitalization.`,
      );
    }

    // Use a replacer function () => replacement to avoid special character ($1, $&, etc.) interpolation
    const newContent = originalContent.replace(target, () => replacement);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const writable = await (fileHandle as any).createWritable();
    await writable.write(newContent);
    await writable.close();

    const beforeLines = originalContent.split("\n").length;
    const afterLines = newContent.split("\n").length;

    const cleanPath = filePath.replace(/^[./\\]+/, "");
    set({
      lastAction: {
        type: "patch",
        path: cleanPath,
        timestamp: Date.now(),
        summary: `Surgically patched ${cleanPath} (lines: ${beforeLines} → ${afterLines})`,
      },
    });

    return { path: cleanPath, beforeLines, afterLines };
  },

  setActiveFilePreview: (preview) => {
    set({ activeFilePreview: preview });
  },
}));
