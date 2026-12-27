import { AI_PROVIDER_META, AI_SUBSCRIPTION_META, type AiChannel, type AiLimits, type AiLogin, type AiProvider, type AiProviderStatus, type AiProvidersReport } from "@skryba/core";
import { Check, ChevronDown, Copy, ExternalLink, KeyRound, LogIn, LogOut, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { BackendError } from "../backend/types.ts";
import { channelLabel } from "../lib/assistant.ts";
import { limitsSummary, momentLabel, windowLine } from "../lib/limits.ts";
import { sync, useSync } from "../sync.ts";
import { Group, Row } from "./settings-parts.tsx";

/**
 * Połączenia serwera z dostawcami modeli: klucz API wpisany w aplikacji albo subskrypcja autora w oficjalnym
 * narzędziu firmy na serwerze. Stan zna tylko serwer (`GET /api/ai/providers`); klucz po zapisaniu nie wraca
 * do przeglądarki, widać jego końcówkę. Logowanie do ChatGPT prowadzi narzędzie Codex, a aplikacja pokazuje
 * adres i kod; logowania do claude.ai aplikacja nie prowadzi (Anthropic na to nie pozwala), podaje polecenie.
 *
 * Przy subskrypcji karta pokazuje limit planu, tak jak podało go narzędzie firmy. Przy kluczu nie pokazuje salda:
 * żadna z firm nie podaje go kluczowi API. Mówi za to, gdy firma odmówiła prośbie z braku środków, i prowadzi do
 * strony rozliczeń.
 */

/** Tak często aplikacja pyta serwer, czy autor dokończył logowanie na stronie dostawcy. */
const LOGIN_POLL_MS = 2500;

const KEY_PLACEHOLDER: Record<AiProvider, string> = { anthropic: "sk-ant-…", openai: "sk-…" };
const KEY_VARIABLE: Record<AiProvider, string> = { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY" };
const TOOL_VARIABLE: Record<AiProvider, string> = { anthropic: "SKRYBA_CLAUDE_CMD", openai: "SKRYBA_CODEX_CMD" };
const TOOL_COMMAND: Record<AiProvider, string> = { anthropic: "claude", openai: "codex" };

function failure(error: unknown, fallback: string): string {
  // Serwer sprzed tego wydania odpowiada na nieznany adres kodem 404.
  if (error instanceof BackendError && error.status === 404) return "Serwer w tej wersji nie pozwala ustawiać połączeń w aplikacji: zna tylko klucze ze swoich zmiennych.";
  if (error instanceof BackendError) return error.message;
  return fallback;
}

/** Jedno zdanie o tym, jak firma jest połączona. */
function headline(status: AiProviderStatus): string {
  if (!status.channel) return "Niepołączono";
  if (status.channel === "subscription") {
    const { account, plan } = status.subscription;
    return `Połączono: ${channelLabel(status.provider, "subscription")}${account ? ` · ${account}` : ""}${plan ? ` · plan ${plan}` : ""}`;
  }
  return status.key.source === "app" ? `Połączono: klucz API wpisany tutaj (…${status.key.hint ?? ""})` : "Połączono: klucz API ze zmiennych serwera";
}

/** Drugie zdanie nagłówka: to, co o drodze, którą idą zadania, warto wiedzieć bez rozwijania karty. */
function caution(status: AiProviderStatus, now: Date): string {
  if (status.channel === "key" && status.key.noFunds) return "Konto API bez środków albo po limicie wydatków";
  if (status.channel === "subscription" && status.subscription.limits) {
    const summary = limitsSummary(status.subscription.limits, now);
    return summary ? `Limit planu: ${summary}` : "";
  }
  return "";
}

export function ProvidersGroup() {
  const { link } = useSync();
  const online = link === "online";
  const [report, setReport] = useState<AiProvidersReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  /** Przyjmuje stan po zmianie i każe reszcie aplikacji zapytać serwer, z kim jest teraz połączony. */
  const accept = useCallback((next: AiProvidersReport) => {
    if (!alive.current) return;
    setReport(next);
    setError(null);
    void sync().reloadInfo();
  }, []);

  const load = useCallback(
    (fresh: boolean) => {
      setLoading(true);
      return Promise.resolve()
        .then(() => sync().backend.aiProviders(fresh))
        .then(accept, (reason: unknown) => {
          if (alive.current) setError(failure(reason, "Serwer nie podał stanu połączeń."));
        })
        .finally(() => {
          if (alive.current) setLoading(false);
        });
    },
    [accept],
  );

  useEffect(() => {
    if (online) void load(false);
  }, [online, load]);

  // Logowanie kończy się na stronie dostawcy, poza aplikacją: dopóki trwa, aplikacja dopytuje serwer.
  const waiting = report?.providers.some((status) => status.subscription.login?.phase === "waiting") ?? false;
  useEffect(() => {
    if (!waiting || !online) return;
    const timer = setInterval(() => {
      void Promise.resolve()
        .then(() => sync().backend.aiProviders(false))
        .then(accept, () => {});
    }, LOGIN_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, online, accept]);

  return (
    <Group
      title="Dostawcy"
      action={
        <Button variant="ghost" size="sm" disabled={!online || loading} onClick={() => void load(true)}>
          <RefreshCw className={cn(loading && "animate-spin")} /> Sprawdź ponownie
        </Button>
      }
    >
      <Row
        title="Skąd Skryba bierze modele"
        hint="Każdą firmę połączysz kluczem API (płacisz od tokenu) albo własną subskrypcją, przez oficjalne narzędzie tej firmy zainstalowane na serwerze. Klucz i logowanie zostają na serwerze: nie trafiają do biblioteki, na inne urządzenia ani do kopii."
        status={error ?? (!online && !report ? "Stan połączeń pojawi się po połączeniu z serwerem." : "")}
      />
      {report?.providers.map((status) => <ProviderCard key={status.provider} status={status} online={online} onChange={accept} />)}
    </Group>
  );
}

function ProviderCard({ status, online, onChange }: { status: AiProviderStatus; online: boolean; onChange(next: AiProvidersReport): void }) {
  const { provider } = status;
  const meta = AI_PROVIDER_META[provider];
  const mobile = useIsMobile();
  const details = useId();
  // Firma bez połączenia czeka rozwinięta: jedyne, co da się przy niej zrobić, to ją połączyć.
  const [open, setOpen] = useState(status.channel === null || status.subscription.login !== undefined);
  const both = status.key.source !== null && status.subscription.signedIn;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const warning = caution(status, new Date());

  /** Jedna zmiana naraz; odpowiedź serwera jest nowym stanem, a błąd zdaniem w wierszu. */
  const run = (work: () => Promise<AiProvidersReport>, done = "") => {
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

  return (
    <div data-testid={`provider-${provider}`} data-channel={status.channel ?? "none"}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 px-4 py-3.5">
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-sm font-medium">
            {meta.company} <span className="font-normal text-muted-foreground">· {meta.assistant}</span>
          </p>
          <p className="mt-0.5 flex items-start gap-2 text-[0.8125rem] leading-relaxed text-muted-foreground" data-testid="provider-headline">
            <span className={cn("mt-[0.45em] size-2 shrink-0 rounded-full", status.channel ? "bg-add" : "bg-ink-3")} aria-hidden />
            <span className="min-w-0 break-words">{headline(status)}</span>
          </p>
          {warning && (
            <p className="mt-0.5 pl-4 text-[0.8125rem] leading-relaxed text-muted-foreground" data-testid="provider-caution">
              {warning}
            </p>
          )}
        </div>
        <Button variant="outline" size="sm" aria-expanded={open} aria-controls={details} onClick={() => setOpen(!open)}>
          {open ? "Zwiń" : "Ustaw"} <ChevronDown className={cn("transition-transform", open && "rotate-180")} />
        </Button>
      </div>
      {open && (
        <div id={details} className="border-t bg-muted/30">
          <div className="divide-y">
            <KeyRow status={status} disabled={!online || busy} stack={mobile} run={run} />
            <SubscriptionRow status={status} disabled={!online || busy} run={run} />
            {status.subscription.signedIn && <LimitsRow provider={provider} limits={status.subscription.limits} />}
            {both && (
              <Row title="Zadania idą przez" hint="Działa i klucz, i subskrypcja. Kluczem płacisz od tokenu; subskrypcja zużywa limit Twojego planu.">
                <ToggleGroup
                  type="single"
                  variant="outline"
                  size="sm"
                  spacing={0}
                  disabled={!online || busy}
                  value={status.channel ?? "key"}
                  onValueChange={(value) => value && void run(() => sync().backend.changeAiProvider(provider, { prefer: value as AiChannel }))}
                  aria-label={`Droga zadań do ${meta.company}`}
                >
                  <ToggleGroupItem value="key">Klucz API</ToggleGroupItem>
                  <ToggleGroupItem value="subscription">Subskrypcja</ToggleGroupItem>
                </ToggleGroup>
              </Row>
            )}
          </div>
          <p role="status" className="border-t px-4 py-2.5 text-[0.8125rem] leading-relaxed text-muted-foreground empty:hidden" data-testid="provider-note">
            {note}
          </p>
        </div>
      )}
    </div>
  );
}

type Run = (work: () => Promise<AiProvidersReport>, done?: string) => Promise<boolean>;

/** Limit planu zalogowanej subskrypcji: okna, ile z każdego zużyto i kiedy liczy się od nowa. */
function LimitsRow({ provider, limits }: { provider: AiProvider; limits: AiLimits | undefined }) {
  const tool = AI_SUBSCRIPTION_META[provider].tool;
  const now = new Date();
  // Claude Code nie odpowiada na pytanie o limit: mówi o nim tylko przy okazji prośby, więc stan bywa dawny.
  const onlyWithRequests = provider === "anthropic";
  if (!limits) {
    return (
      <Row
        stack
        title="Limit planu"
        hint={
          onlyWithRequests
            ? `${tool} podaje limit tylko razem z odpowiedzią na prośbę: pokaże się tutaj po pierwszym zadaniu wysłanym przez subskrypcję.`
            : `${tool} nie podał teraz limitu planu. „Sprawdź ponownie” zapyta jeszcze raz.`
        }
      />
    );
  }
  const lines = limits.windows.map((window) => windowLine(window, now));
  return (
    <Row
      stack
      title="Limit planu"
      hint={
        <>
          {limits.reached && !lines.some((line) => line.stale) && <span className="font-medium text-foreground">Limit jest wyczerpany: zadania tą drogą nie przejdą, dopóki okno się nie odnowi. </span>}
          Stan {momentLabel(limits.at, now)}
          {onlyWithRequests ? `, z ostatniej prośby wysłanej tą drogą: ${tool} podaje go tylko razem z odpowiedzią.` : ", prosto od OpenAI."}
        </>
      }
    >
      {lines.length > 0 && (
        <ul className="flex w-full flex-col gap-2.5" data-testid="provider-limits">
          {lines.map((line) => (
            <li key={line.name} className="flex flex-col gap-1 text-[0.8125rem] leading-relaxed">
              <span className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span className="font-medium first-letter:uppercase">{line.name}</span>
                <span className="text-muted-foreground tabular-nums">
                  {line.stale ? `było ${line.used}%` : `zużyte ${line.used}%`}
                  {line.reset && ` · ${line.reset}`}
                </span>
              </span>
              <Progress value={line.stale ? 0 : line.used} aria-label={`${line.name}: zużyte ${line.used}%`} className="h-1.5" />
            </li>
          ))}
        </ul>
      )}
    </Row>
  );
}

function KeyRow({ status, disabled, stack, run }: { status: AiProviderStatus; disabled: boolean; stack: boolean; run: Run }) {
  const { provider } = status;
  const company = AI_PROVIDER_META[provider].company;
  const [key, setKey] = useState("");
  const hint =
    status.key.source === "app"
      ? `Zapisany na serwerze klucz kończy się na …${status.key.hint ?? ""}. Nowy klucz go zastąpi${__DEMO__ ? "" : "; całego klucza aplikacja już nie pokaże"}.`
      : status.key.source === "env"
        ? `Serwer ma klucz w swojej zmiennej ${KEY_VARIABLE[provider]}. Klucz wpisany tutaj będzie używany zamiast niego.`
        : `Klucz z konsoli ${company}. Serwer sprawdzi go u dostawcy, zanim zapisze.`;
  const save = () => {
    const value = key.trim();
    if (!value) return;
    void run(() => sync().backend.changeAiProvider(provider, { apiKey: value }), "Klucz zapisany.").then((saved) => saved && setKey(""));
  };
  const billing = (
    <a className="font-medium text-foreground underline underline-offset-2" href={AI_PROVIDER_META[provider].billing} target="_blank" rel="noreferrer">
      rozliczeniach {company}
    </a>
  );
  return (
    <Row
      stack={stack}
      title="Klucz API"
      hint={
        <>
          {__DEMO__ ? `${hint} W wersji pokazowej klucz nigdzie nie idzie i znika z kartą.` : hint}
          {status.key.source !== null && (
            <span className="mt-1.5 block" data-testid="provider-funds">
              {status.key.noFunds && (
                <span className="font-medium text-foreground">
                  Ostatnia prośba wysłana tym kluczem wróciła z odmową ({momentLabel(status.key.noFunds, new Date())}): na koncie skończyły się środki albo osiągnęło ono limit wydatków.{" "}
                </span>
              )}
              Salda konta {company} nie podaje kluczowi API, więc Skryba go nie pokaże: sprawdzisz je w {billing}. Ile poszło przez Skrybę w tym miesiącu, mówi „Zużycie” niżej.
            </span>
          )}
        </>
      }
    >
      <Input
        type="password"
        autoComplete="off"
        spellCheck={false}
        data-1p-ignore
        value={key}
        onChange={(event) => setKey(event.target.value)}
        onKeyDown={(event) => event.key === "Enter" && save()}
        placeholder={KEY_PLACEHOLDER[provider]}
        maxLength={400}
        aria-label={`Klucz API ${company}`}
        className="min-w-0 bg-background sm:w-56"
      />
      <Button size="sm" disabled={disabled || key.trim().length === 0} onClick={save}>
        <KeyRound /> Zapisz
      </Button>
      {status.key.source === "app" && (
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => void run(() => sync().backend.changeAiProvider(provider, { apiKey: null }), "Klucz usunięty z serwera.")}>
          Usuń
        </Button>
      )}
    </Row>
  );
}

function SubscriptionRow({ status, disabled, run }: { status: AiProviderStatus; disabled: boolean; run: Run }) {
  const { provider, subscription } = status;
  const { tool, plan } = AI_SUBSCRIPTION_META[provider];
  const title = `Subskrypcja (${tool})`;
  if (!subscription.installed) {
    return (
      <Row
        stack
        title={title}
        hint={`Na serwerze nie ma narzędzia ${tool} (polecenie „${TOOL_COMMAND[provider]}”), które niesie ${plan === "subskrypcja ChatGPT" ? "subskrypcję ChatGPT" : "subskrypcję Claude"}. Zainstaluj je tak, żeby usługa Skryby mogła je uruchomić, albo wskaż jego ścieżkę zmienną ${TOOL_VARIABLE[provider]} i uruchom serwer ponownie.`}
      />
    );
  }
  const version = subscription.version ? ` ${tool} ${subscription.version}.` : "";
  if (subscription.signedIn) {
    const who = [subscription.account, subscription.plan ? `plan ${subscription.plan}` : ""].filter(Boolean).join(", ");
    return (
      <Row
        stack={!subscription.canSignIn}
        title={title}
        hint={
          <>
            Zalogowano{who ? `: ${who}` : ""}.{version} Zadania tą drogą nie mają kosztu od tokenu, zużywają limit planu.
            {!subscription.canSignIn && subscription.commands && <CommandLine label={`Wylogujesz w terminalu serwera${subscription.commands.as ? "" : ", jako użytkownik, na którym działa Skryba"}:`} command={subscription.commands.signOut} />}
          </>
        }
      >
        {subscription.canSignIn && (
          <Button variant="outline" size="sm" disabled={disabled} onClick={() => void run(() => sync().backend.aiLogout(provider), "Wylogowano.")}>
            <LogOut /> Wyloguj
          </Button>
        )}
      </Row>
    );
  }
  if (!subscription.canSignIn) {
    return (
      <Row
        stack
        title={title}
        hint={
          <>
            Zadania mogą iść w ramach Twojej subskrypcji Claude, bez opłat od tokenu.{version} Anthropic nie pozwala innym aplikacjom prowadzić logowania do claude.ai, więc Skryba go nie
            prowadzi: zaloguj {tool} sam, w terminalu serwera,{" "}
            {subscription.commands?.as
              ? `poleceniem poniżej. Uruchamia ono narzędzie jako „${subscription.commands.as}”, czyli konto, na którym działa Skryba: logowanie z innego konta zostawiłoby pliki, których serwer nie przeczyta.`
              : "jako użytkownik, na którym działa Skryba."}{" "}
            Potem naciśnij „Sprawdź ponownie”.
            {subscription.commands && <CommandLine label="Polecenie logowania:" command={subscription.commands.signIn} />}
          </>
        }
      />
    );
  }
  const login = subscription.login;
  if (login?.phase === "waiting") return <LoginSteps provider={provider} login={login} title={title} disabled={disabled} run={run} />;
  return (
    <Row
      title={title}
      hint={`Zaloguj się kontem ChatGPT, a zadania pójdą w ramach Twojej subskrypcji, bez opłat od tokenu.${version}`}
      status={login?.phase === "failed" ? `Logowanie się nie udało: ${login.message ?? "spróbuj jeszcze raz"}` : ""}
    >
      <Button size="sm" disabled={disabled} onClick={() => void run(() => sync().backend.aiLogin(provider, { method: "code" }))}>
        <LogIn /> Zaloguj
      </Button>
    </Row>
  );
}

/** Logowanie w toku: adres do otwarcia i kod do wpisania albo pole na adres, na którym zatrzymała się przeglądarka. */
function LoginSteps({ provider, login, title, disabled, run }: { provider: AiProvider; login: AiLogin; title: string; disabled: boolean; run: Run }) {
  const [callback, setCallback] = useState("");
  const finish = () => {
    if (callback.trim()) void run(() => sync().backend.aiLogin(provider, { callback: callback.trim() }));
  };
  return (
    <div className="flex flex-col gap-3 px-4 py-3.5" data-testid="provider-login" data-method={login.method}>
      <p className="text-sm font-medium">{title}: logowanie</p>
      <ol className="flex list-decimal flex-col gap-2.5 pl-5 text-[0.8125rem] leading-relaxed text-muted-foreground">
        {/* Kod stoi przed stroną: w aplikacji zainstalowanej na telefonie strona logowania zasłania Skrybę i kodu już nie widać. */}
        {login.method === "code" && (
          <li>
            Skopiuj ten kod:
            <span className="mt-1.5 flex flex-wrap items-center gap-2">
              <span className="rounded-md border bg-background px-2.5 py-1 font-mono text-base tracking-widest text-foreground select-all" data-testid="provider-code">
                {login.code}
              </span>
              <CopyButton text={login.code ?? ""} label="Kopiuj kod" />
            </span>
          </li>
        )}
        <li>
          {login.method === "code" ? "Otwórz stronę logowania OpenAI, zaloguj się kontem ChatGPT i wklej tam kod." : "Otwórz stronę logowania OpenAI i zaloguj się kontem ChatGPT."}
          <span className="mt-1.5 block">
            <Button asChild variant="outline" size="sm">
              <a
                href={login.url}
                target="_blank"
                rel="noreferrer"
                // Bez czekania na schowek: przejście ma zostać zwykłym naciśnięciem odnośnika, a kod i tak stoi wyżej.
                onClick={() => void (login.method === "code" && login.code ? navigator.clipboard?.writeText(login.code).catch(() => {}) : undefined)}
              >
                <ExternalLink /> {login.method === "code" ? "Skopiuj kod i otwórz stronę" : "Otwórz stronę logowania"}
              </a>
            </Button>
          </span>
        </li>
        {login.method === "browser" && (
          <li>
            Po zalogowaniu przeglądarka zatrzyma się na stronie, która się nie wczyta: jej adres zaczyna się od <span className="font-mono text-foreground">http://localhost:1455/</span>. Skopiuj cały ten adres
            i wklej tutaj.
            <span className="mt-1.5 flex flex-wrap gap-2">
              <Input
                value={callback}
                onChange={(event) => setCallback(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && finish()}
                placeholder="http://localhost:1455/…"
                autoComplete="off"
                spellCheck={false}
                maxLength={8000}
                aria-label="Adres, na którym zatrzymała się przeglądarka"
                className="min-w-0 flex-1 basis-56 bg-background"
              />
              <Button size="sm" disabled={disabled || callback.trim().length === 0} onClick={finish}>
                Dokończ
              </Button>
            </span>
          </li>
        )}
        <li>{login.method === "code" ? "Po zalogowaniu zamknij tamtą stronę i wróć tutaj: Skryba sama zauważy, że logowanie się udało." : "Wróć tutaj: ta strona sama zauważy, że logowanie się udało."}</li>
      </ol>
      <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">
        {login.method === "code"
          ? "Jeśli strona OpenAI nie przyjmuje kodu, włącz logowanie kodem urządzenia w ustawieniach bezpieczeństwa ChatGPT albo użyj drugiego sposobu."
          : "Adres zawiera jednorazowy kod logowania: wklej go tylko tutaj."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => void run(() => sync().backend.aiLogin(provider, { method: login.method === "code" ? "browser" : "code" }))}>
          {login.method === "code" ? "Inny sposób: przez adres strony" : "Inny sposób: kodem"}
        </Button>
        <Button variant="ghost" size="sm" disabled={disabled} onClick={() => void run(() => sync().backend.cancelAiLogin(provider))}>
          Przerwij logowanie
        </Button>
      </div>
    </div>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => {
        // Schowek bywa niedostępny (strona bez HTTPS, odmowa przeglądarki): tekst stoi obok i da się go zaznaczyć.
        void navigator.clipboard?.writeText(text).then(
          () => setCopied(true),
          () => {},
        );
      }}
    >
      {copied ? <Check /> : <Copy />} {copied ? "Skopiowano" : label}
    </Button>
  );
}

/** Polecenie dla terminala serwera: do zaznaczenia i skopiowania, łamane tam, gdzie się nie mieści. */
function CommandLine({ label, command }: { label: string; command: string }) {
  return (
    <span className="mt-2 flex flex-col gap-1.5">
      <span>{label}</span>
      <code className="block rounded-md border bg-background px-2.5 py-1.5 font-mono text-xs leading-relaxed break-all text-foreground select-all" data-testid="provider-command">
        {command}
      </code>
      <span>
        <CopyButton text={command} label="Kopiuj polecenie" />
      </span>
    </span>
  );
}
