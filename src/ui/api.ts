import type { ClientMessage, ServerMessage } from "../shared/types.ts";

export class ApiError extends Error {
  readonly code: string;
  readonly detail: any;
  constructor(code: string, detail?: unknown) {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

const KEY = "agentdeck.token";
let token = sessionStorage.getItem(KEY) ?? "";

/** Exchanges the single-use code of the address for a token kept only in this window. */
export async function signIn(): Promise<boolean> {
  const code = /#code=([\w-]+)/.exec(location.hash)?.[1];
  if (code) {
    history.replaceState(null, "", "/");
    try {
      token = (await api<{ token: string }>("POST", "/api/login", { code })).token;
      sessionStorage.setItem(KEY, token);
    } catch { /* an old code: a stored token may still be valid */ }
  }
  return token !== "";
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method, headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (error) {
    throw new ApiError("NETWORK", (error as Error).message);
  }
  const json = response.headers.get("content-type")?.startsWith("application/json");
  const value = json ? await response.json() : await response.text();
  if (!response.ok) throw new ApiError(value.code ?? "HTTP", value.detail ?? response.status);
  return value as T;
}

interface Watcher {
  reset(data: string): void;
  data(data: string): void;
}

/** The WebSocket: change notices and terminal output. Connects again after a break. */
class Live {
  onChanged: () => void = () => {};
  onState: (state: "open" | "lost" | "refused") => void = () => {};
  private socket: WebSocket | null = null;
  private ready = false;
  private ended = false;
  private readonly watchers = new Map<string, Watcher>();

  connect(): void {
    const socket = new WebSocket(`ws://${location.host}/ws`);
    this.socket = socket;
    socket.onopen = () => socket.send(JSON.stringify({ type: "auth", token }));
    socket.onmessage = (event) => this.receive(JSON.parse(event.data) as ServerMessage);
    socket.onclose = (event) => {
      this.ready = false;
      if (this.ended) return;
      this.onState(event.code === 4001 ? "refused" : "lost");
      if (event.code !== 4001) setTimeout(() => this.connect(), 1500);
    };
  }

  end(): void {
    this.ended = true;
    this.socket?.close();
  }

  private receive(message: ServerMessage): void {
    if (message.type === "ready") {
      this.ready = true;
      this.onState("open");
      this.onChanged();
      this.watch();
    } else if (message.type === "changed") this.onChanged();
    else if (message.type === "reset") this.watchers.get(message.sessionId)?.reset(message.data);
    else this.watchers.get(message.sessionId)?.data(message.data);
  }

  send(message: ClientMessage): void {
    if (this.ready) this.socket!.send(JSON.stringify(message));
  }

  subscribe(sessionId: string, watcher: Watcher): () => void {
    this.watchers.set(sessionId, watcher);
    this.watch();
    return () => {
      if (this.watchers.get(sessionId) !== watcher) return;
      this.watchers.delete(sessionId);
      this.watch();
    };
  }

  private watch(): void {
    this.send({ type: "watch", sessionIds: [...this.watchers.keys()] });
  }
}

export const live = new Live();
