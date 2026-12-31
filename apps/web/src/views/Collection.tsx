import { Bookmark, FolderOpen, ListChecks, Plus, Search, Settings2 } from "lucide-react";
import { type FormEvent, useDeferredValue, useMemo, useState } from "react";
import { STATUSES, type ShelfView, type Work, type WorkStatus, excerptOf, tabCounts, tabOf, tabsOf, wordsOf } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useNarrow } from "@/hooks/use-media";
import { cn } from "@/lib/utils";
import { Page, PageHeader, StatusMenu } from "../components/bits.tsx";
import { FilterNote, SelectionBar, useSelection } from "../components/shelf.tsx";
import { createWork } from "../lib/actions.ts";
import { formatRelative, plural } from "../lib/history.ts";
import { STATUS_META, formatNumber, titleOf } from "../lib/meta.ts";
import { useCommands } from "../lib/keys.ts";
import { go, href } from "../lib/router.ts";
import { filterWorks } from "../lib/search.ts";
import { useVisitState } from "../lib/visit.ts";
import { useShell } from "../shell/context.ts";
import { ShelfActions } from "./ShelfActions.tsx";

type Sort = "updated" | "title" | "created" | "status";

const SORTS: { value: Sort; label: string }[] = [
  { value: "updated", label: "Ostatnio zmieniane" },
  { value: "title", label: "Według tytułu" },
  { value: "created", label: "Najnowsze" },
  { value: "status", label: "Według etapu" },
];

const order = (status: WorkStatus | undefined) => (status ? STATUSES.indexOf(status) : STATUSES.length);

const COMPARE: Record<Sort, (a: Work, b: Work) => number> = {
  updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
  title: (a, b) => (a.title || "\uffff").localeCompare(b.title || "\uffff", "pl"),
  created: (a, b) => b.createdAt.localeCompare(a.createdAt),
  status: (a, b) => order(a.status) - order(b.status) || b.updatedAt.localeCompare(a.updatedAt),
};

/** Wszystkie teksty teczki i te, które nie stoją w żadnej zakładce: dwie pozycje paska obok zakładek autora. */
const ALL = "wszystkie";
const LOOSE = "bez-zakladki";

/** Teczka: luźne teksty z zakładkami, filtrem, sortowaniem i etapami pracy. */
export function CollectionView({ shelf }: { shelf: ShelfView }) {
  const narrow = useNarrow();
  const shell = useShell();
  const selection = useSelection();
  // Otwarta zakładka należy do wizyty, jak filtr: po powrocie z tekstu autor jest w tej samej.
  const [picked, setPicked] = useVisitState<string>("zakladka", ALL);
  const tabs = tabsOf(shelf.meta);
  const { counts, loose } = useMemo(() => tabCounts(shelf.works, tabs), [shelf.works, tabs]);
  // Zakładka usunięta tymczasem (także na innym urządzeniu) nie zostawia pustej listy: widok wraca do wszystkich.
  const open = picked === LOOSE ? (tabs.length > 0 ? LOOSE : ALL) : tabs.some((tab) => tab.id === picked) ? picked : ALL;
  const openTab = tabs.find((tab) => tab.id === open);
  // Teksty otwartej zakładki: z nich liczą się etapy, filtr i lista.
  const here = useMemo(() => (open === ALL ? shelf.works : shelf.works.filter((work) => (tabOf(work, tabs)?.id ?? LOOSE) === open)), [shelf.works, tabs, open]);
  // Filtr, kolejność i etap należą do wizyty: po powrocie z tekstu lista jest ta sama i stoi w tym samym miejscu.
  const [query, setQuery] = useVisitState("filtr", "");
  const [sort, setSort] = useVisitState<Sort>("kolejnosc", "updated");
  const [status, setStatus] = useVisitState<WorkStatus | null>("etap", null);
  const [title, setTitle] = useState("");
  // Filtr to ta sama wyszukiwarka co w oknie szukania, zawężona do tej teczki; kolejność wybiera autor obok.
  const names = useMemo(() => [shelf.name], [shelf.name]);
  const deferred = useDeferredValue(query);
  // biome-ignore lint/correctness/useExhaustiveDependencies: teksty są zależnością, bo filtr ma nadążać za ich zmianami
  const filter = useMemo(() => filterWorks(deferred, names), [deferred, names, shelf.works]);

  const works = useMemo(() => here.filter((w) => (!status || w.status === status) && (!filter || filter.ids.has(w.id))).sort(COMPARE[sort]), [here, filter, sort, status]);
  // Wybrany etap zostaje na liście etapów, także gdy nie ma już w nim żadnego tekstu: filtr wraca razem z widokiem,
  // a tekst, który autor tymczasem przeniósł do innego etapu, nie może zostawić go bez przycisku do wyłączenia.
  const used = STATUSES.filter((s) => s === status || here.some((w) => w.status === s));

  const add = (event: FormEvent) => {
    event.preventDefault();
    // Nowy tekst staje w zakładce, którą autor ma otwartą.
    const id = createWork(shelf.name, { title: title.trim(), ...(openTab ? { tab: openTab.id } : {}) });
    if (id) go({ name: "work", workId: id });
  };

  // „Nowy tekst w otwartym zbiorze” ze skrótu: jak przycisk, w zakładce, którą autor ma otwartą.
  useCommands({
    "new-text": () => {
      const id = createWork(shelf.name, openTab ? { tab: openTab.id } : {});
      if (id) go({ name: "work", workId: id });
    },
  });

  return (
    <Page>
      <PageHeader
        back={{ name: "writing" }}
        kicker={
          <>
            <FolderOpen className="size-3.5" aria-hidden /> Teczka
          </>
        }
        title={shelf.name}
        description={shelf.meta?.description}
        meta={`${plural(shelf.works.length, "tekst", "teksty", "tekstów")} · ${formatNumber(shelf.words)} słów`}
        actions={
          <ShelfActions shelf={shelf}>
            <DropdownMenuItem onSelect={() => selection.start()}>
              <ListChecks /> Zaznacz teksty
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => shell.folderTabs(shelf.name)}>
              <Bookmark /> Zakładki
            </DropdownMenuItem>
          </ShelfActions>
        }
      />

      {tabs.length > 0 && (
        // Pasek łamie się na wąskim ekranie, zamiast przewijać się w bok: wszystkie zakładki są zawsze widoczne.
        // Przycisk ustawień płynie w tym samym wierszu co zakładki, ale poza ich listą: lista zakładek ma same zakładki.
        <div className="flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-lg bg-muted p-[3px]">
          <Tabs value={open} onValueChange={setPicked} className="contents">
            <TabsList aria-label="Zakładki teczki" className="contents">
              {[{ id: ALL, name: "Wszystkie", count: shelf.works.length }, ...tabs.map((tab) => ({ ...tab, count: counts.get(tab.id) ?? 0 })), ...(loose > 0 || open === LOOSE ? [{ id: LOOSE, name: "Bez zakładki", count: loose }] : [])].map((tab) => (
                <TabsTrigger key={tab.id} value={tab.id} className="h-8 max-w-full flex-none px-2.5 pointer-coarse:h-9">
                  <span className="truncate">{tab.name}</span> <span className="text-xs text-muted-foreground tabular-nums">{tab.count}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Button variant="ghost" size="icon-sm" className="shrink-0 text-muted-foreground pointer-coarse:size-9" onClick={() => shell.folderTabs(shelf.name)} aria-label="Ustaw zakładki">
            <Settings2 />
          </Button>
        </div>
      )}

      <form onSubmit={add} className="flex flex-wrap gap-2">
        <Input className="min-w-48 flex-1 sm:min-w-[min(100%,22.5rem)]" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={narrow ? "Tytuł nowego tekstu" : "Tytuł nowego tekstu (można nadać później)"} aria-label="Tytuł nowego tekstu" maxLength={300} />
        <Button type="submit">
          <Plus data-icon="inline-start" /> Nowy tekst
        </Button>
      </form>

      {here.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <InputGroup className="min-w-[min(100%,18rem)] flex-1">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filtruj: słowo, tytuł, #etykieta" aria-label="Filtruj teksty" />
            </InputGroup>
            <Select value={sort} onValueChange={(value) => setSort(value as Sort)}>
              <SelectTrigger className="w-48" aria-label="Kolejność">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SORTS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {used.length > 0 && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtr etapu pracy">
              {used.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={status === s}
                  onClick={() => setStatus(status === s ? null : s)}
                  className="inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-pressed:border-foreground/40 aria-pressed:bg-accent aria-pressed:text-foreground pointer-coarse:h-9"
                >
                  <span className="size-2 rounded-full" style={{ background: STATUS_META[s].tint }} aria-hidden /> {STATUS_META[s].label}
                  <span className="tabular-nums">{here.filter((w) => w.status === s).length}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <FilterNote query={query} filter={filter} onChange={setQuery} />

      {shelf.works.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm leading-relaxed text-muted-foreground">Ta teczka jest pusta. Dodaj pierwszy tekst powyżej albo przenieś tu coś z Zebranych.</p>
      ) : here.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm leading-relaxed text-muted-foreground" data-testid="empty-tab">
          {open === LOOSE ? "Każdy tekst tej teczki stoi w którejś zakładce." : `W zakładce „${openTab?.name ?? ""}” nie ma jeszcze tekstów. Dodaj pierwszy powyżej albo przenieś tu teksty z listy: „Zaznacz teksty” w menu teczki.`}
        </p>
      ) : works.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">Nic nie pasuje do filtra.</p>
      ) : (
        <ul className="flex flex-col divide-y overflow-hidden rounded-xl border bg-card">
          {works.map((work) => {
            const checked = selection.has(work.id);
            // Na liście wszystkich tekstów wiersz mówi, w której zakładce tekst stoi; w otwartej zakładce to wiadomo.
            const tab = open === ALL ? tabOf(work, tabs) : undefined;
            const body = (
              <>
                <span className="block truncate font-serif text-[1.0625rem] leading-snug font-semibold">{titleOf(work)}</span>
                <span className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">{excerptOf(work, 190) || "Pusta kartka."}</span>
                <span className="mt-0.5 block text-xs text-ink-3">
                  {formatNumber(wordsOf(work))} sł. · zmiana {formatRelative(work.updatedAt)}
                  {tab && ` · ${tab.name}`}
                </span>
              </>
            );
            return (
              <li key={work.id} className={cn("flex items-start gap-1 pr-2 transition-colors hover:bg-accent/50", checked && "bg-primary-soft/50")}>
                {selection.active ? (
                  // biome-ignore lint/a11y/useSemanticElements: cały wiersz jest polem wyboru
                  <button type="button" role="checkbox" aria-checked={checked} onClick={() => selection.toggle(work.id)} className="flex min-w-0 flex-1 items-start gap-3 px-4 py-3 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
                    <span className={cn("mt-1.5 grid size-4 shrink-0 place-items-center rounded-[4px] border border-input text-[0.625rem] leading-none", checked && "border-primary bg-primary text-primary-foreground")} aria-hidden>
                      {checked && "✓"}
                    </span>
                    <span className="min-w-0 flex-1">{body}</span>
                  </button>
                ) : (
                  <>
                    <a href={href({ name: "work", workId: work.id })} className="min-w-0 flex-1 px-4 py-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
                      {body}
                    </a>
                    <span className="pt-2.5">
                      <StatusMenu work={work} compact />
                    </span>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <SelectionBar selection={selection} visible={works.map((w) => w.id)} from={shelf.name} tabs={tabs} />
    </Page>
  );
}
