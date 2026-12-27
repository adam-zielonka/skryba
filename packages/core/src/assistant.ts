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
export const AI_PROVIDER_META: Record<AiProvider, { company: string; assistant: string; defaultModel: string; billing: string }> = {
  // `billing`: strona rozliczeń konta API. Salda żadna z firm nie podaje kluczowi API, więc autor sprawdza je tam.
  anthropic: { company: "Anthropic", assistant: "Claude", defaultModel: "claude-opus-5-6", billing: "https://platform.claude.com/spending/billing" },
  openai: { company: "OpenAI", assistant: "GPT", defaultModel: "gpt-6.2-sol", billing: "https://platform.openai.com/account/billing" },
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
  /** Model dopisany przez autora (`AiPrefs.custom`), nie z listy Skryby. */
  custom?: true;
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

/**
 * Jak zadania docierają do modeli jednej firmy: kluczem API (płatne od tokenu) albo przez subskrypcję autora,
 * którą obsługuje oficjalne narzędzie firmy zainstalowane na serwerze (Claude Code, Codex).
 */
export const AI_CHANNELS = ["key", "subscription"] as const;
export type AiChannel = (typeof AI_CHANNELS)[number];

/** `tool`: narzędzie, które niesie subskrypcję; `plan`: jak autor nazywa to, za co płaci. */
export const AI_SUBSCRIPTION_META: Record<AiProvider, { tool: string; plan: string }> = {
  anthropic: { tool: "Claude Code", plan: "subskrypcja Claude" },
  openai: { tool: "Codex", plan: "subskrypcja ChatGPT" },
};

/**
 * Model dopisany przez autora: nazwa, pod którą zna go API firmy. Czyj jest, mówi sama nazwa (`aiProviderOf`),
 * tak jak przy modelach z listy. Skryba nie zna jego cennika, więc koszt liczy według modelu domyślnego serwera.
 */
export interface AiCustomModel {
  id: string;
  /** Nazwa do pokazania; bez niej widać identyfikator. */
  name?: string;
}

export const MAX_CUSTOM_MODELS = 12;
export const MAX_MODEL_ID = 80;
export const MAX_MODEL_NAME = 60;

/** Identyfikator modelu u dostawcy: litery, cyfry i kilka znaków łączących, bez odstępów. */
const MODEL_ID = /^[a-z0-9][a-z0-9._:/@-]*$/i;
export const isModelId = (value: unknown): value is string => typeof value === "string" && value.length >= 2 && value.length <= MAX_MODEL_ID && MODEL_ID.test(value);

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
  /** Modele dopisane przez autora, obok listy `AI_MODELS`. Całość zastępuje poprzednią listę. */
  custom?: AiCustomModel[];
}

const isListed = (id: string): boolean => AI_MODELS.some((model) => model.id === currentAiModel(id));
const isModel = (value: unknown, custom: readonly AiCustomModel[] | undefined): boolean =>
  typeof value === "string" && (isListed(value) || (custom ?? []).some((model) => model.id === value));

/** Modele do wyboru: lista Skryby, a za nią modele dopisane przez autora. */
export function aiModels(prefs: AiPrefs | undefined): readonly AiModel[] {
  const custom = cleanCustom(prefs?.custom);
  if (custom.length === 0) return AI_MODELS;
  return [...AI_MODELS, ...custom.map((model): AiModel => ({ id: model.id, name: model.name ?? model.id, note: "dopisany przez Ciebie; Skryba nie zna jego cennika", custom: true }))];
}

/** Nazwa modelu do pokazania: z listy, z modeli autora, a gdy nie ma go nigdzie, sam identyfikator. */
export const aiModelName = (id: string, prefs?: AiPrefs): string => aiModels(prefs).find((model) => model.id === id)?.name ?? id;

/** Dlaczego tego modelu nie da się dopisać; `null`, gdy można. Zdanie dla autora, przy polu. */
export function customModelError(id: string, prefs: AiPrefs | undefined): string | null {
  if (!isModelId(id)) return "Nazwa modelu to litery, cyfry, kropki i myślniki, bez odstępów, tak jak podaje ją dostawca.";
  if (isListed(id)) return "Ten model jest już na liście Skryby.";
  const custom = cleanCustom(prefs?.custom);
  if (custom.some((model) => model.id === id)) return "Ten model jest już dopisany.";
  if (custom.length >= MAX_CUSTOM_MODELS) return `Dopisać można najwyżej ${MAX_CUSTOM_MODELS} modeli. Usuń któryś, żeby dodać następny.`;
  return null;
}

/**
 * Lista autora w postaci, w jakiej trzyma ją biblioteka. Model, który tymczasem wszedł na listę Skryby,
 * i powtórzenie znikają po cichu, zamiast odrzucać całe ustawienia: nowsza wersja programu może dodać
 * do listy model, który autor miał dopisany.
 */
function cleanCustom(value: unknown): AiCustomModel[] {
  if (!Array.isArray(value)) return [];
  const models: AiCustomModel[] = [];
  for (const item of value) {
    if (!isRecord(item) || !isModelId(item.id) || isListed(item.id) || models.some((model) => model.id === item.id)) continue;
    const name = typeof item.name === "string" ? item.name.trim().slice(0, MAX_MODEL_NAME) : "";
    models.push(name ? { id: item.id, name } : { id: item.id });
    if (models.length >= MAX_CUSTOM_MODELS) break;
  }
  return models;
}
const isEffort = (value: unknown): value is AiEffort => (AI_EFFORTS as readonly unknown[]).includes(value);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function choiceError(value: unknown, custom: readonly AiCustomModel[]): string | null {
  if (!isRecord(value)) return "Zły zapis wyboru modelu.";
  if (value.model !== undefined && !isModel(value.model, custom)) return "Skryba nie zna takiego modelu.";
  if (value.effort !== undefined && !isEffort(value.effort)) return "Nieznana głębokość rozumowania.";
  return null;
}

/** Powód odrzucenia ustawień albo null, gdy są poprawne. */
export function aiPrefsError(value: unknown): string | null {
  if (!isRecord(value)) return "Złe ustawienia AI.";
  if (value.perTask !== undefined && typeof value.perTask !== "boolean") return "Złe ustawienia AI.";
  if (value.custom !== undefined) {
    if (!Array.isArray(value.custom) || value.custom.length > MAX_CUSTOM_MODELS) return `Dopisać można najwyżej ${MAX_CUSTOM_MODELS} modeli.`;
    for (const model of value.custom) {
      if (!isRecord(model) || !isModelId(model.id)) return "Zła nazwa dopisanego modelu.";
      if (model.name !== undefined && (typeof model.name !== "string" || model.name.length > MAX_MODEL_NAME)) return "Zła nazwa dopisanego modelu.";
    }
  }
  const custom = cleanCustom(value.custom);
  if (value.all !== undefined) {
    const reason = choiceError(value.all, custom);
    if (reason) return reason;
  }
  if (value.tasks !== undefined) {
    if (!isRecord(value.tasks)) return "Złe ustawienia AI.";
    for (const [task, choice] of Object.entries(value.tasks)) {
      if (!(AI_TASKS as readonly string[]).includes(task)) return "Nieznane zadanie AI.";
      const reason = choiceError(choice, custom);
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
  const custom = cleanCustom(value.custom);
  if (custom.length > 0) prefs.custom = custom;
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
    model: choice.model !== undefined && isModel(choice.model, prefs?.custom) ? currentAiModel(choice.model) : defaultModel,
    effort: choice.effort ?? AI_TASK_META[task].effort,
  };
}
