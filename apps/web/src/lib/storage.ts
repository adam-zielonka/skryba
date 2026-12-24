import { ATTACHMENT_KINDS, ATTACHMENT_STATES, type AttachmentKind, type AttachmentState, type StorageReport, type StorageShare } from "@skryba/core";

/** Wiersz zestawienia w ustawieniach: nazwa po polsku, liczba plików i ich rozmiar. */
export interface StorageLine extends StorageShare {
  key: string;
  label: string;
}

export interface StorageSummary {
  total: StorageShare;
  kinds: StorageLine[];
  states: StorageLine[];
}

const KIND_LABEL: Record<AttachmentKind, string> = { photo: "Zdjęcia", recording: "Nagrania", other: "Inne pliki" };

/** Stan mówi o zapisku, do którego plik należy; trzy ostatnie to pliki, których żaden zapisek nie trzyma. */
const STATE_LABEL: Record<AttachmentState, string> = {
  waiting: "Czeka w Zebranych",
  filed: "Odłożony do tekstu",
  discarded: "Odrzucony",
  text: "W treści tekstu",
  cover: "Okładka książki",
  loose: "Bez zapisku",
};

/** Rodzaje i stany, które stoją w zestawieniu także z zerem; pozostałe tylko wtedy, gdy mają pliki. */
const ALWAYS_KINDS: readonly AttachmentKind[] = ["photo", "recording"];
const ALWAYS_STATES: readonly AttachmentState[] = ["waiting", "filed", "discarded", "loose"];

const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

/**
 * Sprawozdanie serwera złożone w dwa zestawienia tych samych plików: według rodzaju i według tego, co się stało
 * z zapiskiem. Serwer bywa nowszy niż aplikacja w karcie, więc rodzaj albo stan, którego ta wersja nie zna,
 * nie znika z sumy: trafia do „innych plików” i do plików bez zapisku.
 */
export function summarizeStorage(report: StorageReport): StorageSummary {
  const kinds = new Map<AttachmentKind, StorageShare>();
  const states = new Map<AttachmentState, StorageShare>();
  const total: StorageShare = { files: 0, bytes: 0 };
  const add = <K>(map: Map<K, StorageShare>, key: K, files: number, bytes: number) => {
    const share = map.get(key) ?? { files: 0, bytes: 0 };
    share.files += files;
    share.bytes += bytes;
    map.set(key, share);
  };
  for (const share of Array.isArray(report.attachments) ? report.attachments : []) {
    const files = count(share?.files);
    const bytes = count(share?.bytes);
    add(kinds, ATTACHMENT_KINDS.includes(share?.kind) ? share.kind : "other", files, bytes);
    add(states, ATTACHMENT_STATES.includes(share?.state) ? share.state : "loose", files, bytes);
    total.files += files;
    total.bytes += bytes;
  }
  const lines = <K extends string>(order: readonly K[], map: Map<K, StorageShare>, always: readonly K[], label: Record<K, string>): StorageLine[] =>
    order
      .filter((key) => always.includes(key) || (map.get(key)?.files ?? 0) > 0)
      .map((key) => ({ key, label: label[key], files: map.get(key)?.files ?? 0, bytes: map.get(key)?.bytes ?? 0 }));
  return {
    total,
    kinds: lines(ATTACHMENT_KINDS, kinds, ALWAYS_KINDS, KIND_LABEL),
    states: lines(ATTACHMENT_STATES, states, ALWAYS_STATES, STATE_LABEL),
  };
}

/** Ile miejsca zajmuje aplikacja w tej przeglądarce i ile przeglądarka jej daje; `null`, gdy tego nie podaje. */
export async function deviceStorage(): Promise<{ usage: number; quota: number | null } | null> {
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (!estimate || typeof estimate.usage !== "number" || !Number.isFinite(estimate.usage)) return null;
    const quota = typeof estimate.quota === "number" && Number.isFinite(estimate.quota) && estimate.quota > 0 ? estimate.quota : null;
    return { usage: Math.max(0, estimate.usage), quota };
  } catch {
    return null;
  }
}
