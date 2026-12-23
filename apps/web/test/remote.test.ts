import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ServerMessage } from "@skryba/core";
import { remoteBackend } from "../src/backend/remote.ts";

/** Gniazdo na niby: test sam decyduje, co serwer mówi i kiedy połączenie się zamyka. */
class FakeSocket {
  static opened: FakeSocket[] = [];
  onmessage: ((message: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readonly url: string;
  constructor(url: URL | string) {
    this.url = String(url);
    FakeSocket.opened.push(this);
  }
  say(message: ServerMessage): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  close(): void {
    this.onclose?.();
  }
}

const last = () => FakeSocket.opened.at(-1) as FakeSocket;
/** Co odpowiada serwer na zwykłe pytanie o siebie: 200, 401 albo brak sieci. */
let info: number | "brak sieci" = 200;

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.opened = [];
  info = 200;
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      if (info === "brak sieci") throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify(info === 200 ? { user: "autor" } : { error: "nie" }), { status: info });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Otwiera kanał i zbiera to, co aplikacja dowiaduje się o połączeniu. */
function connect() {
  const statuses: string[] = [];
  const stop = remoteBackend.connect(
    () => 7,
    () => {},
    (status, blocked) => statuses.push(blocked ? `${status} (serwer odpowiada)` : status),
  );
  /** Bieżące połączenie zamyka się; potem mija czas do następnej próby. */
  const drop = async () => {
    last().close();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(60_000);
  };
  return { statuses, stop, drop };
}

test("serwer odpowiada, a kanału nie otwiera: trzecia próba z rzędu mówi, że to nie brak sieci", async () => {
  const { statuses, stop, drop } = connect();
  expect(last().url).toMatch(/^ws:\/\/[^/]+\/api\/ws\?after=7$/);
  await drop();
  await drop();
  expect(statuses).toEqual(["offline", "offline"]);
  await drop();
  await drop();
  expect(statuses).toEqual(["offline", "offline", "offline (serwer odpowiada)", "offline (serwer odpowiada)"]);
  expect(FakeSocket.opened).toHaveLength(5);

  // kanał w końcu się otwiera: licznik zaczyna od nowa
  last().say({ t: "hello", seq: 7 });
  expect(statuses.at(-1)).toBe("online");
  await drop();
  await drop();
  expect(statuses.slice(-2)).toEqual(["offline", "offline"]);
  stop();
});

test("brak sieci, wygasłe logowanie i polecenie zaczęcia od nowa to nie zablokowany kanał", async () => {
  const { statuses, stop, drop } = connect();
  // bez sieci nie odpowiada ani kanał, ani serwer
  info = "brak sieci";
  for (let i = 0; i < 4; i++) await drop();
  expect(statuses).toEqual(["offline", "offline", "offline", "offline"]);
  // wygasła sesja ma własny stan
  info = 401;
  for (let i = 0; i < 4; i++) await drop();
  expect(statuses.slice(4)).toEqual(["auth", "auth", "auth", "auth"]);
  // serwer, który każe zacząć od migawki, odezwał się: kanał działa
  info = 200;
  for (let i = 0; i < 4; i++) {
    last().say({ t: "reset" });
    await drop();
  }
  expect(statuses.slice(8)).toEqual(["offline", "offline", "offline", "offline"]);
  // dwie ciche próby, potem jedna rozmowa: liczy się tylko nieprzerwany ciąg
  await drop();
  await drop();
  last().say({ t: "hello", seq: 7 });
  await drop();
  await drop();
  await drop();
  expect(statuses.slice(-3)).toEqual(["offline", "offline", "offline"]);
  stop();
});
