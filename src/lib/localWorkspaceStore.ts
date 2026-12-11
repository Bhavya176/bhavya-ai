import { create } from "zustand";
import { computeCompactDiff } from "./workspaceDiff";
import { normalizeWorkspacePath, validateWorkspacePath } from "./workspacePathPolicy";
export {
  normalizeWorkspacePath,
  validateWorkspacePath,
  findSensitiveWorkspaceSegment,
} from "./workspacePathPolicy";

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

const MAX_EDIT_CHECKPOINTS = 50;

export interface WorkspaceEditCheckpoint {
  id: string;
  path: string;
  action: "write" | "patch";
  beforeContent: string | null;
  afterContent: string;
  diffPreview: string;
  timestamp: number;
  reverted?: boolean;
}

export interface BridgeCommandResult {
  command: string;
  exitCode: number;
  output: string;
  ok: boolean;
  timestamp: number;
}

let activeBridgeSocket: WebSocket | null = null;
const pendingBridgeCommands = new Map<
  string,
  {
    resolve: (res: BridgeCommandResult) => void;
    reject: (err: Error) => void;
    timeout: ReturnType<typeof setTimeout>;
  }
>();

function makeCheckpointId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `cp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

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
): Promise<{
  fileHandle: FileSystemFileHandle;
  parentDir: FileSystemDirectoryHandle;
  fileName: string;
}> {
  const { parts, fileName } = validateWorkspacePath(filePath);
  let currentDir = rootHandle;
  for (const part of parts) {
    if (!part || part === ".") continue;
    currentDir = await currentDir.getDirectoryHandle(part, { create });
  }

  const fileHandle = await currentDir.getFileHandle(fileName, { create });
  return { fileHandle, parentDir: currentDir, fileName };
}

export interface LocalWorkspaceState {
  handle: FileSystemDirectoryHandle | null;
  folderName: string | null;
  isConnected: boolean;
  isScanning: boolean;
  files: string[];
  /** BHAVYA.md / AGENTS.md / CLAUDE.md from the folder root, added to the system prompt. */
  projectMemory: { name: string; content: string } | null;
  activeFilePreview: { path: string; content: string } | null;
  editHistory: WorkspaceEditCheckpoint[];
  lastAction: {
    type: "read" | "write" | "patch" | "revert";
    path: string;
    timestamp: number;
    summary: string;
    checkpointId?: string;
  } | null;

  // Optional local CLI WebSocket bridge (`bhavya-code --bridge`)
  bridgeUrl: string;
  bridgeToken: string;
  bridgeStatus: "disconnected" | "connecting" | "connected" | "error";
  bridgeError: string | null;
  bridgeLastResult: BridgeCommandResult | null;

  // Actions
  isSupported: () => boolean;
  connectFolder: () => Promise<boolean>;
  disconnectFolder: () => void;
  rescanFiles: () => Promise<void>;
  readFile: (filePath: string) => Promise<string>;
  /** Reads without updating UI state (used by search, which reads many files). */
  readFileRaw: (filePath: string) => Promise<string>;
  writeFile: (
    filePath: string,
    content: string,
  ) => Promise<{ bytes: number; path: string; checkpointId: string; diff: string }>;
  patchFile: (
    filePath: string,
    target: string,
    replacement: string,
  ) => Promise<{
    path: string;
    beforeLines: number;
    afterLines: number;
    checkpointId: string;
    diff: string;
  }>;
  revertCheckpoint: (checkpointId: string) => Promise<void>;
  setActiveFilePreview: (preview: { path: string; content: string } | null) => void;
  connectBridge: (token: string, url?: string) => Promise<boolean>;
  disconnectBridge: () => void;
  runBridgeCommand: (command: string) => Promise<BridgeCommandResult>;
}

const PROJECT_MEMORY_FILES = ["BHAVYA.md", "AGENTS.md", "CLAUDE.md"];
const MAX_PROJECT_MEMORY_CHARS = 6000;

/** First root-level project instruction file, capped, or null. */
async function loadProjectMemory(
  handle: FileSystemDirectoryHandle,
  files: string[],
): Promise<{ name: string; content: string } | null> {
  for (const name of PROJECT_MEMORY_FILES) {
    if (!files.includes(name)) continue;
    try {
      const { fileHandle } = await resolveFileHandle(handle, name, false);
      const text = (await (await fileHandle.getFile()).text()).trim();
      if (!text) continue;
      return {
        name,
        content:
          text.length > MAX_PROJECT_MEMORY_CHARS
            ? `${text.slice(0, MAX_PROJECT_MEMORY_CHARS)}\n[… truncated]`
            : text,
      };
    } catch {
      /* unreadable: try the next name */
    }
  }
  return null;
}

export const useLocalWorkspaceStore = create<LocalWorkspaceState>((set, get) => ({
  handle: null,
  folderName: null,
  isConnected: false,
  isScanning: false,
  files: [],
  projectMemory: null,
  activeFilePreview: null,
  editHistory: [],
  lastAction: null,
  bridgeUrl: "ws://127.0.0.1:4193",
  bridgeToken: "",
  bridgeStatus: "disconnected",
  bridgeError: null,
  bridgeLastResult: null,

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
        editHistory: [],
      });

      const fileList = await crawlDirectory(handle);

      set({
        files: fileList,
        isScanning: false,
        projectMemory: await loadProjectMemory(handle, fileList),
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
      projectMemory: null,
      activeFilePreview: null,
      editHistory: [],
      lastAction: null,
    });
  },

  rescanFiles: async () => {
    const { handle, isConnected } = get();
    if (!handle || !isConnected) return;
    set({ isScanning: true });
    try {
      const fileList = await crawlDirectory(handle);
      set({
        files: fileList,
        isScanning: false,
        projectMemory: await loadProjectMemory(handle, fileList),
      });
    } catch {
      set({ isScanning: false });
    }
  },

  readFileRaw: async (filePath: string) => {
    const { handle, isConnected } = get();
    if (!handle || !isConnected) {
      throw new Error("No local project folder is connected.");
    }
    const { fileHandle } = await resolveFileHandle(handle, filePath, false);
    return (await fileHandle.getFile()).text();
  },

  readFile: async (filePath: string) => {
    const { handle, isConnected } = get();
    if (!handle || !isConnected) {
      throw new Error("No local project folder is connected.");
    }

    const { fileHandle } = await resolveFileHandle(handle, filePath, false);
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

    const cleanPath = normalizeWorkspacePath(filePath);
    let beforeContent: string | null = null;
    try {
      const existing = await resolveFileHandle(handle, cleanPath, false);
      const existingFile = await existing.fileHandle.getFile();
      beforeContent = await existingFile.text();
    } catch {
      beforeContent = null;
    }

    const { fileHandle } = await resolveFileHandle(handle, cleanPath, true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const writable = await (fileHandle as any).createWritable();
    await writable.write(content);
    await writable.close();

    const currentFiles = get().files;
    if (!currentFiles.includes(cleanPath)) {
      set({ files: [...currentFiles, cleanPath].sort() });
    }

    const diff = computeCompactDiff(beforeContent, content);
    const checkpointId = makeCheckpointId();
    const checkpoint: WorkspaceEditCheckpoint = {
      id: checkpointId,
      path: cleanPath,
      action: "write",
      beforeContent,
      afterContent: content,
      diffPreview: diff,
      timestamp: Date.now(),
    };

    set((s) => ({
      editHistory: [checkpoint, ...s.editHistory].slice(0, MAX_EDIT_CHECKPOINTS),
      lastAction: {
        type: "write",
        path: cleanPath,
        timestamp: Date.now(),
        summary: `Updated ${cleanPath} (${content.length} chars written directly to disk)`,
        checkpointId,
      },
    }));

    return { bytes: content.length, path: cleanPath, checkpointId, diff };
  },

  patchFile: async (filePath: string, target: string, replacement: string) => {
    const { handle, isConnected } = get();
    if (!handle || !isConnected) {
      throw new Error("No local project folder is connected.");
    }

    const cleanPath = normalizeWorkspacePath(filePath);
    const { fileHandle } = await resolveFileHandle(handle, cleanPath, false);
    const file = await fileHandle.getFile();
    const originalContent = await file.text();

    if (!originalContent.includes(target)) {
      throw new Error(
        `Target string was not found in ${filePath}. Check exact indentation, whitespace, and capitalization.`,
      );
    }

    const newContent = originalContent.replace(target, () => replacement);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const writable = await (fileHandle as any).createWritable();
    await writable.write(newContent);
    await writable.close();

    const beforeLines = originalContent.split("\n").length;
    const afterLines = newContent.split("\n").length;
    const diff = computeCompactDiff(originalContent, newContent);
    const checkpointId = makeCheckpointId();
    const checkpoint: WorkspaceEditCheckpoint = {
      id: checkpointId,
      path: cleanPath,
      action: "patch",
      beforeContent: originalContent,
      afterContent: newContent,
      diffPreview: diff,
      timestamp: Date.now(),
    };

    set((s) => ({
      editHistory: [checkpoint, ...s.editHistory].slice(0, MAX_EDIT_CHECKPOINTS),
      lastAction: {
        type: "patch",
        path: cleanPath,
        timestamp: Date.now(),
        summary: `Surgically patched ${cleanPath} (lines: ${beforeLines} → ${afterLines})`,
        checkpointId,
      },
    }));

    return { path: cleanPath, beforeLines, afterLines, checkpointId, diff };
  },

  revertCheckpoint: async (checkpointId: string) => {
    const { handle, isConnected, editHistory } = get();
    if (!handle || !isConnected) {
      throw new Error("No local project folder is connected.");
    }
    const checkpoint = editHistory.find((cp) => cp.id === checkpointId);
    if (!checkpoint) {
      throw new Error("Checkpoint no longer exists.");
    }
    if (checkpoint.reverted) {
      throw new Error("This change has already been reverted.");
    }

    if (checkpoint.beforeContent === null) {
      const { parentDir, fileName } = await resolveFileHandle(handle, checkpoint.path, false);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const anyParent = parentDir as any;
      if (typeof anyParent.removeEntry === "function") {
        await anyParent.removeEntry(fileName);
      } else {
        const { fileHandle } = await resolveFileHandle(handle, checkpoint.path, true);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const writable = await (fileHandle as any).createWritable();
        await writable.write("");
        await writable.close();
      }
      await get().rescanFiles();
    } else {
      const { fileHandle } = await resolveFileHandle(handle, checkpoint.path, true);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const writable = await (fileHandle as any).createWritable();
      await writable.write(checkpoint.beforeContent);
      await writable.close();
    }

    set((s) => ({
      editHistory: s.editHistory.map((cp) =>
        cp.id === checkpointId ? { ...cp, reverted: true } : cp,
      ),
      lastAction: {
        type: "revert",
        path: checkpoint.path,
        timestamp: Date.now(),
        summary: `Reverted ${checkpoint.path}`,
        checkpointId,
      },
    }));
  },

  setActiveFilePreview: (preview) => {
    set({ activeFilePreview: preview });
  },

  connectBridge: async (token: string, url?: string) => {
    const cleanToken = token.trim();
    const targetUrl = (url || get().bridgeUrl || "ws://127.0.0.1:4193").trim();
    if (!cleanToken) {
      set({ bridgeStatus: "error", bridgeError: "Bridge pairing token is required." });
      return false;
    }
    if (typeof WebSocket === "undefined") {
      set({ bridgeStatus: "error", bridgeError: "WebSocket is unavailable in this environment." });
      return false;
    }

    if (activeBridgeSocket) {
      try {
        activeBridgeSocket.close();
      } catch {
        /* ignore */
      }
      activeBridgeSocket = null;
    }

    set({
      bridgeUrl: targetUrl,
      bridgeToken: cleanToken,
      bridgeStatus: "connecting",
      bridgeError: null,
    });

    return new Promise<boolean>((resolve) => {
      try {
        const ws = new WebSocket(targetUrl);
        let settled = false;

        const finish = (ok: boolean, errorMsg?: string) => {
          if (settled) return;
          settled = true;
          set({
            bridgeStatus: ok ? "connected" : "error",
            bridgeError: errorMsg ?? null,
          });
          resolve(ok);
        };

        const handshakeTimeout = setTimeout(() => {
          try {
            ws.close();
          } catch {
            /* ignore */
          }
          finish(false, "Timed out connecting to bhavya-code --bridge.");
        }, 5000);

        ws.onopen = () => {
          ws.send(JSON.stringify({ type: "auth", token: cleanToken }));
        };

        ws.onmessage = (evt) => {
          try {
            const msg = JSON.parse(String(evt.data || "{}")) as {
              type?: string;
              id?: string;
              ok?: boolean;
              exitCode?: number;
              output?: string;
              error?: string;
            };
            if (msg.type === "auth_ok") {
              clearTimeout(handshakeTimeout);
              activeBridgeSocket = ws;
              finish(true);
              return;
            }
            if (msg.type === "auth_error") {
              clearTimeout(handshakeTimeout);
              ws.close();
              finish(false, msg.error || "Invalid pairing token.");
              return;
            }
            if (msg.type === "result" && msg.id) {
              const pending = pendingBridgeCommands.get(msg.id);
              if (pending) {
                clearTimeout(pending.timeout);
                pendingBridgeCommands.delete(msg.id);
                const result: BridgeCommandResult = {
                  command: "",
                  exitCode: Number(msg.exitCode ?? (msg.ok ? 0 : 1)),
                  output: String(msg.output ?? ""),
                  ok: Boolean(msg.ok),
                  timestamp: Date.now(),
                };
                pending.resolve(result);
              }
            }
          } catch {
            /* ignore non-json frames */
          }
        };

        ws.onerror = () => {
          clearTimeout(handshakeTimeout);
          finish(
            false,
            `Could not connect to ${targetUrl}. Ensure bhavya-code --bridge is running.`,
          );
        };

        ws.onclose = () => {
          clearTimeout(handshakeTimeout);
          if (activeBridgeSocket === ws) {
            activeBridgeSocket = null;
          }
          for (const [id, pending] of pendingBridgeCommands.entries()) {
            clearTimeout(pending.timeout);
            pending.reject(new Error("Local CLI bridge disconnected."));
            pendingBridgeCommands.delete(id);
          }
          if (settled) {
            set({ bridgeStatus: "disconnected" });
          } else {
            finish(false, "Bridge connection closed.");
          }
        };
      } catch (err) {
        set({
          bridgeStatus: "error",
          bridgeError: (err as Error).message || "Failed to initialize WebSocket.",
        });
        resolve(false);
      }
    });
  },

  disconnectBridge: () => {
    if (activeBridgeSocket) {
      try {
        activeBridgeSocket.close();
      } catch {
        /* ignore */
      }
      activeBridgeSocket = null;
    }
    set({ bridgeStatus: "disconnected", bridgeError: null });
  },

  runBridgeCommand: async (command: string) => {
    const cleanCmd = command.trim();
    if (!cleanCmd) throw new Error("Command cannot be empty.");
    const { bridgeStatus, bridgeToken } = get();
    if (
      bridgeStatus !== "connected" ||
      !activeBridgeSocket ||
      activeBridgeSocket.readyState !== WebSocket.OPEN
    ) {
      throw new Error(
        "Local CLI Bridge is not connected. Run `bhavya-code --bridge` in your project terminal and connect it in Local Workspace.",
      );
    }

    const reqId = makeCheckpointId();
    const res = await new Promise<BridgeCommandResult>((resolve, reject) => {
      const timeout = setTimeout(() => {
        pendingBridgeCommands.delete(reqId);
        reject(new Error("Bridge command timed out after 65s."));
      }, 65_000);

      pendingBridgeCommands.set(reqId, {
        resolve: (raw) => resolve({ ...raw, command: cleanCmd }),
        reject,
        timeout,
      });

      activeBridgeSocket?.send(
        JSON.stringify({
          type: "exec",
          id: reqId,
          token: bridgeToken,
          command: cleanCmd,
        }),
      );
    });

    set({ bridgeLastResult: res });
    return res;
  },
}));
