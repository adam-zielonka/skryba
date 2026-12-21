import { Bug, Code, MonitorPlay, Undo2 } from "lucide-react";
import { useState } from "react";
import { countWords } from "@skryba/core";
import { Button } from "@/components/ui/button";
import { deviceName, setDeviceName } from "../device.ts";
import { formatRelative, plural } from "../lib/history.ts";
import { type Theme, getTheme, setTheme } from "../lib/theme.ts";
import { sync, useSync } from "../sync.ts";
import { Page, PageHeader } from "./bits.tsx";
import { Hint } from "./ui.tsx";

const THEMES: { value: Theme; label: string }[] = [
  { value: "auto", label: "Jak w systemie" },
  { value: "light", label: "Papier" },
  { value: "dark", label: "Przy świecy" },
];

const usd = new Intl.NumberFormat("pl-PL", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function Settings() {
  const { library, link, pendingCount, info } = useSync();
  const [theme, setThemeState] = useState(getTheme);
  const [device, setDevice] = useState(deviceName);

  const works = Object.values(library.works);
  const live = works.filter((w) => !w.trashed);
  const trashed = works.filter((w) => w.trashed).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const totalWords = live.reduce((sum, w) => sum + countWords(w.text), 0);
  const month = new Date().toISOString().slice(0, 7);
  const usage = library.usage[month];

  return (
    <Page>
      <PageHeader title="Ustawienia" back={{ name: "home" }} />
      <div className="flex max-w-2xl flex-col gap-8">
          <section className="space-y-3">
            <h2 className="label">Wygląd</h2>
            <div className="inline-flex rounded-lg border border-line p-0.5" role="group" aria-label="Motyw">
              {THEMES.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={theme === option.value}
                  onClick={() => {
                    setTheme(option.value);
                    setThemeState(option.value);
                  }}
                  className={`h-9 rounded-md px-3 text-sm font-medium pointer-coarse:h-10 ${theme === option.value ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="label">To urządzenie</h2>
            <label className="block text-sm">
              <span className="text-ink-2">Nazwa widoczna w historii zmian</span>
              <input
                className="field mt-1 max-w-xs"
                value={device}
                onChange={(e) => setDevice(e.target.value)}
                onBlur={() => {
                  setDeviceName(device);
                  setDevice(deviceName());
                }}
                maxLength={40}
              />
            </label>
            <Hint>
              {link === "online" ? "Połączono z serwerem." : link === "auth" ? "Logowanie wygasło." : "Brak połączenia z serwerem."}{" "}
              {pendingCount > 0
                ? `${plural(pendingCount, "zmiana czeka", "zmiany czekają", "zmian czeka")} na wysłanie.`
                : "Wszystkie zmiany są na serwerze."}
            </Hint>
          </section>

          <section className="space-y-2">
            <h2 className="label">Biblioteka</h2>
            <p className="font-serif text-lg">
              {plural(live.length, "tekst", "teksty", "tekstów")}, {plural(totalWords, "słowo", "słowa", "słów")}
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="label">Claude i przepisywanie</h2>
            {info ? (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-ink-2">Zalogowano jako</dt>
                <dd>{info.user}</dd>
                <dt className="text-ink-2">Korekta, słownik, spójność, zdjęcia</dt>
                <dd>{info.ai.available ? `włączone (${info.ai.model})` : "wyłączone — brak klucza API na serwerze"}</dd>
                <dt className="text-ink-2">Przepisywanie nagrań</dt>
                <dd>{info.transcription.available ? info.transcription.engine : "nie skonfigurowano"}</dd>
                <dt className="text-ink-2">Zużycie API w tym miesiącu</dt>
                <dd className="tabular-nums">
                  {usage ? `${usd.format(usage.costUsd)} · ${plural(usage.calls, "zapytanie", "zapytania", "zapytań")}` : "jeszcze nic"}
                </dd>
              </dl>
            ) : (
              <Hint>Informacje o serwerze pojawią się po połączeniu.</Hint>
            )}
            <Hint>Kwota to szacunek wyliczony z liczby tokenów według cennika; dokładny rachunek pokazuje konsola Anthropic.</Hint>
          </section>

          <section className="space-y-2">
            <h2 className="label">Kosz</h2>
            {trashed.length === 0 ? (
              <Hint>Kosz jest pusty.</Hint>
            ) : (
              <ul className="space-y-1">
                {trashed.map((work) => (
                  <li key={work.id} className="card flex items-center gap-3 px-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-serif text-[16px]">{work.title || "Bez tytułu"}</span>
                      <span className="text-xs text-ink-3">
                        {work.shelf} · zmieniono {formatRelative(work.updatedAt)}
                      </span>
                    </span>
                    <button type="button" className="btn" onClick={() => sync().dispatch("work.untrashed", { workId: work.id })}>
                      <Undo2 className="size-4" aria-hidden /> Przywróć
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <Hint>Teksty w koszu zachowują całą historię. Nic nie jest usuwane na stałe.</Hint>
          </section>
          <About />
      </div>
    </Page>
  );
}

/** Czym jest Skryba, która wersja działa i gdzie szukać kodu. */
function About() {
  const { version, commit, license, repository, demo } = __PROJECT__;
  return (
    <section className="space-y-3" aria-labelledby="about-heading">
      <h2 id="about-heading" className="label">
        O projekcie
      </h2>
      <div className="card space-y-4 p-4 md:p-5">
        <div className="space-y-1.5">
          <p className="font-serif text-xl">Skryba</p>
          <p className="text-[15px] leading-relaxed">
            Warsztat pisarski na komputer i telefon. Książki z konspektem, dzienniki i luźne teksty trzyma w jednym miejscu, pamięta każdą
            wersję i przyjmuje zapiski pisane, dyktowane albo sfotografowane z kartki.
          </p>
        </div>
        <Hint>
          Skryba jest wolnym oprogramowaniem: każdy może uruchomić ją na własnym serwerze i zmieniać według potrzeb. Teksty zostają w bazie
          tego serwera. Do Claude trafia tylko to, co wyślesz narzędziem — korektą, słownikiem, pytaniem o spójność albo zdjęciem do
          przepisania.
        </Hint>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-ink-2">Wersja</dt>
          <dd className="tabular-nums">
            {version || "nieznana"}
            {commit && <span className="text-ink-3"> · {commit}</span>}
            {__DEMO__ && <span className="text-ink-3"> · pokazowa</span>}
          </dd>
          {license && (
            <>
              <dt className="text-ink-2">Licencja</dt>
              <dd>{license}</dd>
            </>
          )}
        </dl>
        {repository && (
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <a href={repository} target="_blank" rel="noreferrer">
                <Code aria-hidden /> Kod źródłowy i instrukcja
              </a>
            </Button>
            {demo && !__DEMO__ && (
              <Button asChild variant="outline" size="sm">
                <a href={demo} target="_blank" rel="noreferrer">
                  <MonitorPlay aria-hidden /> Wersja pokazowa
                </a>
              </Button>
            )}
            <Button asChild variant="outline" size="sm">
              <a href={`${repository}/issues`} target="_blank" rel="noreferrer">
                <Bug aria-hidden /> Zgłoś błąd lub pomysł
              </a>
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
