import type { ReadWordLookupResponse } from "../shared/types";

const DB_NAME = "wordlens_read_cache_v1";
const STORE_NAME = "lookups";
const MAX_ENTRIES = 2000;

interface CacheRecord {
  key: string;
  value: ReadWordLookupResponse;
  updatedAt: number;
}

export function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function buildCacheKey(word: string, sentence: string): string {
  const normWord = word.trim().toLowerCase();
  const normSentence = sentence.trim().replace(/\s+/g, " ").toLowerCase();
  return `${normWord}:${fnv1aHash(normSentence)}`;
}

export class LookupCache {
  private readonly memory = new Map<string, CacheRecord>();
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  private openDb(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === "undefined") {
      return Promise.resolve(null);
    }
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve) => {
        try {
          const req = indexedDB.open(DB_NAME, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
              const store = db.createObjectStore(STORE_NAME, { keyPath: "key" });
              store.createIndex("updatedAt", "updatedAt", { unique: false });
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    }
    return this.dbPromise;
  }

  async get(key: string): Promise<ReadWordLookupResponse | null> {
    const inMem = this.memory.get(key);
    if (inMem) {
      inMem.updatedAt = Date.now();
      return { ...inMem.value, fromCache: true };
    }

    const db = await this.openDb();
    if (!db) return null;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => {
          const rec = req.result as CacheRecord | undefined;
          if (!rec) {
            resolve(null);
            return;
          }
          this.memory.set(key, rec);
          resolve({ ...rec.value, fromCache: true });
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async set(key: string, value: ReadWordLookupResponse): Promise<void> {
    const record: CacheRecord = {
      key,
      value: { ...value, fromCache: false },
      updatedAt: Date.now(),
    };

    if (this.memory.size >= MAX_ENTRIES) {
      const oldestKey = this.memory.keys().next().value;
      if (oldestKey) this.memory.delete(oldestKey);
    }
    this.memory.set(key, record);

    const db = await this.openDb();
    if (!db) return;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async clear(): Promise<void> {
    this.memory.clear();
    const db = await this.openDb();
    if (!db) return;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}
