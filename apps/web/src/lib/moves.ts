import { type Library, MAX_TEXT, type ShelfKind, type Work, byEntryTime, cutText, entryOf, joinText, leadingHeading, manuscript, newId, outlineAfter, splitText } from "@skryba/core";
import type { RefObject } from "react";
import type { EditorHandle } from "../components/Editor.tsx";
import { sync } from "../sync.ts";
import { act } from "./actions.ts";
import { pluralForm } from "./history.ts";
import { ROLE_LABEL, formatNumber } from "./meta.ts";
import { go } from "./router.ts";

/**
 * Przenoszenie treści między tekstami z otwartego edytora: podział w miejscu kursora, wycięcie
 * zaznaczenia do osobnego tekstu i dołączenie innego tekstu. Same napisy liczy `packages/core/src/moves.ts`;
 * tutaj jest to, od czego zależy, czy coś może zginąć: kolejność zdarzeń.
 *
 * Zasada jest jedna dla wszystkich trzech działań. Najpierw powstaje miejsce, do którego treść trafia,
 * a dopiero potem znika ona z miejsca, w którym była. Każde zdarzenie idzie do kolejki urządzenia osobno
 * i osobno na serwer, więc między nimi aplikacja może zostać zamknięta, połączenie może paść, a serwer
 * może jednego z nich nie przyjąć. Przy tej kolejności najgorsze, co się wtedy stanie, to ten sam
 * fragment w dwóch tekstach. W odwrotnej byłby w żadnym.
 *
 * Wersje, które tu powstają, mają pochodzenie `move`: statystyki nie liczą ich jako pisania.
 */

/** To, czego przenoszenie potrzebuje od otwartego edytora (`WorkView`). */
export interface MoveSession {
  workId: string;
  editor: RefObject<EditorHandle | null>;
  /** Treść, która jest teraz w edytorze, także niezapisana. */
  text(): string;
  /**
   * Zapisuje tytuł z pola i treść z edytora zwykłą wersją, żeby to, co autor napisał przed chwilą, liczyło
   * się jako pisanie i było w historii w całości. Treść, której zapisać się nie da (za długa albo raz już
   * odrzucona przez serwer), zostaje w edytorze i to nie jest przeszkoda: podział jest właśnie dla niej.
   * Fałsz znaczy, że zapis odmówił z innego powodu, o którym autor dostał już komunikat.
   */
  settle(): boolean;
  /**
   * Stawia w edytorze treść po przeniesieniu i zapisuje ją wersją o pochodzeniu `move` z opisem `note`.
   * Fałsz: treść jest w edytorze, ale się nie zapisała (nadal za długa albo odmowa, o której mówi komunikat).
   */
  rewrite(text: string, note: string): boolean;
  /** Powód, dla którego teraz nie wolno ruszać treści (czeka nowsza wersja z innego urządzenia). */
  blocked: string | null;
}

const chars = (count: number) => `${formatNumber(count)} ${pluralForm(count, "znak", "znaki", "znaków")}`;
const LIMIT = `Jeden tekst mieści najwyżej ${chars(MAX_TEXT)}.`;

/** Tytuł w cudzysłowie, skrócony tak, żeby opis wersji i komunikat dały się przeczytać. */
function quoted(title: string): string {
  const name = title.trim();
  return name.length > 80 ? `„${name.slice(0, 80).trimEnd()}…”` : `„${name}”`;
}

/** „tekstu „Tytuł”” albo „tekstu bez tytułu”: tekst nazwany w opisie wersji. */
const named = (title: string) => (title.trim() ? `tekstu ${quoted(title)}` : "tekstu bez tytułu");

function refuse(reason: string): false {
  sync().notify(reason);
  return false;
}

const open = (workId: string) => ({ label: "Otwórz", run: () => go({ name: "work", workId }) });

export interface SplitPlan {
  /** Zostaje w tym tekście. */
  head: string;
  /** Odchodzi do nowego tekstu. */
  tail: string;
  /** Nagłówek, od którego zaczyna się druga część: propozycja tytułu i treść bez niego. */
  heading: { title: string; rest: string } | null;
  /** Dlaczego w tym miejscu nie da się podzielić. */
  refusal: string | null;
}

/**
 * Co wyjdzie z podziału w tym miejscu. Druga część musi się zmieścić w jednym tekście, bo inaczej nie
 * byłoby jej gdzie zapisać. Pierwsza nie musi: za długi tekst dzieli się od końca, kawałek po kawałku,
 * i każdy odcięty kawałek jest już zapisany, choć to, co zostało, wciąż czeka na następny podział.
 */
export function planSplit(text: string, at: number): SplitPlan {
  const { head, tail } = splitText(text, at);
  const refusal = !tail.trim()
    ? "Za kursorem nie ma już tekstu, więc nie ma czego przenieść. Ustaw kursor tam, gdzie ma się zaczynać nowy tekst."
    : !head.trim()
      ? "Przed kursorem nie ma tekstu: przeniosłaby się cała treść. Ustaw kursor tam, gdzie ma się zaczynać nowy tekst."
      : tail.length > MAX_TEXT
        ? `Część za kursorem ma ${chars(tail.length)}. ${LIMIT} Ustaw kursor bliżej końca i podziel jeszcze raz.`
        : null;
  return { head, tail, heading: leadingHeading(tail), refusal };
}

/** Nagłówek, który stał się tytułem, nie powtarza się w treści. Przy innym tytule zostaje: inaczej by zginął. */
function bodyOf(text: string, heading: SplitPlan["heading"], title: string): string {
  return heading && heading.title === title && heading.rest.trim() ? heading.rest : text;
}

/**
 * Dzieli otwarty tekst w miejscu kursora. Prawda znaczy, że nowy tekst powstał; fałsz — że nic się nie
 * zmieniło, a autor dostał komunikat z powodem.
 */
export function splitWork(session: MoveSession, title: string): boolean {
  if (session.blocked) return refuse(session.blocked);
  if (!session.settle()) return false;
  const work = entryOf(sync().getState().library.works, session.workId);
  const handle = session.editor.current;
  if (!work || !handle) return false;
  const plan = planSplit(session.text(), handle.range().from);
  if (plan.refusal) return refuse(plan.refusal);
  const name = title.trim();
  const workId = newId();
  // 1. Najpierw nowy tekst z dalszym ciągiem. Dopóki nie powstał, ten tekst zostaje nietknięty. Nowy
  //    dziedziczy to, co mówi, gdzie leży i kiedy powstał: zbiór, zakładkę teczki, datę, godzinę, miejsce,
  //    etap i miejsce w książce. Wpis dziennika z tą samą datą i godziną stoi za pierwszą częścią, bo powstał później.
  const created = act("work.created", {
    workId,
    revisionId: newId(),
    title: name,
    shelf: work.shelf,
    date: work.date,
    text: bodyOf(plan.tail, plan.heading, name),
    origin: "move",
    note: `Wydzielono z ${named(work.title)}`,
    ...(work.status ? { status: work.status } : {}),
    ...(work.role ? { role: work.role } : {}),
    ...(work.time ? { time: work.time } : {}),
    ...(work.place ? { place: work.place } : {}),
    ...(work.tab ? { tab: work.tab } : {}),
  });
  if (!created) return false;
  if (work.tags.length > 0) act("work.updated", { workId, tags: work.tags });
  // 2. Rozdział książki staje w konspekcie tuż za tym. Gdyby ta zmiana przepadła, rozdział jest na końcu rękopisu.
  const outline = outlineAfter(sync().getState().library, work.shelf, work.id, workId);
  if (outline) act("shelf.set", { shelf: work.shelf, outline });
  // 3. Na końcu ten tekst traci to, co odeszło. Gdyby ta zmiana przepadła albo serwer jej nie przyjął,
  //    dalszy ciąg byłby w obu tekstach: do skreślenia, nie do odtwarzania.
  const saved = session.rewrite(plan.head, `Dalszy ciąg przeniesiono do ${named(name)}`);
  const where = name ? `osobnym tekstem: ${quoted(name)}` : "osobnym tekstem bez tytułu";
  if (saved) sync().notify({ text: `Dalszy ciąg jest teraz ${where}.`, action: open(workId) });
  // Bez „Otwórz”: wyjście z tekstu, który się nie zapisuje, zabrałoby to, co w nim zostało.
  else if (plan.head.length > MAX_TEXT) sync().notify({ text: `Dalszy ciąg jest zapisany ${where}. To, co zostało tutaj, nadal jest za długie: podziel je jeszcze raz.`, sticky: true });
  return true;
}

export interface CutPlan {
  /** Tekst bez fragmentu. */
  rest: string;
  /** Fragment, który staje się osobnym tekstem. */
  piece: string;
  heading: { title: string; rest: string } | null;
  refusal: string | null;
}

/** Co wyjdzie z wycięcia zaznaczenia. `book` zmienia tylko radę dla autora, który zaznaczył cały tekst. */
export function planCut(text: string, from: number, to: number, book: boolean): CutPlan {
  const { rest, piece } = cutText(text, from, to);
  const refusal = !piece.trim()
    ? "Nic nie jest zaznaczone. Zaznacz fragment, który ma stać się osobnym tekstem."
    : !rest.trim()
      ? book
        ? "Zaznaczenie obejmuje cały tekst. Cały tekst odłożysz, zmieniając „Miejsce w książce” w szczegółach tekstu."
        : "Zaznaczenie obejmuje cały tekst: po wycięciu nic by w nim nie zostało."
      : piece.length > MAX_TEXT
        ? `Zaznaczony fragment ma ${chars(piece.length)}. ${LIMIT} Zaznacz mniej i wytnij w kilku częściach.`
        : null;
  return { rest, piece, heading: leadingHeading(piece), refusal };
}

/**
 * Wycina zaznaczenie z otwartego tekstu do nowego: w książce do Odłożonych, gdzie indziej do tego samego
 * zbioru. Kolejność i jej powód są te same co w `splitWork`.
 */
export function cutWork(session: MoveSession, title: string, book: boolean): boolean {
  if (session.blocked) return refuse(session.blocked);
  if (!session.settle()) return false;
  const work = entryOf(sync().getState().library.works, session.workId);
  const handle = session.editor.current;
  if (!work || !handle) return false;
  const range = handle.range();
  const plan = planCut(session.text(), range.from, range.to, book);
  if (plan.refusal) return refuse(plan.refusal);
  const name = title.trim();
  const workId = newId();
  // 1. Najpierw nowy tekst z fragmentem. Wpis dziennika zostaje przy dacie tekstu, z którego wyszedł:
  //    bez daty nie miałby w dzienniku miejsca.
  const created = act("work.created", {
    workId,
    revisionId: newId(),
    title: name,
    shelf: work.shelf,
    date: work.date,
    text: bodyOf(plan.piece, plan.heading, name),
    origin: "move",
    note: `Wycięto z ${named(work.title)}`,
    ...(book ? { role: "cut" as const } : {}),
    ...(work.time ? { time: work.time } : {}),
    ...(work.place ? { place: work.place } : {}),
    ...(work.tab ? { tab: work.tab } : {}),
  });
  if (!created) return false;
  // 2. Potem fragment znika z tego tekstu. Gdyby ta zmiana przepadła, byłby w obu.
  const saved = session.rewrite(plan.rest, `Wycięto fragment do ${named(name)}`);
  const where = book ? (name ? `w Odłożonych jako ${quoted(name)}` : "w Odłożonych") : name ? `osobnym tekstem: ${quoted(name)}` : "osobnym tekstem bez tytułu";
  if (saved) sync().notify({ text: `Fragment jest teraz ${where}.`, action: open(workId) });
  else if (plan.rest.length > MAX_TEXT) sync().notify({ text: `Fragment jest zapisany ${where}. To, co zostało tutaj, nadal jest za długie: podziel je albo wytnij jeszcze jeden fragment.`, sticky: true });
  return true;
}

export interface JoinGroup {
  /** Nagłówek grupy na liście; `null`, gdy lista jest jedna. */
  label: string | null;
  works: Work[];
}

/**
 * Teksty, które da się dołączyć do otwartego: reszta jego zbioru, poza koszem i z treścią. Kolejność jest
 * taka, w jakiej autor ich szuka: w książce jak w jej widoku (rękopis według konspektu, notatki, odłożone),
 * w dzienniku najpierw wpisy z tego samego dnia, potem od najnowszego, w teczce od ostatnio zmienianych.
 */
export function joinCandidates(library: Library, work: Work, kind: ShelfKind): JoinGroup[] {
  const groups: JoinGroup[] = [];
  if (kind === "book") {
    const book = manuscript(library, work.shelf);
    groups.push({ label: ROLE_LABEL.manuscript, works: book.chapters }, { label: ROLE_LABEL.note, works: book.notes }, { label: ROLE_LABEL.cut, works: book.cut });
  } else {
    const rest = Object.values(library.works).filter((other) => other.shelf === work.shelf);
    const newest = (a: Work, b: Work) => ((a.date === null) !== (b.date === null) ? (a.date === null ? 1 : -1) : byEntryTime(b, a));
    if (kind === "journal" && work.date) {
      groups.push({ label: "Ten sam dzień", works: rest.filter((other) => other.date === work.date).sort(byEntryTime) }, { label: "Pozostałe wpisy", works: rest.filter((other) => other.date !== work.date).sort(newest) });
    } else if (kind === "journal") groups.push({ label: null, works: rest.sort(newest) });
    else groups.push({ label: null, works: rest.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)) });
  }
  const usable = (other: Work) => other.id !== work.id && !other.trashed && other.text.trim() !== "";
  return groups.map((group) => ({ ...group, works: group.works.filter(usable) })).filter((group) => group.works.length > 0);
}

export interface JoinPlan {
  text: string;
  /** Miejsce, od którego zaczyna się dołączona treść. */
  at: number;
  refusal: string | null;
}

/** Co wyjdzie z dołączenia tekstu `other` na końcu treści. */
export function planJoin(text: string, other: Pick<Work, "title" | "text" | "conflict">, keepTitle: boolean): JoinPlan {
  const joined = joinText(text, other.text, keepTitle ? other.title : undefined);
  // Druga wersja takiego tekstu jest tylko w jego historii: w koszu nikt by już o nią nie zapytał.
  const refusal = other.conflict
    ? `${other.title.trim() ? `Tekst ${quoted(other.title)}` : "Ten tekst"} zapisano równolegle na dwóch urządzeniach. Otwórz go i wybierz wersję, która zostaje; potem da się go dołączyć.`
    : joined.text.length > MAX_TEXT
      ? `Razem te teksty miałyby ${chars(joined.text.length)}. ${LIMIT} Dołącz krótszy tekst albo najpierw podziel ten.`
      : null;
  return { ...joined, refusal };
}

/**
 * Dołącza inny tekst na końcu otwartego i wyrzuca tamten do kosza, z całą jego historią. Tu treść
 * przybywa, więc kolejność jest odwrotna niż przy podziale, a zasada ta sama: najpierw ten tekst zapisuje
 * dołączoną treść, dopiero potem tamten idzie do kosza. Gdyby druga zmiana przepadła, tamten tekst
 * zostałby na swoim miejscu obok dołączonej kopii.
 */
export function joinWork(session: MoveSession, otherId: string, keepTitle: boolean): boolean {
  if (session.blocked) return refuse(session.blocked);
  if (!session.settle()) return false;
  const works = sync().getState().library.works;
  const work = entryOf(works, session.workId);
  const other = entryOf(works, otherId);
  if (!work || !other || other.trashed || other.shelf !== work.shelf || otherId === session.workId) return refuse("Tego tekstu nie ma już w zbiorze.");
  const plan = planJoin(session.text(), other, keepTitle);
  if (plan.refusal) return refuse(plan.refusal);
  // 1. Najpierw ten tekst zapisuje dołączoną treść. Bez tej wersji tamten tekst zostaje na miejscu:
  //    powód odmowy pokazał już zapis.
  if (!session.rewrite(plan.text, `Dołączono ${other.title.trim() ? `tekst ${quoted(other.title)}` : "tekst bez tytułu"}`)) return false;
  session.editor.current?.reveal(plan.at, plan.at);
  // Etykiety opisują treść, więc idą za nią: po tamtych etykietach autor znajdzie teraz ten tekst.
  const tags = [...work.tags, ...other.tags.filter((tag) => !work.tags.includes(tag))].slice(0, 500);
  if (tags.length > work.tags.length) act("work.updated", { workId: work.id, tags });
  // 2. Potem tamten tekst idzie do kosza, z całą historią. Gdyby ta zmiana przepadła, zostałby obok kopii.
  if (!act("work.trashed", { workId: otherId })) return true;
  sync().notify(`Dołączono ${other.title.trim() ? quoted(other.title) : "tekst bez tytułu"}. Tamten tekst jest w koszu: przywrócisz go w Ustawieniach.`);
  return true;
}
