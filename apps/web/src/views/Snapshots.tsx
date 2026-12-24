import { Aperture, ArrowLeft, FileDown, GitCompareArrows, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { type BookSnapshot, type Library, type RemovedWhere, type ShelfView, type SnapshotChanges, type Work, manuscript, parseBlocks, snapshotChanges, snapshotChapters, snapshotsOf } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useNarrow } from "@/hooks/use-media";
import { Blocks } from "../components/Blocks.tsx";
import { RevisionDiff, useRevisions } from "../components/HistoryPanel.tsx";
import { Crumb, Overlay, OverlayHeader } from "../components/Overlay.tsx";
import { ErrorNote, Hint, Modal, Spinner } from "../components/ui.tsx";
import { act } from "../lib/actions.ts";
import { useHold } from "../lib/busy.ts";
import { formatDay, formatTime, plural, pluralForm } from "../lib/history.ts";
import { formatNumber } from "../lib/meta.ts";
import { type ChapterText, changesSummary, removeSnapshot, takeSnapshot, useSnapshotTexts, wordsDelta } from "../lib/snapshots.ts";
import { sync, useSync } from "../sync.ts";
import { CompileDialog } from "./Compile.tsx";

const chaptersAndWords = (chapters: number, words: number) => `${plural(chapters, "rozdział", "rozdziały", "rozdziałów")} · ${formatNumber(words)} ${pluralForm(words, "słowo", "słowa", "słów")}`;
const when = (at: string) => `${formatDay(at)}, ${formatTime(at)}`;
const titled = (title: string) => title || "Bez tytułu";

/** Dlaczego dawnych wersji nie widać bez połączenia: jedno zdanie, to samo w każdym miejscu okna. */
const NEEDS_SERVER = "Dawne wersje rozdziałów leżą w historii na serwerze; bez połączenia otwierają się tylko te, które to urządzenie ma u siebie.";

type Tab = "read" | "changes";

/**
 * Migawki książki: lista, zrobienie nowej, a po otwarciu jednej — książka taka, jaka wtedy była, to, co
 * zmieniło się od tamtej pory, i złożenie migawki do pliku. Okno należy do widoku książki i znika razem z nim.
 */
export function SnapshotsWindow({ shelf, library, onClose }: { shelf: ShelfView; library: Library; onClose(): void }) {
  // Otwarte okno to coś w toku: aplikacja nie przeładowuje się pod nim po pobraniu nowej wersji.
  useHold(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("read");
  const [comparing, setComparing] = useState<string | null>(null);
  const [compiling, setCompiling] = useState(false);
  const snapshots = useMemo(() => snapshotsOf(library, shelf.name), [library, shelf.name]);
  // Migawka zdjęta z listy na innym urządzeniu zamyka się sama: okno wraca do listy.
  const open = snapshots.find((snapshot) => snapshot.id === openId) ?? null;
  const loaded = useSnapshotTexts(open, open !== null && (tab === "read" || compiling));
  const changes = useMemo(() => (open ? snapshotChanges(library, open) : null), [library, open]);
  const compared = open && comparing ? changes?.edited.find((entry) => entry.work.id === comparing) : undefined;
  const narrow = useNarrow();
  // Lista, czytanie i zmiany dzielą jedno przewijane miejsce: każde zaczyna się od góry, a nie tam,
  // gdzie autor skończył przewijać poprzednie.
  const body = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: przewinięcie wraca na górę przy każdej zmianie tego, co okno pokazuje
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [openId, tab, comparing]);

  const show = (id: string) => {
    setTab("read");
    setOpenId(id);
  };

  return (
    <Overlay title={open ? `Migawka „${open.name}”` : "Migawki książki"} onClose={onClose}>
      <OverlayHeader
        tools={
          open && !compared ? (
            <>
              <ToggleGroup type="single" variant="outline" size="sm" value={tab} onValueChange={(value) => value && setTab(value as Tab)} aria-label="Co pokazać">
                <ToggleGroupItem value="read">Czytaj</ToggleGroupItem>
                <ToggleGroupItem value="changes">Co się zmieniło</ToggleGroupItem>
              </ToggleGroup>
              <Button variant="outline" size="sm" onClick={() => setCompiling(true)}>
                <FileDown data-icon="inline-start" /> {narrow ? "Złóż" : "Złóż do pliku"}
              </Button>
            </>
          ) : undefined
        }
      >
        {open && compared ? (
          // Porównanie ma własny przycisk powrotu, tuż nad treścią; belka mówi tylko, gdzie autor jest.
          <>
            <span className="max-w-[40%] shrink-0 truncate text-muted-foreground">{open.name}</span>
            <Crumb />
            <span className="truncate px-1.5 font-medium">{titled(compared.work.title)}</span>
          </>
        ) : open ? (
          <>
            <Button variant="ghost" size="sm" className="-ml-1.5 shrink-0" onClick={() => setOpenId(null)}>
              <ArrowLeft data-icon="inline-start" /> Migawki
            </Button>
            <Crumb />
            <span className="truncate px-1.5 font-medium" title={open.name}>
              {open.name}
            </span>
          </>
        ) : (
          <>
            <span className="text-muted-foreground">{shelf.name}</span>
            <Crumb />
            <span className="px-1.5 font-medium">Migawki</span>
          </>
        )}
      </OverlayHeader>
      {open && compared ? (
        <div className="min-h-0 flex-1">
          <Comparison work={compared.work} revisionId={compared.item.revision} onBack={() => setComparing(null)} />
        </div>
      ) : (
        // `safe-bottom` ustawia cały dolny odstęp elementu, więc stoi na przewijanym miejscu, a własny odstęp ma treść w środku.
        <div ref={body} className="min-h-0 flex-1 overflow-y-auto safe-bottom">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-5 md:px-8 md:py-7">
            {!open && <List shelf={shelf} library={library} snapshots={snapshots} onOpen={show} />}
            {open && <Summary snapshot={open} />}
            {open && tab === "read" && <Reading snapshot={open} loaded={loaded} />}
            {open && tab === "changes" && changes && <Changes snapshot={open} library={library} changes={changes} onCompare={setComparing} />}
          </div>
        </div>
      )}
      {open && compiling && <Compiling shelf={shelf} snapshot={open} loaded={loaded} onClose={() => setCompiling(false)} />}
    </Overlay>
  );
}

/** Lista migawek książki z formularzem nowej. */
function List({ shelf, library, snapshots, onOpen }: { shelf: ShelfView; library: Library; snapshots: BookSnapshot[]; onOpen(id: string): void }) {
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<BookSnapshot | null>(null);
  const book = useMemo(() => manuscript(library, shelf.name), [library, shelf.name]);
  const { link } = useSync();
  const narrow = useNarrow();

  const take = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    // Potwierdzeniem jest nowy wiersz na górze listy; komunikat u dołu ekranu zasłaniałby go na telefonie.
    if (takeSnapshot(shelf.name, name)) setName("");
  };

  return (
    <>
      <div className="flex flex-col gap-2">
        <h2 className="font-serif text-xl font-semibold">Migawki książki</h2>
        <Hint>
          Migawka zapamiętuje, z których wersji rozdziałów składa się rękopis w tej chwili, w jakiej kolejności i pod jakimi nagłówkami części. Możesz do niej wrócić: przeczytać książkę taką, jaka była, zobaczyć, co zmieniło się od
          tamtej pory, i złożyć ją do pliku. Notatki i teksty odłożone do migawki nie wchodzą.
        </Hint>
      </div>

      <form onSubmit={take} className="flex flex-col gap-2 rounded-xl border bg-card p-4">
        <Label htmlFor="snapshot-name">Nowa migawka</Label>
        <div className="flex flex-wrap gap-2">
          <Input id="snapshot-name" className="min-w-48 flex-1" value={name} onChange={(e) => setName(e.target.value)} placeholder={narrow ? "np. wysłane do redakcji" : "Nazwa, np. wysłane do redakcji"} maxLength={300} />
          <Button type="submit" disabled={!name.trim()}>
            <Aperture data-icon="inline-start" /> Zrób migawkę
          </Button>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {book.chapters.length === 0 ? "Rękopis jest teraz pusty: migawka zapamięta, że nie było w nim żadnego rozdziału." : `Zapamięta rękopis taki, jaki jest teraz: ${chaptersAndWords(book.chapters.length, book.words)}.`}
        </p>
      </form>

      {link !== "online" && (
        <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm leading-relaxed text-warn">
          Nie ma połączenia z serwerem. Migawkę możesz zrobić i teraz: dotrze na serwer razem z resztą zmian. {NEEDS_SERVER}
        </p>
      )}

      {snapshots.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm leading-relaxed text-muted-foreground">Ta książka nie ma jeszcze żadnej migawki. Zrób pierwszą, zanim wyślesz rękopis albo zaczniesz dużą przeróbkę.</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border bg-card" aria-label="Migawki">
          {snapshots.map((snapshot) => (
            <li key={snapshot.id} className="flex items-start gap-2 py-2 pr-2 pl-4">
              <button type="button" onClick={() => onOpen(snapshot.id)} className="group min-w-0 flex-1 rounded-md py-0.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                <span className="block font-serif text-[1.0625rem] leading-snug font-semibold break-words group-hover:text-primary group-hover:underline">{snapshot.name}</span>
                <span className="mt-0.5 block text-sm text-muted-foreground">
                  {when(snapshot.at)} · {chaptersAndWords(snapshot.chapters, snapshot.words)}
                </span>
                <span className="mt-0.5 block text-xs text-ink-3">{changesSummary(snapshotChanges(library, snapshot))}</span>
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={`Działania: migawka ${snapshot.name}`}>
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-52">
                  <DropdownMenuItem onSelect={() => setRenaming(snapshot)}>
                    <Pencil /> Zmień nazwę
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => removeSnapshot(snapshot)}>
                    <Trash2 /> Usuń z listy
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      )}

      <p className="text-xs leading-relaxed text-muted-foreground">
        Kopia biblioteki do pliku (Ustawienia → Biblioteka) nie niesie historii wersji, więc nie ma w niej także migawek: zostają na serwerze, razem z historią. Usunięcie migawki z listy niczego nie kasuje z historii tekstów.
      </p>

      {renaming && <RenameDialog snapshot={renaming} onClose={() => setRenaming(null)} />}
    </>
  );
}

function RenameDialog({ snapshot, onClose }: { snapshot: BookSnapshot; onClose(): void }) {
  const [name, setName] = useState(snapshot.name);
  const save = (event: FormEvent) => {
    event.preventDefault();
    const next = name.trim();
    if (!next) return;
    if (next === snapshot.name || act("snapshot.updated", { snapshotId: snapshot.id, name: next })) onClose();
  };
  return (
    <Modal title="Zmień nazwę migawki" description={`Migawka z ${when(snapshot.at)}. Zmienia się tylko nazwa: wersje rozdziałów zostają te same.`} onClose={onClose}>
      <form onSubmit={save} className="flex flex-col gap-3">
        <Label htmlFor="snapshot-rename">Nazwa migawki</Label>
        <Input id="snapshot-rename" value={name} onChange={(e) => setName(e.target.value)} maxLength={300} autoFocus />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Anuluj
          </Button>
          <Button type="submit" disabled={!name.trim()}>
            Zapisz nazwę
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Nagłówek otwartej migawki: nazwa, chwila i rozmiar. */
function Summary({ snapshot }: { snapshot: BookSnapshot }) {
  return (
    <header className="flex flex-col gap-1">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Aperture className="size-3.5" aria-hidden /> Migawka książki „{snapshot.title}”
      </p>
      <h2 className="font-serif text-2xl leading-tight font-semibold break-words">{snapshot.name}</h2>
      <p className="text-sm text-muted-foreground">
        {when(snapshot.at)} · {chaptersAndWords(snapshot.chapters, snapshot.words)}
      </p>
    </header>
  );
}

type Loaded = ReturnType<typeof useSnapshotTexts>;

/**
 * Co powiedzieć o rozdziałach, których treści nie ma: bez połączenia jedno zdanie, przy innym błędzie jego powód.
 * Wczytane są rozdziały bez zmian od migawki, wersje z kolejki i te, które urządzenie zachowało w historii
 * albo dostało z serwera, więc zdanie mówi tylko, ile ich jest, a nie skąd.
 */
function MissingNote({ snapshot, loaded }: { snapshot: BookSnapshot; loaded: Loaded }) {
  const { link } = useSync();
  if (loaded.waiting === 0) return null;
  const here = snapshot.chapters - loaded.waiting;
  const offline = link !== "online" || loaded.offline === loaded.waiting;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-warn-soft px-3 py-2 text-sm leading-relaxed text-warn" role="status">
      <p className="min-w-0 flex-1 basis-64">
        {offline ? `Nie ma połączenia z serwerem. ${NEEDS_SERVER} ` : `Nie udało się wczytać ${plural(loaded.waiting, "rozdziału", "rozdziałów", "rozdziałów")} z historii na serwerze. `}
        {here > 0 ? `Wczytane: ${plural(here, "rozdział", "rozdziały", "rozdziałów")} z ${snapshot.chapters}.` : "Nie wczytał się żaden rozdział tej migawki."}
      </p>
      <Button variant="outline" size="sm" className="bg-background text-foreground" onClick={loaded.retry}>
        Spróbuj ponownie
      </Button>
    </div>
  );
}

/** Książka taka, jaka była w chwili migawki: te same wersje, kolejność, tytuły i nagłówki części. */
function Reading({ snapshot, loaded }: { snapshot: BookSnapshot; loaded: Loaded }) {
  const places = useMemo(() => snapshotChapters(snapshot), [snapshot]);
  const numbers = useMemo(() => new Map(places.map((place) => [place.item.work, place.number])), [places]);
  if (places.length === 0) return <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm leading-relaxed text-muted-foreground">W chwili tej migawki rękopis był pusty: nie było w nim żadnego rozdziału.</p>;
  return (
    <>
      <MissingNote snapshot={snapshot} loaded={loaded} />
      <article className="reading w-full rounded-xl border bg-card px-5 py-8 sm:px-10" aria-label={`Książka w chwili migawki „${snapshot.name}”`}>
        {snapshot.items.map((item, index) =>
          "work" in item ? (
            <section key={item.work} className="mb-12 last:mb-0">
              <h3 className="mb-4 font-serif text-xl leading-snug font-semibold break-words">
                <span className="text-muted-foreground">{numbers.get(item.work)}.</span> {titled(item.title)}
              </h3>
              <ChapterBody text={loaded.texts.get(item.work)} />
            </section>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: pozycje migawki nie zmieniają kolejności, a nagłówki części mogą się powtarzać
            <h3 key={`part-${index}`} className="mt-14 mb-8 text-center text-sm font-semibold tracking-[0.2em] break-words text-muted-foreground uppercase first:mt-0">
              {item.part}
            </h3>
          ),
        )}
      </article>
    </>
  );
}

function ChapterBody({ text }: { text: ChapterText | undefined }) {
  const blocks = useMemo(() => (text?.state === "ready" ? parseBlocks(text.text) : []), [text]);
  if (!text || text.state === "loading") return <Spinner label="Wczytuję rozdział z historii…" />;
  if (text.state === "failed") {
    return <p className="text-ink-3 italic">{text.offline ? "Tej wersji rozdziału nie ma na urządzeniu: wczyta się z serwera, gdy wróci połączenie." : `Tej wersji rozdziału nie udało się wczytać: ${text.reason}`}</p>;
  }
  return text.text.trim() ? <Blocks blocks={blocks} /> : <p className="text-ink-3 italic">Ten rozdział był wtedy pusty.</p>;
}

const WHERE: Record<RemovedWhere, (work: Work | undefined) => string> = {
  trash: () => "jest w koszu",
  note: () => "jest w notatkach książki",
  cut: () => "jest odłożony",
  elsewhere: (work) => (work?.shelf ? `jest w zbiorze „${work.shelf}”` : "jest poza tą książką"),
  gone: () => "nie ma go już w bibliotece",
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="label">{title}</h3>
      <ul className="flex flex-col divide-y rounded-xl border bg-card">{children}</ul>
    </section>
  );
}

function Row({ number, title, detail, action }: { number?: number; title: string; detail: ReactNode; action?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5">
      <div className="min-w-0 flex-1 basis-48">
        <p className="font-serif text-[1.0625rem] leading-snug font-semibold break-words">
          {number !== undefined && <span className="text-muted-foreground">{number}. </span>}
          {title}
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">{detail}</p>
      </div>
      {action}
    </li>
  );
}

const part = (title: string | null) => (title === null ? "początku książki" : `części „${title || "bez nazwy"}”`);

/** Co zmieniło się w rękopisie od migawki; liczone na urządzeniu, więc działa też bez połączenia. */
function Changes({ snapshot, library, changes, onCompare }: { snapshot: BookSnapshot; library: Library; changes: SnapshotChanges; onCompare(workId: string): void }) {
  const book = useMemo(() => manuscript(library, snapshot.shelf), [library, snapshot.shelf]);
  const quoted = (title: string) => `„${title || "bez nazwy"}”`;
  const headings = [
    changes.parts.added.length > 0 ? `Dodane: ${changes.parts.added.map(quoted).join(", ")}.` : "",
    changes.parts.removed.length > 0 ? `Usunięte: ${changes.parts.removed.map(quoted).join(", ")}.` : "",
    changes.parts.renamed.length > 0 ? `Zmienione: ${changes.parts.renamed.map((change) => `${quoted(change.from)} to teraz ${quoted(change.to)}`).join(", ")}.` : "",
  ].filter(Boolean);
  return (
    <>
      <p className="rounded-xl border bg-card px-4 py-3 text-sm leading-relaxed">
        {changes.same ? "Od tej migawki w rękopisie nic się nie zmieniło. " : "Od tej migawki rękopis się zmienił. "}
        <span className="text-muted-foreground">
          Dziś: {chaptersAndWords(book.chapters.length, book.words)}. W migawce: {chaptersAndWords(snapshot.chapters, snapshot.words)}
          {changes.words !== 0 && ` (${wordsDelta(changes.words)})`}.
        </span>
      </p>
      {changes.edited.length > 0 && (
        <Section title={`Zmieniona treść · ${changes.edited.length}`}>
          {changes.edited.map((entry) => (
            <Row
              key={entry.work.id}
              number={entry.number}
              title={titled(entry.work.title)}
              detail={wordsDelta(entry.words)}
              action={
                <Button variant="outline" size="sm" onClick={() => onCompare(entry.work.id)} aria-label={`Porównaj: ${titled(entry.work.title)}`}>
                  <GitCompareArrows data-icon="inline-start" /> Porównaj
                </Button>
              }
            />
          ))}
        </Section>
      )}
      {changes.added.length > 0 && (
        <Section title={`Nowe rozdziały · ${changes.added.length}`}>
          {changes.added.map((entry) => (
            <Row key={entry.work.id} number={entry.number} title={titled(entry.work.title)} detail={entry.words > 0 ? wordsDelta(entry.words) : "jeszcze pusty"} />
          ))}
        </Section>
      )}
      {changes.removed.length > 0 && (
        <Section title={`Nie ma ich już w rękopisie · ${changes.removed.length}`}>
          {changes.removed.map((entry) => (
            <Row key={entry.item.work} title={titled(entry.item.title)} detail={`W migawce rozdział ${entry.number}., ${formatNumber(entry.item.words)} sł. Dziś ${WHERE[entry.where](entry.work)}.`} />
          ))}
        </Section>
      )}
      {changes.moved.length > 0 && (
        <Section title={`W innym miejscu · ${changes.moved.length}`}>
          {changes.moved.map((entry) => (
            <Row
              key={entry.work.id}
              number={entry.to}
              title={titled(entry.work.title)}
              detail={[entry.order ? `w migawce rozdział ${entry.from}.` : "", entry.part ? `przeszedł z ${part(entry.part.from)} do ${part(entry.part.to)}` : ""].filter(Boolean).join(", ")}
            />
          ))}
        </Section>
      )}
      {changes.renamed.length > 0 && (
        <Section title={`Zmieniony tytuł · ${changes.renamed.length}`}>
          {changes.renamed.map((entry) => (
            <Row key={entry.work.id} number={entry.number} title={titled(entry.work.title)} detail={`w migawce: „${titled(entry.from)}”`} />
          ))}
        </Section>
      )}
      {headings.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="label">Nagłówki części</h3>
          <p className="rounded-xl border bg-card px-4 py-3 text-sm leading-relaxed break-words">{headings.join(" ")}</p>
        </section>
      )}
    </>
  );
}

/**
 * Porównanie wersji z migawki z bieżącą treścią rozdziału: to samo, które otwiera historia zmian w edytorze.
 * Listę wersji daje urządzenie, a przy połączeniu serwer (`useRevisions`). Bez połączenia porównanie otwiera
 * się z tym, co urządzenie zachowało, a gdy tamtej wersji tu nie ma, samo mówi o tym autorowi.
 */
function Comparison({ work, revisionId, onBack }: { work: Work; revisionId: string; onBack(): void }) {
  const [refresh, setRefresh] = useState(0);
  const { revisions, error } = useRevisions(work, true, refresh);
  if (!revisions) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col items-start gap-3 px-4 py-5 md:px-8 md:py-7">
        <Button variant="ghost" size="sm" className="-ml-1.5" onClick={onBack}>
          <ArrowLeft data-icon="inline-start" /> Wróć do migawki
        </Button>
        {error ? <ErrorNote>{error}</ErrorNote> : <Spinner label="Wczytuję historię rozdziału…" />}
      </div>
    );
  }
  return (
    <RevisionDiff
      work={work}
      revisions={revisions}
      revisionId={revisionId}
      currentText={work.text}
      compare="current"
      backLabel="Wróć do migawki"
      onBack={onBack}
      onRestored={() => {
        sync().notify(`„${titled(work.title)}” ma znowu treść z migawki. Poprzednia treść została w historii rozdziału.`);
        onBack();
      }}
      onLabeled={() => setRefresh((count) => count + 1)}
    />
  );
}

/** Składanie migawki: okno składania dostaje ją dopiero z kompletem dawnych wersji, nigdy z dziurami. */
function Compiling({ shelf, snapshot, loaded, onClose }: { shelf: ShelfView; snapshot: BookSnapshot; loaded: Loaded; onClose(): void }) {
  const texts = useMemo(() => {
    const map = new Map<string, string>();
    for (const [work, text] of loaded.texts) if (text.state === "ready") map.set(work, text.text);
    return map;
  }, [loaded.texts]);
  if (loaded.ready) return <CompileDialog target={{ kind: "snapshot", shelf, snapshot, texts }} onClose={onClose} />;
  return (
    <Modal title="Złóż migawkę" description="Do pliku trafia książka taka, jaka była w chwili migawki, więc potrzebne są wszystkie jej rozdziały w tamtych wersjach." onClose={onClose}>
      {loaded.waiting > 0 ? <MissingNote snapshot={snapshot} loaded={loaded} /> : <Spinner label="Wczytuję rozdziały z historii…" />}
    </Modal>
  );
}
