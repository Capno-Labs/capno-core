/**
 * Room for the copy of a run (keptRun.ts) when its tab has none left. The
 * tab's own storage holds a few megabytes; the browser's database holds far
 * more. It is not the tab's own, though: what is here is under a name only
 * the page that wrote it writes to. That page drops it as soon as the tab
 * has room again or the run is over. What a page leaves when it is reloaded
 * or closed is gone after a day: a duplicate of its tab may still need it.
 *
 * This module is the only one that opens the database. Nothing here throws:
 * a browser without one, or that refuses it, has no spare room.
 */

const DB = 'capno-kept-run';
const STORE = 'runs';
const DAY_MS = 86_400_000;
/** Nobody waits longer than this for the browser to answer. */
const WAIT_MS = 2000;

export interface Spare {
  /** The page's name for its copy. */
  slot: string;
  /** How many inputs the copy has. */
  inputs: number;
  text: string;
  atMs: number;
}

let db: IDBDatabase | null = null;

const factory = (): IDBFactory | null => {
  try {
    return globalThis.indexedDB ?? null;
  } catch {
    return null;
  }
};

export const hasSpareRoom = (): boolean => factory() !== null;

const inTime = <T>(work: Promise<T>, otherwise: T): Promise<T> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(otherwise), WAIT_MS);
    const done = (value: T) => {
      clearTimeout(timer);
      resolve(value);
    };
    work.then(done, () => done(otherwise));
  });

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const from = factory();
    if (!from) return reject(new Error('no database'));
    const request = from.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'slot' });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      db = request.result;
      db.onclose = () => (db = null);
      db.onversionchange = () => {
        db?.close();
        db = null;
      };
      resolve(db);
    };
  });
}

/** Begun at once when the database is open: a page being left has no later. */
async function write(work: (store: IDBObjectStore) => void): Promise<boolean> {
  const run = (on: IDBDatabase) =>
    new Promise<boolean>((resolve, reject) => {
      const transaction = on.transaction(STORE, 'readwrite');
      transaction.oncomplete = () => resolve(true);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
      work(transaction.objectStore(STORE));
    });
  return db ? run(db) : run(await open());
}

/** True once the copy is written for good, and false when it was not. */
export const putSpare = (spare: Spare): Promise<boolean> => inTime(write((store) => void store.put(spare)), false);

export const dropSpare = (slot: string): void => void inTime(write((store) => void store.delete(slot)), false);

export const getSpare = (slot: string): Promise<Spare | null> =>
  inTime(
    (async () => {
      const on = db ?? (await open());
      return new Promise<Spare | null>((resolve, reject) => {
        const request = on.transaction(STORE).objectStore(STORE).get(slot);
        request.onsuccess = () => resolve((request.result as Spare | undefined) ?? null);
        request.onerror = () => reject(request.error);
      });
    })(),
    null,
  );

/** Drop what earlier pages left. A run that is open writes its copy anew. */
export const sweepSpares = (): void =>
  void inTime(
    write((store) => {
      store.openCursor().onsuccess = (event) => {
        const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (!cursor) return;
        if (!(Date.now() - (cursor.value as Spare).atMs < DAY_MS)) cursor.delete();
        cursor.continue();
      };
    }),
    false,
  );
