/**
 * Offline-First IndexedDB Storage Adapter for Zustand
 * Replaces localStorage (5MB quota limit) with IndexedDB (500MB+ quota limit)
 * to support thousands of chats and rich base64 image/file attachments seamlessly.
 * Includes automatic one-time migration from localStorage.
 */

const DB_NAME = "bhavya_ai_storage";
const DB_VERSION = 1;
const STORE_NAME = "keyval";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      return reject(new Error("IndexedDB is not available"));
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export const indexedDbStorage = {
  async getItem(name: string): Promise<string | null> {
    if (typeof window === "undefined") return null;

    try {
      const db = await openDatabase();
      const val = await new Promise<string | null>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(name);
        req.onsuccess = () => resolve((req.result as string) ?? null);
        req.onerror = () => reject(req.error);
      });

      if (val !== null) {
        return val;
      }

      // One-time automatic migration from localStorage if exists
      const localVal = localStorage.getItem(name);
      if (localVal) {
        // Asynchronously migrate to IndexedDB
        this.setItem(name, localVal).catch((err) =>
          console.warn("[indexedDbStorage] Migration write failed:", err),
        );
        return localVal;
      }

      return null;
    } catch (err) {
      console.warn("[indexedDbStorage] Fallback to localStorage on read:", err);
      try {
        return localStorage.getItem(name);
      } catch {
        return null;
      }
    }
  },

  async setItem(name: string, value: string): Promise<void> {
    if (typeof window === "undefined") return;

    try {
      const db = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const req = store.put(value, name);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      console.warn("[indexedDbStorage] Fallback to localStorage on write:", err);
      try {
        localStorage.setItem(name, value);
      } catch (localErr) {
        console.error("[indexedDbStorage] Both IndexedDB and localStorage failed:", localErr);
      }
    }
  },

  async removeItem(name: string): Promise<void> {
    if (typeof window === "undefined") return;

    try {
      const db = await openDatabase();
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
};
