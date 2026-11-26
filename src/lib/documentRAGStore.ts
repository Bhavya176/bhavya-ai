import type { DocumentChunk } from "./documentRAG";

const MAX_IN_MEMORY_DOCS = 30;
const memoryChunks = new Map<string, DocumentChunk[]>();
const DB_NAME = "bhavya_rag_store";
const STORE_NAME = "doc_chunks";

function openRagDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function createRagDocId(name: string, sizeBytes: number): string {
  const slug = name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 48);
  const rand = Math.random().toString(36).slice(2, 8);
  return `rag_${slug}_${sizeBytes}_${rand}`;
}

/** Cache full document chunks in memory + IndexedDB so multi-turn RAG queries every page. */
export async function saveDocumentChunks(docId: string, chunks: DocumentChunk[]): Promise<void> {
  if (!docId || chunks.length === 0) return;
  if (memoryChunks.size >= MAX_IN_MEMORY_DOCS) {
    const oldest = memoryChunks.keys().next().value;
    if (oldest) memoryChunks.delete(oldest);
  }
  memoryChunks.set(docId, chunks);

  const db = await openRagDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(chunks, docId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadDocumentChunks(docId: string): Promise<DocumentChunk[] | null> {
  if (!docId) return null;
  const cached = memoryChunks.get(docId);
  if (cached) return cached;

  const db = await openRagDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(docId);
      req.onsuccess = () => {
        const data = Array.isArray(req.result) ? (req.result as DocumentChunk[]) : null;
        if (data) memoryChunks.set(docId, data);
        resolve(data);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}
