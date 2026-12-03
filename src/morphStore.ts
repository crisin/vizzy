// IndexedDB library for morph sets: N variants of *the same* picture, which
// the morph scene blends between according to the music. The frames are one
// record because they only mean anything together — order is the control
// surface, so a set with a frame missing is a different instrument.

import { MORPH_STORE, withStore as withNamedStore } from "./idb";
import { clearMeta, dropMeta, listMeta, noteMeta } from "./libMeta";

/** Beyond this the texture array stops being free; see `morph.ts`. */
export const MAX_FRAMES = 16;

export type MorphRecord = {
  id?: number;
  name: string;
  /** original image bytes, in control-surface order */
  frames: ArrayBuffer[];
  frameType: string;
  size: number;
  addedAt: number;
  thumb?: string;
};

export type MorphMeta = {
  id: number;
  name: string;
  size: number;
  frameCount: number;
  thumb?: string;
};

/** What the list shows of a record (kept in libMeta, so a list reads no bytes). */
function toMeta(r: MorphRecord): MorphMeta {
  return { id: r.id!, name: r.name, size: r.size, frameCount: r.frames.length, thumb: r.thumb };
}

/** Writes a record and refreshes its line in the list. */
async function put(record: MorphRecord): Promise<IDBValidKey> {
  const key = await withStore<IDBValidKey>("readwrite", (s) => s.put(record));
  await noteMeta(MORPH_STORE, key as number, toMeta({ ...record, id: key as number }));
  return key;
}

function withStore<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest,
): Promise<T> {
  return withNamedStore<T>(MORPH_STORE, mode, fn);
}

export function addMorphSet(
  name: string,
  frames: ArrayBuffer[],
  frameType: string,
): Promise<number> {
  const record: MorphRecord = {
    name,
    frames,
    frameType,
    size: frames.reduce((n, f) => n + f.byteLength, 0),
    addedAt: Date.now(),
  };
  return put(record).then((key) => key as number);
}

export function listMorphSets(): Promise<MorphMeta[]> {
  return listMeta<MorphRecord, MorphMeta>(MORPH_STORE, toMeta);
}

export function getMorphSet(id: number): Promise<MorphRecord | undefined> {
  return withStore<MorphRecord | undefined>("readonly", (s) => s.get(id));
}

export async function updateMorphThumb(
  id: number,
  thumb: string,
): Promise<void> {
  const record = await getMorphSet(id);
  if (!record) return;
  record.thumb = thumb;
  await put(record);
}

export async function deleteMorphSet(id: number): Promise<undefined> {
  await withStore<undefined>("readwrite", (s) => s.delete(id));
  await dropMeta(MORPH_STORE, id);
  return undefined;
}

/** Puts a deleted record back under its old id (undo). */
export function restoreMorphSet(record: MorphRecord): Promise<IDBValidKey> {
  return put(record);
}

export async function clearAllMorphSets(): Promise<undefined> {
  await withStore<undefined>("readwrite", (s) => s.clear());
  await clearMeta(MORPH_STORE);
  return undefined;
}
