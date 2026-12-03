/**
 * Local-only persistence. Recents/favourites store tool ids, never files.
 * The handoff store briefly holds files dropped on the home page so the tool
 * page can pick them up after navigation; it is cleared as soon as it's read.
 */

const RECENTS = 'dih:recents';
const FAVS = 'dih:favs';

function readList(key: string): string[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '[]');
  } catch {
    return [];
  }
}

function writeList(key: string, list: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* storage disabled (private mode) — features degrade silently */
  }
}

export const recents = {
  get: () => readList(RECENTS),
  add(id: string) {
    writeList(RECENTS, [id, ...readList(RECENTS).filter((x) => x !== id)].slice(0, 20));
  },
};

export const favourites = {
  get: () => readList(FAVS),
  toggle(id: string) {
    const cur = readList(FAVS);
    writeList(FAVS, cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  },
};

// --- File handoff (IndexedDB, because localStorage can't hold Blobs) ---

const DB = 'dih-handoff';
const STORE = 'files';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function stashFiles(files: File[]) {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({ files, at: Date.now() }, 'pending');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

/** Returns stashed files (if fresh) and deletes them. */
export async function takeFiles(): Promise<File[]> {
  try {
    const db = await openDb();
    const value = await new Promise<{ files: File[]; at: number } | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const get = store.get('pending');
      get.onsuccess = () => {
        store.delete('pending');
        resolve(get.result);
      };
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    if (!value || Date.now() - value.at > 60_000) return [];
    return value.files;
  } catch {
    return [];
  }
}

/**
 * Small local-only JSON values (saved business profile, last exam picked…).
 * Lives in this browser's localStorage and is never sent anywhere.
 */
export const local = {
  get<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(`dih:${key}`);
      return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
    } catch {
      return fallback;
    }
  },
  getRaw(key: string): string | null {
    try {
      return localStorage.getItem(`dih:${key}`);
    } catch {
      return null;
    }
  },
  set(key: string, value: unknown) {
    try {
      localStorage.setItem(`dih:${key}`, typeof value === 'string' ? value : JSON.stringify(value));
    } catch {
      /* storage full or disabled */
    }
  },
  remove(key: string) {
    try {
      localStorage.removeItem(`dih:${key}`);
    } catch {
      /* ignore */
    }
  },
};
