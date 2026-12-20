import type {
  AnyDraftEvent,
  BlobRef,
  PostEventsResponse,
  RevisionList,
  RevisionText,
  ServerInfo,
  ServerMessage,
  Snapshot,
} from "@skryba/core";
import { type Backend, BackendError, type LinkStatus } from "./types.ts";

/** Błąd oznaczający, że sesja Cloudflare Access wygasła i trzeba zalogować się ponownie. */
export class AuthExpired extends BackendError {
  constructor() {
    super("Sesja logowania wygasła.", 401);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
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
  return (await response.json()) as T;
}

function post<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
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
    let timer: ReturnType<typeof setTimeout> | undefined;

    const open = () => {
      if (closed) return;
      const url = new URL(`/api/ws?after=${after()}`, location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(url);
      socket = ws;
      ws.onmessage = (message) => {
        const parsed = JSON.parse(String(message.data)) as ServerMessage;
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
          () => onStatus("offline"),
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
    return (await request<RevisionList>(`/api/works/${workId}/revisions`)).revisions;
  },
  async revisionText(workId, revisionId) {
    return (await request<RevisionText>(`/api/works/${workId}/revisions/${revisionId}`)).text;
  },
  uploadBlob: (blob: Blob, name: string) =>
    request<BlobRef>("/api/blobs", {
      method: "POST",
      headers: { "Content-Type": blob.type, "X-Filename": encodeURIComponent(name) },
      body: blob,
    }),
  blobUrl: (sha) => `/api/blobs/${sha}`,
  async processCapture(captureId) {
    await post(`/api/captures/${captureId}/process`, {});
  },
  proofread: (workId, text) => post("/api/ai/proofread", { workId, text }),
  define: (word, context) => post("/api/ai/define", { word, context }),
  coherence: (workId, text, focus, withShelf) => post("/api/ai/coherence", { workId, text, focus, withShelf }),
  ask: (workId, text, question) => post("/api/ai/ask", { workId, text, question }),
};

export type { LinkStatus };
