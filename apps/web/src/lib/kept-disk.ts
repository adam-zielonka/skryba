/**
 * Miejsce na urządzeniu dla zachowanej historii wersji: osobna baza IndexedDB, obok tej, w której leżą
 * kopia biblioteki i kolejka niewysłanych zmian. Osobna, żeby nic stąd nie mogło tamtych dotknąć:
 * kolejka przegląda swoje klucze przy każdym starcie, a to, co tu leży, da się w każdej chwili skasować
 * i pobrać z serwera od nowa.
 */
export interface KeptDisk {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  del(keys: string[]): Promise<void>;
  keys(): Promise<string[]>;
  clear(): Promise<void>;
}

const DATABASE = "skryba-historia";
const STORE = "wersje";

/** Baza historii wersji w przeglądarce; `null` tam, gdzie IndexedDB nie ma wcale. */
export function openDisk(): KeptDisk | null {
  return openDatabase(DATABASE, STORE);
}

/**
 * Osobna baza IndexedDB o podanej nazwie, z jednym magazynem. Tak samo trzymają swoje rzeczy wyniki
 * sprawdzania rozdziałów (`lib/results.ts`): każda pamięć podręczna ma własną bazę, żeby skasowanie jednej
 * nie ruszało drugiej ani kolejki zmian.
 */
export function openDatabase(dbName: string, storeName: string): KeptDisk | null {
  if (typeof indexedDB === "undefined") return null;
  let opening: Promise<IDBDatabase> | null = null;
  const database = (): Promise<IDBDatabase> => {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName);
      };
      request.onsuccess = () => {
        const db = request.result;
        // Baza zamknięta przez przeglądarkę (albo ustępująca innej karcie) otwiera się przy następnym pytaniu od nowa.
        const reopen = () => {
          opening = null;
        };
        db.onclose = reopen;
        db.onversionchange = () => {
          db.close();
          reopen();
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error ?? new Error("IndexedDB nie otworzyła bazy."));
      request.onblocked = () => reject(new Error("IndexedDB jest zajęta przez inną kartę."));
    }).catch((error: unknown) => {
      opening = null;
      throw error;
    });
    return opening;
  };
  /** Jedno działanie w jednej transakcji. Zapis kończy się dopiero z całą transakcją: wtedy dane naprawdę leżą na dysku. */
  const run = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | undefined): Promise<T | undefined> => {
    const db = await database();
    return new Promise<T | undefined>((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const request = work(transaction.objectStore(storeName));
      transaction.oncomplete = () => resolve(request?.result);
      // Pełny dysk przychodzi jako przerwana transakcja, nie jako błąd pojedynczego zapisu.
      transaction.onabort = () => reject(transaction.error ?? request?.error ?? new Error("Przeglądarka przerwała zapis."));
      transaction.onerror = () => reject(transaction.error ?? request?.error ?? new Error("Przeglądarka odmówiła zapisu."));
    });
  };
  return {
    get: (key) => run("readonly", (store) => store.get(key)),
    set: async (key, value) => void (await run("readwrite", (store) => store.put(value, key))),
    del: async (keys) => {
      if (keys.length === 0) return;
      await run("readwrite", (store) => {
        for (const key of keys) store.delete(key);
        return undefined;
      });
    },
    keys: async () => ((await run("readonly", (store) => store.getAllKeys())) ?? []).filter((key): key is string => typeof key === "string"),
    clear: async () => void (await run("readwrite", (store) => store.clear())),
  };
}

/** To samo w pamięci karty: dla wersji pokazowej i dla przeglądarki, która dysku nie daje. Znika z kartą. */
export function memoryDisk(): KeptDisk {
  const data = new Map<string, unknown>();
  return {
    get: async (key) => data.get(key),
    set: async (key, value) => void data.set(key, value),
    del: async (keys) => {
      for (const key of keys) data.delete(key);
    },
    keys: async () => [...data.keys()],
    clear: async () => data.clear(),
  };
}
