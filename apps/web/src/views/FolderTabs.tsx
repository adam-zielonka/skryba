import { ArrowDown, ArrowUp, ChevronRight, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useMemo, useRef, useState } from "react";
import { MAX_TABS, MAX_TAB_NAME, type ShelfTab, type ShelfView, entryOf, fold, movedItem, newId, tabCounts, tabLine, tabNamed, tabsOf, withItem, withoutItem } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal } from "../components/ui.tsx";
import { useNarrow } from "../hooks/use-media.ts";
import { act } from "../lib/actions.ts";
import { plural } from "../lib/history.ts";
import { useShell } from "../shell/context.ts";
import { sync, useSync } from "../sync.ts";
import { useFollowedShelf } from "./JournalSetup.tsx";

/**
 * Zakładki jednej teczki. Tak jak szablony i pytania dziennika: każda skończona czynność (nowa zakładka, nowa nazwa,
 * przestawienie, usunięcie) od razu trafia do biblioteki jako cała lista, nałożona na tę, która jest tam w tej
 * chwili, więc zakładka dodana tymczasem na innym urządzeniu zostaje. W oknie czeka tylko nazwa, którą autor pisze.
 * Usunięcie zakładki niczego nie robi z tekstami: zostają w teczce i pamiętają, gdzie stały, więc „Cofnij” oddaje
 * zakładkę razem z nimi.
 */
export function FolderTabsDialog({ folder, onClose }: { folder: string; onClose(): void }) {
  const shelf = useFollowedShelf(folder);
  const narrow = useNarrow();
  const { library } = useSync();
  const tabs = tabsOf(shelf.meta);
  const [fresh, setFresh] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  /** Autor chciał zamknąć okno z niezapisaną nazwą: okno pyta, zamiast zgubić to, co napisał. */
  const [leaving, setLeaving] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  const counts = useMemo(
    () =>
      tabCounts(
        Object.values(library.works).filter((work) => !work.trashed && work.shelf === shelf.name),
        tabs,
      ).counts,
    [library.works, shelf.name, tabs],
  );
  const original = editing ? tabs.find((item) => item.id === editing.id) : undefined;
  // Zakładka, której nazwę autor poprawia, mogła tymczasem zniknąć z listy na innym urządzeniu. Poprawka zostaje
  // na ekranie, w wierszu na końcu listy: zapis doda zakładkę z powrotem, właśnie tam.
  const rows = editing && !original ? [...tabs, { id: editing.id, name: "" }] : tabs;
  const freshTaken = tabNamed(tabs, fresh) !== undefined;
  const editTaken = editing !== null && tabs.some((item) => item.id !== editing.id && fold(item.name) === fold(tabLine(editing.name)));
  const full = tabs.length >= MAX_TABS;
  const dirty = tabLine(fresh) !== "" || (editing !== null && tabLine(editing.name) !== (original?.name ?? ""));

  /** Nakłada zmianę na listę, która jest w bibliotece teraz, i zapisuje ją pod bieżącą nazwą teczki. */
  const store = (change: (list: ShelfTab[]) => ShelfTab[]): boolean => {
    const { name } = shelf.latest();
    const meta = entryOf(sync().getState().library.shelves, name);
    // Zbiór bez ustawień ma rodzaj zgadywany z tekstów, a usunięty na innym urządzeniu nie ma żadnego: zakładki
    // robią z niego teczkę wprost, bo inaczej dwa teksty z datą zamieniłyby go w dziennik, w którym ich nie widać.
    return act("shelf.set", { shelf: name, tabs: change([...tabsOf(meta)]), ...(meta?.kind ? {} : { kind: "collection" as const }) });
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    const name = tabLine(fresh);
    if (!name || freshTaken || full) return;
    if (store((list) => [...list, { id: newId(), name }])) setFresh("");
    setLeaving(false);
    // Następną zakładkę pisze się od razu: przycisk „Dodaj” nie zatrzymuje fokusu na sobie.
    field.current?.focus();
  };

  const saveEdit = (event: FormEvent) => {
    event.preventDefault();
    if (!editing || !tabLine(editing.name) || editTaken) return;
    const item: ShelfTab = { id: editing.id, name: tabLine(editing.name) };
    if (item.name !== original?.name && !store((list) => withItem(list, item))) return;
    setLeaving(false);
    setEditing(null);
  };

  const remove = (tab: ShelfTab) => {
    const index = tabs.findIndex((item) => item.id === tab.id);
    const held = counts.get(tab.id) ?? 0;
    if (!store((list) => withoutItem(list, tab.id))) return;
    if (editing?.id === tab.id) setEditing(null);
    sync().notify({
      text: `Usunięto zakładkę „${tab.name}”.${held > 0 ? ` ${plural(held, "tekst został", "teksty zostały", "tekstów zostało")} w teczce, bez zakładki.` : ""}`,
      action: {
        label: "Cofnij",
        // Komunikat żyje dłużej niż okno: teczki, której tymczasem ubyło, sama nazwa zakładki nie zakłada na nowo.
        run: () => {
          if (shelf.latest().gone) return;
          store((list) => (list.some((item) => item.id === tab.id) ? list : [...list.slice(0, Math.max(0, index)), tab, ...list.slice(Math.max(0, index))]));
        },
      },
    });
  };

  const leave = () => {
    if (dirty) setLeaving(true);
    else onClose();
  };

  return (
    <Modal title="Zakładki" description={`Teczka „${shelf.name}”. Zakładki dzielą jej teksty na grupy, które otwierasz nad listą tekstów.`} onClose={leave}>
      <div className="flex min-w-0 flex-col gap-4">
        {shelf.gone && (
          <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm leading-relaxed">
            Teczki „{shelf.name}” już nie ma: usunięto ją na innym urządzeniu. To, co tu zapiszesz, założy ją ponownie.
          </p>
        )}
        <form onSubmit={add} className="flex flex-col gap-1.5">
          <Label htmlFor="tab-new">Nowa zakładka</Label>
          <div className="flex gap-2">
            {/* biome-ignore lint/a11y/noAutofocus: okno otwiera się na wyraźne życzenie */}
            <Input
              id="tab-new"
              ref={field}
              value={fresh}
              onChange={(event) => setFresh(event.target.value)}
              maxLength={MAX_TAB_NAME}
              disabled={full}
              placeholder={narrow ? "Nazwa" : "np. Urodzinowe"}
              aria-invalid={freshTaken || undefined}
              className="min-w-0 flex-1"
              autoFocus
            />
            <Button type="submit" variant="outline" disabled={!tabLine(fresh) || freshTaken || full} aria-label="Dodaj zakładkę">
              <Plus data-icon="inline-start" /> Dodaj
            </Button>
          </div>
          {freshTaken && <p className="text-xs text-destructive">Ta teczka ma już zakładkę o tej nazwie.</p>}
          <p className="text-xs leading-relaxed text-muted-foreground">
            {full ? `Teczka mieści ${plural(MAX_TABS, "zakładkę", "zakładki", "zakładek")}.` : "Tekst stoi najwyżej w jednej zakładce. Wybierasz ją w „Szczegółach tekstu” albo przenosisz tam teksty zaznaczone na liście."}
          </p>
        </form>

        {rows.length === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm leading-relaxed text-muted-foreground">Ta teczka nie ma jeszcze zakładek. Wszystkie teksty stoją na jednej liście, tak jak dotąd.</p>
        ) : (
          <ol aria-label="Zakładki teczki" className="flex max-h-[42dvh] flex-col divide-y overflow-y-auto rounded-xl border bg-card">
            {rows.map((item, index) =>
              editing?.id === item.id ? (
                <li key={item.id}>
                  <form onSubmit={saveEdit} className="flex flex-col gap-2 p-2">
                    {/* biome-ignore lint/a11y/noAutofocus: pole otwiera się na wyraźne życzenie */}
                    <Input value={editing.name} onChange={(event) => setEditing({ id: item.id, name: event.target.value })} maxLength={MAX_TAB_NAME} aria-label="Nazwa zakładki" aria-invalid={editTaken || undefined} autoFocus />
                    {editTaken && <p className="text-xs text-destructive">Ta teczka ma już zakładkę o tej nazwie.</p>}
                    {!original && <p className="text-xs leading-relaxed text-muted-foreground">Tej zakładki nie ma już na liście: usunięto ją na innym urządzeniu. Zapis doda ją z powrotem.</p>}
                    <div className="flex justify-end gap-2">
                      <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(null)}>
                        Anuluj
                      </Button>
                      <Button type="submit" size="sm" disabled={!tabLine(editing.name) || editTaken}>
                        Zapisz nazwę
                      </Button>
                    </div>
                  </form>
                </li>
              ) : (
                <li key={item.id} className="flex items-center gap-0.5 py-1 pr-1.5 pl-1">
                  <button
                    type="button"
                    className="flex min-h-10 min-w-0 flex-1 flex-col justify-center rounded-lg px-2 py-1 text-left transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    onClick={() => setEditing({ id: item.id, name: item.name })}
                    aria-label={`Zmień nazwę zakładki: ${item.name}`}
                  >
                    <span className="truncate text-sm font-medium" title={item.name}>
                      {item.name}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">{(counts.get(item.id) ?? 0) > 0 ? plural(counts.get(item.id) ?? 0, "tekst", "teksty", "tekstów") : "Bez tekstów"}</span>
                  </button>
                  <Button type="button" variant="ghost" size="icon-sm" disabled={index === 0} onClick={() => store((list) => movedItem(list, item.id, -1))} aria-label={`Przesuń wcześniej: ${item.name}`}>
                    <ArrowUp />
                  </Button>
                  <Button type="button" variant="ghost" size="icon-sm" disabled={index === rows.length - 1} onClick={() => store((list) => movedItem(list, item.id, 1))} aria-label={`Przesuń dalej: ${item.name}`}>
                    <ArrowDown />
                  </Button>
                  <Button type="button" variant="ghost" size="icon-sm" onClick={() => remove(item)} aria-label={`Usuń zakładkę: ${item.name}`}>
                    <Trash2 />
                  </Button>
                </li>
              ),
            )}
          </ol>
        )}

        {leaving ? (
          <div role="alert" className="flex flex-wrap items-center justify-end gap-2 rounded-lg border border-primary/30 bg-primary-soft/60 px-3 py-2">
            {/* Na wąskim ekranie zdanie stoi nad przyciskami: obok nich łamałoby się po jednym słowie. */}
            <span className="w-full text-sm sm:w-auto sm:flex-1">{editing && tabLine(editing.name) !== (original?.name ?? "") ? "Nowa nazwa zakładki nie jest zapisana." : "Zakładka w polu nie została dodana."}</span>
            <Button type="button" variant="ghost" onClick={onClose}>
              Porzuć zmiany
            </Button>
            <Button type="button" variant="outline" onClick={() => setLeaving(false)}>
              Pisz dalej
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {tabs.length > 0 && <span className="text-xs text-muted-foreground">{plural(tabs.length, "zakładka", "zakładki", "zakładek")}</span>}
            <span className="flex-1" />
            <Button type="button" onClick={leave}>
              Gotowe
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Wiersz w „Ustawieniach zbioru” teczki: prowadzi do okna zakładek, które zapisuje od razu, nie z tamtym formularzem. */
export function FolderTabsRow({ shelf }: { shelf: ShelfView }) {
  const shell = useShell();
  const count = tabsOf(shelf.meta).length;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">Teksty</span>
      <Button type="button" variant="outline" className="h-auto min-h-10 justify-between gap-3 py-2 text-left font-normal whitespace-normal pointer-coarse:h-auto" onClick={() => shell.folderTabs(shelf.name)}>
        <span className="flex min-w-0 flex-col">
          <span className="font-medium">Zakładki</span>
          <span className="text-xs leading-relaxed text-muted-foreground">{count > 0 ? plural(count, "zakładka", "zakładki", "zakładek") : "Grupy tekstów w tej teczce."}</span>
        </span>
        <ChevronRight className="text-muted-foreground" />
      </Button>
    </div>
  );
}
