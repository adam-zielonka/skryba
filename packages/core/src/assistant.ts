/**
 * Którym modelem i z jak głębokim namysłem Skryba wykonuje swoje zadania.
 * Autor ustawia to raz dla wszystkich zadań albo osobno dla każdej grupy; bez ustawień
 * działa model z konfiguracji serwera i namysł dobrany do zadania.
 */

/** Grupy zadań w kolejności, w jakiej pokazują je ustawienia. */
export const AI_TASKS = ["proofread", "define", "coherence", "ask", "describe", "library", "photo", "filing"] as const;
export type AiTask = (typeof AI_TASKS)[number];

/** Głębokość rozumowania: od najszybszej do najwnikliwszej. */
export const AI_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type AiEffort = (typeof AI_EFFORTS)[number];

export const AI_EFFORT_LABEL: Record<AiEffort, string> = {
  low: "Szybkie",
  medium: "Zwykłe",
  high: "Wnikliwe",
  xhigh: "Bardzo wnikliwe",
  max: "Najgłębsze",
};

/** Firmy, do których serwer potrafi wysłać prośbę; każda potrzebuje własnego klucza. */
export const AI_PROVIDERS = ["anthropic", "openai"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/** `company`: komu trafia tekst; `assistant`: jak nazywają go zdania w aplikacji (nieodmienne: „do Claude”, „GPT czyta”). */
export const AI_PROVIDER_META: Record<AiProvider, { company: string; assistant: string; defaultModel: string }> = {
  anthropic: { company: "Anthropic", assistant: "Claude", defaultModel: "claude-opus-5-6" },
  openai: { company: "OpenAI", assistant: "GPT", defaultModel: "gpt-6.2-sol" },
};

/**
 * Czyj jest model. Decyduje nazwa, nie lista: model domyślny z konfiguracji serwera może być spoza niej.
 * Nazwa, która nic nie mówi, zostaje przy Claude, jak zanim doszły modele OpenAI.
 */
export const aiProviderOf = (model: string): AiProvider => (/^(gpt-|chatgpt-|o\d|ft:)/.test(model) ? "openai" : "anthropic");

export interface AiModel {
  id: string;
  name: string;
  /** Jedno zdanie dla autora: czym ten model różni się od pozostałych. */
  note: string;
}

/** Modele do wyboru, u każdej firmy od najtańszego do najmocniejszego. */
export const AI_MODELS: readonly AiModel[] = [
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", note: "najszybszy i wielokrotnie tańszy od pozostałych modeli Claude" },
  { id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6", note: "szybki, o połowę tańszy od Opusa" },
  { id: "claude-opus-5-6", name: "Claude Opus 5.6", note: "wyważony: dobra jakość przy umiarkowanej cenie" },
  { id: "claude-fable-5-2", name: "Claude Fable 5.2", note: "najmocniejszy Claude, dwa razy droższy od Opusa" },
  { id: "gpt-6-luna", name: "GPT-6 Luna", note: "najtańszy model OpenAI, do prostych zadań" },
  { id: "gpt-6.1-terra", name: "GPT-6.1 Terra", note: "szybki, o połowę tańszy od Sol" },
  { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", note: "wyważony model OpenAI do codziennej pracy" },
  { id: "gpt-6.3-astra", name: "GPT-6.3 Astra", note: "najmocniejszy model OpenAI, cztery razy droższy od Sol" },
];

/**
 * Modele, które zeszły z listy, bo wyszedł ich następca w tej samej cenie. Wybór zapisany, gdy
 * jeszcze na niej były, przechodzi na następcę: kto wybrał Sonneta, ma dalej Sonneta, tylko nowszego.
 */
const AI_SUCCESSORS: ReadonlyMap<string, string> = new Map([
  ["claude-opus-5-5", "claude-opus-5-6"],
  ["claude-sonnet-5-5", "claude-sonnet-5-6"],
]);

/** Model, którym dziś wykonuje się wybór zapisany pod tą nazwą. */
export const currentAiModel = (id: string): string => AI_SUCCESSORS.get(id) ?? id;

export const AI_TASK_META: Record<AiTask, { label: string; hint: string; effort: AiEffort }> = {
  proofread: { label: "Korekta", hint: "Ortografia, interpunkcja i gramatyka z poprawkami do przyjęcia.", effort: "medium" },
  define: { label: "Słownik", hint: "Znaczenie zaznaczonego słowa i synonimy.", effort: "low" },
  coherence: { label: "Spójność", hint: "Czy fragment ma sens i zgadza się z resztą tekstu.", effort: "high" },
  ask: { label: "Pytania do tekstu", hint: "Odpowiedzi na własne pytania o to, co napisane.", effort: "medium" },
  describe: { label: "Opis tekstu", hint: "Propozycja tytułu, streszczenia i etykiet w szczegółach tekstu.", effort: "medium" },
  library: { label: "Pytania do biblioteki", hint: "Odpowiedzi z całej biblioteki, ze wskazaniem tekstów i cytatów.", effort: "medium" },
  photo: { label: "Zdjęcia rękopisów", hint: "Przepisywanie kartek i podział serii na wpisy.", effort: "medium" },
  filing: { label: "Porządkowanie zapisków", hint: "Podpowiedź zbioru i tytułu, wygładzanie dyktowania.", effort: "low" },
};

/** Wybór autora; pole pominięte oznacza „domyślnie”. */
export interface AiChoice {
  model?: string;
  effort?: AiEffort;
}

export interface AiPrefs {
  /** true: osobny wybór dla każdej grupy zadań (`tasks`); inaczej jeden dla wszystkich (`all`). */
  perTask?: boolean;
  all?: AiChoice;
  tasks?: Partial<Record<AiTask, AiChoice>>;
}

const isModel = (value: unknown): boolean => typeof value === "string" && AI_MODELS.some((model) => model.id === currentAiModel(value));
const isEffort = (value: unknown): value is AiEffort => (AI_EFFORTS as readonly unknown[]).includes(value);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function choiceError(value: unknown): string | null {
  if (!isRecord(value)) return "Zły zapis wyboru modelu.";
  if (value.model !== undefined && !isModel(value.model)) return "Skryba nie zna takiego modelu.";
  if (value.effort !== undefined && !isEffort(value.effort)) return "Nieznana głębokość rozumowania.";
  return null;
}

/** Powód odrzucenia ustawień albo null, gdy są poprawne. */
export function aiPrefsError(value: unknown): string | null {
  if (!isRecord(value)) return "Złe ustawienia AI.";
  if (value.perTask !== undefined && typeof value.perTask !== "boolean") return "Złe ustawienia AI.";
  if (value.all !== undefined) {
    const reason = choiceError(value.all);
    if (reason) return reason;
  }
  if (value.tasks !== undefined) {
    if (!isRecord(value.tasks)) return "Złe ustawienia AI.";
    for (const [task, choice] of Object.entries(value.tasks)) {
      if (!(AI_TASKS as readonly string[]).includes(task)) return "Nieznane zadanie AI.";
      const reason = choiceError(choice);
      if (reason) return reason;
    }
  }
  return null;
}

function cleanChoice(value: unknown): AiChoice {
  const choice: AiChoice = {};
  if (!isRecord(value)) return choice;
  if (typeof value.model === "string") choice.model = currentAiModel(value.model);
  if (isEffort(value.effort)) choice.effort = value.effort;
  return choice;
}

/** Ustawienia w postaci, w jakiej trzyma je biblioteka: tylko znane pola, bez pustych wyborów. */
export function cleanAiPrefs(value: AiPrefs): AiPrefs {
  const prefs: AiPrefs = {};
  if (value.perTask === true) prefs.perTask = true;
  const all = cleanChoice(value.all);
  if (Object.keys(all).length > 0) prefs.all = all;
  const tasks: Partial<Record<AiTask, AiChoice>> = {};
  for (const task of AI_TASKS) {
    const choice = cleanChoice(value.tasks?.[task]);
    if (Object.keys(choice).length > 0) tasks[task] = choice;
  }
  if (Object.keys(tasks).length > 0) prefs.tasks = tasks;
  return prefs;
}

/**
 * Model i namysł dla jednego zadania. Model, którego ta wersja nie zna (wybrany w nowszej),
 * ustępuje domyślnemu z serwera — zadanie ma się wykonać, a nie odbić od nazwy. Model zastąpiony
 * nowszym wydaniem ustępuje następcy. Model firmy, której klucza serwer nie ma, zostaje: zastąpienie go
 * wysłałoby teksty do innej firmy, niż wybrał autor, więc zadanie kończy się wtedy błędem.
 */
export function aiChoice(prefs: AiPrefs | undefined, task: AiTask, defaultModel: string): { model: string; effort: AiEffort } {
  const choice = (prefs?.perTask ? prefs.tasks?.[task] : prefs?.all) ?? {};
  return {
    model: choice.model !== undefined && isModel(choice.model) ? currentAiModel(choice.model) : defaultModel,
    effort: choice.effort ?? AI_TASK_META[task].effort,
  };
}
