import { type BackupStatus, type CopiesReport, GIT_COPY_SCHEDULES, type GitCopySchedule, type GitCopyStatus } from "@skryba/core";
import { Download, GitBranch, History, KeyRound, RefreshCw, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { BackendError } from "../backend/types.ts";
import { BACKUP_LEVEL_LABEL, SCHEDULE_LABEL, backupLevel, backupSummary, backupWarning, gitCopySummary, gitPushSummary } from "../lib/copies.ts";
import { momentLabel } from "../lib/limits.ts";
import { href } from "../lib/router.ts";
import { sync, useSync } from "../sync.ts";
import { CopyButton, Group, Row } from "./settings-parts.tsx";

/**
 * Kopie biblioteki, o których wie serwer (`GET /api/copies`): kopia zapasowa katalogu danych, którą robi program
 * poza Skrybą i której stan aplikacja tylko czyta, oraz kopia w repozytorium Git, którą serwer prowadzi sam i którą
 * ustawia się tutaj: harmonogram, adres repozytorium poza serwerem i klucz. Klucza prywatnego przeglądarka nie
 * dostaje nigdy; widać jego publiczną połowę, do wpisania w ustawieniach repozytorium.
 */

/** Tak często aplikacja pyta serwer, czy kopia, która właśnie trwa, już się skończyła. */
const RUN_POLL_MS = 1500;

function failure(error: unknown, fallback: string): string {
  // Serwer sprzed tego wydania odpowiada na nieznany adres kodem 404.
  if (error instanceof BackendError && error.status === 404) return "Serwer w tej wersji nie podaje jeszcze stanu kopii.";
  if (error instanceof BackendError) return error.message;
  return fallback;
}

export function CopiesSection() {
  const { link } = useSync();
  const online = link === "online";
  const [report, setReport] = useState<CopiesReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  const accept = useCallback((next: CopiesReport) => {
    if (!alive.current) return;
    setReport(next);
    setError(null);
  }, []);

  const load = useCallback(() => {
    setLoading(true);
    return Promise.resolve()
      .then(() => sync().backend.copies())
      .then(accept, (reason: unknown) => {
        if (alive.current) setError(failure(reason, "Serwer nie podał stanu kopii."));
      })
      .finally(() => {
        if (alive.current) setLoading(false);
      });
  }, [accept]);

  useEffect(() => {
    if (online) void load();
  }, [online, load]);

  // Kopia kończy się na serwerze, poza tym pytaniem: dopóki trwa, aplikacja dopytuje o jej stan.
  const running = report?.git.running ?? false;
  useEffect(() => {
    if (!running || !online) return;
    const timer = setInterval(() => {
      void Promise.resolve()
        .then(() => sync().backend.copies())
        .then(accept, () => {});
    }, RUN_POLL_MS);
    return () => clearInterval(timer);
  }, [running, online, accept]);

  const waiting = error ?? (!online && !report ? "Stan kopii pojawi się po połączeniu z serwerem." : !report ? "Pytam serwer o kopie…" : "");
  return (
    <>
      <Group
        title="Kopia zapasowa serwera"
        action={
          <Button variant="ghost" size="sm" disabled={!online || loading} onClick={() => void load()}>
            <RefreshCw className={cn(loading && "animate-spin")} /> Odśwież
          </Button>
        }
      >
        {!report && <Row title="Cała biblioteka z historią i załącznikami" status={waiting} />}
        {report && report.backups.length === 0 && (
          <Row
            title="Serwer nie wie o żadnej kopii zapasowej"
            hint="Kopię całego katalogu danych (dziennik zdarzeń z historią wersji, zdjęcia i nagrania) robi program ustawiony na serwerze, nie Skryba. Gdy taki program zostawia w katalogu danych plik backup-status.json, jego stan widać tutaj; jak go zapisać, mówi instrukcja wdrożenia. Bez tego pliku nie da się stąd powiedzieć, czy kopia istnieje."
          />
        )}
        {report?.backups.map((backup, index) => (
          // Dwie kopie mogą nazywać się tak samo; ich kolejność w pliku jest stała.
          // biome-ignore lint/suspicious/noArrayIndexKey: pozycja w pliku stanu jest jedynym stałym wyróżnikiem
          <BackupRow key={index} backup={backup} />
        ))}
      </Group>
      {report && <GitCopyGroup status={report.git} online={online} onChange={accept} />}
      <Group title="Kopia do pliku">
        <Row title="Pobierz bibliotekę" hint="Archiwum zip ze wszystkimi tekstami i zapiskami pobierasz na to urządzenie w sekcji „Biblioteka”. Tam też wgrasz je z powrotem.">
          <Button asChild variant="outline" size="sm">
            <a href={href({ name: "settings", section: "biblioteka" })}>
              <Download /> Biblioteka
            </a>
          </Button>
        </Row>
      </Group>
    </>
  );
}

function BackupRow({ backup }: { backup: BackupStatus }) {
  const now = new Date();
  const level = backupLevel(backup, now);
  const warning = backupWarning(backup, now);
  return (
    <Row
      title={backup.name}
      hint={`${backupSummary(backup, now)}${sync().backend.demo ? " W wersji pokazowej ta kopia jest przykładowa." : ""}`}
      status={
        warning ? (
          <span className="font-medium text-warn" data-testid="backup-warning">
            <TriangleAlert className="mr-1 inline size-3.5 align-[-0.15em]" aria-hidden />
            {warning}
          </span>
        ) : (
          ""
        )
      }
    >
      <span className="flex items-center gap-2 text-sm whitespace-nowrap" data-testid="backup-level" data-level={level}>
        <span className={cn("size-2 rounded-full", level === "ok" ? "bg-add" : "bg-warn")} aria-hidden />
        {BACKUP_LEVEL_LABEL[level]}
      </span>
    </Row>
  );
}

function GitCopyGroup({ status, online, onChange }: { status: GitCopyStatus; online: boolean; onChange(next: CopiesReport): void }) {
  const mobile = useIsMobile();
  const now = new Date();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [remote, setRemote] = useState(status.remote ?? "");
  /** Wymiana klucza odcina wysyłkę do czasu wpisania nowego w repozytorium, więc przycisk pyta drugi raz. */
  const [sure, setSure] = useState(false);
  /** Odbudowa historii zastępuje wszystkie dotychczasowe wpisy, także poza serwerem: przycisk też pyta drugi raz. */
  const [sureRebuild, setSureRebuild] = useState(false);
  // Adres zapisany na innym urządzeniu albo zdjęty: pole idzie za serwerem, dopóki autor w nim nie pisze.
  const known = useRef(status.remote);
  useEffect(() => {
    if (known.current === status.remote) return;
    known.current = status.remote;
    setRemote(status.remote ?? "");
  }, [status.remote]);

  /** Jedna zmiana naraz; odpowiedź serwera jest nowym stanem, a błąd zdaniem pod grupą. */
  const run = (work: () => Promise<CopiesReport>, done = "") => {
    setBusy(true);
    setNote("");
    return Promise.resolve()
      .then(work)
      .then(
        (next) => {
          onChange(next);
          setNote(done);
          return true;
        },
        (reason: unknown) => {
          setNote(failure(reason, "Nie udało się zapisać zmiany."));
          return false;
        },
      )
      .finally(() => setBusy(false));
  };

  const off = !online || busy || status.running || !!status.unavailable;
  const address = remote.trim();
  const failed = status.last && !status.last.ok ? status.last : null;
  const demo = sync().backend.demo;
  return (
    <Group title="Kopia w repozytorium Git">
      <Row
        title="Teksty jako pliki z historią zmian"
        hint={`Serwer zapisuje wszystkie teksty jako pliki Markdown w repozytorium Git w swoim katalogu danych, a każdą zapisaną wersję tekstu dopisuje do jego historii osobnym wpisem, z datą zmiany i jej opisem (jedna sesja pisania to jeden wpis). Tekst z zapisku o dawnej dacie, na przykład kartka sfotografowana po latach, stoi pod tą datą. Teksty da się potem czytać bez Skryby, a ich historię każdym narzędziem Gita. Tekst wyrzucony do kosza znika z plików i zostaje w historii. Nie ma tu zapisków z Zebranych, zdjęć ani nagrań, więc ta kopia nie zastępuje kopii zapasowej serwera.${demo ? " W wersji pokazowej nic nie jest zapisywane ani wysyłane." : ""}`}
        status={status.unavailable ? <span className="font-medium text-warn">{status.unavailable}</span> : online ? "" : "Bez połączenia z serwerem widać stan sprzed jego utraty, a zmienić niczego się nie da."}
      >
        <GitBranch className="size-4 text-muted-foreground max-sm:hidden" aria-hidden />
      </Row>
      <Row
        stack={mobile}
        title="Jak często"
        hint={
          status.schedule === "off"
            ? "Serwer nie robi tej kopii sam. Zrobisz ją przyciskiem niżej."
            : `Kopia bez zmian w tekstach nie zostawia wpisu.${status.next ? ` Następna: ${momentLabel(status.next, now)}.` : ""}`
        }
      >
        <Select value={status.schedule} disabled={off} onValueChange={(value) => void run(() => sync().backend.changeGitCopy({ schedule: value as GitCopySchedule }))}>
          <SelectTrigger size="sm" className="w-[13rem] max-sm:w-full max-sm:min-w-0" aria-label="Jak często serwer robi kopię w repozytorium Git">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {GIT_COPY_SCHEDULES.map((schedule) => (
              <SelectItem key={schedule} value={schedule}>
                {SCHEDULE_LABEL[schedule]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Row>
      <Row
        title="Ostatnia kopia"
        hint={gitCopySummary(status, now)}
        status={
          status.running ? (
            "Kopia trwa…"
          ) : failed ? (
            <span className="text-warn" data-testid="copy-failure">
              <TriangleAlert className="mr-1 inline size-3.5 align-[-0.15em]" aria-hidden />
              <span className="font-medium">Ostatnia próba, {momentLabel(failed.at, now)}, się nie udała.</span> <span className="whitespace-pre-line break-words">{failed.message}</span>
            </span>
          ) : (
            ""
          )
        }
      >
        <Button variant="outline" size="sm" disabled={off} onClick={() => void run(() => sync().backend.runGitCopy())}>
          <RefreshCw className={cn(status.running && "animate-spin")} /> {status.running ? "Kopia trwa" : "Zrób kopię teraz"}
        </Button>
      </Row>
      {status.history === "partial" && (
        <Row
          stack={mobile}
          title="Historia sprzed włączenia kopii"
          hint={`Historia tego repozytorium zaczyna się w dniu, w którym kopia została włączona. Serwer może odbudować ją od początku biblioteki: każda wersja każdego tekstu dostanie własny wpis z datą zmiany, także tekstów, które są dziś w koszu.${demo ? " W wersji pokazowej to tylko przykład." : ""}`}
          status={
            sureRebuild
              ? `Dotychczasowe wpisy znikną${status.push ? ", także z repozytorium poza serwerem: wysyłka zastąpi tam całą historię (git push --force)" : ""}. Naciśnij jeszcze raz, żeby odbudować.`
              : ""
          }
        >
          <Button
            variant="outline"
            size="sm"
            disabled={off}
            data-testid="copy-rebuild"
            onClick={() => {
              if (!sureRebuild) return setSureRebuild(true);
              setSureRebuild(false);
              void run(() => sync().backend.runGitCopy({ rebuild: true }));
            }}
          >
            <History /> {sureRebuild ? "Odbuduj mimo to" : "Odbuduj historię"}
          </Button>
        </Row>
      )}
      <Row
        stack
        title="Repozytorium poza serwerem"
        hint={
          <>
            Adres SSH prywatnego repozytorium, do którego kopia ma wychodzić, na przykład <span className="font-mono text-foreground">git@github.com:ty/kopia-skryby.git</span>. Wysyłka wynosi wszystkie teksty poza ten serwer,
            otwartym tekstem, i zostawia je w historii repozytorium także po usunięciu tutaj: repozytorium musi być prywatne. Puste pole zdejmuje adres.
            {status.hostKeys.length > 0 && (
              <span className="mt-1.5 block" data-testid="copy-host-keys">
                Klucz serwera repozytorium, zapamiętany przy pierwszym połączeniu: <span className="font-mono break-all text-foreground">{status.hostKeys.join("; ")}</span>. Porównaj go z tym, który podaje właściciel
                serwera. Gdy serwer go zmieni, wysyłka stanie; zapisanie adresu jeszcze raz przyjmuje nowy.
              </span>
            )}
          </>
        }
      >
        <form
          className="flex w-full flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => sync().backend.changeGitCopy({ remote: address || null }), address ? "Adres zapisany." : "Adres zdjęty: kopia zostaje na serwerze.");
          }}
        >
          {/* Najmniejsza szerokość, przy której podpowiedź mieści się cała: na telefonie przycisk schodzi do następnego wiersza. */}
          <Input
            value={remote}
            onChange={(event) => setRemote(event.target.value)}
            disabled={off}
            placeholder="git@serwer:ty/kopia.git"
            aria-label="Adres SSH repozytorium kopii"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={300}
            className="min-w-58 flex-1 bg-background font-mono"
          />
          <Button type="submit" variant="outline" size="sm" className="pointer-coarse:h-10" disabled={off || address === (status.remote ?? "")}>
            Zapisz adres
          </Button>
        </form>
      </Row>
      <Row
        stack
        title="Klucz serwera"
        hint={
          status.publicKey
            ? "Serwer łączy się z repozytorium tym kluczem. Dodaj go w ustawieniach repozytorium jako klucz wdrożeniowy (deploy key) z prawem zapisu, tylko do tego jednego repozytorium. To publiczna połowa: prywatna zostaje w katalogu danych serwera i aplikacja jej nie pokazuje."
            : "Serwer łączy się z repozytorium własnym kluczem, bez hasła. Utwórz go tutaj, a potem dodaj w ustawieniach repozytorium jako klucz wdrożeniowy (deploy key) z prawem zapisu."
        }
        status={sure ? "Stary klucz przestanie działać: wysyłka stanie, dopóki nie dodasz nowego w ustawieniach repozytorium. Naciśnij jeszcze raz, żeby go wymienić." : ""}
      >
        <div className="flex w-full flex-col gap-2">
          {status.publicKey && (
            <code className="block rounded-md border bg-background px-2.5 py-1.5 font-mono text-xs leading-relaxed break-all text-foreground select-all" data-testid="copy-public-key">
              {status.publicKey}
            </code>
          )}
          <div className="flex flex-wrap gap-2">
            {status.publicKey && <CopyButton text={status.publicKey} label="Kopiuj klucz" />}
            <Button
              variant="outline"
              size="sm"
              disabled={off}
              onClick={() => {
                if (status.publicKey && !sure) return setSure(true);
                setSure(false);
                void run(() => sync().backend.newGitCopyKey(), "Klucz utworzony. Dodaj go w ustawieniach repozytorium, zanim włączysz wysyłkę.");
              }}
            >
              <KeyRound /> {!status.publicKey ? "Utwórz klucz" : sure ? "Wymień mimo to" : "Wymień klucz"}
            </Button>
          </div>
        </div>
      </Row>
      <Row title="Wysyłaj po każdej kopii" hint={gitPushSummary(status, now)}>
        <Switch
          checked={status.push}
          disabled={off || (!status.push && (status.remote === null || status.publicKey === null))}
          onCheckedChange={(push) => void run(() => sync().backend.changeGitCopy({ push }), push ? "Wysyłka włączona: pierwsza pójdzie z następną kopią." : "Wysyłka wyłączona.")}
          aria-label="Wysyłaj kopię do repozytorium poza serwerem"
        />
      </Row>
      <p role="status" className="px-4 py-2.5 text-[0.8125rem] leading-relaxed text-muted-foreground empty:hidden" data-testid="copy-note">
        {note}
      </p>
    </Group>
  );
}
