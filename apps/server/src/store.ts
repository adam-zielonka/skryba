import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  type AnyDraftEvent,
  type BlobRef,
  type RevisionMeta,
  type StoredEvent,
  countWords,
  streamOf,
} from "@skryba/core";

/** O tyle przeskakuje numeracja zdarzeń po wymianie bazy: więcej, niż mógł pamiętać którykolwiek dziennik. */
const REPLACED_GAP = 1_000_000_000;

/**
 * Trwały dziennik zdarzeń w SQLite oraz załączniki (zdjęcia, nagrania) na dysku.
 * Dziennik jest tylko dopisywany; tabela `revisions` to indeks wersji utworów,
 * który da się w każdej chwili odbudować z dziennika.
 */
export class Store {
  readonly db: DatabaseSync;
  private readonly dataDir: string;
  private readonly blobDir: string;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.dataDir = dataDir;
    this.blobDir = path.join(dataDir, "blobs");
    fs.mkdirSync(this.blobDir, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path.join(dataDir, "skryba.sqlite"));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS events (
        seq     INTEGER PRIMARY KEY AUTOINCREMENT,
        id      TEXT NOT NULL UNIQUE,
        at      TEXT NOT NULL,
        device  TEXT NOT NULL,
        type    TEXT NOT NULL,
        stream  TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS events_stream ON events (stream, seq);
      CREATE TABLE IF NOT EXISTS revisions (
        revision_id TEXT PRIMARY KEY,
        work_id     TEXT NOT NULL,
        seq         INTEGER NOT NULL REFERENCES events (seq),
        at          TEXT NOT NULL,
        device      TEXT NOT NULL,
        origin      TEXT NOT NULL,
        note        TEXT,
        label       TEXT,
        words       INTEGER NOT NULL,
        chars       INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS revisions_work ON revisions (work_id, at, seq);
      CREATE TABLE IF NOT EXISTS blobs (
        sha  TEXT PRIMARY KEY,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        name TEXT NOT NULL,
        at   TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }

  /**
   * Numer, od którego liczy się dziennik po wymianie w całości (0, gdy nigdy jej nie było).
   * Urządzenie, które pamięta mniejszy numer, trzyma kopię innej biblioteki.
   */
  replacedAt(): number {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'replaced_at'").get() as { value: string } | undefined;
    return row ? Number(row.value) : 0;
  }

  /**
   * Do wywołania po wymianie albo odtworzeniu bazy: odtąd każde urządzenie z kopią
   * sprzed tej chwili zaczyna od świeżej migawki, zamiast dokładać nowe zdarzenia do starej.
   *
   * Numeracja przeskakuje daleko do przodu. Baza odtworzona ze starszej kopii ma mniej zdarzeń,
   * niż pamiętają urządzenia; gdyby liczyła dalej od swojego końca, po kilku nowych zmianach
   * dogoniłaby ich numer i przestałaby je odróżniać od urządzeń z aktualną kopią.
   *
   * Nowy numer nie może być mniejszy niż chwila wymiany liczona w milisekundach (`now`). Baza odtworzona
   * drugi raz z tej samej kopii zapasowej nie pamięta pierwszego odtworzenia: bez zegara dostałaby
   * ten sam numer co wtedy, a urządzenie zsynchronizowane między odtworzeniami wyglądałoby na aktualne.
   */
  markReplaced(now = Date.now()): number {
    const row = this.db.prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM events").get() as { seq: number };
    const resume = Math.max(row.seq, this.replacedAt(), now) + REPLACED_GAP;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("INSERT INTO meta (key, value) VALUES ('replaced_at', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(String(resume));
      // Następne zdarzenie dostanie numer o jeden większy od zapisanego tutaj.
      const bumped = this.db.prepare("UPDATE sqlite_sequence SET seq = ? WHERE name = 'events'").run(resume);
      if (Number(bumped.changes) === 0) this.db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('events', ?)").run(resume);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return resume;
  }

  close(): void {
    this.db.close();
  }

  has(id: string): boolean {
    return this.db.prepare("SELECT 1 FROM events WHERE id = ?").get(id) !== undefined;
  }

  /** Czy w historii któregokolwiek tekstu jest już wersja o tym identyfikatorze. */
  hasRevision(revisionId: string): boolean {
    return this.db.prepare("SELECT 1 FROM revisions WHERE revision_id = ?").get(revisionId) !== undefined;
  }

  /** Dopisuje zdarzenia w jednej transakcji i zwraca je z nadanymi numerami. */
  append(events: AnyDraftEvent[]): StoredEvent[] {
    if (events.length === 0) return [];
    const insert = this.db.prepare(
      "INSERT INTO events (id, at, device, type, stream, payload) VALUES (?, ?, ?, ?, ?, ?)",
    );
    const stored: StoredEvent[] = [];
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const event of events) {
        const result = insert.run(
          event.id,
          event.at,
          event.device,
          event.type,
          streamOf(event),
          JSON.stringify(event.payload),
        );
        const withSeq = { ...event, seq: Number(result.lastInsertRowid) } as StoredEvent;
        this.index(withSeq);
        stored.push(withSeq);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return stored;
  }

  private index(event: StoredEvent): void {
    if (event.type === "work.created" || event.type === "work.revised") {
      const p = event.payload;
      this.db
        .prepare(
          `INSERT OR REPLACE INTO revisions (revision_id, work_id, seq, at, device, origin, note, words, chars)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(p.revisionId, p.workId, event.seq, event.at, event.device, p.origin, p.note ?? null, countWords(p.text), p.text.length);
    } else if (event.type === "revision.labeled") {
      this.db
        .prepare("UPDATE revisions SET label = ? WHERE revision_id = ? AND work_id = ?")
        .run(event.payload.label, event.payload.revisionId, event.payload.workId);
    }
  }

  /** Zdarzenia o numerze większym niż `after`, w kolejności zapisu. */
  *after(after: number): Generator<StoredEvent> {
    const rows = this.db
      .prepare("SELECT seq, id, at, device, type, payload FROM events WHERE seq > ? ORDER BY seq")
      .iterate(after);
    for (const row of rows) yield toEvent(row as unknown as EventRow);
  }

  lastSeq(): number {
    const row = this.db.prepare("SELECT max(seq) AS seq FROM events").get() as { seq: number | null };
    return row.seq ?? 0;
  }

  /** Wersje utworu od najnowszej; kolejność według daty powstania tekstu. */
  revisions(workId: string): RevisionMeta[] {
    const rows = this.db
      .prepare(
        `SELECT revision_id, seq, at, device, origin, note, label, words, chars
         FROM revisions WHERE work_id = ? ORDER BY at DESC, seq DESC`,
      )
      .all(workId) as unknown as RevisionRow[];
    return rows.map((r) => ({
      id: r.revision_id,
      seq: r.seq,
      at: r.at,
      device: r.device,
      origin: r.origin as RevisionMeta["origin"],
      ...(r.note ? { note: r.note } : {}),
      ...(r.label ? { label: r.label } : {}),
      words: r.words,
      chars: r.chars,
    }));
  }

  revisionText(workId: string, revisionId: string): string | null {
    const row = this.db
      .prepare(
        `SELECT json_extract(e.payload, '$.text') AS text
         FROM revisions r JOIN events e ON e.seq = r.seq
         WHERE r.work_id = ? AND r.revision_id = ?`,
      )
      .get(workId, revisionId) as { text: string } | undefined;
    return row ? row.text : null;
  }

  putBlob(data: Buffer, mime: string, name: string): BlobRef {
    const sha = createHash("sha256").update(data).digest("hex");
    const file = this.blobPath(sha);
    if (!fs.existsSync(file)) {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, data, { mode: 0o600 });
      fs.renameSync(tmp, file);
    }
    this.db
      .prepare("INSERT OR IGNORE INTO blobs (sha, mime, size, name, at) VALUES (?, ?, ?, ?, ?)")
      .run(sha, mime, data.length, name, new Date().toISOString());
    return { sha, mime, size: data.length, name };
  }

  getBlob(sha: string): { ref: BlobRef; path: string } | null {
    if (!/^[0-9a-f]{64}$/.test(sha)) return null;
    const row = this.db.prepare("SELECT sha, mime, size, name FROM blobs WHERE sha = ?").get(sha) as
      | { sha: string; mime: string; size: number; name: string }
      | undefined;
    if (!row) return null;
    return { ref: { sha: row.sha, mime: row.mime, size: row.size, name: row.name }, path: this.blobPath(sha) };
  }

  private blobPath(sha: string): string {
    return path.join(this.blobDir, sha.slice(0, 2), sha);
  }

  /**
   * Rozmiar dziennika na dysku i liczba jego wpisów. Baza to trzy pliki: do samej bazy dochodzi plik zapisu
   * z wyprzedzeniem, który między porządkowaniami bywa duży. Liczby wpisów SQLite bierze z indeksów,
   * więc treści zdarzeń nikt przy tym nie czyta.
   */
  logUsage(): { bytes: number; events: number; revisions: number } {
    const file = path.join(this.dataDir, "skryba.sqlite");
    let bytes = 0;
    for (const suffix of ["", "-wal", "-shm"]) bytes += fs.statSync(file + suffix, { throwIfNoEntry: false })?.size ?? 0;
    const count = (table: "events" | "revisions") => Number((this.db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n);
    return { bytes, events: count("events"), revisions: count("revisions") };
  }

  /** Wszystkie załączniki, o których wie baza: tyle, ile trzeba, żeby policzyć zajmowane miejsce. */
  blobSizes(): { sha: string; mime: string; size: number }[] {
    return this.db.prepare("SELECT sha, mime, size FROM blobs").all() as unknown as { sha: string; mime: string; size: number }[];
  }

  /**
   * Katalog załączników w porównaniu z bazą: ilu plików z `known` w nim nie ma i ile leży w nim plików, o których
   * baza nie wie (zapis przerwany w połowie, plik po odtworzeniu starszej bazy). Czyta same nazwy, a rozmiar
   * sprawdza tylko plikom spoza bazy: przy tysiącach załączników to kilkaset odczytów katalogów, nie tysiące
   * pytań o każdy plik z osobna.
   */
  blobFiles(known: ReadonlySet<string>): { missing: number; stray: { files: number; bytes: number } } {
    const stray = { files: 0, bytes: 0 };
    let found = 0;
    const strayAt = (file: string) => {
      stray.files++;
      stray.bytes += fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
    };
    for (const entry of readDir(this.blobDir)) {
      const dir = path.join(this.blobDir, entry.name);
      if (!entry.isDirectory()) {
        strayAt(dir);
        continue;
      }
      for (const file of readDir(dir)) {
        if (file.isFile() && file.name.startsWith(entry.name) && known.has(file.name)) found++;
        else if (!file.isDirectory()) strayAt(path.join(dir, file.name));
      }
    }
    return { missing: Math.max(0, known.size - found), stray };
  }

  /** Wolne i całe miejsce na dysku, na którym leżą dane; `null`, gdy system tego nie podaje. */
  diskSpace(): { free: number; total: number } | null {
    try {
      const stat = fs.statfsSync(this.dataDir);
      const total = stat.blocks * stat.bsize;
      return total > 0 ? { free: stat.bavail * stat.bsize, total } : null;
    } catch {
      return null;
    }
  }
}

function readDir(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

interface EventRow {
  seq: number;
  id: string;
  at: string;
  device: string;
  type: string;
  payload: string;
}

interface RevisionRow {
  revision_id: string;
  seq: number;
  at: string;
  device: string;
  origin: string;
  note: string | null;
  label: string | null;
  words: number;
  chars: number;
}

function toEvent(row: EventRow): StoredEvent {
  return {
    seq: row.seq,
    id: row.id,
    at: row.at,
    device: row.device,
    type: row.type,
    payload: JSON.parse(row.payload),
  } as StoredEvent;
}
