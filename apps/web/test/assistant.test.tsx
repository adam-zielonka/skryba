import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act } from "react";
import type { AiProvider } from "@skryba/core";
import { aiMissing, assistantName, serverProviders } from "../src/lib/assistant.ts";
import { button, click, created, draft, fakeClaude, fakeServer, hasButton, host, launch, openWork, page, shutdown, sync, type, until } from "./harness.tsx";

/**
 * Modele GPT obok Claude: narzędzie nazywa tego, do kogo naprawdę idzie tekst, a model bez klucza na serwerze
 * zatrzymuje zadanie przed wysłaniem, zamiast oddać je drugiej firmie.
 */

const { disk } = vi.hoisted(() => ({ disk: new Map<string, unknown>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  set: async (key: string, value: unknown) => void disk.set(key, value),
  del: async (key: string) => void disk.delete(key),
  keys: async () => [...disk.keys()],
}));

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  history.replaceState(null, "", location.pathname);
});

afterEach(shutdown);

const panel = () => host.querySelector('aside[aria-label="Zapytaj o tekst"]') as HTMLElement;
const info = (providers?: AiProvider[], model = "claude-opus-5-6") => ({ user: "autor", ai: { available: true, model, ...(providers ? { providers } : {}) }, transcription: { available: false, engine: "" } });

function server(ai: object, providers?: AiProvider[]) {
  const made = fakeServer({ claude: true });
  made.seed(draft("shelf.set", { shelf: "Powieść", kind: "book" }), created("a", "Latarnik", "Mgła zeszła nad ranem.", { shelf: "Powieść" }), draft("prefs.set", { ai }));
  made.backend.info = async () => info(providers);
  return made;
}

test("pytanie zadane modelowi GPT: przycisk, oczekiwanie i notatka z odpowiedzi mówią o GPT", async () => {
  const made = server({ perTask: true, tasks: { ask: { model: "gpt-6.2-sol" } } }, ["anthropic", "openai"]);
  const calls = fakeClaude(made);
  await openWork(made.backend, "a");
  await click(button("Zapytaj"));
  await until(() => panel() !== null, "panel pytań");
  expect(assistantName("ask")).toBe("GPT");
  expect(assistantName("proofread")).toBe("Claude");
  expect(panel().textContent).not.toContain("Claude");
  await type(document.querySelector('[aria-label="Pytanie o tekst"]'), "Kto czeka?");
  await click(button("Zapytaj GPT", panel()));
  expect(panel().textContent).toContain("GPT odpowiada…");
  // Zmiana modelu w trakcie nie zmienia tego, kto odpowiedział na wysłane już pytanie.
  await act(async () => void sync.dispatch("prefs.set", { ai: null }));
  await calls[0]?.reply("Nikt.");
  await until(() => panel().textContent?.includes("Nikt.") ?? false, "odpowiedź");
  await click(button("Zachowaj jako notatkę", panel()));
  const note = Object.values(sync.getState().library.works).find((work) => work.id !== "a");
  expect(note?.text).toMatch(/^Odpowiedź GPT z /);
  expect(note?.source).toBe("odpowiedź Claude");
});

test("model bez klucza na serwerze: narzędzie mówi dlaczego i niczego nie wysyła", async () => {
  const made = server({ all: { model: "gpt-6.3-astra" } }, ["anthropic"]);
  fakeClaude(made);
  await openWork(made.backend, "a");
  await click(button("Zapytaj"));
  await until(() => panel()?.textContent?.includes("nie jest połączony z OpenAI") ?? false, "powód");
  expect(panel().textContent).toContain("GPT-6.3 Astra");
  expect(hasButton("Zapytaj GPT", panel())).toBe(false);
});

test("serwer sprzed modeli OpenAI nie podaje firm: ma klucz Anthropic", async () => {
  const made = server({}, undefined);
  await launch(made.backend, "#/ustawienia/claude");
  await until(() => page().includes("Jak wybrać"), "ustawienia modeli");
  const state = sync.getState();
  expect(state.info && serverProviders(state.info)).toEqual(["anthropic"]);
  expect(aiMissing("ask")).toBeNull();
  expect(page()).toContain("Modele GPT pojawią się, gdy połączysz OpenAI w grupie „Dostawcy”.");
  expect(page()).not.toContain("GPT-6.2 Sol");
});

test("z oboma kluczami lista opisuje modele obu firm i mówi, że wybór modelu to wybór firmy", async () => {
  const made = server({ all: { model: "gpt-6-luna" } }, ["anthropic", "openai"]);
  await launch(made.backend, "#/ustawienia/claude");
  await until(() => page().includes("Model GPT-6 Luna."), "podsumowanie");
  expect(page()).toContain("Claude Opus 5.6 — ");
  expect(page()).toContain("GPT-6.3 Astra — ");
  expect(page()).toContain("Claude należy do Anthropic, GPT do OpenAI");
});
