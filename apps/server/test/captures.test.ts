import assert from "node:assert/strict";
import { test } from "node:test";
import type { AnyDraftEvent } from "@skryba/core";
import type { Ai } from "../src/ai.ts";
import { AiError } from "../src/ai.ts";
import { CaptureProcessor } from "../src/captures.ts";
import { loadConfig } from "../src/config.ts";
import { Engine } from "../src/engine.ts";
import { Store } from "../src/store.ts";
import { tempDir } from "./tmp.ts";

let n = 0;
function ev<T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"]): AnyDraftEvent {
  n += 1;
  return { id: `c${n}`, at: `2026-12-20T10:00:${String(n % 60).padStart(2, "0")}.000Z`, device: "test", type, payload } as AnyDraftEvent;
}

function setup() {
  const store = new Store(tempDir("test"));
  const engine = new Engine(store);
  const blob = store.putBlob(Buffer.from("zdjęcie"), "image/jpeg", "kartka.jpg");
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 400 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
    await new Promise((resolve) => setTimeout(resolve, 20));
  };
  return { store, engine, blob, until };
}

test("notatka dopisana przez autora w trakcie przepisywania zostaje nad przepisaną kartką", async () => {
  const { store, engine, blob, until } = setup();
  let release: () => void = () => {};
  const waiting = new Promise<void>((resolve) => (release = resolve));
  const suggested: string[] = [];
  const ai = {
    available: true,
    ready: () => true,
    model: "próbny",
    choice: () => ({ model: "próbny", effort: "medium" }),
    transcribePhotos: async () => {
      await waiting;
      return { entries: [{ text: "Schody w latarni mają sto stopni.", date: null, time: null, pages: [1] }] };
    },
    suggestFiling: async (text: string) => {
      suggested.push(text);
      return { shelf: null, title: "", reason: "" };
    },
  } as unknown as Ai;
  new CaptureProcessor(engine, store, ai, null);

  engine.dispatch([ev("capture.added", { captureId: "k1", kind: "photo", text: "", blobs: [blob] })], true);
  await until(() => engine.state.captures.k1?.status === "processing");
  // Autor nie czeka na wynik: zapisuje własne zdanie, zanim Claude skończy czytać kartkę.
  assert.deepEqual(engine.dispatch([ev("capture.text-set", { captureId: "k1", text: "Do rozdziału trzeciego.", seen: "" })], true).rejected, []);
  release();
  await until(() => engine.state.captures.k1?.engine !== undefined);

  assert.equal(engine.state.captures.k1?.text, "Do rozdziału trzeciego.\n\nSchody w latarni mają sto stopni.");
  assert.equal(engine.state.captures.k1?.status, "ready");
  assert.deepEqual(suggested, ["Do rozdziału trzeciego.\n\nSchody w latarni mają sto stopni."], "podpowiedź zbioru widzi całość");

  // Ponowne przepisanie tej samej kartki niczego nie dubluje.
  const processor = new CaptureProcessor(engine, store, ai, null);
  processor.enqueue("k1");
  await until(() => engine.state.captures.k1?.status === "ready" && suggested.length === 2);
  assert.equal(engine.state.captures.k1?.text, "Do rozdziału trzeciego.\n\nSchody w latarni mają sto stopni.");
  store.close();
});

test("za długi opis błędu albo tytuł od Claude nie gubi całego zdarzenia", async () => {
  const { store, engine, blob, until } = setup();
  let fail = true;
  const ai = {
    available: true,
    ready: () => true,
    model: "próbny",
    choice: () => ({ model: "próbny", effort: "medium" }),
    transcribePhotos: async () => {
      if (fail) throw new AiError(`Claude zwrócił błąd 400: ${"x".repeat(6000)}`);
      return { entries: [{ text: "Przepisana kartka.", date: "2026-03-12", time: "06:15", pages: [1] }] };
    },
    suggestFiling: async () => ({ shelf: null, title: "Tytuł ".repeat(80), reason: "Uzasadnienie. ".repeat(500) }),
  } as unknown as Ai;
  const processor = new CaptureProcessor(engine, store, ai, null);

  engine.dispatch([ev("capture.added", { captureId: "k1", kind: "photo", text: "", blobs: [blob] })], true);
  await until(() => engine.state.captures.k1?.status === "failed");
  // Bez skrócenia zdarzenie o błędzie byłoby odrzucone, a zapisek zostałby na zawsze „w trakcie przepisywania”.
  assert.equal(engine.state.captures.k1?.status, "failed");
  assert.equal(engine.state.captures.k1?.error?.length, 1000);
  assert.match(engine.state.captures.k1?.error ?? "", /^Claude zwrócił błąd 400: x+…$/);

  fail = false;
  processor.enqueue("k1");
  await until(() => engine.state.captures.k1?.suggestion !== undefined);
  const suggestion = engine.state.captures.k1?.suggestion;
  assert.equal(engine.state.captures.k1?.status, "ready");
  // Data i godzina z kartki zostają, nawet gdy tytuł od Claude nie nadaje się na tytuł.
  assert.deepEqual([suggestion?.title, suggestion?.date, suggestion?.time], ["", "2026-03-12", "06:15"]);
  assert.equal(suggestion?.reason.length, 1000);
  store.close();
});

test("kolejka przepisywania przeżywa błąd zapisu zdarzenia i nazwę odziedziczoną po Object", async () => {
  const { store, engine, blob, until } = setup();
  const ai = {
    available: false,
    ready: () => false,
    model: "próbny",
    choice: () => ({ model: "próbny", effort: "medium" }),
    transcribePhotos: async () => ({ entries: [{ text: "Przepisana kartka.", date: null, time: null, pages: [1] }] }),
  } as unknown as Ai;
  engine.dispatch([ev("capture.added", { captureId: "k1", kind: "photo", text: "", blobs: [blob] })], true);
  const processor = new CaptureProcessor(engine, store, ai, null);
  await until(() => engine.state.captures.k1?.status === "ready");
  const count = () => [...store.after(0)].length;
  const before = count();
  assert.equal(before, 3, "dodanie, początek przepisywania i wynik");

  // Identyfikator spoza biblioteki, także taki, który „istnieje” w każdym obiekcie, niczego nie uruchamia.
  for (const id of ["__proto__", "constructor", "nie-ma-takiego"]) processor.enqueue(id);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(count(), before);

  // Zapis zdarzenia się nie udaje (np. pełny dysk): błąd trafia do dziennika serwera, a nie kończy procesu.
  const emit = engine.emit.bind(engine);
  const logged: string[] = [];
  const consoleError = console.error;
  console.error = (...parts: unknown[]) => logged.push(parts.map(String).join(" "));
  let rejections = 0;
  const onRejection = () => (rejections += 1);
  process.on("unhandledRejection", onRejection);
  try {
    engine.emit = () => {
      throw new Error("pełny dysk");
    };
    processor.enqueue("k1");
    await until(() => logged.length > 0);
    assert.match(logged.join("\n"), /Kolejka przepisywania zapisków stanęła/);
    assert.equal(rejections, 0);
    // Po ustąpieniu błędu kolejka działa dalej.
    engine.emit = emit;
    processor.enqueue("k1");
    await until(() => count() >= before + 2);
    assert.equal(engine.state.captures.k1?.status, "ready");
    assert.equal(count(), before + 2, "ponowne przepisanie: początek i wynik");
  } finally {
    engine.emit = emit;
    console.error = consoleError;
    process.off("unhandledRejection", onRejection);
  }
  store.close();
});

test("konfiguracja logowania: ustawienia Cloudflare Access bez znacznika AUD nie wyłączają logowania po cichu", () => {
  const access = { CF_ACCESS_ISSUER: "https://zespol.cloudflareaccess.com", CF_ACCESS_AUD: "znacznik" };
  assert.equal(loadConfig({ SKRYBA_DEV_NO_AUTH: "1" }).auth.mode, "off", "praca lokalna");
  assert.equal(loadConfig(access).auth.mode, "cloudflare-access");
  // Zostawiona linia ze wzoru nie przeszkadza, gdy komplet ustawień Access jest na miejscu.
  assert.equal(loadConfig({ ...access, SKRYBA_DEV_NO_AUTH: "1", SKRYBA_OWNER_EMAIL: "autor@example.com" }).auth.mode, "cloudflare-access");
  // Literówka w nazwie CF_ACCESS_AUD: serwer odmawia startu zamiast ruszyć bez logowania.
  assert.throws(() => loadConfig({ SKRYBA_DEV_NO_AUTH: "1", CF_ACCESS_ISSUER: access.CF_ACCESS_ISSUER, CF_ACCES_AUD: "znacznik" }), /CF_ACCESS_AUD/);
  assert.throws(() => loadConfig({ SKRYBA_DEV_NO_AUTH: "1", SKRYBA_OWNER_EMAIL: "autor@example.com" }), /CF_ACCESS_AUD/);
  assert.throws(() => loadConfig({}), /CF_ACCESS_AUD/);
  assert.throws(() => loadConfig({ CF_ACCESS_AUD: "znacznik" }), /CF_ACCESS_ISSUER/);
  assert.throws(() => loadConfig({ SKRYBA_DEV_NO_AUTH: "1", HOST: "0.0.0.0" }), /localhost/);
  assert.throws(() => loadConfig({ SKRYBA_DEV_NO_AUTH: "1", PORT: "trzy" }), /PORT/);
  assert.throws(() => loadConfig({ SKRYBA_DEV_NO_AUTH: "1", PORT: "70000" }), /PORT/);
  assert.equal(loadConfig({ SKRYBA_DEV_NO_AUTH: "1", PORT: "3010" }).port, 3010);
});

test("konfiguracja: SKRYBA_PUBLIC_HOST przyjmuje adresy aplikacji, a pomyłkę zgłasza przy starcie", () => {
  const local = { SKRYBA_DEV_NO_AUTH: "1" };
  assert.deepEqual(loadConfig(local).publicHosts, []);
  assert.deepEqual(loadConfig({ ...local, SKRYBA_PUBLIC_HOST: "skryba.example.org" }).publicHosts, ["skryba.example.org"]);
  // Adres skopiowany z paska przeglądarki i kilka adresów naraz.
  assert.deepEqual(loadConfig({ ...local, SKRYBA_PUBLIC_HOST: "https://Skryba.Example.org/#/dzis" }).publicHosts, ["skryba.example.org"]);
  assert.deepEqual(loadConfig({ ...local, SKRYBA_PUBLIC_HOST: "skryba.example.org, pisanie.example.org:8443  [::1]:3004" }).publicHosts, [
    "skryba.example.org",
    "pisanie.example.org:8443",
    "[::1]:3004",
  ]);
  assert.deepEqual(loadConfig({ ...local, SKRYBA_PUBLIC_HOST: "  " }).publicHosts, []);
  for (const wrong of ["skryba.example.org/sciezka", "https://", "*.example.org", "skryba_example"]) {
    assert.throws(() => loadConfig({ ...local, SKRYBA_PUBLIC_HOST: wrong }), /SKRYBA_PUBLIC_HOST ma być adresem/, wrong);
  }
});
