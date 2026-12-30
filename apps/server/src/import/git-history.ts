import { createHash } from "node:crypto";
import { type AnyDraftEvent, type Library, isClockTime } from "@skryba/core";
import { type Unit, fileUnit, keyOf, normalizeText, sectionUnits } from "./markdown.ts";

/**
 * Buduje historię utworów z historii repozytorium Git z plikami Markdown.
 *
 * Utwory rozpoznawane są po tytule, a nie po ścieżce pliku. Dzięki temu
 * historia przetrwa przenoszenie plików, łączenie kilku plików w jeden
 * i scalanie osobnych repozytoriów — typowe losy wieloletniego archiwum.
 */

export interface Change {
  /** Chwila zatwierdzenia zmiany (ISO 8601, UTC). */
  at: string;
  /**
   * Ta sama chwila tak, jak zapisał ją autor zmiany, ze swoim przesunięciem czasu (`2015-07-19T19:00:00+02:00`).
   * Dzień i godzina tekstu biorą się stąd, nie z czasu uniwersalnego: zmiana zatwierdzona kwadrans po
   * północy należy do nowego dnia, choć w czasie uniwersalnym jest jeszcze poprzedni.
   */
  local?: string;
  subject: string;
  path: string;
  content: string;
}

export interface HeadFile {
  /** Ścieżka względem katalogu z tekstami. */
  path: string;
  content: string;
}

export interface GitImportOptions {
  /** Identyfikator źródła; wchodzi do identyfikatorów, żeby ponowny import niczego nie dublował. */
  sourceId: string;
  /** Ścieżki (lub ich początki), których nagłówki `##` są osobnymi utworami. */
  split: string[];
  /** Półka dla plików leżących bezpośrednio w katalogu z tekstami. */
  rootShelf: string;
  /** Chwila ostatniego zatwierdzenia w repozytorium. */
  headAt: string;
  /** Ta sama chwila z przesunięciem czasu autora (jak `Change.local`). */
  headLocal?: string;
  /** Zbiory, które są książkami: rozdziały dostają kolejność z repozytorium. */
  books?: string[];
  /** Zbiory, które mają już ustalony rodzaj — import go nie zmienia. */
  knownShelves?: ReadonlySet<string>;
  /**
   * Biblioteka, do której idzie import. Tekst, który już w niej jest bez godziny (import sprzed czytania
   * godzin), dostaje ją osobnym zdarzeniem, razem z poprawionym dniem.
   */
  library?: Library;
  /** Chwila importu: data zdarzeń, które uzupełniają godzinę. */
  now?: string;
}

interface HeadUnit extends Unit {
  path: string;
  shelf: string;
  /** Tekst sprzed pierwszego nagłówka `##` w pliku dzielonym na sekcje. */
  preamble: boolean;
  versions: { at: string; local?: string; note: string; text: string }[];
}

export interface GitImportPlan {
  events: AnyDraftEvent[];
  works: number;
  revisions: number;
  /** Tytuły z dawnych wersji, których nie ma już w repozytorium (zmienione lub usunięte). */
  orphanKeys: number;
  /** Teksty już obecne w bibliotece, które dostają godzinę (i poprawiony dzień) z repozytorium. */
  timed: number;
}

const DEVICE = "import";

function hash(...parts: string[]): string {
  return createHash("sha1").update(parts.join("\n")).digest("hex").slice(0, 24);
}

/** Dzień i godzina zmiany na zegarze jej autora; bez zapisu z przesunięciem zostaje dzień w czasie uniwersalnym. */
function clockOf(version: { at: string; local?: string }): { date: string; time?: string } {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(version.local ?? "");
  if (!match) return { date: version.at.slice(0, 10) };
  return { date: match[1] ?? "", ...(isClockTime(match[2]) ? { time: match[2] } : {}) };
}

/**
 * Godzina wpisu z datą w nagłówku: pierwszy wiersz treści, gdy jest samą godziną („05:40”). Wpis dziennika
 * snów trafił do repozytorium długo po tym, jak powstał, więc chwila zatwierdzenia nic o nim nie mówi.
 */
function leadingTime(text: string): string | undefined {
  const match = /^[*_]{0,2}(\d{1,2}):(\d{2})[*_]{0,2}[ \t]*(?:\n|$)/.exec(text);
  if (!match) return undefined;
  const time = `${(match[1] ?? "").padStart(2, "0")}:${match[2]}`;
  return isClockTime(time) ? time : undefined;
}

function nameKey(path: string): string {
  return keyOf((path.split("/").pop() ?? path).replace(/\.md$/i, ""), null);
}

function isSplit(path: string, split: string[]): boolean {
  return split.some((rule) => path === rule || path.startsWith(rule.endsWith("/") ? rule : `${rule}/`));
}

function headUnits(files: HeadFile[], options: GitImportOptions): HeadUnit[] {
  const units: HeadUnit[] = [];
  for (const file of files) {
    const dir = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : "";
    const whole = fileUnit(file.path, file.content);
    if (isSplit(file.path, options.split)) {
      const shelf = dir || whole.title;
      const { preamble, sections } = sectionUnits(file.content);
      if (sections.length === 0) {
        units.push({ ...whole, path: file.path, shelf, preamble: false, versions: [] });
      } else if (preamble) {
        units.push({ ...whole, text: preamble, path: file.path, shelf, preamble: true, versions: [] });
      }
      for (const section of sections) units.push({ ...section, path: file.path, shelf, preamble: false, versions: [] });
    } else {
      units.push({ ...whole, path: file.path, shelf: dir || options.rootShelf, preamble: false, versions: [] });
    }
  }
  return units;
}

export function planGitImport(files: HeadFile[], changes: Change[], options: GitImportOptions): GitImportPlan {
  const units = headUnits(files, options);
  const byKey = new Map<string, HeadUnit[]>();
  for (const unit of units) {
    const list = byKey.get(unit.key);
    if (list) list.push(unit);
    else byKey.set(unit.key, [unit]);
  }

  // Tytuł w pliku mógł się z czasem zmienić; wtedy dawną wersję poznajemy po nazwie pliku.
  const byName = new Map<string, HeadUnit[]>();
  for (const unit of units) {
    if (unit.kind !== "file" || unit.preamble) continue;
    const name = nameKey(unit.path);
    byName.set(name, [...(byName.get(name) ?? []), unit]);
  }

  const find = (candidate: Unit, path: string): HeadUnit | null => {
    const all = byKey.get(candidate.key) ?? [];
    if (all.length === 0 && candidate.kind === "file") {
      const named = byName.get(nameKey(path)) ?? [];
      return named.length === 1 ? (named[0] ?? null) : null;
    }
    // Sekcja z dawnej wersji może być tylko historią dzisiejszej sekcji. Cały dawny plik
    // może być historią dzisiejszego pliku albo sekcji (rozdziały scalone w jeden plik).
    const sameKind = all.filter((u) => u.kind === candidate.kind);
    const pool = sameKind.length > 0 ? sameKind : candidate.kind === "file" ? all : [];
    if (pool.length <= 1) return pool[0] ?? null;
    const sameDate = pool.filter((u) => u.date === candidate.date);
    return sameDate.length === 1 ? (sameDate[0] ?? null) : null;
  };

  const orphans = new Set<string>();
  const ordered = [...changes].sort((a, b) => a.at.localeCompare(b.at));
  for (const change of ordered) {
    const candidates = [fileUnit(change.path, change.content), ...sectionUnits(change.content).sections];
    for (const candidate of candidates) {
      if (!candidate.key) continue;
      const unit = find(candidate, change.path);
      if (!unit) {
        if (candidate.kind === "section") orphans.add(candidate.key);
        continue;
      }
      // Dawna wersja całego pliku nie jest wersją samego wstępu pliku dzielonego na sekcje.
      if (unit.preamble) continue;
      const last = unit.versions[unit.versions.length - 1];
      if (!candidate.text || last?.text === candidate.text) continue;
      unit.versions.push({ at: change.at, local: change.local, note: change.subject, text: candidate.text });
    }
  }

  const events: AnyDraftEvent[] = [];
  const late: AnyDraftEvent[] = [];
  let revisions = 0;
  const shelves = new Map<string, { works: string[]; dated: boolean }>();
  const repeats = new Map<string, number>();
  for (const unit of units) {
    const current = normalizeText(unit.text);
    const last = unit.versions[unit.versions.length - 1];
    if (!last || last.text !== current) {
      const after = last !== undefined && last.at > options.headAt;
      unit.versions.push({ at: after ? last.at : options.headAt, local: after ? last.local : options.headLocal, note: "Stan z repozytorium", text: current });
    }
    const collides = (byKey.get(unit.key)?.length ?? 0) > 1;
    const identity = [options.sourceId, unit.kind, unit.key, collides ? `${unit.date ?? unit.written ?? ""}|${unit.path}` : ""];
    // Dwie sekcje jednego pliku pod tym samym nagłówkiem: druga i następne dostają numer. Bez niego
    // miałyby identyfikator pierwszej i biblioteka przyjęłaby tylko ją. Pierwsza zostaje bez numeru,
    // więc teksty zaimportowane wcześniej zachowują swoje identyfikatory.
    const repeat = (repeats.get(identity.join("\n")) ?? 0) + 1;
    repeats.set(identity.join("\n"), repeat);
    const workId = `g-${hash(...identity, ...(repeat > 1 ? [`#${repeat}`] : []))}`;
    const shelf = shelves.get(unit.shelf) ?? { works: [], dated: true };
    shelf.works.push(workId);
    // Data w nagłówku sekcji (np. data snu) odróżnia dziennik od zwykłego zbioru tekstów.
    if (unit.date === null || unit.date === undefined) shelf.dated = false;
    shelves.set(unit.shelf, shelf);
    // Tekst bez daty w nagłówku ma dzień i godzinę pierwszej zmiany; wpis z datą w nagłówku godzinę
    // z własnego pierwszego wiersza.
    const first = unit.versions[0];
    const clock = first ? clockOf(first) : { date: options.headAt.slice(0, 10) };
    const date = unit.date ?? clock.date;
    const time = unit.date ? leadingTime(current) : clock.time;
    const held = options.library?.works[workId];
    if (held && !held.trashed && !held.time && time && first) {
      // Dzień, który dawał import sprzed tej poprawki. Tekst, któremu autor zmienił datę, zostaje nietknięty:
      // godzina zmiany z repozytorium nie mówi nic o innym dniu.
      const was = unit.date ?? first.at.slice(0, 10);
      if (held.date === date || held.date === was) {
        late.push({
          id: `i-${hash("time", workId, date, time)}`,
          at: options.now ?? options.headAt,
          device: DEVICE,
          type: "work.updated",
          payload: { workId, time, ...(held.date !== date ? { date } : {}) },
        });
      }
    }
    let previous: string | null = null;
    unit.versions.forEach((version, index) => {
      const revisionId = `r-${hash(workId, String(index), version.at, version.text)}`;
      const id = `i-${hash(workId, revisionId)}`;
      if (index === 0) {
        events.push({
          id,
          at: version.at,
          device: DEVICE,
          type: "work.created",
          payload: {
            workId,
            revisionId,
            title: unit.title,
            shelf: unit.shelf,
            date,
            text: version.text,
            origin: "import",
            note: version.note,
            source: `git: ${unit.path}`,
            ...(time ? { time } : {}),
          },
        });
      } else {
        events.push({
          id,
          at: version.at,
          device: DEVICE,
          type: "work.revised",
          payload: { workId, revisionId, baseRevisionId: previous, text: version.text, origin: "import", note: version.note },
        });
      }
      previous = revisionId;
      revisions++;
    });
  }
  // Kolejność chronologiczna w całym dzienniku; sortowanie jest stabilne,
  // więc wersje jednego utworu zachowują swoją kolejność.
  events.sort((a, b) => a.at.localeCompare(b.at));
  // Rodzaje zbiorów na końcu dziennika: książka (z kolejnością rozdziałów), dziennik albo teczka.
  const last = events[events.length - 1]?.at ?? options.headAt;
  for (const [name, shelf] of shelves) {
    if (options.knownShelves?.has(name)) continue;
    const book = options.books?.includes(name) ?? false;
    events.push({
      id: `i-${hash(options.sourceId, "shelf", name)}`,
      at: last,
      device: DEVICE,
      type: "shelf.set",
      payload: book ? { shelf: name, kind: "book", outline: shelf.works.map((work) => ({ work })) } : { shelf: name, kind: shelf.dated && shelf.works.length > 1 ? "journal" : "collection" },
    });
  }
  // Uzupełnienia na samym końcu: dotyczą tekstów, które biblioteka już ma.
  events.push(...late);
  return { events, works: units.length, revisions, orphanKeys: orphans.size, timed: late.length };
}
