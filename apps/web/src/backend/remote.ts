import type {
  AiProvidersReport,
  AnyDraftEvent,
  BlobRef,
  CopiesReport,
  PostEventsResponse,
  RevisionList,
  RevisionText,
  ServerInfo,
  ServerMessage,
  ServerStatus,
  Snapshot,
  StorageReport,
} from "@skryba/core";
import { type Backend, BackendError, type LinkStatus } from "./types.ts";

/** Po tylu nieudanych z rzędu próbach otwarcia kanału, przy serwerze, który odpowiada, aplikacja mówi o tym autorowi. */
const BLOCKED_ATTEMPTS = 3;

/** Błąd oznaczający, że sesja Cloudflare Access wygasła i trzeba zalogować się ponownie. */
export class AuthExpired extends BackendError {
  constructor() {
    super("Sesja logowania wygasła.", 401);
  }
}

async function send(path: string, init: RequestInit = {}): Promise<Response> {
  let response: Response;
  try {
    // redirect: "manual" pozwala odróżnić przekierowanie do logowania od braku sieci.
    response = await fetch(path, { ...init, redirect: "manual", credentials: "same-origin" });
  } catch {
    throw new BackendError("Brak połączenia z serwerem.", 0);
  }
  if (response.type === "opaqueredirect" || response.status === 401) throw new AuthExpired();
  if (!response.ok) {
    let message = `Serwer odpowiedział błędem ${response.status}.`;
    try {
      const body = (await response.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      /* odpowiedź bez JSON-a: zostaje ogólny komunikat */
    }
    throw new BackendError(message, response.status);
  }
  return response;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  return (await (await send(path, init)).json()) as T;
}

function post<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * Zapytanie do modelu. Serwer podtrzymuje połączenie pustymi wierszami, a wynik przysyła
 * w ostatnim; błąd, który wyszedł już po wysłaniu nagłówków, ma tam postać `{ error, status }`.
 */
async function postSlow<T>(path: string, body: unknown): Promise<T> {
  const response = await send(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new BackendError("Połączenie urwało się, zanim przyszła odpowiedź. Spróbuj ponownie.", 0);
  }
  let answer: unknown;
  try {
    answer = JSON.parse(text.trim().split("\n").at(-1) ?? "");
  } catch {
    throw new BackendError("Serwer nie dokończył odpowiedzi. Spróbuj ponownie.", 502);
  }
  if (answer && typeof answer === "object" && typeof (answer as { error?: unknown }).error === "string" && typeof (answer as { status?: unknown }).status === "number") {
    const failure = answer as { error: string; status: number };
    throw new BackendError(failure.error, failure.status);
  }
  return answer as T;
}

export const remoteBackend: Backend = {
  demo: false,
  info: () => request<ServerInfo>("/api/info"),
  snapshot: () => request<Snapshot>("/api/snapshot"),
  postEvents: (events: AnyDraftEvent[]) => post<PostEventsResponse>("/api/events", { events }),

  connect(after, onMessage, onStatus) {
    let socket: WebSocket | null = null;
    let closed = false;
    let attempt = 0;
    /** Ile razy z rzędu kanał zamknął się bez jednego słowa od serwera, choć serwer odpowiadał. */
    let silent = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const open = () => {
      if (closed) return;
      const url = new URL(`/api/ws?after=${after()}`, location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(url);
      socket = ws;
      let heard = false;
      ws.onmessage = (message) => {
        const parsed = JSON.parse(String(message.data)) as ServerMessage;
        heard = true;
        silent = 0;
        if (parsed.t === "hello") {
          attempt = 0;
          onStatus("online");
        }
        onMessage(parsed);
      };
      ws.onclose = () => {
        if (closed || socket !== ws) return;
        socket = null;
        // Zerwane połączenie to albo brak sieci, albo wygasłe logowanie: sprawdź, które.
        void request<ServerInfo>("/api/info").then(
          () => {
            // Trzecia możliwość: serwer jest i odpowiada, tylko kanału nie otwiera (odmawia on sam
            // albo pośrednik przed nim). Bez tej wiadomości aplikacja wyglądałaby na odciętą od sieci.
            if (!heard) silent += 1;
            onStatus("offline", silent >= BLOCKED_ATTEMPTS);
          },
          (error) => onStatus(error instanceof AuthExpired ? "auth" : "offline"),
        );
        attempt += 1;
        timer = setTimeout(open, Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5)));
      };
      ws.onerror = () => ws.close();
    };

    const wake = () => {
      if (closed || socket) return;
      clearTimeout(timer);
      open();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") wake();
    };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", onVisible);
    open();

    return () => {
      closed = true;
      clearTimeout(timer);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", onVisible);
      socket?.close();
    };
  },

  async revisions(workId) {
    return (await request<RevisionList>(`/api/works/${encodeURIComponent(workId)}/revisions`)).revisions;
  },
  async revisionText(workId, revisionId) {
    return (await request<RevisionText>(`/api/works/${encodeURIComponent(workId)}/revisions/${encodeURIComponent(revisionId)}`)).text;
  },
  storage: () => request<StorageReport>("/api/storage"),
  serverStatus: () => request<ServerStatus>("/api/server"),
  copies: () => request<CopiesReport>("/api/copies"),
  changeGitCopy: (change) => request<CopiesReport>("/api/copies/git", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) }),
  runGitCopy: (options) => post<CopiesReport>("/api/copies/git/run", options?.rebuild ? { rebuild: true } : {}),
  newGitCopyKey: () => post<CopiesReport>("/api/copies/git/key", {}),
  aiProviders: (fresh) => request<AiProvidersReport>(`/api/ai/providers${fresh ? "?fresh=1" : ""}`),
  changeAiProvider: (provider, change) => request<AiProvidersReport>(`/api/ai/providers/${provider}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) }),
  aiLogin: (provider, step) => post<AiProvidersReport>(`/api/ai/providers/${provider}/login`, step),
  cancelAiLogin: (provider) => request<AiProvidersReport>(`/api/ai/providers/${provider}/login`, { method: "DELETE" }),
  aiLogout: (provider) => post<AiProvidersReport>(`/api/ai/providers/${provider}/logout`, {}),
  uploadBlob: (blob: Blob, name: string) =>
    request<BlobRef>("/api/blobs", {
      method: "POST",
      headers: { "Content-Type": blob.type, "X-Filename": encodeURIComponent(name) },
      body: blob,
    }),
  blobUrl: (sha) => `/api/blobs/${encodeURIComponent(sha)}`,
  async processCapture(captureId) {
    await post(`/api/captures/${encodeURIComponent(captureId)}/process`, {});
  },
  proofread: (workId, text) => postSlow("/api/ai/proofread", { workId, text }),
  define: (word, context) => postSlow("/api/ai/define", { word, context }),
  coherence: (workId, text, focus, withShelf, preceding) => postSlow("/api/ai/coherence", { workId, text, focus, withShelf, ...(preceding ? { preceding: true } : {}) }),
  ask: (workId, text, question, history = []) => postSlow("/api/ai/ask", { workId, text, question, ...(history.length > 0 ? { history } : {}) }),
  askLibrary: (question, shelves, history = []) => postSlow("/api/ai/library", { question, shelves, ...(history.length > 0 ? { history } : {}) }),
  describe: (workId, text) => postSlow("/api/ai/describe", { workId, text }),
};

export type { LinkStatus };
