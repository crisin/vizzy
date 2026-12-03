// What the library lists show — name, size, preview — kept apart from the
// files themselves.
//
// The libraries (models, images, morph sets) store each entry as one record
// with its bytes in it. Listing them used to read every record whole: thirty
// pictures with depth maps are hundreds of megabytes pulled out of IndexedDB
// to print thirty names. Now a list reads the keys of the library (no
// values) and one small record per entry from here.
//
// This is a cache, in a database of its own so the main one keeps its
// version. It repairs itself: an entry without a note here gets one (that
// one record is read once), a note without an entry is dropped. The stores
// refresh a note whenever they change what a list shows.

import { withStore } from "./idb";

const DB_NAME = "vizzy-meta";
const NOTES = "notes";

type Note<M> = { key: string; store: string; id: number; meta: M };

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(NOTES, { keyPath: "key" });
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
}

async function notes<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(NOTES, mode);
    const req = fn(tx.objectStore(NOTES));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
    tx.onabort = () => db.close();
  });
}

const keyOf = (store: string, id: number) => `${store}:${id}`;
const all = (store: string) => IDBKeyRange.bound(`${store}:`, `${store}:\uffff`);

/** Refreshes what the list shows for one entry. Never fails the caller:
 *  a missing note is rebuilt by the next list. */
export async function noteMeta<M>(store: string, id: number, meta: M): Promise<void> {
  try {
    await notes("readwrite", (s) => s.put({ key: keyOf(store, id), store, id, meta } satisfies Note<M>));
  } catch {
    // the list repairs it
  }
}

export async function dropMeta(store: string, id: number): Promise<void> {
  try {
    await notes("readwrite", (s) => s.delete(keyOf(store, id)));
  } catch {
    // the list drops it
  }
}

export async function clearMeta(store: string): Promise<void> {
  try {
    await notes("readwrite", (s) => s.delete(all(store)));
  } catch {
    // the list drops them
  }
}

/**
 * The library's entries, in the order they were added, without reading
 * their bytes. `toMeta` is used for entries that have no note yet.
 */
export async function listMeta<R extends { id?: number }, M>(store: string, toMeta: (r: R) => M): Promise<M[]> {
  const ids = (await withStore<IDBValidKey[]>(store, "readonly", (s) => s.getAllKeys())) as number[];
  let known: Note<M>[] = [];
  try {
    known = await notes<Note<M>[]>("readonly", (s) => s.getAll(all(store)));
  } catch {
    // no cache: every entry is read below, as before
  }
  const byId = new Map(known.map((n) => [n.id, n.meta]));
  const here = new Set(ids);
  for (const n of known) if (!here.has(n.id)) void dropMeta(store, n.id);

  const out: M[] = [];
  for (const id of ids) {
    let meta = byId.get(id);
    if (meta === undefined) {
      const record = await withStore<R | undefined>(store, "readonly", (s) => s.get(id));
      if (!record) continue;
      meta = toMeta(record);
      void noteMeta(store, id, meta);
    }
    out.push(meta);
  }
  return out;
}
