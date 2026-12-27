import { AI_MODELS, AI_PROVIDER_META, type AiProvider, type AiTask, type ServerInfo, aiChoice, aiProviderOf } from "@skryba/core";
import { type SyncState, sync } from "../sync.ts";

/**
 * Kto wykonuje zadanie. Zdania przy narzędziach mówią, dokąd idzie tekst, więc nazwa ma zgadzać się z modelem,
 * który autor wybrał dla tego zadania. Zdania o wszystkich zadaniach naraz (koszt, statystyki, historia) mówią „AI”.
 */

type Known = Pick<SyncState, "library" | "info">;

export const modelName = (id: string): string => AI_MODELS.find((model) => model.id === id)?.name ?? id;

/** Model zadania; `null`, dopóki serwer nie powiedział, jaki ma domyślny, a autor nie wybrał własnego. */
function taskModel({ library, info }: Known, task: AiTask): string | null {
  return aiChoice(library.prefs.ai, task, info?.ai.model ?? "").model || null;
}

/** „Claude” albo „GPT”: nieodmienne, więc pasuje do każdego zdania („do GPT”, „GPT czyta”). */
export function assistantName(task: AiTask, known: Known = sync().getState()): string {
  return AI_PROVIDER_META[aiProviderOf(taskModel(known, task) ?? "")].assistant;
}

/** Firmy, do których serwer ma klucz. Serwer sprzed modeli OpenAI podaje tylko, że klucz ma, i jest to klucz Anthropic. */
export const serverProviders = (info: ServerInfo): readonly AiProvider[] => info.ai.providers ?? (info.ai.available ? ["anthropic"] : []);

/** Dlaczego serwer nie wykona teraz tego zadania; `null`, gdy wykona albo jeszcze nie wiadomo. */
export function aiMissing(task: AiTask, known: Known = sync().getState()): string | null {
  if (!known.info) return null;
  const providers = serverProviders(known.info);
  if (providers.length === 0) return "Na serwerze nie ustawiono klucza API, więc funkcje AI są wyłączone.";
  const model = taskModel(known, task);
  if (!model || providers.includes(aiProviderOf(model))) return null;
  return `To zadanie ma wykonać ${modelName(model)}, a na serwerze nie ma klucza API ${AI_PROVIDER_META[aiProviderOf(model)].company}. Wybierz inny model w Ustawieniach → AI i dyktowanie.`;
}
