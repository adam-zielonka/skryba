import { type ServerStatus, aiModelName } from "@skryba/core";
import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { BackendError } from "../backend/types.ts";
import { uptimeLabel } from "../lib/copies.ts";
import { momentLabel } from "../lib/limits.ts";
import { href } from "../lib/router.ts";
import { sync, useSync } from "../sync.ts";
import { Group, Row, Status } from "./settings-parts.tsx";

/**
 * Serwer, na którym leży biblioteka (`GET /api/server`): co działa, od kiedy, kto ma dostęp i co ustawia się poza
 * aplikacją. Wyłącznie do czytania. Logowanie, adres aplikacji, katalog danych i polecenie przepisujące nagrania
 * zostają w pliku środowiska serwera celowo: pierwsze dwa decydują o tym, kto wejdzie do biblioteki (pomyłka
 * odcięłaby autora albo otworzyła ją innym), a polecenie jest programem, który serwer uruchamia.
 */

const count = new Intl.NumberFormat("pl-PL");
const value = "text-sm font-medium tabular-nums";
const mono = "font-mono text-foreground";

function failure(error: unknown): string {
  // Serwer sprzed tego wydania odpowiada na nieznany adres kodem 404.
  if (error instanceof BackendError && error.status === 404) return "Serwer w tej wersji nie podaje jeszcze swojego stanu.";
  if (error instanceof BackendError) return error.message;
  return "Serwer nie podał swojego stanu.";
}

/** Zdanie o tym, czy aplikacja na urządzeniu i serwer są z tego samego wydania. */
function versionHint(server: string, app: string): string {
  if (!app || server === app) return "Ta sama co aplikacja na tym urządzeniu.";
  return `Aplikacja na tym urządzeniu ma wersję ${app}. Po wdrożeniu nowego wydania otwarte karty dostają je przy następnym wczytaniu; sprawdzisz to w „O projekcie”.`;
}

export function ServerSection() {
  const { link, info } = useSync();
  const online = link === "online";
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const load = useCallback(() => {
    setLoading(true);
    return Promise.resolve()
      .then(() => sync().backend.serverStatus())
      .then(
        (next) => {
          if (!alive.current) return;
          setStatus(next);
          setError(null);
        },
        (reason: unknown) => {
          if (alive.current) setError(failure(reason));
        },
      )
      .finally(() => {
        if (alive.current) setLoading(false);
      });
  }, []);
  useEffect(() => {
    if (online) void load();
  }, [online, load]);

  const now = new Date();
  const demo = sync().backend.demo;
  return (
    <>
      <Group
        title="Stan"
        action={
          <Button variant="ghost" size="sm" disabled={!online || loading} onClick={() => void load()}>
            <RefreshCw className={cn(loading && "animate-spin")} /> Odśwież
          </Button>
        }
      >
        {!status && <Row title="Serwer" status={error ?? (online ? "Pytam serwer o jego stan…" : "Stan serwera pojawi się po połączeniu.")} />}
        {status && (
          <>
            <Row title="Wersja serwera" hint={`${versionHint(status.version, __PROJECT__.version)}${demo ? " Wersja pokazowa nie ma serwera: te wiersze są przykładowe." : ""}`}>
              <span className={value}>{status.version}</span>
            </Row>
            <Row title="Działa bez przerwy" hint={`Od ostatniego startu usługi: ${momentLabel(status.startedAt, now)}. Wdrożenie nowego wydania i restart serwera zaczynają liczyć od nowa.`}>
              <span className={value}>{uptimeLabel(status.startedAt, now)}</span>
            </Row>
            <Row title="Dziennik zdarzeń" hint="Numer ostatniej zmiany, którą serwer przyjął. Z tego dziennika powstaje cała biblioteka; ile zajmuje, mówi „Miejsce na dysku” w sekcji „Biblioteka”.">
              <span className={value}>nr {count.format(status.seq)}</span>
            </Row>
            <Row title="Połączone urządzenia" hint="Karty i urządzenia z otwartą Skrybą, które dostają teraz zmiany na żywo, razem z tym.">
              <span className={value}>{status.devices}</span>
            </Row>
          </>
        )}
      </Group>

      {status && (
        <>
          <Group title="Dostęp">
            {/* Wartości dowolnej długości (konto, adres, ścieżka) stoją pod opisem: obok niego nie łamią się i rozpychają okno na telefonie. */}
            <Row stack title="Zalogowano jako" hint="Tak serwer rozpoznaje tę przeglądarkę.">
              <span className="text-sm font-medium break-all">{info?.user ?? "—"}</span>
            </Row>
            <Row
              title="Logowanie"
              hint={
                status.auth === "cloudflare-access"
                  ? "Serwer wpuszcza tylko żądania z ważnym, podpisanym tokenem Cloudflare Access. Kto może się zalogować, czym i na jak długo, ustawia się w panelu Cloudflare, nie tutaj."
                  : "Tryb lokalny: serwer słucha tylko na swoim komputerze i nikogo nie pyta o logowanie."
              }
            >
              <span className="text-sm font-medium">{status.auth === "cloudflare-access" ? "Cloudflare Access" : "Wyłączone"}</span>
            </Row>
            <Row
              stack
              title="Adres aplikacji"
              hint={
                status.hosts.length > 0
                  ? "Z ustawienia SKRYBA_PUBLIC_HOST. Zmiany w bibliotece i kanał na żywo serwer przyjmuje tylko ze strony otwartej pod tym adresem."
                  : "Serwer poznaje swój adres z nagłówków pośrednika. Zmiany w bibliotece i kanał na żywo przyjmuje tylko ze strony otwartej pod własnym adresem; gdy pośrednik podaje inny, ustawia się go w SKRYBA_PUBLIC_HOST."
              }
            >
              <span className="text-sm font-medium break-all">{status.hosts.length > 0 ? status.hosts.join(", ") : location.host}</span>
            </Row>
          </Group>

          <Group title="Ustawiane na serwerze">
            <Row
              title="Czego nie zmienisz stąd"
              hint="Logowanie, adres aplikacji, katalog danych i program do przepisywania nagrań leżą w pliku środowiska serwera i działają po restarcie usługi. To celowe: pierwsze decydują o tym, kto wejdzie do biblioteki, a ostatnie jest poleceniem, które serwer uruchamia. Resztę (dostawców AI, kopie, modele, zdania o autorze) ustawiasz w aplikacji."
            />
            <Row
              stack
              title="Katalog danych"
              hint={
                <>
                  Baza z dziennikiem zdarzeń, zdjęcia i nagrania, klucze dostawców AI i kopia w repozytorium Git. To ten katalog ma obejmować kopia zapasowa serwera. Zmienna <span className={mono}>SKRYBA_DATA_DIR</span>.
                  {status.account && <> Serwer działa na koncie <span className={mono}>{status.account}</span>.</>}
                </>
              }
            >
              <span className="font-mono text-sm break-all">{status.dataDir}</span>
            </Row>
            <Row
              title="Przepisywanie nagrań"
              hint={
                <>
                  Polecenie programu, który zamienia nagranie na tekst, w zmiennej <span className={mono}>SKRYBA_WHISPER_CMD</span>. {status.transcription ? "Jest ustawione." : "Nie jest ustawione: nagrania zostają w Zebranych bez przepisanej treści."}
                </>
              }
            >
              <Status on={status.transcription} />
            </Row>
            <Row
              title="Model domyślny"
              hint={
                <>
                  {status.model.set ? "Podany wprost w zmiennej " : "Idzie za połączonym dostawcą; wprost podaje go zmienna "}
                  <span className={mono}>SKRYBA_MODEL</span>. Obowiązuje tam, gdzie w „AI i dyktowanie” nie wybrano innego.
                </>
              }
            >
              <Button asChild variant="outline" size="sm">
                <a href={href({ name: "settings", section: "claude" })}>{aiModelName(status.model.id)}</a>
              </Button>
            </Row>
            <Row
              title="Skrypty w terminalu"
              hint="Wgrywanie tekstów z repozytorium Git, Dziennika Apple i OneNote oraz wymiana bazy na odtworzoną z kopii działają tylko przy zatrzymanym serwerze, więc uruchamia się je w jego terminalu; opisuje je instrukcja w kodzie źródłowym. Pliki .md, .txt, .docx i archiwum zip wgrasz w sekcji „Biblioteka”."
            />
            <Row title="Środowisko" hint="Wersja Node, na której działa serwer.">
              <span className={value}>Node {status.runtime}</span>
            </Row>
          </Group>
        </>
      )}
    </>
  );
}
