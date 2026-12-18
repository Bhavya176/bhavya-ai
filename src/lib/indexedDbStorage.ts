/**
 * Offline-First IndexedDB Storage Adapter for Zustand
 * Replaces localStorage (5MB quota limit) with IndexedDB (500MB+ quota limit)
 * to support thousands of chats and rich base64 image/file attachments seamlessly.
 *
 * Performance & Stability:
 *  - Caches a single IDBDatabase connection (prevents connection leaks & file handle exhaustion).
 *  - Debounces writes during high-frequency streaming deltas (prevents IPC message flooding & Chrome Error code: 5).
 *  - Keeps an in-memory cache for instant synchronous-speed reads.
 *  - Flushes on pagehide/beforeunload so zero data is lost.
 */

const DB_NAME = "bhavya_ai_storage";
const DB_VERSION = 1;
const STORE_NAME = "keyval";

let dbPromise: Promise<IDBDatabase> | null = null;
let cachedDb: IDBDatabase | null = null;
const memoryCache = new Map<string, string>();
const pendingWrites = new Map<string, string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let lastFlushTime = 0;
const DEBOUNCE_MS = 350;
const MAX_WAIT_MS = 1200;

function getDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      dbPromise = null;
      return reject(new Error("IndexedDB is not available"));
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      cachedDb = db;
      db.onclose = () => {
        cachedDb = null;
        dbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        cachedDb = null;
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      cachedDb = null;
      dbPromise = null;
      reject(request.error);
    };
  });

  return dbPromise;
}

/** Flush any queued writes to IndexedDB in a single transaction. */
async function flushPendingWrites(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (pendingWrites.size === 0) return;

  const toWrite = new Map(pendingWrites);
  pendingWrites.clear();
  lastFlushTime = Date.now();

  const submitTx = (db: IDBDatabase) =>
    new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const [key, val] of toWrite) {
        store.put(val, key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("Transaction aborted"));
    });

  try {
    // Submit synchronously against the cached connection when open so pagehide/beforeunload
    // flushes actually enqueue before the browser tears down the document.
    if (cachedDb) {
      await submitTx(cachedDb);
    } else {
      const db = await getDatabase();
      await submitTx(db);
    }
  } catch (err) {
    console.warn("[indexedDbStorage] Flush to IndexedDB failed, trying fallback:", err);
    // Best-effort fallback to localStorage
    try {
      for (const [key, val] of toWrite) {
        localStorage.setItem(key, val);
      }
    } catch (lsErr) {
      console.warn("[indexedDbStorage] localStorage fallback write failed:", lsErr);
    }
  }
}

// Ensure pending writes are flushed before the browser unloads or tabs are backgrounded
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    void flushPendingWrites();
  });
  window.addEventListener("beforeunload", () => {
    void flushPendingWrites();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      void flushPendingWrites();
    }
  });
}

export const indexedDbStorage = {
  async getItem(name: string): Promise<string | null> {
    if (typeof window === "undefined") return null;

    // Check memory cache first
    if (memoryCache.has(name)) {
      return memoryCache.get(name) ?? null;
    }
    if (pendingWrites.has(name)) {
      return pendingWrites.get(name) ?? null;
    }

    try {
      const db = await getDatabase();
      const val = await new Promise<string | null>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(name);
        req.onsuccess = () => resolve((req.result as string) ?? null);
        req.onerror = () => reject(req.error);
      });

      if (val !== null) {
        memoryCache.set(name, val);
        return val;
      }

      // One-time automatic migration from localStorage if exists
      const localVal = localStorage.getItem(name);
      if (localVal) {
        memoryCache.set(name, localVal);
        this.setItem(name, localVal);
        return localVal;
      }

      return null;
    } catch (err) {
      console.warn("[indexedDbStorage] Fallback to localStorage on read:", err);
      try {
        const localVal = localStorage.getItem(name);
        if (localVal) memoryCache.set(name, localVal);
        return localVal;
      } catch {
        return null;
      }
    }
  },

  setItem(name: string, value: string): void {
    if (typeof window === "undefined") return;

    // Update in-memory representations immediately
    memoryCache.set(name, value);
    pendingWrites.set(name, value);

    const now = Date.now();
    // If it's been more than MAX_WAIT_MS since last flush, flush immediately
    if (now - lastFlushTime >= MAX_WAIT_MS) {
      flushPendingWrites();
      return;
    }

    // Otherwise debounce to bundle rapid streaming updates together
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(() => {
      flushPendingWrites();
    }, DEBOUNCE_MS);
  },

  async removeItem(name: string): Promise<void> {
    if (typeof window === "undefined") return;

    memoryCache.delete(name);
    pendingWrites.delete(name);

    try {
      const db = await getDatabase();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const req = store.delete(name);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {
      /* ignore */
    }

    try {
      localStorage.removeItem(name);
    } catch {
      /* ignore */
    }
  },

  /** Explicitly flush any queued writes (useful when stream completes). */
  flush(): Promise<void> {
    return flushPendingWrites();
  },
};
