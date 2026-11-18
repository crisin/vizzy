// IndexedDB library for the user's 3D models — localStorage is far too
// small for GLB/ZIP binaries, IndexedDB handles large ArrayBuffers natively.

import { MODEL_STORE, withStore as withNamedStore } from "./idb";
import { clearMeta, dropMeta, listMeta, noteMeta } from "./libMeta";

export type ModelRecord = {
  id?: number;
  name: string;
  data: ArrayBuffer;
  size: number;
  addedAt: number;
  thumb?: string; // data-URL preview rendered at add time
};

export type ModelMeta = {
  id: number;
  name: string;
  size: number;
  thumb?: string;
};

/** What the list shows of a record (kept in libMeta, so a list reads no bytes). */
function toMeta(r: ModelRecord): ModelMeta {
  return { id: r.id!, name: r.name, size: r.size, thumb: r.thumb };
}

/** Writes a record and refreshes its line in the list. */
async function put(record: ModelRecord): Promise<IDBValidKey> {
  const key = await withStore<IDBValidKey>("readwrite", (s) => s.put(record));
  await noteMeta(MODEL_STORE, key as number, toMeta({ ...record, id: key as number }));
  return key;
}

function withStore<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest,
): Promise<T> {
  return withNamedStore<T>(MODEL_STORE, mode, fn);
}

/** Store a model file (original bytes: .glb, .gltf or .zip). Returns its id. */
export function addModel(name: string, data: ArrayBuffer): Promise<number> {
  const record: ModelRecord = {
    name,
    data,
    size: data.byteLength,
    addedAt: Date.now(),
  };
  return put(record).then((key) => key as number);
}

export function listModels(): Promise<ModelMeta[]> {
  return listMeta<ModelRecord, ModelMeta>(MODEL_STORE, toMeta);
}

/** Attach a rendered preview to an existing record. */
export async function updateThumb(id: number, thumb: string): Promise<void> {
  const record = await getModel(id);
  if (!record) return;
  record.thumb = thumb;
  await put(record);
}

export function getModel(id: number): Promise<ModelRecord | undefined> {
  return withStore<ModelRecord | undefined>("readonly", (s) => s.get(id));
}

export async function deleteModel(id: number): Promise<undefined> {
  await withStore<undefined>("readwrite", (s) => s.delete(id));
  await dropMeta(MODEL_STORE, id);
  return undefined;
}

/** Puts a deleted record back under its old id (undo). */
export function restoreModel(record: ModelRecord): Promise<IDBValidKey> {
  return put(record);
}

export async function clearAllModels(): Promise<undefined> {
  await withStore<undefined>("readwrite", (s) => s.clear());
  await clearMeta(MODEL_STORE);
  return undefined;
}
