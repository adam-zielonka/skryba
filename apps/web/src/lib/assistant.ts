import { AI_PROVIDER_META, AI_SUBSCRIPTION_META, type AiChannel, type AiProvider, type AiTask, type ServerInfo, aiChoice, aiModelName, aiProviderOf } from "@skryba/core";
import { type SyncState, sync } from "../sync.ts";

/**
 * Kto wykonuje zadanie. Zdania przy narzędziach mówią, dokąd idzie tekst, więc nazwa ma zgadzać się z modelem,
 * który autor wybrał dla tego zadania. Zdania o wszystkich zadaniach naraz (koszt, statystyki, historia) mówią „AI”.
 */

type Known = Pick<SyncState, "library" | "info">;

/** Nazwa modelu do pokazania: z listy Skryby albo z modeli, które autor dopisał w ustawieniach. */
export const modelName = (id: string, known: Pick<Known, "library"> = sync().getState()): string => aiModelName(id, known.library.prefs.ai);

/** Model zadania; `null`, dopóki serwer nie powiedział, jaki ma domyślny, a autor nie wybrał własnego. */
function taskModel({ library, info }: Known, task: AiTask): string | null {
  return aiChoice(library.prefs.ai, task, info?.ai.model ?? "").model || null;
}

/** „Claude” albo „GPT”: nieodmienne, więc pasuje do każdego zdania („do GPT”, „GPT czyta”). */
export function assistantName(task: AiTask, known: Known = sync().getState()): string {
  return AI_PROVIDER_META[aiProviderOf(taskModel(known, task) ?? "")].assistant;
}

/** Firmy, z którymi serwer jest połączony. Serwer sprzed modeli OpenAI podaje tylko, że klucz ma, i jest to klucz Anthropic. */
export const serverProviders = (info: ServerInfo): readonly AiProvider[] => info.ai.providers ?? (info.ai.available ? ["anthropic"] : []);

/** Którędy serwer wysyła zadania do tej firmy; starszy serwer zna tylko klucze. `null`, gdy firma nie jest połączona. */
export function serverChannel(info: ServerInfo, provider: AiProvider): AiChannel | null {
  if (!serverProviders(info).includes(provider)) return null;
  return info.ai.channels?.[provider] ?? "key";
}

/** Czy to zadanie idzie teraz przez subskrypcję autora: wtedy nie ma kosztu od tokenu, jest limit planu. */
export function viaSubscription(task: AiTask, known: Known = sync().getState()): boolean {
  const model = known.info ? taskModel(known, task) : null;
  return !!known.info && !!model && serverChannel(known.info, aiProviderOf(model)) === "subscription";
}

/** Jak nazwać drogę, którą idzie zadanie: „klucz API” albo „subskrypcja ChatGPT (Codex)”. */
export const channelLabel = (provider: AiProvider, channel: AiChannel): string =>
  channel === "key" ? "klucz API" : `${AI_SUBSCRIPTION_META[provider].plan} (${AI_SUBSCRIPTION_META[provider].tool})`;

/** Dlaczego serwer nie wykona teraz tego zadania; `null`, gdy wykona albo jeszcze nie wiadomo. */
export function aiMissing(task: AiTask, known: Known = sync().getState()): string | null {
  if (!known.info) return null;
  const providers = serverProviders(known.info);
  if (providers.length === 0) return "Serwer nie jest połączony z żadnym dostawcą modeli, więc funkcje AI są wyłączone. Połączenie ustawisz w Ustawieniach → AI i dyktowanie.";
  const model = taskModel(known, task);
  if (!model || providers.includes(aiProviderOf(model))) return null;
  return `To zadanie ma wykonać ${modelName(model, known)}, a serwer nie jest połączony z ${AI_PROVIDER_META[aiProviderOf(model)].company}. Wybierz inny model albo połącz tę firmę w Ustawieniach → AI i dyktowanie.`;
}
