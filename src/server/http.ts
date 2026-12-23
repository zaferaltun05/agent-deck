import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import { DeckError } from "../core/errors.ts";
import type { ClientMessage, ServerMessage } from "../shared/types.ts";
import type { Deck } from "./deck.ts";
import { gitDiff, gitStatus } from "./git.ts";

const MAX_BODY = 1024 * 1024;
const CODE_LIFETIME = 60_000;
/** A page that reads slower than this gets a fresh copy later instead of every byte. */
const LAG_LIMIT = 4 * 1024 * 1024;

const FILES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
};

type Handler = (params: string[], body: any, query: URLSearchParams) => unknown;

export interface WebServer {
  port: number;
  /** Address with a single-use code that signs the page in. */
  launchUrl(): string;
  readonly launchSecret: string;
  readonly clients: number;
  close(): Promise<void>;
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Text output that is not JSON. */
class Plain {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}

function routes(deck: Deck, quit: () => void): [string, RegExp, Handler][] {
  const folder = (id: string) => (deck.store.project(id) ?? notFound()).folder;
  const flag = (value: unknown): boolean => (typeof value === "boolean" ? value : bad());
  return [
    ["GET", /^\/api\/snapshot$/, () => deck.snapshot()],
    ["PUT", /^\/api\/settings$/, (_, body) => deck.saveSettings(body)],
    ["POST", /^\/api\/projects$/, (_, body) => deck.saveProject({ name: body.name, folder: body.folder })],
    ["PUT", /^\/api\/projects\/([\w-]+)$/, ([id], body) => deck.saveProject({ id, name: body.name, folder: body.folder })],
    ["DELETE", /^\/api\/projects\/([\w-]+)$/, ([id]) => deck.deleteProject(id!)],
    ["PUT", /^\/api\/projects\/([\w-]+)\/queue$/, ([id], body) => deck.setQueue(id!, flag(body.on))],
    ["GET", /^\/api\/projects\/([\w-]+)\/git$/, ([id]) => gitStatus(folder(id!))],
    ["GET", /^\/api\/projects\/([\w-]+)\/diff$/, async ([id], _, query) => new Plain((await gitDiff(folder(id!), query.get("path") ?? "").catch(gitFailed)).slice(0, 2_000_000))],
    ["GET", /^\/api\/projects\/([\w-]+)\/report$/, ([id]) => new Plain(deck.report(id!))],
    ["GET", /^\/api\/projects\/([\w-]+)\/search$/, ([id], _, query) => deck.searchLogs(id!, query.get("q") ?? "")],
    ["POST", /^\/api\/projects\/([\w-]+)\/tasks$/, ([id], body) => deck.createTask(id!, taskInput(body))],
    ["POST", /^\/api\/projects\/([\w-]+)\/terminals$/, ([id], body) => deck.openTerminal(id!, str(body.agentId))],
    ["POST", /^\/api\/projects\/([\w-]+)\/messages$/, ([id], body) =>
      deck.sendMessage({ projectId: id!, from: "user", to: str(body.to), body: str(body.body), typeInto: body.typeInto === true })],
    ["PUT", /^\/api\/agents\/([\w-]+)$/, ([id], body) => deck.saveAgent({
      id: id!, name: str(body.name), command: str(body.command), interactiveArgs: strings(body.interactiveArgs), taskArgs: strings(body.taskArgs),
      promptMode: ["stdin", "argument", "file", "type"].includes(body.promptMode) ? body.promptMode : bad(), envNames: strings(body.envNames), enabled: flag(body.enabled),
    })],
    ["DELETE", /^\/api\/agents\/([\w-]+)$/, ([id]) => deck.deleteAgent(id!)],
    ["GET", /^\/api\/agents\/([\w-]+)\/preview$/, ([id], _, query) => deck.preview(id!, query.get("project") ?? "", kind(query.get("kind")))],
    ["POST", /^\/api\/agents\/([\w-]+)\/approve$/, ([id], body) => deck.approveCommand(id!, str(body.projectId), kind(body.kind), str(body.hash))],
    ["GET", /^\/api\/approvals$/, () => deck.store.approvals()],
    ["DELETE", /^\/api\/approvals\/([0-9a-f]{64})$/, ([hash]) => deck.revokeApproval(hash!)],
    ["PUT", /^\/api\/tasks\/([\w-]+)$/, ([id], body) => deck.updateTask(id!, taskInput(body))],
    ["DELETE", /^\/api\/tasks\/([\w-]+)$/, ([id]) => deck.deleteTask(id!)],
    ["POST", /^\/api\/tasks\/([\w-]+)\/start$/, ([id]) => deck.startTask(id!)],
    ["POST", /^\/api\/tasks\/([\w-]+)\/cancel$/, ([id]) => deck.cancelTask(id!)],
    ["POST", /^\/api\/tasks\/([\w-]+)\/reopen$/, ([id]) => deck.reopenTask(id!)],
    ["POST", /^\/api\/tasks\/([\w-]+)\/approve$/, ([id], body) => deck.approveTask(id!, str(body.note ?? ""))],
    ["POST", /^\/api\/tasks\/([\w-]+)\/changes$/, ([id], body) => deck.requestChanges(id!, str(body.note))],
    ["POST", /^\/api\/tasks\/([\w-]+)\/handover$/, ([id], body) => deck.handOver(id!, str(body.agentId), str(body.note ?? ""))],
    ["POST", /^\/api\/sessions\/([\w-]+)\/stop$/, ([id]) => deck.stopSession(id!)],
    ["POST", /^\/api\/sessions\/([\w-]+)\/finish$/, ([id]) => deck.finishSession(id!)],
    ["DELETE", /^\/api\/sessions\/([\w-]+)$/, ([id]) => deck.deleteSession(id!)],
    ["GET", /^\/api\/sessions\/([\w-]+)\/log$/, async ([id]) => new Plain(await deck.readLog(id!))],
    ["GET", /^\/api\/browse$/, (_, __, query) => deck.browse(query.get("path") ?? "")],
    ["POST", /^\/api\/quit$/, () => void setTimeout(quit, 50)],
  ];
}

function bad(): never {
  throw new DeckError("BAD_REQUEST");
}
function notFound(): never {
  throw new DeckError("NOT_FOUND", undefined, 404);
}
function gitFailed(error: Error): never {
  throw new DeckError("GIT_FAILED", error.message, 409);
}
function str(value: unknown): string {
  return typeof value === "string" ? value : bad();
}
function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(str) : bad();
}
function kind(value: unknown): "terminal" | "task" {
  return value === "terminal" || value === "task" ? value : bad();
}
function taskInput(body: any) {
  return {
    title: str(body.title), prompt: str(body.prompt), agentId: body.agentId === null ? null : str(body.agentId),
    reviewerId: body.reviewerId === null ? null : str(body.reviewerId), paths: strings(body.paths), dependsOn: strings(body.dependsOn),
    maxAttempts: Number(body.maxAttempts),
  };
}

async function readBody(request: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    // Read a moderately large body to its end, so that the page receives the error.
    if (size > MAX_BODY * 20) break;
    if (size <= MAX_BODY) chunks.push(chunk);
  }
  if (size > MAX_BODY) throw new DeckError("BODY_TOO_LARGE", undefined, 413);
  if (size === 0) return {};
  if (!/^application\/json\b/.test(request.headers["content-type"] ?? "")) bad();
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return typeof value === "object" && value !== null ? value : bad();
  } catch {
    return bad();
  }
}

export function startWebServer(deck: Deck, options: { port: number; uiDir: string; quit: () => void }): Promise<WebServer> {
  const token = randomBytes(32).toString("base64url");
  const launchSecret = randomBytes(32).toString("base64url");
  const codes = new Map<string, number>();
  const table = routes(deck, options.quit);
  const clients = new Set<Client>();
  let origin = "";
  let host = "";

  const launchUrl = () => {
    const code = randomBytes(24).toString("base64url");
    codes.set(code, Date.now() + CODE_LIFETIME);
    return `${origin}/#code=${code}`;
  };
  const bearer = (request: IncomingMessage) => /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1] ?? "";

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const headers: Record<string, string> = {
      "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY",
      "Cross-Origin-Resource-Policy": "same-origin", "Cross-Origin-Opener-Policy": "same-origin",
    };
    const reply = (status: number, type: string, content: string | Buffer) => {
      response.writeHead(status, { ...headers, "Content-Type": type });
      response.end(content);
    };
    const json = (status: number, value: unknown) => reply(status, "application/json; charset=utf-8", JSON.stringify(value ?? null));
    try {
      // Blocks DNS rebinding and requests from other sites.
      if (request.headers.host !== host) throw new DeckError("FORBIDDEN", "host", 403);
      if (request.headers.origin !== undefined && request.headers.origin !== origin) throw new DeckError("FORBIDDEN", "origin", 403);
      const url = URL.parse(request.url ?? "/", origin) ?? notFound();
      const method = request.method ?? "GET";

      if (!url.pathname.startsWith("/api/") && !url.pathname.startsWith("/agent/")) {
        if (method !== "GET") throw new DeckError("NOT_FOUND", undefined, 404);
        const name = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
        const type = FILES[extname(name)];
        if (!type || !/^[\w-]+(\.[\w-]+)+$/.test(name)) notFound();
        const content = await readFile(join(options.uiDir, name)).catch(() => notFound());
        // xterm.js creates style elements; scripts stay limited to our own files.
        headers["Content-Security-Policy"] = `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws://${host}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
        return reply(200, type, content);
      }
      if (url.pathname === "/api/login" && method === "POST") {
        const { code } = await readBody(request);
        const expires = codes.get(String(code)) ?? 0;
        codes.delete(String(code));
        if (expires < Date.now()) throw new DeckError("BAD_CODE", undefined, 401);
        return json(200, { token });
      }
      if (url.pathname === "/api/launch" && method === "POST") {
        if (!same(bearer(request), launchSecret)) throw new DeckError("BAD_TOKEN", undefined, 401);
        return json(200, { url: launchUrl() });
      }
      const agentAction = /^\/agent\/(\w+)$/.exec(url.pathname);
      if (agentAction) {
        if (method !== "POST") notFound();
        return json(200, await deck.agentRequest(bearer(request), agentAction[1]!, await readBody(request)));
      }
      if (!same(bearer(request), token)) throw new DeckError("BAD_TOKEN", undefined, 401);
      for (const [routeMethod, pattern, handler] of table) {
        const match = routeMethod === method ? pattern.exec(url.pathname) : null;
        if (!match) continue;
        const result = await handler(match.slice(1), await readBody(request), url.searchParams);
        return result instanceof Plain ? reply(200, "text/plain; charset=utf-8", result.text) : json(200, result);
      }
      notFound();
    } catch (error) {
      if (error instanceof DeckError) return json(error.status, { code: error.code, detail: error.detail });
      console.error(`${request.method} ${request.url?.split("?")[0]}:`, error);
      json(500, { code: "INTERNAL", detail: (error as Error).message });
    }
  }

  const server: Server = createServer((request, response) => void handle(request, response));
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_BODY });
  server.on("upgrade", (request, socket, head) => {
    if (request.url !== "/ws" || request.headers.host !== host || request.headers.origin !== origin) return void socket.destroy();
    sockets.handleUpgrade(request, socket, head, (ws) => {
      const client = new Client(ws, deck, (value) => same(value, token));
      clients.add(client);
      ws.on("close", () => clients.delete(client));
    });
  });

  let changeTimer: NodeJS.Timeout | null = null;
  deck.on("changed", () => {
    changeTimer ??= setTimeout(() => {
      changeTimer = null;
      for (const client of clients) client.changed();
    }, 60);
  });
  deck.sessions.on("data", (id, data) => {
    for (const client of clients) client.data(id, data);
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : options.port;
      host = `127.0.0.1:${port}`;
      origin = `http://${host}`;
      deck.url = origin;
      resolve({
        port, launchUrl, launchSecret,
        get clients() {
          return clients.size;
        },
        close: () => new Promise((done) => {
          for (const client of clients) client.close();
          server.close(() => done());
          server.closeAllConnections();
        }),
      });
    });
  });
}

/** One open page. Sends terminal output in batches. */
class Client {
  private authenticated = false;
  private readonly watched = new Set<string>();
  private readonly pending = new Map<string, string>();
  private readonly stale = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private readonly socket: WebSocket;
  private readonly deck: Deck;

  constructor(socket: WebSocket, deck: Deck, accepts: (token: string) => boolean) {
    this.socket = socket;
    this.deck = deck;
    const deadline = setTimeout(() => socket.close(4001), 5000);
    socket.on("close", () => clearTimeout(deadline));
    socket.on("error", () => {});
    socket.on("message", (raw) => {
      let message: ClientMessage;
      try {
        message = JSON.parse(String(raw));
      } catch {
        return socket.close(4000);
      }
      if (!this.authenticated) {
        if (message.type !== "auth" || typeof message.token !== "string" || !accepts(message.token)) return socket.close(4001);
        this.authenticated = true;
        clearTimeout(deadline);
        return this.send({ type: "ready" });
      }
      this.receive(message);
    });
  }

  private receive(message: ClientMessage): void {
    if (message.type === "watch" && Array.isArray(message.sessionIds)) {
      const wanted = new Set(message.sessionIds.slice(0, 16).map(String));
      for (const id of this.watched) if (!wanted.has(id)) this.watched.delete(id);
      for (const id of wanted) {
        if (this.watched.has(id)) continue;
        this.watched.add(id);
        this.pending.delete(id);
        this.send({ type: "reset", sessionId: id, data: this.deck.sessions.recent(id) });
      }
    } else if (message.type === "input" && typeof message.data === "string") this.deck.sessions.write(String(message.sessionId), message.data);
    else if (message.type === "resize") this.deck.sessions.resize(String(message.sessionId), message.cols, message.rows);
  }

  changed(): void {
    if (this.authenticated) this.send({ type: "changed" });
  }

  data(id: string, data: string): void {
    if (!this.watched.has(id)) return;
    if (this.socket.bufferedAmount > LAG_LIMIT) {
      this.stale.add(id);
      this.pending.delete(id);
    } else if (!this.stale.has(id)) this.pending.set(id, (this.pending.get(id) ?? "") + data);
    this.timer ??= setTimeout(() => this.flush(), 16);
  }

  private flush(): void {
    this.timer = null;
    for (const [sessionId, data] of this.pending) this.send({ type: "data", sessionId, data });
    this.pending.clear();
    if (this.stale.size === 0 || this.socket.readyState !== WebSocket.OPEN) return;
    if (this.socket.bufferedAmount < LAG_LIMIT / 8) {
      for (const sessionId of this.stale) if (this.watched.has(sessionId)) this.send({ type: "reset", sessionId, data: this.deck.sessions.recent(sessionId) });
      this.stale.clear();
    } else this.timer = setTimeout(() => this.flush(), 100);
  }

  private send(message: ServerMessage): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  close(): void {
    this.socket.close(1001);
  }
}
