import { MapPin, X } from "lucide-react";
import { useMemo, useState } from "react";
import { type PlaceCount, placeKey } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "../components/ui.tsx";
import { plural } from "../lib/history.ts";
import { formatFullDate } from "../lib/meta.ts";
import { type JournalScope, type Route, href } from "../lib/router.ts";

/** Od tylu miejsc lista dostaje własne pole szukania. */
const SEARCH_FROM = 9;

/**
 * Miejsca, w których powstały wpisy oglądanego dziennika, od najczęstszego. Każde jest odnośnikiem do tego
 * samego widoku zawężonego do miejsca: wybór ląduje w adresie, więc „wstecz” z otwartego wpisu wraca do niego.
 */
export function PlacesDialog({ places, chosen, to, onClose }: { places: PlaceCount[]; chosen: string | null; to(scope: JournalScope): Route; onClose(): void }) {
  const [typed, setTyped] = useState("");
  const shown = useMemo(() => {
    const key = placeKey(typed);
    return key ? places.filter((item) => item.key.includes(key)) : places;
  }, [places, typed]);
  return (
    <Modal title="Miejsca" description={places.length > 0 ? "Miejsca, w których powstały wpisy. Wybierz jedno, żeby zobaczyć tylko jego wpisy." : undefined} onClose={onClose}>
      {places.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm leading-relaxed text-muted-foreground">
          Żaden wpis nie ma jeszcze miejsca. Wpisujesz je w „Szczegółach tekstu” otwartego wpisu — potem lista pokaże tu, gdzie piszesz najczęściej.
        </p>
      ) : (
        <>
          {places.length >= SEARCH_FROM && <Input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Szukaj miejsca" aria-label="Szukaj miejsca" />}
          {shown.length === 0 ? (
            <p className="px-1 py-3 text-sm text-muted-foreground">Nie ma miejsca o takiej nazwie.</p>
          ) : (
            <ul className="flex flex-col divide-y overflow-hidden rounded-xl border bg-card" aria-label="Miejsca wpisów">
              {shown.map((item) => {
                const current = chosen === item.key;
                return (
                  <li key={item.key}>
                    <a
                      href={href(to({ place: item.place }))}
                      onClick={onClose}
                      aria-current={current ? "true" : undefined}
                      className="flex items-start gap-3 px-3 py-2.5 transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset aria-[current=true]:bg-primary-soft/50"
                    >
                      <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block leading-snug font-medium [overflow-wrap:anywhere]">{item.place}</span>
                        <span className="block text-xs text-muted-foreground">
                          {plural(item.count, "wpis", "wpisy", "wpisów")}
                          {item.latest ? ` · ostatni ${formatFullDate(item.latest)}` : ""}
                        </span>
                      </span>
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </Modal>
  );
}

/** Miejsce, do którego lista jest zawężona, z wyjściem z powrotem do wszystkich wpisów. */
export function PlaceChip({ place, count, clear }: { place: string; count: number; clear: Route }) {
  return (
    // Długa nazwa skraca się w obrębie strony: bez `max-w-full` wiersz o własnej szerokości rozpycha widok na telefonie.
    <p className="flex max-w-full min-w-0 items-center gap-1 self-start rounded-full border border-primary/25 bg-primary-soft/40 py-0.5 pr-0.5 pl-3 text-sm" data-testid="place-chip">
      <MapPin className="size-3.5 shrink-0 text-primary" aria-hidden />
      <span className="sr-only">Miejsce: </span>
      <span className="min-w-0 truncate font-medium" title={place}>
        {place}
      </span>
      <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground">· {plural(count, "wpis", "wpisy", "wpisów")}</span>
      <Button asChild variant="ghost" size="icon-sm" className="shrink-0 rounded-full pointer-coarse:size-10">
        <a href={href(clear)} aria-label="Pokaż wpisy ze wszystkich miejsc">
          <X />
        </a>
      </Button>
    </p>
  );
}
